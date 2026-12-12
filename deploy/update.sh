#!/usr/bin/env bash
# In-app updates (the "new version available" banner) for one environment.
#
# Installed by bootstrap.sh as /usr/local/bin/repaircrm-update, outside the
# repo, so rolling the checkout back to an older commit cannot change this
# script. Run as the deploy user:
#
#   repaircrm-update prod check      look for new releases, write status.json
#                                    (repaircrm-update-check@prod.timer, every 5 min)
#   repaircrm-update prod run        handle the request file the app wrote
#                                    (started by repaircrm-update@prod.path)
#   repaircrm-update prod update     same as the Update button
#   repaircrm-update prod plugins    apply plugin installs/removals from the Plugins page
#   repaircrm-update prod rollback   same as the Roll back button
#
# Prod offers releases, not commits: a core update is a `v<semver>` tag not yet
# in HEAD, a plugin update is a `<key>-v<semver>` tag in the plugins repo
# newer than the installed plugin. The annotated tag message is the changelog
# shown in the app (scripts/updates-check.ts).
#
# Update: snapshot the Postgres volume (Postgres is stopped for a few seconds),
# keep a copy of the running build, run deploy.sh. If deploy.sh fails, the
# previous commit and build come back, plus the database snapshot when the
# failed deploy had already applied migrations.
# Roll back: restore commit, build and database from before the last
# successful update. Database writes made since that update are lost. Storage
# files are not snapshotted.
#
# State in /srv/repaircrm/<env>/updater/ (deploy only, mode 700):
#   status.json          pending releases (prod) or commits (staging)
#   plugins.git          blobless mirror of the plugins repo, for tag messages
#   request              written by the app, consumed by `run`
#   job.json, job.log    the last job and its output (shown in the app)
#   rollback.json        rollback point left by the last successful update
#   prev-build/          .next/standalone from before that update
#   backups/db-*.tar.gz  Postgres volume snapshots, newest $KEEP kept
set -euo pipefail
shopt -s inherit_errexit
umask 077

ENV="${1:-}"
CMD="${2:-}"
case "$ENV" in
  prod)    BRANCH=main ;;
  staging) BRANCH=develop ;;
  *) echo "usage: $0 prod|staging check|run|update|plugins|rollback" >&2; exit 2 ;;
esac

ROOT="/srv/repaircrm/$ENV"
APP="$ROOT/app"
SB="$ROOT/supabase"
U="$ROOT/updater"
JOB="$U/job.json"
JOBLOG="$U/job.log"
ROLLBACK="$U/rollback.json"
LOCK="/run/lock/repaircrm-deploy-$ENV.lock"   # same lock as autodeploy.sh
SVC="repaircrm@$ENV"
PGDATA=/var/lib/postgresql/data
KEEP=3
SELF=$(readlink -f "$0")

log()   { printf '==> %s\n' "$*"; }
now()   { date -u +%FT%TZ; }
short() { printf '%s' "${1:0:8}"; }

# json_set FILE key=value...   Atomic update; an empty value removes the key.
json_set() {
  node - "$@" <<'JS'
const fs = require("fs");
const [file, ...pairs] = process.argv.slice(2);
let o = {};
try { o = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
for (const p of pairs) {
  const i = p.indexOf("=");
  const k = p.slice(0, i), v = p.slice(i + 1);
  if (v === "") delete o[k]; else o[k] = v;
}
fs.writeFileSync(file + ".tmp", JSON.stringify(o, null, 2));
fs.renameSync(file + ".tmp", file);
JS
}

# json_get FILE key   Prints the value; nothing if the file or key is missing.
json_get() {
  node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; if (v != null) process.stdout.write(String(v)); } catch {}' "$1" "$2"
}

die() { echo "error: $*" >&2; json_set "$JOB" error="$*"; exit 1; }

load_env() {
  set -a
  # shellcheck disable=SC1091
  . "$APP/.env.production"
  set +a
}

