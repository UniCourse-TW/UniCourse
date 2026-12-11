# Deploying UniCourse on sky-server

Layout follows the sky-server conventions: deploy files at `/srv/unicourse/source/deploy` (a copy of this
directory, which the systemd units use as their working directory), data at `/srv/unicourse`
(`pg/` Postgres data, `snapshots/` crawler output, `secrets/` compose env + DB password, `images/` saved job
images), ingress through
Dokploy's Traefik on `dokploy-network` (label-based routing, no host ports) behind the Cloudflare tunnel.

```sh
# one-time
sudo mkdir -p /srv/unicourse/{pg,snapshots,secrets,images} && sudo chown -R sky /srv/unicourse
# the crawl image runs as uid 10001; let it write snapshots without taking the directory from sky
setfacl -R -m u:10001:rwX -m d:u:10001:rwX /srv/unicourse/snapshots
openssl rand -hex 24 > /srv/unicourse/secrets/db_password
# explicit tags, never `latest` (the refresh units refuse it; see "Image tags" below)
printf 'UNICOURSE_DB_PASSWORD=%s\nUNICOURSE_HOST=unicourse.observe.tw\nUNICOURSE_TAG=%s\nUNICOURSE_CRAWL_TAG=%s\n' \
  "$(cat /srv/unicourse/secrets/db_password)" release-<sha12> release-<sha12> > /srv/unicourse/secrets/compose.env
chmod 600 /srv/unicourse/secrets/*

# images: build off-host from `git archive <sha>` (the host is short on memory for Rust builds), then load them
# here and keep their archives; see "Image tags" below
cd /srv/unicourse/source/deploy
docker compose --env-file /srv/unicourse/secrets/compose.env up -d db api web

# first data load (hours for all schools; crawler image honours per-school rate limits)
docker compose --env-file /srv/unicourse/secrets/compose.env run --rm crawl
docker compose --env-file /srv/unicourse/secrets/compose.env run --rm ingest

# national course platform (every school without its own crawler; ~1 h per term)
docker compose --env-file /srv/unicourse/secrets/compose.env run --rm crawl-tvc
docker compose --env-file /srv/unicourse/secrets/compose.env run --rm ingest-tvc

# nightly refresh (own crawlers) and weekly refresh (national platform)
mkdir -p ~/.config/systemd/user && cp systemd/unicourse-refresh*.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now unicourse-refresh.timer unicourse-refresh-tvc.timer
```

Verify without DNS: `curl -s -H 'Host: unicourse.observe.tw' http://127.0.0.1/` on the host.
Public exposure needs a Cloudflare public hostname `unicourse.observe.tw` on tunnel `sky-server`
pointing at `http://localhost:80` (same as the other `*.observe.tw` sites); this is a DNS/tunnel change
and is done by the operator, not by the deploy scripts.

Rollback: `docker compose ... down` keeps `/srv/unicourse/pg`; re-run `up -d` with the previous `UNICOURSE_TAG`.

## Image tags for the refresh jobs

Production runs explicit tags, never `latest`: `UNICOURSE_TAG` (api, web, and the `ingest`/`ingest-tvc` jobs, so
imports always run the serving API's code and migrations) and `UNICOURSE_CRAWL_TAG` (`crawl`/`crawl-tvc`; falls
back to `UNICOURSE_TAG`). The job services set `pull_policy: never`; these images exist only on the host.

Dokploy's daily Docker cleanup (23:50 UTC) runs `docker image prune --all --force`, which removes every image no
container uses: the crawl image after each run, an API tag once api moves on, and rollback tags. Keep a
`docker save` archive of every tag the jobs or a rollback may need in `/srv/unicourse/images` as
`<repository>_<tag>.tar`; the units' `ExecStartPre` (`ensure-images.sh`) reloads a pruned image from it and, before
any job starts, refuses a `latest` tag or a missing image that no archive restores. It does not check archives of
images that are present, so save the archive when you load or build a tag.

```sh
# build off-host, e.g. `git archive <sha> | tar -x -C ctx && podman build -f deploy/Dockerfile.crawl -t unicourse-crawl:<tag> ctx`
# and `podman save -o unicourse-crawl_<tag>.tar unicourse-crawl:<tag>`, then on the host:
docker load -i unicourse-crawl_<tag>.tar && mv unicourse-crawl_<tag>.tar /srv/unicourse/images/
docker save -o /srv/unicourse/images/unicourse-api_<tag>.tar unicourse-api:<tag>
bash /srv/unicourse/source/deploy/ensure-images.sh crawl ingest crawl-tvc ingest-tvc   # what the units check
```

Dokploy's own cleanup is therefore disabled on sky-server (2026-12-10, *Settings → Daily Docker Cleanup*, or
`settings.updateDockerCleanup {"enableDockerCleanup": false}`): Dokploy hard-codes `--all`, up to v0.31.9.
`systemd/docker-cleanup.{service,timer}` replaces it as the host's only Docker pruning, daily at 07:50 Asia/Taipei:
stopped containers, dangling images and week-old build cache, never tagged images or volumes. The archives and
`ensure-images.sh` stay as the second line of defence.

```sh
cp systemd/docker-cleanup.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now docker-cleanup.timer
```

The ingest jobs import every `*.json` directly inside `/snapshots` and `/snapshots/tvc`, in name order, and refuse a
snapshot older than the one already imported; keep anything else (reports, hand-run copies such as
`ntu-115-1.json`) out of those two directories. `crawl-tvc` writes its report to `/snapshots/reports/`.

## Batch job health and completion

`ingest` and `ingest-tvc` share the API image but run only `unicourse-ingest`,
not the HTTP server. Their service-level healthchecks are disabled; the API
service still inherits the image's `/api/schools` HTTP probe unchanged.
Disabled healthchecking is not evidence that an import finished.

For each job, retain its exact invocation and foreground `docker compose run`
exit status (or the exact container's terminal state/exit before removal).
A nonzero exit is a failed job, a running job is not complete, and an absent
`--rm` container with no retained terminal result is **unknown**, not success.
This change does not add durable job-result storage or repair earlier missing
completion evidence. The refresh units run `refresh.sh`, which runs ingest even
when the crawl exits nonzero (one failed school still leaves the others'
snapshots to import), prints both statuses (`refresh: crawl exited N, ingest
exited M`) and exits with the ingest status if that failed, else the crawl
status. A partial crawl therefore shows as a failed unit in `systemctl` and the
journal. Notification on failure (e.g. `OnFailure=`) is not set up.

Run the deployment regression suite with Python 3, Docker Compose, and curl:

```sh
just check-deploy
```

The test renders real effective Compose with synthetic substitutions and models
its override of the Dockerfile healthcheck. It executes the original probe
against a synthetic loopback HTTP fixture (only its URL is remapped), and runs
the refresh shell commands with a task-local fake Docker executable to check
successful, failed, partial-crawl, missing and still-running job outcomes. The suite also runs
as part of `just check`, without a Docker daemon, database, or production
environment file.
