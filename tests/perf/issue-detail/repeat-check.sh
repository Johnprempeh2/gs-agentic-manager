#!/usr/bin/env bash
# Runs the issue-detail harness N times back to back and fails if any run fails
# or leaves its embedded Postgres behind: a socket in /tmp or a live cluster
# (GRE-8199). Each run gets its own data dir, and only sockets and clusters for
# that dir count, so other instances sharing /tmp do not.
#
#   tests/perf/issue-detail/repeat-check.sh [runs=25]
#
# Each run is five unthrottled samples per scenario (about 50 s). Reports go to
# test-results/issue-detail-repeat/, not the directory s2-check.mjs reads.
set -u
RUNS="${1:-25}"
OUT="$(pwd)/${GSAM_REPEAT_LOG_DIR:-test-results/issue-detail-repeat}"
mkdir -p "$OUT"

leftovers() {
  local home="$1"
  for lock in /tmp/.s.PGSQL.*.lock; do
    [ -e "$lock" ] || continue
    # Line 2 of a Postgres socket lock is the cluster's data directory.
    case "$(sed -n 2p "$lock")" in "$home"/*) echo "socket ${lock%.lock}" ;; esac
  done
  if pgrep -f "postgres -D $home/" >/dev/null; then echo "live cluster in $home"; fi
}

failed=0
for run in $(seq 1 "$RUNS"); do
  home="$OUT/home-$run"
  GSAM_ISSUE_PERF_HOME="$home" GSAM_ISSUE_PERF_OUTPUT_DIR="$OUT/report" \
    GSAM_ISSUE_PERF_RUNS=5 GSAM_ISSUE_PERF_PROFILES=unthrottled \
    pnpm exec playwright test --config tests/perf/issue-detail/playwright.config.ts issue-detail.perf.spec.ts \
    > "$OUT/run-$run.log" 2>&1
  code=$?
  left="$(leftovers "$home" | paste -sd ';' -)"
  echo "run $run/$RUNS: exit $code, left behind: ${left:-nothing}"
  if [ "$code" -ne 0 ] || [ -n "$left" ]; then failed=1; else rm -rf "$home"; fi
done

if [ "$failed" -ne 0 ]; then
  echo "repeat-check: FAIL (a run failed or left Postgres behind; logs in $OUT)"; exit 1
fi
echo "repeat-check: PASS ($RUNS runs, nothing left behind)"
