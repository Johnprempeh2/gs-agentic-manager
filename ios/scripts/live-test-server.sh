#!/bin/bash
# A brand new throwaway GSAM for LiveServerTests: this Mac only, its own folder
# and database, no scheduler, no telemetry, no way out to the internet and a
# pretend Claude that says hello and spends nothing.
#
#   pnpm --filter @greatstone/plugin-kitchen-sink-example build   (once: the plugins test installs it)
#   ios/scripts/live-test-server.sh start     (needs `pnpm install` and Node 24.11 or later)
#   TEST_RUNNER_GSAM_TEST_SERVER=http://127.0.0.1:34117 xcodebuild test … -only-testing:GSAMTests/LiveServerTests
#   ios/scripts/live-test-server.sh stop      (also deletes the folder)
#
# Companies can be deleted on it; start it with GSAM_TEST_DELETION=false for one that refuses.
# Each run of the tests needs a new server, so `start` replaces the old one.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
ROOT=${GSAM_TEST_ROOT:-${TMPDIR:-/tmp}/gsam-live-test}
PORT=${GSAM_TEST_PORT:-34117}
DB_PORT=$((PORT + 1))
NODE=${GSAM_TEST_NODE:-$(command -v node)}

stop() {
  # The marker proves the folder is ours before anything is stopped or deleted.
  [ -f "$ROOT/.gsam-live-test" ] || return 0
  if [ -f "$ROOT/pid" ]; then
    pid=$(cat "$ROOT/pid")
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
    if kill -0 "$pid" 2>/dev/null; then echo "still running: $pid" >&2; exit 1; fi
  fi
  rm -rf "$ROOT"
}

start() {
  stop
  if [ -e "$ROOT" ]; then echo "$ROOT exists and is not a test server" >&2; exit 1; fi
  if lsof -nP -iTCP:"$PORT" -iTCP:"$DB_PORT" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $PORT or $DB_PORT is in use" >&2; exit 1; fi
  local instance="$ROOT/gsam/instances/default" secret
  mkdir -p "$ROOT/home" "$ROOT/bin" "$instance"
  touch "$ROOT/.gsam-live-test"
  ln -s "$NODE" "$ROOT/bin/node"
  secret=$(openssl rand -hex 32)
  cat > "$instance/config.json" <<JSON
{"\$meta":{"version":1,"updatedAt":"2026-01-01T00:00:00.000Z","source":"onboard"},
"database":{"mode":"embedded-postgres","embeddedPostgresDataDir":"$instance/db","embeddedPostgresPort":$DB_PORT,"backup":{"enabled":false,"intervalMinutes":60,"retentionDays":7,"dir":"$ROOT/backups"}},
"logging":{"mode":"file","logDir":"$ROOT/logs"},
"server":{"deploymentMode":"authenticated","exposure":"private","bind":"loopback","host":"127.0.0.1","port":$PORT,"allowedHostnames":["127.0.0.1"],"serveUi":false},
"auth":{"baseUrlMode":"explicit","publicBaseUrl":"http://127.0.0.1:$PORT","disableSignUp":false},
"telemetry":{"enabled":false}}
JSON
  # A token that ends in "refuse" is one Claude no longer accepts.
  cat > "$ROOT/bin/claude" <<'CLAUDE'
#!/bin/sh
case "$*" in *--version*) echo "2.9.0 (Claude Code)"; exit 0;; esac
case "$CLAUDE_CODE_OAUTH_TOKEN" in *refuse) echo "Invalid API key. Please run /login" >&2; exit 1;; esac
cat > /dev/null
echo '{"type":"system","subtype":"init","session_id":"00000000-0000-4000-8000-000000000001","model":"pretend"}'
echo '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hello"}]}}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"hello","session_id":"00000000-0000-4000-8000-000000000001","total_cost_usd":0,"usage":{"input_tokens":0,"output_tokens":0}}'
CLAUDE
  chmod +x "$ROOT/bin/claude"
  echo '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*") (remote unix-socket))' > "$ROOT/loopback.sb"
  # A clean environment: none of this Mac's keys, sign-ins or settings reach it.
  (cd "$REPO/server" && exec env -i PATH="$ROOT/bin:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$ROOT/home" TMPDIR="$ROOT" LANG=en_US.UTF-8 \
    GSAM_HOME="$ROOT/gsam" GSAM_CONFIG="$instance/config.json" HOST=127.0.0.1 PORT="$PORT" GSAM_PUBLIC_URL="http://127.0.0.1:$PORT" \
    GSAM_DEPLOYMENT_MODE=authenticated GSAM_DEPLOYMENT_EXPOSURE=private BETTER_AUTH_SECRET="$secret" GSAM_AGENT_JWT_SECRET="$secret" \
    HEARTBEAT_SCHEDULER_ENABLED=false GSAM_DB_BACKUP_ENABLED=false GSAM_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 SERVE_UI=false \
    GSAM_DISABLE_CWD_ENV_FILE=true GSAM_MIGRATION_PROMPT=never GSAM_MIGRATION_AUTO_APPLY=true GSAM_ENABLE_COMPANY_DELETION="${GSAM_TEST_DELETION:-true}" \
    /usr/bin/nohup /usr/bin/sandbox-exec -f "$ROOT/loopback.sb" "$ROOT/bin/node" "$REPO/server/node_modules/tsx/dist/cli.mjs" src/index.ts > "$ROOT/server.log" 2>&1) &
  echo $! > "$ROOT/pid"
  for _ in $(seq 60); do
    if curl -sf -m 3 "http://127.0.0.1:$PORT/api/health" >/dev/null; then echo "http://127.0.0.1:$PORT"; return; fi
    kill -0 "$(cat "$ROOT/pid")" 2>/dev/null || break
    sleep 2
  done
  tail -20 "$ROOT/server.log" >&2
  exit 1
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  *) echo "usage: $0 start|stop" >&2; exit 2 ;;
esac
