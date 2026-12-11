#!/usr/bin/env bash
# One refresh run, for the units in systemd/: the crawl job, then the ingest job even when the crawl failed (a crawl
# that fails for one school still leaves every other school's snapshot to import), then a failing exit status if
# either job failed, so `systemctl status` and the journal show a partial crawl instead of reporting success.
#
# Usage: refresh.sh CRAWL_SERVICE INGEST_SERVICE   (e.g. crawl ingest, crawl-tvc ingest-tvc)
# Exit: the ingest job's status if it failed, else the crawl job's status.
set -u
cd "$(dirname "$0")"
[[ $# -eq 2 ]] || { echo "usage: refresh.sh CRAWL_SERVICE INGEST_SERVICE" >&2; exit 2; }
env_file=${UNICOURSE_ENV_FILE:-/srv/unicourse/secrets/compose.env}
docker compose --env-file "$env_file" run --rm "$1"
crawl=$?
docker compose --env-file "$env_file" run --rm "$2"
ingest=$?
echo "refresh: $1 exited $crawl, $2 exited $ingest"
(( ingest != 0 )) && exit "$ingest"
exit "$crawl"
