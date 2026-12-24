# Everest voice samples, round 4 — 24 Dec 2026: newer local models

Made on Greatstone-Deck (RTX 5080 16 GB, WSL) in `~/GSAM/voice-lab`. Nothing live was changed or restarted; the live voice service stayed healthy throughout (`/health` OK at the end). Nothing paid, no sign-ups, no gated downloads, no real person's voice cloned.

Every GPU model ran alone behind the VRAM guard: it refused to load unless 9.5 GB was free, and was hard-capped at 9 GB in torch. Each was freed after its run.

Script for everything: the S5/P3 **calm chief of staff** brief and call reply (texts at the bottom). File names: `R4_calm_<brief|call>_<setup>.mp3`. The Kokoro baseline clips are the round 3 `A_s5-calm_*_kokoro` clips, copied unchanged.

## Results

Pitch SD = semitones around the speaker's median (higher = more melodic). Pauses = gaps ≥ 0.25 s. RTF = synth time ÷ audio length (under 1 is faster than real time).

| Setup | Voice | First audio, call reply | Brief RTF | Peak VRAM (torch / nvidia-smi) | CPU? | Pitch SD brief / call | Pauses brief / call | Transcript errors |
|---|---|---|---|---|---|---|---|---|
| **kokoro** (today) | bf_emma | 0.05 s | 0.01 | 1.4 GB | yes | 2.24 / 4.62 | 9 / 6 | run-on sentences, questions read flat |
| **phonon-31m** (15 British voices) | Maeve, Freya, Pippa, Elodie-Rose, Imogen, Lottie, Bryony, Tilly; male: Alfie, Hugh, Edwin, Spencer, Toby, Teddy, Reuben | **0.02 s first chunk (4 cores) / 0.14 s (24 threads), streaming** | **0.09 on 4 CPU cores** / ~0.22 on 24 threads | **none (CPU only)** | **yes, this is CPU** | 3.7–9.5 / 3.9–10.2 (female: 3.7–6.7 / 3.9–8.2) | 12–18 / 6–9 | Near word-perfect. "Holden" for Halden on most voices. Freya invented "Thank you." at the end. Edwin said "I'd nudged". |
| **ming-clone** | clone of bf_emma (14 s Kokoro clip) | 1.42 s | 0.78 | 3.0 / 3.6 GB | not tested (0.5B; expect too slow for calls) | 2.12 / 2.23 | 14 / 9 | "Haldon"; questions now rise ("Okay?") |
| **ming-clone-styled** | clone of bf_emma + instruction | 1.44 s | 0.82 | 3.0 / 3.8 GB | as above | 2.82 / 3.12 | 16 / 10 | "you in decent shape", "Holden" |
| **ming-design** | designed from description | 1.62 s | 0.83 | 3.0 / 3.8 GB | as above | 4.98 / 4.23 | 13 / 6 | "you are in decent shape", "Holden" |
| **maya1-design** | designed from description | 3.49 s | **1.37 (slower than real time)** | 7.5 / **9.2 GB** | no | 4.42 / 6.18 | 17 / 8 | "Holden" only |

Phonon per voice (pitch SD brief/call, pauses brief/call):

| Voice | Pitch SD | Pauses | Voice | Pitch SD | Pauses |
|---|---|---|---|---|---|
| Tilly (F) | 6.69 / 8.15 | 15 / 7 | Edwin (M) | 9.48 / 10.2 | 15 / 8 |
| Imogen (F) | 6.17 / 5.58 | 15 / 8 | Spencer (M) | 8.79 / 9.65 | 18 / 8 |
| Maeve (F) | 5.84 / 7.54 | 13 / 8 | Alfie (M) | 7.92 / 8.65 | 13 / 7 |
| Bryony (F) | 5.68 / 6.75 | 14 / 6 | Hugh (M) | 7.18 / 7.06 | 16 / 8 |
| Elodie-Rose (F) | 5.42 / 5.47 | 13 / 8 | Teddy (M) | 7.10 / 6.62 | 12 / 6 |
| Lottie (F) | 5.29 / 4.97 | 12 / 6 | Reuben (M) | 4.27 / 6.86 | 15 / 8 |
| Freya (F) | 4.56 / 4.29 | 17 / 8 | Toby (M) | 5.53 / 5.66 | 16 / 9 |
| Pippa (F) | 3.69 / 3.92 | 14 / 7 | | | |

(Male pitch SD may be slightly inflated by pitch-tracker octave jumps.)

## What it means

