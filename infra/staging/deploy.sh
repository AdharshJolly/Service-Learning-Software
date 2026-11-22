#!/usr/bin/env bash
# Runs on the VM. Pulls images for $SHA, migrates, health-checks, rolls back on failure.
set -euo pipefail
cd ~/staging
REPO_L=$(echo "$REPO" | tr 'A-Z' 'a-z')
echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null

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
  } > .env
}

write_env "ghcr.io/${REPO_L}-api:${SHA}" "ghcr.io/${REPO_L}-web:${SHA}"
docker compose pull api web
docker compose up -d db redis

if docker compose run --rm -w /app/packages/db api bun run src/migrate.ts \
   && docker compose up -d --remove-orphans; then
  for i in $(seq 1 30); do
    if docker compose exec -T api bun -e "const r=await fetch('http://localhost:3001/health/ready');process.exit(r.ok?0:1)" 2>/dev/null; then
      echo "Healthy."
      docker image prune -f >/dev/null
      exit 0
    fi
    sleep 3
  done
fi

echo "Deploy failed; rolling back." >&2
docker compose logs --tail=60 api >&2 || true
if [ -n "$PREV_API" ]; then
  write_env "$PREV_API" "$PREV_WEB"
  docker compose up -d
fi
exit 1
