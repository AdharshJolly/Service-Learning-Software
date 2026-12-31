#!/usr/bin/env bash
# Runs deploy.sh in a throwaway HOME with a stand-in docker command whose image pull fails.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/staging"
printf 'API_IMAGE=old-api\nWEB_IMAGE=old-web\n' > "$tmp/staging/.env"
export calls="$tmp/calls"

docker() {
  echo "$*" >> "$calls"
  case "$*" in
    "compose up -d") echo "restart password=${POSTGRES_PASSWORD-unset}" >> "$calls" ;;
    login*) cat >/dev/null ;;
    "compose pull"*) return 1 ;;
  esac
}
export -f docker

status=0
env HOME="$tmp" REPO=o/r SHA=new GHCR_USER=u GHCR_TOKEN=t HOST_SUFFIX=h POSTGRES_PASSWORD=p SESSION_SECRET=s \
  S3_ENDPOINT=e S3_BUCKET=b S3_ACCESS_KEY=k S3_SECRET_KEY=k MAIL_PROVIDER=log \
  bash "$here/deploy.sh" >"$tmp/out" 2>&1 || status=$?

fail() { echo "FAIL $1" >&2; cat "$tmp/out" >&2; exit 1; }
[ "$status" = 1 ] || fail "exit status was $status"
grep -q '^API_IMAGE=old-api$' "$tmp/staging/.env" || fail ".env was not restored"
grep -q '^compose up -d$' "$calls" || fail "previous release was not restarted"
grep -q '^restart password=unset$' "$calls" || fail "restart used the new settings instead of the restored .env"
grep -q 'Previous release is healthy' "$tmp/out" || fail "rollback was not health checked"
echo "ok a failed pull restores the previous release"
