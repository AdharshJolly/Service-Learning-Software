#!/usr/bin/env bash
# Runs cleanup-releases.sh against a stand-in docker command.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
removed=$(mktemp)
export removed
trap 'rm -f "$removed"' EXIT

docker() {
  case "$1" in
    images) printf '%s\n' "$4:new" "$4:prev" "$4:old1" "$4:old2" ;;
    rmi) echo "$2" >> "$removed" ;;
  esac
}
export -f docker

check() {
  local label=$1 expected=$2
  if [ "$(sort "$removed" | tr '\n' ' ')" != "$expected" ]; then
    echo "FAIL $label: removed '$(sort "$removed" | tr '\n' ' ')', expected '$expected'" >&2
    exit 1
  fi
  : > "$removed"
  echo "ok $label"
}

bash "$here/cleanup-releases.sh" r new r-api:prev r-web:prev
check "keeps the running and rollback images" "r-api:old1 r-api:old2 r-web:old1 r-web:old2 "
bash "$here/cleanup-releases.sh" r new "" ""
check "removes nothing on a first deploy" ""
bash "$here/cleanup-releases.sh" r new r-api:new r-web:new
check "removes nothing when the same release is redeployed" ""
