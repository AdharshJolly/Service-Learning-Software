#!/usr/bin/env bash
# Removes old release images, keeping the running one and the previous one (the rollback image).
# Usage: cleanup-releases.sh IMAGE_PREFIX SHA PREV_API_IMAGE PREV_WEB_IMAGE
set -euo pipefail
repo=$1
sha=$2
for pair in "api=$3" "web=$4"; do
  name=${pair%%=*}
  prev=${pair#*=}
  current="$repo-$name:$sha"
  # Without a different previous release the rollback image cannot be identified, so nothing is removed.
  if [ -z "$prev" ] || [ "$prev" = "$current" ]; then continue; fi
  docker images --format '{{.Repository}}:{{.Tag}}' "$repo-$name" | while read -r image; do
    if [ "$image" != "$current" ] && [ "$image" != "$prev" ]; then
      docker rmi "$image" >/dev/null || echo "Could not remove $image" >&2
    fi
  done
done
