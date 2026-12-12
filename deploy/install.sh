#!/usr/bin/env bash
# Full first install on a fresh Ubuntu 24.04 VPS: every step of
# deploy/README.md "First install" in one go.
#
#   sudo bash deploy/install.sh                 # prod only
#   sudo bash deploy/install.sh --with-staging  # prod + staging
#
# `WITH_STAGING=1 sudo -E bash deploy/install.sh` does the same as
# --with-staging.
#
# Asks for the domain, the admin email/password and the TinyMCE API key, then
# generates every secret (Postgres password, JWT secret, anon/service-role keys,
# Better Auth secret) and writes them to:
#   /srv/repaircrm/<env>/supabase/.env
#   /srv/repaircrm/<env>/app/.env.production
#
# Non-interactive: preset DOMAIN, ADMIN_EMAIL, ADMIN_PASSWORD,
# NEXT_PUBLIC_TINYMCE_API_KEY, and ASSUME_YES=1 to skip confirmations.
#
# Safe to re-run: secrets already in the env files are reused, never
# regenerated. Changing POSTGRES_PASSWORD or JWT_SECRET after the database
# first booted would lock the app out of its own database.
set -euo pipefail

usage() {
  cat <<'EOF'
usage: install.sh [--with-staging]

  (no option)        prod only
  --with-staging     prod + staging (own secrets, own admin, auto-deploy
                     from develop)
  -h, --help         this text

Preset DOMAIN, ADMIN_EMAIL, ADMIN_PASSWORD, NEXT_PUBLIC_TINYMCE_API_KEY and
ASSUME_YES=1 to run unattended.
EOF
}

WITH_STAGING="${WITH_STAGING:-0}"
for arg in "$@"; do
  case "$arg" in
    --with-staging|with-staging|staging) WITH_STAGING=1 ;;
    --prod|--prod-only|prod)             WITH_STAGING=0 ;;
    -h|--help)                           usage; exit 0 ;;
    *) printf 'unknown argument: %s\n\n' "$arg" >&2; usage >&2; exit 2 ;;
  esac
done
if [ "$WITH_STAGING" = 1 ]; then ENVS="prod staging"; else ENVS="prod"; fi

SRV=/srv/repaircrm
RAW_BASE="https://raw.githubusercontent.com/korenb1/repaircrm/main/deploy"