# Fingerprint of everything a deploy can change in the database: latest core
# migration, applied plugin migrations, and plugin pins. "unknown" when the DB
# can't be asked. Compared before/after to tell whether a failed deploy
# touched the database (and so needs the snapshot restored).
mig_version() {
  psql "$DATABASE_URL" -Atqc "
    select coalesce((select max(version) from supabase_migrations.schema_migrations), 'none')
      || '/' || (select count(*) from app_plugin_migrations)
      || '/' || coalesce((select md5(string_agg(
                  key || ':' || desired || ':' || coalesce(pinned_commit, ''), ',' order by key))
                from plugins), '')" \
    2>/dev/null || echo unknown
}

wait_healthy() {
  local i
  for i in $(seq 1 30); do
    if curl -fsS -o /dev/null "http://127.0.0.1:${PORT:-3000}/login"; then
      log "app is up"
      return 0
    fi
    sleep 2
  done
  echo "app did not answer on port ${PORT:-3000} within 60s" >&2
  return 1
}

# Consistent snapshot of the whole Postgres volume, taken with Postgres
# stopped. A volume copy also brings back roles, grants and default
# privileges, which a schema-level pg_dump restore would not. Prints the file
# name on stdout; progress goes to stderr.
snapshot_db() {
  local file
  file="db-$(date -u +%Y%m%d-%H%M%S).tar.gz"
  {
    log "stopping postgres for the snapshot (the app is unavailable meanwhile)"
    cd "$SB"
    docker compose stop db
    # `compose run db` mounts the service's own volume. GNU tar from the image
    # keeps the numeric owners Postgres needs.
    if ! docker compose run --rm --no-deps -T -u 0 --entrypoint tar \
        -v "$U/backups:/out" db \
        --numeric-owner -czf "/out/$file.part" -C "$PGDATA" .; then
      docker compose up -d --wait
      echo "database snapshot failed" >&2
      return 1
    fi
    mv "$U/backups/$file.part" "$U/backups/$file"
    docker compose up -d --wait
    docker compose restart rest storage
    # shellcheck disable=SC2012
    ls -1t "$U/backups"/db-*.tar.gz | tail -n +$((KEEP + 1)) | xargs -r rm -f
    log "snapshot $file ($(du -h "$U/backups/$file" | cut -f1))"
  } >&2
  printf '%s\n' "$file"
}

restore_db() {
  local file=$1
  [ -f "$U/backups/$file" ] || die "snapshot $file is missing"
  log "restoring database snapshot $file"
  cd "$SB"
  docker compose stop db
  docker compose run --rm --no-deps -T -u 0 --entrypoint bash \
    -v "$U/backups:/in:ro" db \
    -c 'find "$1" -mindepth 1 -delete && tar --numeric-owner -xzf "/in/$2" -C "$1"' \
    _ "$PGDATA" "$file"
  docker compose up -d --wait
  # Reload the PostgREST schema cache and drop storage's dead connections.
  docker compose restart rest storage
}

# Copy of the running build. deploy.sh's `next build` wipes .next, so this has
# to happen before deploy.sh runs.
save_build() {
  log "saving the current build"
  rm -rf "$U/prev-build.new"
  cp -a "$APP/.next/standalone" "$U/prev-build.new"
  # The old rollback point pointed at the build being replaced.
  rm -f "$ROLLBACK"
  rm -rf "$U/prev-build"
  mv "$U/prev-build.new" "$U/prev-build"
}

# _restore SHA [SNAPSHOT]   Previous commit + saved build (+ database).
step_restore() {
  local sha=$1 snap=${2:-}
  load_env
  [ -f "$U/prev-build/server.js" ] || die "no saved build to restore"
  log "restoring code at $(short "$sha")"
  git -C "$APP" reset --hard "$sha"
  log "restoring the saved build"
  rm -rf "$APP/.next/standalone"
  mkdir -p "$APP/.next"
  cp -a "$U/prev-build" "$APP/.next/standalone"
  if [ -n "$snap" ]; then restore_db "$snap"; fi
  log "restarting $SVC"
  sudo systemctl restart "$SVC"
  wait_healthy
}

