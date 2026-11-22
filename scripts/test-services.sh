#!/bin/sh
# Starts the real services the full test suite needs (Postgres, Redis, MinIO) and waits until healthy.
# Defaults in apps/api/tests/support/{test-url,infra-env}.ts match docker-compose.yml, so no env vars are needed.
set -e
cd "$(dirname "$0")/.."
command -v docker >/dev/null 2>&1 || { echo "Docker is required: the full test suite runs against real Postgres, Redis and MinIO." >&2; exit 1; }
docker compose up -d --wait db redis
docker compose --profile s3 up -d --wait minio