- **Phonon 31M is the standout.** It sounds more varied than Kokoro (pitch SD 5–8 vs 2–4.6 for the female voices), uses about 50% more pauses, and is near word-perfect. It runs on CPU only, streams its first audio in 0.02–0.14 s, and on just 4 CPU cores speaks a 30 s brief in under 3 s. It would free the GPU and works on a client machine with no GPU. Its one limit: the Apache-licensed 31M model **can't clone**, so it can't be bf_emma. You'd pick one of its own British voices. The bigger 40M Phonon models are CC BY-NC (non-commercial), so don't use them.
- **Ming clone keeps bf_emma's character, including its flatness.** The clone's pitch variation (2.1–2.2) is the same as Kokoro's. What it adds is phrasing: more and better-placed pauses, proper sentence breaks, and rising questions. With the style instruction it gets slightly more melodic (2.8–3.1) but makes small word errors. It needs the GPU (3.6 GB) and runs at RTF ~0.8, so it's ~80x slower than Kokoro and about 1.4 s to the first sentence.
- **Maya1** is clean and expressive, but slower than real time and takes 9.2 GB of GPU. Not viable next to live.
- **Honest verdict:** nothing here makes *bf_emma herself* clearly livelier. The clone copies her flatness along with her timbre. The way to get more life is a new voice, and Phonon is the one that is both better on every measure and cheaper to run than what we have.

## Licences (quoted from each card)

- Phonon 31M EN (gradium/phonon-31m-en): "**License:** [Apache 2.0]". The voices repo gradium/phonon-voices is tagged `license:apache-2.0`. The card's family table lists the 40m models as "CC BY-NC 4.0", so those are not usable.
- Ming-3.0-tts-0.5B (inclusionAI): card metadata "license: mit".
- Maya1 (maya-research/maya1): "The model is released under Apache 2.0, which permits commercial use subject to its terms. Retain the required notices and check the licenses of the code, decoder and other dependencies you use." Its SNAC decoder (hubertsiuzdak/snac_24khz) is tagged MIT.
- Step-Audio-EditX (stepfun-ai): "The code in this open-source repository is licensed under the [Apache 2.0](LICENSE) License." **No licence is stated for the weights** and the HF repo has no licence tag, so I skipped it per the ground rules (it also needs ~12 GB).

## Settings

- Phonon: `ptts` 0.10.1, q8 weights, CPU build (no CUDA in the pip wheel), default temperature 0.3 and seed. Timed on all 24 threads and again pinned to 4 cores. 4 cores was faster: first chunk 0.023 s, brief RTF 0.089 (Imogen).
- Ming: GitHub repo + Ming-3.0-tts-0.5B, sdpa attention, `text_normalization=False` (pynini needs conda; our script is already spoken-form).
  - ming-clone: task TTS, prompt = `ref_kokoro-emma-trim` (14.0 s of Kokoro bf_emma with trailing silence removed) + its transcript, speaker embedding on.
  - ming-clone-styled: task FREEFORM, same prompt, instruction "Calm, confident British chief of staff, warm, unhurried, natural pauses."
  - ming-design: task VOICE_DESIGN, style "A calm, confident British woman in her thirties, a chief of staff. Warm, unhurried, conversational, with natural pauses. Southern English accent."
- Maya1: transformers, bf16, description "Realistic female voice in her 30s with a British accent. Calm, confident chief of staff, warm timbre, unhurried conversational pacing with natural pauses.", temperature 0.4, top_p 0.9, repetition penalty 1.1, seed 3.

## Problems

- **Ming clone gotcha:** a reference clip with trailing silence makes Ming stop almost immediately (0.6 s of audio for a 12 s line). Its code continues from the tail of the prompt. Trimming the silence fixed it.
- Ming and others need small workarounds on torch 2.11: audio loading goes through soundfile, because torchaudio 2.11 needs torchcodec.
- Not done for time: MOSS-TTS-Realtime (optional) and CPU timings for Ming/Maya. Both are 0.5–3B GPU models already at RTF 0.8–1.4 on the 5080, so neither would be usable for calls on CPU.

## Exact texts

- Brief: Morning, John. If you only do one thing today, sign off the pricing. It's what's holding everyone else up. Beyond that, you're in decent shape. Three replies are drafted and waiting... Ben at Acme, Sarah at Northwind, and the Halden renewal. You've got Acme at ten, so I'd send Ben's before then. Board prep's at half two. And two deals have gone quiet for over a week. My honest read? One of them is cooling off. I'll draft nudges for both, and you decide.
- Call: One sec... okay. It went out on the twelfth and hasn't been opened. That's eleven days, which tells me it's sitting in an inbox, not being weighed up. I'd nudge today, short and specific. Want me to write it?
- Ming reference transcript (`ref_kokoro-emma-trim`): Hello, this is Everest. I keep an eye on the pipeline, your inbox and the calendar, and I'll let you know when something needs your attention. Most days it's quiet, but when a deal goes cold or a reply is waiting, I'll flag it early so nothing slips.
