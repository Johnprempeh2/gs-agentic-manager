#!/usr/bin/env bash
# Wait until a sandbox started with `pnpm dev:once --data-dir <dir>` answers
# /api/health (see "Test in a sandbox" in doc/GREATSTONE-WAY-OF-WORKING.md).
#
#   mkdir -p tmp
#   pnpm dev:once --data-dir ./tmp/sandbox > tmp/sandbox.log 2>&1 & echo $! > tmp/sandbox.pid
#   scripts/sandbox-wait.sh ./tmp/sandbox [--timeout-seconds N]
#
# Checks every GSAM_SANDBOX_WAIT_INTERVAL_S seconds (default 5) and prints one
# line per check. Ends at "up" (exit 0, prints the URL), at a dead start
# process (exit 1, with the last 25 lines of the log) or after N seconds
# (default 900; exit 1, with the last 25 lines of the log). Usage errors exit 2.
#
# The port is read from the start log (the server picks the next free port and
# prints "health: http://127.0.0.1:<port>/api/health"); --url skips that. The
# start process id is read from the pid file; without one a dead start is only
# seen at the timeout. Agents wrote this loop by hand and once waited on a
# monitor that never woke (GRE-7505, GRE-7523). It only reads: it never
# starts, stops or signals the sandbox.
set -euo pipefail

usage() {
  cat <<'EOF'
usage: scripts/sandbox-wait.sh <data-dir> [--timeout-seconds N] [--log FILE] [--pid-file FILE | --pid PID] [--url BASE]

Wait until the dev:once sandbox started with --data-dir <data-dir> answers /api/health.

  <data-dir>            the --data-dir the sandbox was started with (for example ./tmp/sandbox)
  --timeout-seconds N   give up after N seconds (default 900)
  --log FILE            the start log with the sandbox's output (default <data-dir>.log)
  --pid-file FILE       file with the start process id (default <data-dir>.pid, if it exists)
  --pid PID             the start process id ($! after starting it in the background)
  --url BASE            check BASE/api/health instead of the URL in the log

Exit 0: the sandbox is up (the last line is its URL).
Exit 1: the start process died, or the timeout passed; the last 25 log lines are printed.
Exit 2: usage error.

Start it like this, then wait:
  mkdir -p tmp
  pnpm dev:once --data-dir ./tmp/sandbox > tmp/sandbox.log 2>&1 & echo $! > tmp/sandbox.pid
  scripts/sandbox-wait.sh ./tmp/sandbox
Stop it with: pnpm dev:stop --data-dir ./tmp/sandbox
EOF
}

say() { printf '%s\n' "$*"; }
bad_usage() { say "sandbox-wait: $*" >&2; usage >&2; exit 2; }

data_dir="" limit=900 log="" pid_file="" pid="" url=""
interval="${GSAM_SANDBOX_WAIT_INTERVAL_S:-5}"
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --timeout-seconds) [ $# -ge 2 ] || bad_usage "--timeout-seconds needs a value"; limit="$2"; shift 2 ;;
    --timeout-seconds=*) limit="${1#*=}"; shift ;;
    --log) [ $# -ge 2 ] || bad_usage "--log needs a value"; log="$2"; shift 2 ;;
    --log=*) log="${1#*=}"; shift ;;
    --pid-file) [ $# -ge 2 ] || bad_usage "--pid-file needs a value"; pid_file="$2"; shift 2 ;;
    --pid-file=*) pid_file="${1#*=}"; shift ;;
    --pid) [ $# -ge 2 ] || bad_usage "--pid needs a value"; pid="$2"; shift 2 ;;
    --pid=*) pid="${1#*=}"; shift ;;
    --url) [ $# -ge 2 ] || bad_usage "--url needs a value"; url="$2"; shift 2 ;;
    --url=*) url="${1#*=}"; shift ;;
    -*) bad_usage "unknown option '$1'" ;;
    *) [ -z "$data_dir" ] || bad_usage "one data dir only, got '$data_dir' and '$1'"; data_dir="$1"; shift ;;
  esac
done
[ -n "$data_dir" ] || bad_usage "name the data dir the sandbox was started with"
[[ "$limit" =~ ^[1-9][0-9]*$ ]] || bad_usage "--timeout-seconds takes a whole number of seconds above 0, not '$limit'"
[[ "$interval" =~ ^[1-9][0-9]*$ ]] || bad_usage "GSAM_SANDBOX_WAIT_INTERVAL_S takes a whole number of seconds above 0, not '$interval'"
[ -z "$pid" ] || [[ "$pid" =~ ^[1-9][0-9]*$ ]] || bad_usage "--pid takes a process id, not '$pid'"

data_dir="${data_dir%/}"
[ -n "$log" ] || log="$data_dir.log"
if [ -z "$pid" ]; then
  [ -n "$pid_file" ] || pid_file="$data_dir.pid"
  if [ -f "$pid_file" ]; then
    pid="$(tr -dc '0-9' <"$pid_file")"
    [ -n "$pid" ] || bad_usage "the pid file $pid_file holds no process id"
  fi
fi

# The log without colour codes.
plain_log() { [ -f "$log" ] && sed $'s/\x1b\\[[0-9;]*m//g' "$log" || true; }

# The base URL the server printed last (it prints again after a restart).
log_url() {
  plain_log | sed -n \
    -e 's|.*health: \(https\{0,1\}://[^/ ]*\)/api/health.*|\1|p' \
    -e 's|.*Server listener bound on \([^ ;]*\);.*|http://\1|p' \
    | tail -n 1 | sed 's|//0\.0\.0\.0:|//127.0.0.1:|'
}

log_tail() {
  if [ -f "$log" ]; then
    say "--- last 25 lines of $log ---"
    plain_log | tail -n 25
    say "---"
  else
    say "(no log at $log)"
  fi
}

fail() { say "sandbox-wait: $*" >&2; log_tail >&2; exit 1; }

[ -n "$pid" ] || say "No pid file at $pid_file and no --pid: a dead start is only seen at the timeout."
began=$(date +%s)
while :; do
  elapsed=$(( $(date +%s) - began ))
  base="${url:-$(log_url)}"
  base="${base%/}"
  if [ -n "$base" ] && curl -fsS -m 3 -o /dev/null "$base/api/health" 2>/dev/null; then
    say "Sandbox $data_dir is up after ${elapsed}s."
    say "$base"
    exit 0
  fi
  # Checked after the health check: a runner that found its sandbox already
  # running exits at once, and that sandbox still counts as up.
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    fail "the start process $pid ended after ${elapsed}s and the sandbox never answered /api/health; see the log."
  fi
  [ "$elapsed" -lt "$limit" ] \
    || fail "the sandbox $data_dir did not answer ${base:-/api/health (no port in the log yet)} within the timeout of ${limit} seconds (--timeout-seconds); it may still be starting. Wait again; do not start a second one."
  last="$(plain_log | tail -n 1 | cut -c1-160)"
  say "wait: ${elapsed}s of ${limit}s: ${base:+$base }starting${last:+ ($last)}"
  sleep "$interval"
done
