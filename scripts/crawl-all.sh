#!/usr/bin/env bash
# Runs every school crawler for the current and the next term; keeps going when one school fails.
# Schools publish the next term's courses before it starts (and some stop serving the current one), so a term the
# school does not publish is skipped: the crawler exits 3 for it (TermNotPublishedError in crawlers/kit). A school
# fails when a crawl errors or when it publishes none of the terms. Writes SNAPSHOT_DIR/<slug>-<term>.json.
# Usage: scripts/crawl-all.sh [--term 115-1]   (env SNAPSHOT_DIR, default ./snapshots; CRAWL_TERMS="115-1 115-2")
set -uo pipefail
cd "$(dirname "$0")/.."
out="${SNAPSHOT_DIR:-snapshots}"
terms=()
args=()
while (( $# )); do
  case $1 in
    # A limited run is a partial list and would deactivate every other offering once imported.
    --limit*) echo "crawl-all: --limit is not allowed here; run a single crawler with --out instead" >&2; exit 2 ;;
    --term) [[ $# -ge 2 ]] || { echo "crawl-all: --term needs a value" >&2; exit 2; }; terms=("$2"); shift 2 ;;
    --term=*) terms=("${1#--term=}"); shift ;;
    *) args+=("$1"); shift ;;
  esac
done
if (( ${#terms[@]} == 0 )); then
  read -ra terms <<< "${CRAWL_TERMS:-$(corepack pnpm --silent --dir crawlers/kit run terms)}"
  (( ${#terms[@]} )) || { echo "crawl-all: could not determine the terms to crawl" >&2; exit 2; }
fi
# Absolute, because each crawler runs from its own package directory.
mkdir -p "$out" && out=$(cd "$out" && pwd) || { echo "crawl-all: cannot use SNAPSHOT_DIR $out" >&2; exit 2; }
# CRAWL_SKIP lists slugs to leave out. Defaults: ncu = robots.txt disallows; ntua = only a labelled
# extension-education subset is public; ncku = the site demands a CAPTCHA after ~5 departments.
# ncu and ncku come from the national platform instead (crawlers/tvc, `source: "tvc"` in status.json).
skip=" ${CRAWL_SKIP-ncu ntua ncku} "
schools=()
for dir in crawlers/*/; do
  slug=$(basename "$dir")
  # kit is the shared library; tvc (national platform, many schools) has its own job: just crawl-tvc.
  [[ $slug == kit || $slug == tvc ]] && continue
  [[ $skip == *" $slug "* ]] && { echo "== $slug skipped (CRAWL_SKIP)"; continue; }
  [[ -f $dir/src/crawler.ts ]] || continue
  schools+=("$slug")
done
echo "== terms ${terms[*]}"
failed=()
for slug in "${schools[@]}"; do
  # Only this run's files stay for ingest: drop earlier terms and the single-term <slug>.json of older versions.
  rm -f "$out/$slug.json" "$out/$slug"-[0-9]*.json
  published=0
  broken=0
  for term in "${terms[@]}"; do
    echo "== $slug $term $(date -Is)"
    corepack pnpm --silent --dir "crawlers/$slug" run crawl --term "$term" --out "$out/$slug-$term.json" ${args[@]+"${args[@]}"}
    case $? in
      0) published=$((published + 1)) ;;
      3) echo "== $slug $term not published" ;;
      *) broken=1; rm -f "$out/$slug-$term.json" ;;
    esac
  done
  (( broken == 0 && published > 0 )) || failed+=("$slug")
done
echo "== done $(date -Is): ${#schools[@]} crawlers, ${#failed[@]} failed${failed:+: ${failed[*]}}"
[[ ${#failed[@]} -eq 0 ]]
