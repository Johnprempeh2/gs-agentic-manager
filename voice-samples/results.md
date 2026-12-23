# Everest voice samples — 23 Dec 2026

Made on Greatstone-Deck (RTX 5080 16 GB, WSL) in `~/GSAM/voice-lab` with its own venv. Live voice service, `live/`, `voice-service/` and settings were not touched or restarted. Nothing paid, no sign-ups, no API keys.

## Files

| Prefix | Model | Voice |
|---|---|---|
| `kokoro_*` | Kokoro-82M (Apache-2.0), same as live | bf_emma; speed 1.08 for C lines, 0.98 for B lines |
| `chatterbox-default_*` | Chatterbox Turbo 350M (MIT) | its built-in default voice |
| `chatterbox-clone_*` | Chatterbox Turbo 350M (MIT) | cloned from `ref_kokoro-emma` (15 s of Kokoro bf_emma, so Everest keeps its voice and we own it; no real person cloned) |
| `chatterbox-default-cpu_C2` | Chatterbox Turbo on CPU only | default voice (CPU speed test) |
| `ref_kokoro-emma.mp3` | the 15 s reference clip used for cloning | |

Chatterbox `C3` contains a `[chuckle]` tag; `*_C2-tags` and `*_B2-tags` are the tagged variants. Kokoro has no tags, so its C3 is plain.

## Timing (warm, after one warm-up run)

| Model | First sentence of C2 ("Mm, let me have a look... okay.") | Full B2 synth | B2 audio length | Real-time factor | Extra VRAM (nvidia-smi / torch peak) |
|---|---|---|---|---|---|
| Kokoro bf_emma (GPU) | 0.05 s | 0.19 s | 20.9 s | 0.01 | ~1.8 GB / 1.4 GB |
| Chatterbox Turbo default (GPU) | 0.68 s | 4.73 s | 25.4 s | ~0.18 | ~4.8 GB / 4.5 GB (both variants loaded in one process) |
| Chatterbox Turbo clone (GPU) | 0.50 s | 4.90 s | 25.9 s | ~0.18 | same process as above |
| Chatterbox Turbo default (CPU, 24 threads) | 4.2 s | — | — | 1.54 on C2 (19.1 s for 12.4 s audio) | n/a |

Notes:
- Neither model streams in our setup; calls speak sentence by sentence, so "first sentence" is the effective time to first audio. Chatterbox at ~0.5–0.7 s is fine for calls on this GPU; Kokoro is ~10x faster.
- Chatterbox on CPU is slower than real time (RTF ~1.5): not usable for live calls on a CPU-only machine, OK for pre-rendered briefs if you can wait ~1.5x the clip length.
- Live already holds ~7.7 GB on the GPU (voice service + other apps), so adding Chatterbox (~4.5 GB) still fits in 16 GB but leaves little headroom.
- Chatterbox speaks ~20% slower than Kokoro (B2: 25.9 s vs 20.9 s).
- Chatterbox output carries Resemble's inaudible "Perth" watermark (built into the open model).

## Automatic checks (Whisper transcription + pause count)

I can't listen, so I transcribed every clip with Whisper large-v3-turbo and counted pauses ≥ 0.25 s:

| Clip | Pauses (longest) | Problems found |
|---|---|---|
| kokoro_B1 | 8 (0.77 s) | reads fine but robotic structure ("Ben Acme", "1430 board prep") |
| chatterbox-default_B1 | 7 (0.97 s) | **garbled**: "GRE 9412 ODRE 9412", "Pipefine won", "10 call" |
| chatterbox-clone_B1 | 7 (1.23 s) | **garbled**: "in pounds in pounds", trailing "500 plus days" |
| kokoro_B2 | 8 (0.84 s) | clean |
| chatterbox-default_B2 | 12 (0.75 s) | small slips: "quit one", "That's it for me" |
| chatterbox-clone_B2 | 9 (0.93 s) | clean |
| chatterbox-default_B2-tags | 16 (1.35 s) | sigh came out as an audible "Huh."; "Bennett Acme" slip |
| chatterbox-clone_B2-tags | 12 (1.14 s) | clean; "One thing stuck" |
| kokoro_C2 | 5 (0.70 s) | drops the "Mm"; ends flat (Whisper heard no question) |
| chatterbox-default_C2 | 6 (0.73 s) | clean, "Mmm" kept, question kept |
| chatterbox-clone_C2 | 3 (0.42 s) | clean |
| chatterbox-clone_C2-tags | 7 (0.63 s) | clean |
| C1, C3 (all) | 2–5 | clean ("Nordwind" once in default C1) |

Takeaways: Chatterbox pauses more and longer (closer to human rhythm) and keeps fillers like "Mm" and question intonation, which Kokoro drops. Chatterbox **breaks on symbol-heavy text** (B1: £, 10:00, GRE-9412, 10+), so the brief must be rewritten for speech before any model reads it — the rewrite (B2) is the bigger win on its own, even with Kokoro. Default voice made more slips than the cloned one.

## Exact texts

- B1: Good morning John. Overnight: 3 replies are waiting in your Drafts: Ben (Acme), Sarah (Northwind), and the Halden renewal. GRE-9412 is blocked on the pricing sign-off. Today: 10:00 call with Acme, 14:30 board prep. Pipeline: £48,500 in proposals, 2 deals went quiet for 10+ days.
- B2: Morning, John. Right, quick one from overnight. There are three replies sitting in your drafts... Ben at Acme, Sarah at Northwind, and the Halden renewal. One thing's stuck, though. The pricing work is waiting on your sign-off. Today you've got Acme at ten, then board prep at half two. Oh, and two deals have gone a bit quiet, over a week now, so might be worth a nudge. That's it from me. Have a good one.
- B2-tags: B2 with `[sigh]` before "One thing's stuck".
- C1: I checked the pipeline. Northwind's proposal was sent on 12 December and has not been opened. I recommend sending a follow-up today. Would you like me to draft it?
- C2: Mm, let me have a look... okay. So the Northwind proposal went out on the twelfth, and, honestly, they haven't even opened it yet. I'd send a quick nudge today. Want me to draft it?
- C2-tags: C2 with "and, honestly," → "and [chuckle] honestly,".
- C3 (Chatterbox): Oh, brilliant! [chuckle] That's the one we've been waiting on. Right, I'll get it moving.
- C3 (Kokoro): same without the tag.
- Reference clip (Kokoro bf_emma, speed 0.98, 15.1 s): Hello, this is Everest. I keep an eye on the pipeline, your inbox and the calendar, and I'll let you know when something needs your attention. Most days it's quiet, but when a deal goes cold or a reply is waiting, I'll flag it early so nothing slips.

Chatterbox Turbo's supported tags (from its tokenizer): [laugh] [chuckle] [sigh] [gasp] [cough] [clear throat] [sniff] [groan] [shush] [whispering] [happy] [angry] [sarcastic] [surprised] [fear] [crying] [dramatic] [narration] [advertisement].

## Third model: skipped

- Orpheus 3B (canopylabs, Apache-2.0): gated on Hugging Face, needs an account and accepting terms, so skipped (no sign-ups).
- Kyutai TTS 1.6B (CC-BY-4.0): no paralinguistic tags, can't clone our Kokoro reference (needs pre-computed voice embeddings), and its stock voices are real people (VCTK, donations; Expresso is non-commercial) with no accent labels. Not worth it for this test.

## Setup problems

- chatterbox-tts 0.1.7 pins torch 2.6, which doesn't support the RTX 5080. Installed it with `--no-deps` on torch 2.11 cu128 (same as live); worked fine.
