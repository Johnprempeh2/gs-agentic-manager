# GSAM local voice service, CPU build: for client servers without a graphics card.
# Speech to text: faster-whisper small.en (int8). Voice: Kokoro, British English.
#   docker build -t gsam-voice -f scripts/voice-service/Dockerfile scripts/voice-service
#   docker run -d --name gsam-voice --network <gsam-network> \
#     -e GSAM_VOICE_SERVICE_TOKEN=<random> gsam-voice
# Never publish its port to the internet; GSAM reaches it on the private network
# (GSAM_VOICE_SPEECH_URL=http://gsam-voice:8890, GSAM_VOICE_SPEECH_TOKEN=<same random>).
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng curl && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home voice
WORKDIR /home/voice/app
COPY requirements.txt server.py ./
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install --no-cache-dir -r requirements.txt
USER voice
ENV GSAM_VOICE_HOST=0.0.0.0 \
    GSAM_VOICE_PORT=8890 \
    GSAM_VOICE_DEVICE=cpu \
    GSAM_VOICE_STT_MODEL=small.en
EXPOSE 8890
HEALTHCHECK --interval=30s --timeout=3s --start-period=120s CMD curl -fsS -H "Authorization: Bearer ${GSAM_VOICE_SERVICE_TOKEN}" http://127.0.0.1:8890/health || exit 1
CMD ["python", "server.py"]