# step_update update|plugins
#   update   core to the newest pending release tag (prod; branch head on
#            staging) and every installed plugin to its newest tag
#   plugins  core stays put; apply the Plugins page's installs/removals
step_update() {
  local mode=${1:-update} from to ref snap mig_before mig_after db_snap=""
  load_env
  cd "$APP"
  from=$(git rev-parse HEAD)
  if [ "$mode" = plugins ]; then
    ref=$from
  elif [ "$ENV" = prod ]; then
    ref=$(json_get "$U/status.json" coreTarget)
    ref=${ref:-$from}   # plugin-only release: keep core where it is
  else
    ref="origin/$BRANCH"
  fi
  json_set "$JOB" from="$from" step=backup
  [ -f "$APP/.next/standalone/server.js" ] || die "no current build to fall back to"

  mig_before=$(mig_version)
  snap=$(snapshot_db)
  json_set "$JOB" backup="$snap" backupAt="$(now)"
  save_build
  json_set "$JOB" step=deploy

  log "deploying $ref ($mode)"
  # Plugin pins are part of the guarded block: if pinning or the deploy fails,
  # mig_version differs and the snapshot is restored, pins included.
  if pin_plugin_updates "$mode" && DEPLOY_REF="$ref" "$APP/deploy/deploy.sh" "$ENV"; then
    to=$(git -C "$APP" rev-parse HEAD)
    printf '%s\n' "$to" >"$ROOT/.last-deployed"
    rm -f "$ROOT/.last-failed"
    json_set "$ROLLBACK" sha="$from" toSha="$to" backup="$snap" \
      backupAt="$(json_get "$JOB" backupAt)"
    json_set "$JOB" status=success to="$to" step=
    log "updated $(short "$from") -> $(short "$to")"
    return 0
  fi

  log "deploy failed, restoring $(short "$from")"
  # Keeps a prod autodeploy timer, if enabled, from retrying the same commit.
  git -C "$APP" rev-parse "origin/$BRANCH" >"$ROOT/.last-failed" 2>/dev/null || true
  mig_after=$(mig_version)
  if [ "$mig_before" = unknown ] || [ "$mig_after" != "$mig_before" ]; then
    log "migrations may have been applied, restoring the database too"
    db_snap=$snap
  fi
  json_set "$JOB" step=restore error="deploy failed"
  # Separate process: `set -e` would not apply inside an `if` condition.
  if "$SELF" "$ENV" _restore "$from" "$db_snap"; then
    json_set "$JOB" status=rolled_back to="$from" step=
  else
    json_set "$JOB" status=failed step= \
      error="deploy failed and the automatic restore failed too"
  fi
  exit 1
}

# Moves every installed plugin to its newest release tag before an update.
# Skipped for plugins-only jobs, on staging (tracks a branch), and on a
# checkout that predates plugin pinning.
pin_plugin_updates() {
  [ "$1" = update ] && [ "$ENV" = prod ] || return 0
  node -e 'process.exit(require("./package.json").scripts?.["plugins:pin"] ? 0 : 1)' \
    2>/dev/null || return 0
  log "pinning plugin updates"
  npm run --silent plugins:pin -- --latest
}

step_rollback() {
  local sha snap
  [ -f "$ROLLBACK" ] || die "no rollback point"
  sha=$(json_get "$ROLLBACK" sha)
  snap=$(json_get "$ROLLBACK" backup)
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "rollback point has no commit"
  [[ "$snap" =~ ^db-[0-9-]+\.tar\.gz$ ]] && [ -f "$U/backups/$snap" ] \
    || die "database snapshot for the rollback point is missing"

  json_set "$JOB" from="$(git -C "$APP" rev-parse HEAD)" step=restore backup="$snap"
  "$SELF" "$ENV" _restore "$sha" "$snap"
  rm -f "$ROLLBACK"
  printf '%s\n' "$sha" >"$ROOT/.last-deployed"
  # Keeps a prod autodeploy timer, if enabled, from redeploying what was just
  # rolled back.
  git -C "$APP" rev-parse "origin/$BRANCH" >"$ROOT/.last-failed" 2>/dev/null || true
  json_set "$JOB" status=success to="$sha" step=
  log "rolled back to $(short "$sha")"
}

do_check() {
  if [ "$ENV" = prod ] && [ -f "$APP/scripts/updates-check.ts" ]; then
    do_check_releases
  else
    do_check_branch
  fi
}

