#!/usr/bin/env bash
# Deploy one environment: pull, migrate, build, restart.
#
#   ./deploy.sh staging
#   ./deploy.sh prod
#
# Run as the deploy user. Idempotent — safe to re-run.
set -euo pipefail

ENV="${1:-}"
case "$ENV" in
  prod)    BRANCH="${BRANCH:-main}" ;;
  staging) BRANCH="${BRANCH:-develop}" ;;
  *) echo "usage: $0 prod|staging   (optional: BRANCH=xyz $0 staging)" >&2; exit 1 ;;
esac

ROOT="/srv/repaircrm/$ENV"
APP="$ROOT/app"
SVC="repaircrm@$ENV"

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

# The bundled Postgres serves no TLS. The supabase CLI only skips TLS for a DSN
# it recognises as local; for anything else it connects with TLS ("server
# refused TLS connection" from a plain Postgres). Say disable explicitly.
db_url_no_tls() {
  case "$1" in
    *sslmode=*) printf '%s' "$1" ;;
    *\?*)       printf '%s&sslmode=disable' "$1" ;;
    *)          printf '%s?sslmode=disable' "$1" ;;
  esac
}

cd "$APP"

# DEPLOY_REF: what to check out. Defaults to the branch head (staging
# autodeploy); the prod updater passes a release tag, or the current commit for
# a plugins-only job.
REF="${DEPLOY_REF:-origin/$BRANCH}"
log "$ENV: fetching $BRANCH, deploying $REF"
git fetch --prune --tags --force origin "$BRANCH"
git reset --hard "$REF"
git rev-parse --short HEAD

log "$ENV: loading env"
set -a
# shellcheck disable=SC1091
. "$APP/.env.production"
set +a
: "${DATABASE_URL:?missing in .env.production}"
: "${NEXT_PUBLIC_SUPABASE_URL:?missing in .env.production}"

log "$ENV: installing deps"
# --include=dev: the build needs typescript / eslint / the supabase CLI.
NODE_ENV=development npm ci --include=dev

log "$ENV: waiting for postgres"
for i in $(seq 1 30); do
  if pg_isready -d "$DATABASE_URL" >/dev/null 2>&1; then break; fi
  [ "$i" = 30 ] && { echo "postgres unreachable at DATABASE_URL" >&2; exit 1; }
  sleep 2
done

# storage-api migrates the storage.* schema it owns when it boots. On a first
# install, `compose up --wait` can return before that finishes, and the init
# migration inserts into storage.buckets (public) — which only exists after it.
log "$ENV: waiting for storage schema"
for i in $(seq 1 30); do
  if psql "$DATABASE_URL" -Atqc "select 1 from information_schema.columns
        where table_schema = 'storage' and table_name = 'buckets'
          and column_name = 'public'" 2>/dev/null | grep -q 1; then break; fi
  [ "$i" = 30 ] && { echo "storage schema never migrated (is storage-api up?)" >&2; exit 1; }
  sleep 2
done

log "$ENV: applying migrations"
# --remote=<url>: CLI v3's form of the old --db-url (removed in v4).
# PGSSLMODE covers the libpq-based paths inside the CLI as well.
PGSSLMODE=disable npx supabase db push --remote="$(db_url_no_tls "$DATABASE_URL")" --include-all --yes

log "$ENV: restarting PostgREST (schema cache reload)"
cd "$ROOT/supabase"
docker compose restart rest
sleep 3
cd "$APP"

log "$ENV: syncing plugins"
# Pins (prod) or tracks PLUGINS_TRACK (staging) the plugins marked desired on
# the Plugins page, fetches them, regenerates the registries and applies their
# migrations. Plugins not desired are removed from src/plugins.
npm run plugins:sync

log "$ENV: building"
npm run build

# `output: 'standalone'` emits a self-contained server.js but does not copy the
# static assets or /public — Next expects the deployer to do it.
log "$ENV: assembling standalone bundle"
rm -rf .next/standalone/.next/static .next/standalone/public
cp -r .next/static .next/standalone/.next/static
[ -d public ] && cp -r public .next/standalone/public

log "$ENV: restarting $SVC"
sudo systemctl restart "$SVC"
sleep 2
systemctl is-active --quiet "$SVC" && echo "$SVC is running" || {
  journalctl -u "$SVC" -n 40 --no-pager >&2
  exit 1
}

log "$ENV: smoke test"
curl -fsS -o /dev/null -w 'app  HTTP %{http_code}\n' "http://127.0.0.1:${PORT:-3000}/login"
curl -fsS -o /dev/null -w 'rest HTTP %{http_code}\n' \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/"

log "$ENV: done"
