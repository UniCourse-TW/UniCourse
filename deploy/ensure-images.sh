#!/usr/bin/env bash
# Preflight for the refresh units: every UniCourse image the given compose services run must exist locally under an
# explicit tag.
#
# Dokploy's daily cleanup runs `docker image prune --all --force`, which deletes every image no container uses: the
# crawl image after each nightly run, and an API tag once the api container moves to a newer one. A missing image used
# to make compose pull from Docker Hub (no such repository) or rebuild from whatever source copy sat on the host.
# Restore a missing image from its saved archive instead, and refuse `latest`, which names no particular build.
#
# Usage: ensure-images.sh SERVICE...
#   UNICOURSE_ENV_FILE   compose env file (default /srv/unicourse/secrets/compose.env)
#   UNICOURSE_IMAGE_DIR  archives as <repository>_<tag>.tar, from `docker save` (default /srv/unicourse/images)
set -uo pipefail
cd "$(dirname "$0")"
env_file=${UNICOURSE_ENV_FILE:-/srv/unicourse/secrets/compose.env}
dir=${UNICOURSE_IMAGE_DIR:-/srv/unicourse/images}
[[ $# -gt 0 ]] || { echo "ensure-images: no services given" >&2; exit 2; }
# `config --images` also lists dependencies (postgres); only the UniCourse images are ours to restore.
listed=$(docker compose --env-file "$env_file" --profile jobs config --images "$@") \
  || { echo "ensure-images: cannot resolve images for $*" >&2; exit 1; }
mapfile -t images < <(grep -E '^unicourse-' <<<"$listed" | sort -u)
[[ ${#images[@]} -gt 0 ]] || { echo "ensure-images: no UniCourse images for $*" >&2; exit 1; }
status=0
for image in "${images[@]}"; do
  tag=${image##*:}
  if [[ $image != *:* || $tag == latest ]]; then
    echo "ensure-images: $image has no explicit tag; set UNICOURSE_TAG / UNICOURSE_CRAWL_TAG in $env_file" >&2
    status=1
    continue
  fi
  docker image inspect "$image" >/dev/null 2>&1 && continue
  archive="$dir/${image%:*}_$tag.tar"
  if [[ -f $archive ]] && docker load -i "$archive" >/dev/null && docker image inspect "$image" >/dev/null 2>&1; then
    echo "ensure-images: restored $image from $archive"
  else
    echo "ensure-images: $image is missing and $archive does not restore it" >&2
    status=1
  fi
done
exit "$status"