log()  { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!!  %s\033[0m\n' "$*" >&2; }
die()  { printf '\033[1;31mxx  %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run as root: sudo bash $0"
# shellcheck disable=SC1091
. /etc/os-release 2>/dev/null || true
[ "${ID:-}" = ubuntu ] || warn "written for Ubuntu 24.04, this is ${PRETTY_NAME:-unknown}"

# Prompts read from the terminal so this also works via bash <(curl ...).
TTY=/dev/tty
ask() { # ask VAR "prompt"
  local __var=$1 __val
  [ -n "${!__var:-}" ] && return 0
  read -r -p "$2: " __val <"$TTY"
  printf -v "$__var" '%s' "$__val"
}
ask_secret() { # ask_secret VAR "prompt"   (empty answer allowed)
  local __var=$1 __a __b
  [ -n "${!__var:-}" ] && return 0
  while :; do
    read -r -s -p "$2: " __a <"$TTY"; echo >"$TTY"
    [ -z "$__a" ] && break
    read -r -s -p "Repeat: " __b <"$TTY"; echo >"$TTY"
    [ "$__a" = "$__b" ] && break
    warn "passwords do not match"
  done
  printf -v "$__var" '%s' "$__a"
}
confirm() { # confirm "question" -> 0 on yes
  [ "${ASSUME_YES:-}" = 1 ] && return 0
  local a; read -r -p "$1 [y/N]: " a <"$TTY"; [[ "$a" =~ ^[Yy] ]]
}
gen_password() { openssl rand -base64 24 | tr -d '/+=' | cut -c1-20; }

# ---------------------------------------------------------------- inputs ---
log "configuration"

ask DOMAIN "Domain, without app./www. (e.g. example.com)"
DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/.*$##; s#^www\.##')
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || die "invalid domain: $DOMAIN"

ask ADMIN_EMAIL "Admin email (first login, also used for Let's Encrypt)"
# Strict on purpose: the value goes into sed and into sourced env files.
[[ "$ADMIN_EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "invalid email: $ADMIN_EMAIL"

ask_secret ADMIN_PASSWORD "Admin password (min 8 chars, empty = generate one)"
ADMIN_PASSWORD_GENERATED=0
if [ -z "$ADMIN_PASSWORD" ]; then
  ADMIN_PASSWORD=$(gen_password)
  ADMIN_PASSWORD_GENERATED=1
fi
[ "${#ADMIN_PASSWORD}" -ge 8 ] || die "admin password must be at least 8 characters"

if [ -z "${NEXT_PUBLIC_TINYMCE_API_KEY+x}" ]; then
  ask NEXT_PUBLIC_TINYMCE_API_KEY "TinyMCE API key (empty = skip)"
fi
[[ "$NEXT_PUBLIC_TINYMCE_API_KEY" =~ ^[A-Za-z0-9_-]*$ ]] || die "TinyMCE key has unexpected characters"

echo
echo "  Landing   https://$DOMAIN  https://www.$DOMAIN"
echo "  Prod      https://app.$DOMAIN  (API https://db.$DOMAIN)"
if [ "$WITH_STAGING" = 1 ]; then
  echo "  Staging   https://testapp.$DOMAIN  (API https://db-staging.$DOMAIN)"
fi
echo "  Admin     $ADMIN_EMAIL"
echo
confirm "Continue?" || die "aborted"

# ------------------------------------------------------------ provision ---
log "provisioning (bootstrap.sh)"
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/bootstrap.sh" ]; then
  FROM_INSTALLER=1 ENVS="$ENVS" bash "$SCRIPT_DIR/bootstrap.sh"
else
  FROM_INSTALLER=1 ENVS="$ENVS" bash <(curl -fsSL "$RAW_BASE/bootstrap.sh")
fi

# ------------------------------------------------------------------ DNS ---
log "checking DNS"
PUBLIC_IP=$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)
HOSTS="$DOMAIN www.$DOMAIN app.$DOMAIN db.$DOMAIN"
[ "$WITH_STAGING" = 1 ] && HOSTS="$HOSTS testapp.$DOMAIN db-staging.$DOMAIN"
dns_ok=1
for h in $HOSTS; do
  got=$(getent ahostsv4 "$h" | awk 'NR==1{print $1}' || true)
  if [ -z "$got" ]; then
    warn "$h does not resolve"; dns_ok=0
  elif [ -n "$PUBLIC_IP" ] && [ "$got" != "$PUBLIC_IP" ]; then
    warn "$h -> $got, but this server is $PUBLIC_IP"; dns_ok=0
  else
    echo "ok  $h -> $got"
  fi
done
if [ "$dns_ok" = 0 ]; then
  warn "Until every A record above points at ${PUBLIC_IP:-this server}, Caddy cannot"
  warn "get TLS certificates and the deploy smoke test will fail."
  confirm "Continue anyway?" || die "fix DNS, then re-run $0"
fi

# -------------------------------------------------------------- secrets ---
env_get() { # env_get FILE KEY -> value, empty if absent
  [ -f "$1" ] || return 0
  grep -E "^$2=" "$1" | tail -n1 | cut -d= -f2- || true
}
write_file() { # write_file PATH < content     (deploy:deploy, 600)
  local tmp; tmp=$(mktemp)
  cat >"$tmp"
  install -m 600 -o deploy -g deploy "$tmp" "$1"
  rm -f "$tmp"
}

setup_env() {
  local env=$1 stack pg_port rest_port storage_port app_port app_host db_host
  if [ "$env" = prod ]; then
    stack=rcrm-prod; pg_port=5432; rest_port=5401; storage_port=5402; app_port=3000
    app_host="app.$DOMAIN"; db_host="db.$DOMAIN"
  else
    stack=rcrm-stg;  pg_port=5433; rest_port=5411; storage_port=5412; app_port=3001
    app_host="testapp.$DOMAIN"; db_host="db-staging.$DOMAIN"
  fi
  local sb_env="$SRV/$env/supabase/.env" app_env="$SRV/$env/app/.env.production"

  log "$env: secrets"
  local pg_pw jwt anon service ba_secret keys
  pg_pw=$(env_get "$sb_env" POSTGRES_PASSWORD)
  jwt=$(env_get "$sb_env" JWT_SECRET)
  anon=$(env_get "$sb_env" ANON_KEY)
  service=$(env_get "$sb_env" SERVICE_ROLE_KEY)
  ba_secret=$(env_get "$app_env" BETTER_AUTH_SECRET)

  if [ -z "$pg_pw" ] || [ -z "$jwt" ]; then
    # Role passwords are set on the volume's first boot only, so new secrets
    # against an existing volume would leave PostgREST/storage unable to log in.
    if docker volume inspect "${stack}_db-data" >/dev/null 2>&1; then
      die "$env: volume ${stack}_db-data exists but $sb_env has no secrets. Restore the old .env, or wipe the data: docker volume rm ${stack}_db-data ${stack}_storage-data"
    fi
    pg_pw=$(openssl rand -hex 24)
    jwt=$(openssl rand -hex 32)
    anon=""; service=""
    echo "generated POSTGRES_PASSWORD, JWT_SECRET"
  else
    echo "reusing POSTGRES_PASSWORD, JWT_SECRET from $sb_env"
  fi
  if [ -z "$anon" ] || [ -z "$service" ]; then
    keys=$(node "$SRV/$env/app/deploy/supabase/gen-keys.mjs" "$jwt")
    anon=$(printf '%s\n' "$keys" | sed -n 's/^ANON_KEY=//p')
    service=$(printf '%s\n' "$keys" | sed -n 's/^SERVICE_ROLE_KEY=//p')
    [ -n "$anon" ] && [ -n "$service" ] || die "gen-keys.mjs printed no keys"
    echo "generated ANON_KEY, SERVICE_ROLE_KEY"
  fi
  if [ -z "$ba_secret" ]; then
    ba_secret=$(openssl rand -base64 32)
    echo "generated BETTER_AUTH_SECRET"
  fi

  write_file "$sb_env" <<EOF
# Generated by deploy/install.sh. Secrets must match ../app/.env.production.
STACK_NAME=$stack
POSTGRES_PORT=$pg_port
REST_PORT=$rest_port
STORAGE_PORT=$storage_port
POSTGRES_PASSWORD=$pg_pw
JWT_SECRET=$jwt
ANON_KEY=$anon
SERVICE_ROLE_KEY=$service
EOF

  write_file "$app_env" <<EOF
# Generated by deploy/install.sh.
# SUPABASE_JWT_SECRET must be byte-identical to JWT_SECRET in ../supabase/.env.
PORT=$app_port
NEXT_PUBLIC_SUPABASE_URL=https://$db_host
NEXT_PUBLIC_SUPABASE_ANON_KEY=$anon
SUPABASE_SERVICE_ROLE_KEY=$service
SUPABASE_JWT_SECRET=$jwt
DATABASE_URL=postgresql://postgres:$pg_pw@127.0.0.1:$pg_port/postgres
BETTER_AUTH_SECRET=$ba_secret
BETTER_AUTH_URL=https://$app_host
NEXT_PUBLIC_TINYMCE_API_KEY=$NEXT_PUBLIC_TINYMCE_API_KEY
ADMIN_EMAIL=$ADMIN_EMAIL
EOF
  if [ "$env" = prod ]; then
    # In-app update banner (deploy/update.sh). Prod only; staging auto-deploys.
    printf 'UPDATER_DIR=%s\n' "$SRV/prod/updater" >>"$app_env"
    install -d -m 700 -o deploy -g deploy "$SRV/prod/updater" "$SRV/prod/updater/backups"
  fi
  if [ "$env" = staging ]; then
    # Installed plugins follow the plugins repo's develop branch (autodeploy.sh).
    printf 'PLUGINS_TRACK=develop\n' >>"$app_env"
  fi
  echo "wrote $sb_env"
  echo "wrote $app_env"

  log "$env: starting supabase stack"
  (cd "$SRV/$env/supabase" && docker compose up -d --wait)
}

for env in $ENVS; do setup_env "$env"; done

# ---------------------------------------------------------------- caddy ---
log "caddy"
cp "$SRV/prod/app/deploy/Caddyfile" /etc/caddy/Caddyfile
if [ "$WITH_STAGING" != 1 ]; then
  # The staging vhosts are the last section of the file.
  sed -i '/^# -* staging -*$/,$d' /etc/caddy/Caddyfile
fi
sed -i "s/admin@domain\.com/$ADMIN_EMAIL/; s/domain\.com/$DOMAIN/g" /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy >/dev/null 2>&1 || true
systemctl reload-or-restart caddy

# --------------------------------------------------------------- deploy ---
# autodeploy.sh --force takes the same lock as the timer and records the
# deployed sha, so the staging timer won't redeploy the same commit.
deploy_env() {
  log "$1: first deploy (npm ci, migrations, build: several minutes)"
  sudo -u deploy -H "$SRV/$1/app/deploy/autodeploy.sh" "$1" --force
  systemctl enable "repaircrm@$1" >/dev/null 2>&1
}
if [ "$WITH_STAGING" = 1 ]; then deploy_env staging; fi
deploy_env prod
if [ "$WITH_STAGING" = 1 ]; then
  systemctl enable --now repaircrm-autodeploy@staging.timer
fi

log "prod: in-app updater"
# The banner reads status.json; write it once now instead of waiting for the
# first timer tick.
sudo -u deploy -H /usr/local/bin/repaircrm-update prod check
systemctl enable --now repaircrm-update@prod.path repaircrm-update-check@prod.timer

# ---------------------------------------------------------------- admin ---
# create-admin.ts skips vars already in the environment, so sourcing
# .env.production first works (README step 7). The password goes through the
# environment, not argv or the env file.
create_admin() {
  log "$1: creating admin $ADMIN_EMAIL"
  # runuser keeps the caller's environment, so RC_ADMIN_PASSWORD gets through
  # without sudoers setenv rights; HOME is reset so npx caches under deploy.
  RC_ADMIN_PASSWORD="$2" runuser -u deploy -- bash -c '
    set -euo pipefail
    export HOME=/home/deploy
    cd "$1"
    set -a; . ./.env.production; set +a
    export ADMIN_PASSWORD="$RC_ADMIN_PASSWORD"
    npx --no-install tsx scripts/create-admin.ts
  ' _ "$SRV/$1/app"
}

create_admin prod "$ADMIN_PASSWORD"
STAGING_PASSWORD=""
if [ "$WITH_STAGING" = 1 ]; then
  # Separate environments, separate credentials.
  STAGING_PASSWORD=$(gen_password)
  create_admin staging "$STAGING_PASSWORD"
fi

# -------------------------------------------------------------- summary ---
CRED=/root/repaircrm-credentials.txt
(
  umask 077
  echo "repaircrm install $(date -u +%FT%TZ)"
  echo "prod     https://app.$DOMAIN      $ADMIN_EMAIL / $ADMIN_PASSWORD"
  if [ "$WITH_STAGING" = 1 ]; then
    echo "staging  https://testapp.$DOMAIN  $ADMIN_EMAIL / $STAGING_PASSWORD"
  fi
) >"$CRED"
chmod 600 "$CRED"

log "done"
cat "$CRED"
cat <<EOF

Credentials saved to $CRED (root only). Log in, change the passwords, then
delete that file.

Secrets are in $SRV/<env>/supabase/.env and $SRV/<env>/app/.env.production.
Keep a copy off the server: without them the database is unreachable.

Still manual:
  - put the landing page in $SRV/landing
  - enable the remote copy at the bottom of /usr/local/bin/repaircrm-backup
EOF
