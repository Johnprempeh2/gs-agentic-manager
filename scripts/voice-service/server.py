"""GSAM local voice service: speech to text and text to speech on this machine.

  POST /stt   body: recorded audio (webm/ogg/wav)   -> {"text": "...", "unsure": ["word", ...]}
              ?prompt=...  optional glossary of names and terms to listen for
              (the company's own words, so "Strata Freight" is not heard as "strata freak").
              "unsure" lists the words the model was least sure it heard.
  POST /tts   body: {"text": "...", "voice"?: "...", "style"?: "note"} -> audio/wav
              style "note": a voice note, spoken at an easier pace with short pauses
  POST /voice-note  body: audio/wav -> audio/x-caf (Opus, as an iPhone records voice notes)
  GET  /health                                      -> {"ok": true, ...}

Speech to text: faster-whisper (large-v3-turbo by default) on the GPU.
Text to speech: Phonon 31M (Gradium, Apache-2.0) with a British voice, on the
processor, so it needs no graphics card; John chose its voice Tilly for Everest
(24 Dec 2026). Kokoro-82M voices (names like bf_emma) are still spoken by Kokoro.
Listens on 127.0.0.1 only; GSAM's server is the only caller.

Settings (environment):
  GSAM_VOICE_HOST / GSAM_VOICE_PORT   default 127.0.0.1 / 8890
  GSAM_VOICE_STT_MODEL                default large-v3-turbo
  GSAM_VOICE_DEVICE                   cuda or cpu (default: cuda, falls back to cpu)
  GSAM_VOICE_TTS_VOICE                default Tilly (Phonon: Tilly, Imogen, Maeve, Hugh, Alfie...;
                                      Kokoro: bf_emma, bf_isabella, bm_george, bm_lewis)
  GSAM_VOICE_PHONON_THREADS           processor threads for Phonon, default 4 (faster than all cores)
  GSAM_VOICE_TTS_SPEED                default 1.08 (calls)
  GSAM_VOICE_NOTE_SPEED               default 0.98 (voice notes, listened to later)
  GSAM_VOICE_SERVICE_TOKEN            when set, every request must send "Authorization: Bearer <token>"
                                      (set the same value as GSAM_VOICE_SPEECH_TOKEN on the GSAM server).
                                      Required whenever the service listens beyond 127.0.0.1.
"""

from __future__ import annotations

import hmac
import io
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import numpy as np
import soundfile as sf

HOST = os.environ.get("GSAM_VOICE_HOST", "127.0.0.1")
PORT = int(os.environ.get("GSAM_VOICE_PORT", "8890"))
STT_MODEL = os.environ.get("GSAM_VOICE_STT_MODEL", "large-v3-turbo")
DEVICE = os.environ.get("GSAM_VOICE_DEVICE", "cuda")
VOICE = os.environ.get("GSAM_VOICE_TTS_VOICE", "Tilly")
PHONON_THREADS = int(os.environ.get("GSAM_VOICE_PHONON_THREADS", "4"))
# Phonon speaks a voice note a touch slower; negative values speak faster.
PHONON_NOTE_DELTA = float(os.environ.get("GSAM_VOICE_PHONON_NOTE_DELTA", "0.05"))
PHONON_CALL_DELTA = float(os.environ.get("GSAM_VOICE_PHONON_CALL_DELTA", "0"))
SPEED = float(os.environ.get("GSAM_VOICE_TTS_SPEED", "1.08"))
NOTE_SPEED = float(os.environ.get("GSAM_VOICE_NOTE_SPEED", "0.98"))
# Voice notes in Opus: 64 kb/s keeps the voice clear (32 kb/s made it dull).
NOTE_BITRATE = 64000
SAMPLE_RATE = 24000
# Silence between the phrases Kokoro speaks one by one, in a voice note.
NOTE_PAUSE = np.zeros(int(SAMPLE_RATE * 0.18), dtype=np.float32)
MAX_BODY = 8 * 1024 * 1024
TOKEN = os.environ.get("GSAM_VOICE_SERVICE_TOKEN", "").strip()
# Whisper reads at most about 220 tokens of prompt; keep well inside it.
MAX_PROMPT_CHARS = 700
# Words heard with less confidence than this are reported as unsure.
UNSURE_BELOW = float(os.environ.get("GSAM_VOICE_UNSURE_BELOW", "0.5"))