# Prod: releases (tags) of core and of installed plugins, with changelogs.
do_check_releases() {
  cd "$APP"
  git fetch --quiet --prune --tags --force origin "$BRANCH"
  load_env
  "$APP/node_modules/.bin/tsx" scripts/updates-check.ts \
    --mirror "$U/plugins.git" --out "$U/status.json"
}

# Staging / old checkouts: commits on the branch.
do_check_branch() {
  cd "$APP"
  git fetch --quiet origin "$BRANCH"
  local cur latest count
  cur=$(git rev-parse HEAD)
  latest=$(git rev-parse "origin/$BRANCH")
  count=$(git rev-list --count "HEAD..origin/$BRANCH")
  git log --format='%H%x1f%s%x1f%an%x1f%cI' -n 30 "HEAD..origin/$BRANCH" | node -e '
const fs = require("fs");
const [file, current, latest, count] = process.argv.slice(1);
const commits = fs.readFileSync(0, "utf8").split("\n").filter(Boolean).map((l) => {
  const [sha, subject, author, date] = l.split("\x1f");
  return { sha, subject, author, date };
});
const o = { current, latest, available: Number(count) > 0, count: Number(count),
  commits, checkedAt: new Date().toISOString() };
fs.writeFileSync(file + ".tmp", JSON.stringify(o, null, 2));
fs.renameSync(file + ".tmp", file);
' "$U/status.json" "$cur" "$latest" "$count"
}

cmd_check() {
  exec 9>"$LOCK"
  flock -n 9 || exit 0   # a deploy is running; check again on the next tick
  # Holding the lock means no job is running, so "running" is a leftover from
  # a job that was killed (reboot, OOM).
  case "$(json_get "$JOB" status)" in
    queued|running)
      json_set "$JOB" status=failed error="interrupted" finishedAt="$(now)" step= ;;
  esac
  do_check
}

start_job() {
  local action=$1 by=$2 id=$3 rc
  rm -f "$JOB"
  json_set "$JOB" id="$id" action="$action" status=queued requestedBy="$by" \
    requestedAt="$(now)"
  # Removed only once job.json says queued, so the app never sees a moment in
  # which it would accept a second request.
  rm -f "$U/request"

  exec 9>"$LOCK"
  if ! flock -w 1800 9; then
    json_set "$JOB" status=failed finishedAt="$(now)" \
      error="another deploy held the lock for 30 minutes"
    return 1
  fi
  : >"$JOBLOG"
  json_set "$JOB" status=running startedAt="$(now)"

  set +e
  "$SELF" "$ENV" "_$action" > >(tee -a "$JOBLOG") 2>&1
  rc=$?
  set -e

  case "$(json_get "$JOB" status)" in
    queued|running) json_set "$JOB" status=failed step= ;;
  esac
  if [ "$rc" != 0 ] && [ -z "$(json_get "$JOB" error)" ]; then
    json_set "$JOB" error="exit code $rc"
  fi
  json_set "$JOB" finishedAt="$(now)"
  do_check || true
  return "$rc"
}

cmd_run() {
  local req="$U/request" action by id
  [ -f "$req" ] || exit 0
  action=$(json_get "$req" action)
  by=$(json_get "$req" requestedBy)
  id=$(json_get "$req" id)
  case "$action" in
    update|plugins|rollback) ;;
    *) rm -f "$req"; echo "ignoring request with action '$action'" >&2; exit 1 ;;
  esac
  start_job "$action" "${by:-unknown}" "${id:-req-$(date +%s)}"
}

install -d -m 700 "$U" "$U/backups"

case "$CMD" in
  check)     cmd_check ;;
  run)       cmd_run ;;
  update|plugins|rollback) start_job "$CMD" "$(id -un)@cli" "cli-$(date +%s)" ;;
  _update)   step_update update ;;
  _plugins)  step_update plugins ;;
  _rollback) step_rollback ;;
  _restore)  step_restore "${3:?sha}" "${4:-}" ;;
  *) echo "usage: $0 $ENV check|run|update|plugins|rollback" >&2; exit 2 ;;
esac
