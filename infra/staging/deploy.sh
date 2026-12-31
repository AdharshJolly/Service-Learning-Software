#!/usr/bin/env bash
# Runs on the VM. Pulls images for $SHA, migrates, health-checks, rolls back on failure.
set -euo pipefail
cd ~/staging
REPO_L=$(echo "$REPO" | tr 'A-Z' 'a-z')
echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
# Never leave the registry token in ~/.docker/config.json on the VM.
trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT

PREV_API=""; PREV_WEB=""
if [ -f .env ]; then
  PREV_API=$(grep '^API_IMAGE=' .env | cut -d= -f2- || true)
  PREV_WEB=$(grep '^WEB_IMAGE=' .env | cut -d= -f2- || true)
fi

write_env() {
  umask 077
  {
    echo "API_IMAGE=$1"
    echo "WEB_IMAGE=$2"
    echo "HOST_SUFFIX=$HOST_SUFFIX"
    echo "POSTGRES_PASSWORD=$POSTGRES_PASSWORD"
    echo "SESSION_SECRET=$SESSION_SECRET"
    echo "S3_ENDPOINT=$S3_ENDPOINT"
    echo "S3_BUCKET=$S3_BUCKET"
    echo "S3_ACCESS_KEY=$S3_ACCESS_KEY"
    echo "S3_SECRET_KEY=$S3_SECRET_KEY"
    # Mail is optional: MAIL_PROVIDER=log|smtp|webhook (empty means log).
    # Single-quoted so compose takes $ and # literally.
    for v in MAIL_PROVIDER MAIL_FROM SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS MAIL_WEBHOOK_URL MAIL_WEBHOOK_SECRET; do
      val="${!v:-}"
      case "$val" in
        *"'"* | *$'\n'*) echo "$v must not contain a single quote or newline" >&2; exit 1 ;;
      esac
      printf "%s='%s'\n" "$v" "$val"
    done
  } > .env
}

# Check mail settings before touching the running stack: the API refuses to boot on an
# incomplete provider, and a rollback must not depend on settings that are broken.
need() { for v in "$@"; do [ -n "${!v:-}" ] || { echo "MAIL_PROVIDER=${MAIL_PROVIDER:-} needs $v to be set." >&2; exit 1; }; done; }
case "${MAIL_PROVIDER:-}" in
  ""|log) ;;
  smtp) need SMTP_HOST SMTP_USER SMTP_PASS MAIL_FROM ;;
  webhook) need MAIL_WEBHOOK_URL MAIL_WEBHOOK_SECRET ;;
  *) echo "MAIL_PROVIDER must be log, smtp or webhook (got '${MAIL_PROVIDER}')." >&2; exit 1 ;;
esac
# .env holds each value single-quoted on one line, so reject quotes and newlines here, before .env is opened.
for v in MAIL_PROVIDER MAIL_FROM SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS MAIL_WEBHOOK_URL MAIL_WEBHOOK_SECRET; do
  case "${!v:-}" in
    *"'"* | *$'\n'*) echo "$v must not contain a single quote or newline." >&2; exit 1 ;;
  esac
done

# Keep the last working .env so a rollback restores it exactly, mail settings included.
umask 077
HAVE_PREV_ENV=0
if [ -f .env ]; then cp .env .env.prev && HAVE_PREV_ENV=1; fi

write_env "ghcr.io/${REPO_L}-api:${SHA}" "ghcr.io/${REPO_L}-web:${SHA}"
# Staging holds dummy data only. RESET_DB=1 (manual workflow run) wipes the schema and reseeds.
reset_and_seed() {
  echo "RESET_DB=1: wiping the staging database."
  docker compose stop api web
  docker compose exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d service_learning \
    -c "DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;"
  docker compose exec -T redis redis-cli FLUSHALL >/dev/null
  docker compose run --rm -w /app/packages/db api bun run src/migrate.ts
  # The image sets NODE_ENV=production, which the seed refuses; override for this one run only.
  docker compose run --rm -e NODE_ENV=staging -w /app/packages/db api bun run src/seed.ts
}

healthy() {
  for _ in $(seq 1 30); do
    if docker compose exec -T api bun -e "const r=await fetch('http://localhost:3001/health/ready');process.exit(r.ok?0:1)" 2>/dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# Every step that can fail after .env was rewritten belongs in this chain, so that a failure reaches the rollback.
if docker compose pull api web \
   && docker compose up -d db redis \
   && { [ "${RESET_DB:-0}" != "1" ] || reset_and_seed; } \
   && docker compose run --rm -w /app/packages/db api bun run src/migrate.ts \
   && docker compose up -d --remove-orphans \
   && healthy; then
  echo "Healthy."
  bash ./cleanup-releases.sh "ghcr.io/${REPO_L}" "$SHA" "$PREV_API" "$PREV_WEB" || echo "Release cleanup failed." >&2
  docker image prune -f >/dev/null
  exit 0
fi

echo "Deploy failed; rolling back." >&2
# The Actions log may become public. With MAIL_PROVIDER=log the API logs invite and reset links
# (live account tokens), so drop any line that could carry a credential. Full logs: `docker compose logs api` on the VM.
docker compose logs --no-log-prefix --tail=60 api 2>&1 \
  | grep -viE 'token|invite|reset|password|secret|cookie|authorization|session|https?://[^ ]*(accept|reset)' >&2 || true
if [ "$HAVE_PREV_ENV" = "1" ]; then
  mv .env.prev .env
  # Shell variables override .env in compose, so drop every new setting before restarting.
  unset HOST_SUFFIX POSTGRES_PASSWORD SESSION_SECRET S3_ENDPOINT S3_BUCKET S3_ACCESS_KEY S3_SECRET_KEY
  unset MAIL_PROVIDER MAIL_FROM SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS MAIL_WEBHOOK_URL MAIL_WEBHOOK_SECRET
  docker compose up -d
elif [ -n "$PREV_API" ]; then
  write_env "$PREV_API" "$PREV_WEB"
  docker compose up -d
fi
# Migrations are not reversed: the previous release now runs against the new schema.
if healthy; then echo "Previous release is healthy." >&2; else echo "Previous release is NOT healthy; check the VM." >&2; fi
exit 1
