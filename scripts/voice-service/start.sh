#!/usr/bin/env bash
# Starts the GSAM local voice service in the background (127.0.0.1:8890).
set -euo pipefail
TARGET="${GSAM_VOICE_HOME:-$HOME/GSAM/voice-service}"
cd "$TARGET"
. .venv/bin/activate
SITE="$(python -c 'import site; print(site.getsitepackages()[0])')"
export LD_LIBRARY_PATH="$SITE/nvidia/cublas/lib:$SITE/nvidia/cudnn/lib:${LD_LIBRARY_PATH:-}"
if curl -fsS "http://127.0.0.1:${GSAM_VOICE_PORT:-8890}/health" >/dev/null 2>&1; then
  echo "Voice service already running"; exit 0
fi
# Still loading its models after an earlier start: leave it alone, so this
# script is safe to call from a watchdog every minute.
if [ -f "$TARGET/voice-service.pid" ] && kill -0 "$(cat "$TARGET/voice-service.pid")" 2>/dev/null; then
  echo "Voice service still starting"; exit 0
fi
nohup python server.py >>"$TARGET/voice-service.log" 2>&1 &
echo $! >"$TARGET/voice-service.pid"
echo "Voice service starting (log: $TARGET/voice-service.log)"