if HOST not in ("127.0.0.1", "localhost", "::1") and not TOKEN:
    sys.exit("[voice] refusing to listen beyond this machine without GSAM_VOICE_SERVICE_TOKEN")


def log(message: str) -> None:
    print(f"[voice] {message}", file=sys.stderr, flush=True)


def load_stt():
    from faster_whisper import WhisperModel

    if DEVICE == "cuda":
        try:
            return WhisperModel(STT_MODEL, device="cuda", compute_type="float16"), "cuda"
        except Exception as error:  # noqa: BLE001
            log(f"GPU speech-to-text failed ({error}); using CPU")
    return WhisperModel(STT_MODEL, device="cpu", compute_type="int8"), "cpu"


def is_kokoro_voice(voice: str) -> bool:
    """Kokoro voices are named like bf_emma (accent, sex, name); anything else is Phonon's."""
    return re.fullmatch(r"[a-z]{2}_[a-z]+", voice) is not None


def load_phonon():
    try:
        import ptts

        ptts.set_num_threads(PHONON_THREADS)
        return ptts.TTS(lang="en")  # downloads Phonon 31M (Apache-2.0) once
    except Exception as error:  # noqa: BLE001
        log(f"Phonon text-to-speech unavailable ({error}); Kokoro speaks every voice")
        return None


def load_kokoro():
    from kokoro import KPipeline

    device = "cuda" if DEVICE == "cuda" else "cpu"
    try:
        return KPipeline(lang_code="b", device=device), device  # "b" = British English
    except Exception as error:  # noqa: BLE001
        log(f"GPU text-to-speech failed ({error}); using CPU")
        return KPipeline(lang_code="b", device="cpu"), "cpu"


stt_model, stt_device = load_stt()
phonon = load_phonon()
# Kokoro loads on first use when Phonon is there, so a Phonon-only install
# never pays for it.
_kokoro: tuple | None = None
stt_lock = threading.Lock()
tts_lock = threading.Lock()
kokoro_lock = threading.Lock()


def kokoro():
    global _kokoro
    with kokoro_lock:
        if _kokoro is None:
            _kokoro = load_kokoro()
        return _kokoro


def engine_for(voice: str) -> str:
    return "phonon" if phonon is not None and not is_kokoro_voice(voice) else "kokoro"


def transcribe(audio: bytes, prompt: str = "") -> tuple[str, list[str]]:
    with stt_lock:
        segments, _info = stt_model.transcribe(
            io.BytesIO(audio),
            language="en",
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False,
            initial_prompt=prompt[:MAX_PROMPT_CHARS] or None,
            word_timestamps=True,
        )
        texts: list[str] = []
        unsure: list[str] = []
        for segment in segments:
            texts.append(segment.text.strip())
            for word in segment.words or []:
                clean = word.word.strip().strip(".,!?;:\"'()")
                if len(clean) > 1 and word.probability < UNSURE_BELOW and clean not in unsure:
                    unsure.append(clean)
        return " ".join(texts).strip(), unsure


