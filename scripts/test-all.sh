#!/bin/sh
# Full local test run: unit + integration + infra (real Redis and MinIO). Same coverage CI enforces.
set -e
cd "$(dirname "$0")/.."
sh scripts/test-services.sh
(cd apps/api && bun run test)
