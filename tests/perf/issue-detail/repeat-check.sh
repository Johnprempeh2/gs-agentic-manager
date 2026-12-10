#!/usr/bin/env bash
# Runs the issue-detail harness N times back to back and fails if any run fails
# or leaves an embedded Postgres socket behind (GRE-8199). Only sockets whose
# lock file names a harness data dir count; other instances share /tmp.
#
#   tests/perf/issue-detail/repeat-check.sh [runs=25]
#
# Each run is five unthrottled samples per scenario (about 50 s).
set -u
RUNS="${1:-25}"
LOG_DIR="${GSAM_REPEAT_LOG_DIR:-test-results/issue-detail-repeat}"
mkdir -p "$LOG_DIR"

harness_sockets() {
  for lock in /tmp/.s.PGSQL.*.lock; do
    [ -e "$lock" ] || continue
    # Line 2 of a Postgres socket lock is the cluster's data directory.
    if sed -n 2p "$lock" | grep -q -e "paperclip-issue-perf-home" -e "/s2-check-"; then
      echo "${lock%.lock}"
    fi
  done
}

before="$(harness_sockets)"
if [ -n "$before" ]; then
  echo "Harness sockets already present before run 1:"; echo "$before"
fi

failed=0
for run in $(seq 1 "$RUNS"); do
  GSAM_ISSUE_PERF_RUNS=5 GSAM_ISSUE_PERF_PROFILES=unthrottled \
    pnpm exec playwright test --config tests/perf/issue-detail/playwright.config.ts issue-detail.perf.spec.ts \
    > "$LOG_DIR/run-$run.log" 2>&1
  code=$?
  left="$(harness_sockets)"
  echo "run $run/$RUNS: exit $code, harness sockets left: ${left:-none}" | tr '\n' ' '; echo
  if [ "$code" -ne 0 ] || [ -n "$left" ]; then failed=1; fi
done

if [ "$failed" -ne 0 ]; then
  echo "repeat-check: FAIL (a run failed or left a socket; logs in $LOG_DIR)"; exit 1
fi
echo "repeat-check: PASS ($RUNS runs, no harness sockets left)"
