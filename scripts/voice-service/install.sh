#!/usr/bin/env bash
# Installs the GSAM local voice service into ~/GSAM/voice-service/.venv.
# Free and local: downloads the open models once (about 2 GB) from Hugging Face.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="${GSAM_VOICE_HOME:-$HOME/GSAM/voice-service}"
mkdir -p "$TARGET"
cp "$HERE/server.py" "$HERE/requirements.txt" "$TARGET/"
cd "$TARGET"
python3 -m venv .venv
. .venv/bin/activate
pip install --upgrade pip wheel
# Blackwell GPUs (RTX 50xx) need a CUDA 12.8 build of PyTorch for Kokoro.
pip install --index-url https://download.pytorch.org/whl/cu128 torch
pip install -r requirements.txt
# cuDNN and cuBLAS for faster-whisper on the GPU.
pip install nvidia-cublas-cu12 nvidia-cudnn-cu12
if ! command -v espeak-ng >/dev/null 2>&1; then
  echo "Note: espeak-ng is not installed. Kokoro still works; unusual words read better with it (sudo apt install espeak-ng)."
fi
echo "Installed in $TARGET. Start with: $HERE/start.sh"