def synthesize(text: str, voice: str, style: str = "call") -> bytes:
    note = style == "note"
    if engine_for(voice) == "phonon":
        with tts_lock:
            # ptts 0.10 takes conditions on the model, not per call.
            phonon.set_conditions({"duration_delta": PHONON_NOTE_DELTA if note else PHONON_CALL_DELTA})
            try:
                audio = np.asarray(phonon.synth(text, voice=voice), dtype=np.float32)
            except Exception as error:  # noqa: BLE001
                if voice == VOICE:
                    raise
                # A voice Phonon does not know (a typo in Settings): speak in the default one.
                log(f"Phonon voice {voice!r} failed ({error}); using {VOICE}")
                audio = np.asarray(phonon.synth(text, voice=VOICE), dtype=np.float32)
        rate = phonon.sample_rate
    else:
        if not is_kokoro_voice(voice):
            voice = "bf_emma"  # Phonon is not installed: Kokoro's British voice instead
        pipeline, _device = kokoro()
        with tts_lock:
            chunks = [np.asarray(result.audio, dtype=np.float32) for result in pipeline(text, voice=voice, speed=NOTE_SPEED if note else SPEED) if result.audio is not None]
        if note and len(chunks) > 1:
            chunks = [part for chunk in chunks for part in (chunk, NOTE_PAUSE)][:-1]
        audio = np.concatenate(chunks) if chunks else np.zeros(1, dtype=np.float32)
        rate = SAMPLE_RATE
    buffer = io.BytesIO()
    sf.write(buffer, audio if audio.size else np.zeros(1, dtype=np.float32), rate, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


def voice_note(wav: bytes) -> bytes:
    """WAV to Opus in CAF, the format Messages records voice notes in (PyAV ships FFmpeg with libopus)."""
    import av  # faster-whisper already depends on PyAV

    source = av.open(io.BytesIO(wav))
    buffer = io.BytesIO()
    out = av.open(buffer, mode="w", format="caf")
    stream = out.add_stream("libopus", rate=48000, layout="mono")
    stream.bit_rate = NOTE_BITRATE
    resampler = av.AudioResampler(format="s16", layout="mono", rate=48000)
    fifo = av.AudioFifo()

    def drain(final: bool = False) -> None:
        size = stream.codec_context.frame_size or 960
        while fifo.samples >= size or (final and fifo.samples > 0):
            frame = fifo.read(size) if fifo.samples >= size else fifo.read()
            for packet in stream.encode(frame):
                out.mux(packet)

    for frame in source.decode(audio=0):
        for resampled in resampler.resample(frame):
            fifo.write(resampled)
        drain()
    for resampled in resampler.resample(None):
        fifo.write(resampled)
    drain(final=True)
    for packet in stream.encode(None):
        out.mux(packet)
    out.close()
    source.close()
    return buffer.getvalue()


# Warm both models so the first call is as quick as the rest.
started = time.time()
try:
    transcribe(synthesize("Ready.", VOICE))
except Exception as error:  # noqa: BLE001
    # A broken Phonon install must not leave the machine with no voice at all.
    if engine_for(VOICE) != "phonon":
        raise
    log(f"Phonon failed its warm-up ({error}); Kokoro speaks every voice")
    phonon = None
    transcribe(synthesize("Ready.", VOICE))
tts_device = "cpu" if engine_for(VOICE) == "phonon" else kokoro()[1]
log(f"ready on {HOST}:{PORT} (speech-to-text {STT_MODEL} on {stt_device}, voice {VOICE} ({engine_for(VOICE)}) on {tts_device}, warm-up {time.time() - started:.1f}s)")


class Handler(BaseHTTPRequestHandler):
    server_version = "gsam-voice/1"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorised(self) -> bool:
        if not TOKEN:
            return True
        sent = self.headers.get("Authorization", "")
        if hmac.compare_digest(sent.encode(), f"Bearer {TOKEN}".encode()):
            return True
        self._json(401, {"error": "unauthorised"})
        return False

    def _body(self) -> bytes | None:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._json(400, {"error": "empty or too large"})
            return None
        return self.rfile.read(length)

    def do_GET(self) -> None:  # noqa: N802
        if not self._authorised():
            return
        if self.path == "/health":
            self._json(200, {"ok": True, "stt": STT_MODEL, "sttDevice": stt_device, "voice": VOICE if engine_for(VOICE) == "phonon" or is_kokoro_voice(VOICE) else "bf_emma", "ttsEngine": engine_for(VOICE), "ttsDevice": tts_device})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if not self._authorised():
            return
        body = self._body()
        if body is None:
            return
        try:
            url = urlsplit(self.path)
            if url.path == "/stt":
                started_at = time.time()
                prompt = (parse_qs(url.query).get("prompt") or [""])[0]
                text, unsure = transcribe(body, prompt)
                self._json(200, {"text": text, "unsure": unsure, "ms": round((time.time() - started_at) * 1000)})
            elif url.path == "/voice-note":
                audio = voice_note(body)
                self.send_response(200)
                self.send_header("Content-Type", "audio/x-caf")
                self.send_header("Content-Length", str(len(audio)))
                self.end_headers()
                self.wfile.write(audio)
            elif url.path == "/tts":
                payload = json.loads(body)
                text = str(payload.get("text", "")).strip()[:1000]
                if not text:
                    self._json(400, {"error": "text is required"})
                    return
                audio = synthesize(text, str(payload.get("voice") or VOICE), str(payload.get("style") or "call"))
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(audio)))
                self.end_headers()
                self.wfile.write(audio)
            else:
                self._json(404, {"error": "not found"})
        except Exception as error:  # noqa: BLE001
            log(f"{self.path} failed: {error}")
            self._json(500, {"error": str(error)[:300]})


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
