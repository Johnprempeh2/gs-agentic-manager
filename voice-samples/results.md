# Everest voice samples, round 3 — 24 Dec 2026: script vs voice

Made on Greatstone-Deck (RTX 5080 16 GB, WSL) in `~/GSAM/voice-lab`. Nothing live was changed or restarted. Nothing paid, no sign-ups, no gated downloads, no real person's voice cloned. Each test model ran alone, behind a guard: it refused to load unless at least 9.5 GB was free, and it was hard-capped at 9 GB of VRAM so the live voice service could never be squeezed again as it was by Dia2 in round 2. The live service stayed healthy throughout.

## Part A — script only (voice fixed)

Two fixed voices:
- `kokoro`: bf_emma with live settings (0.98 for briefs, 1.08 for calls), tags stripped.
- `turbo-lively`: the round 2 winner, Chatterbox Turbo cloned from `ref_lively`.

S3–S5 for turbo-lively are the round 2 clips, copied because the text and settings are identical. Everything else was rendered fresh.

**Ladders:** `A_ladder_kokoro.mp3` and `A_ladder_turbo-lively.mp3`. Each plays "Version one" → S1 brief, "Version two" → S2 brief, "Version three" → S5 brief. Every label is spoken in the same voice, with a 1 s gap after the label and 2 s after each brief. About 80 s each.

Pitch SD (semitones; higher = more melodic) / pauses ≥ 0.25 s:

| Script | Kokoro brief | Kokoro call | Turbo-lively brief | Turbo-lively call | Transcript problems |
|---|---|---|---|---|---|
| S1 written (today) | 2.99 / 8 | 2.06 / 5 | 6.78 / 7 | 6.29 / 3 | Kokoro reads "10.00 call… 1430 board prep… £48,500". **Turbo garbles it:** "GRE99412", "10-I call", "Bore Prep", invented "500 pounds plus days". |
| S2 plain spoken | 3.67 / 8 | 4.44 / 5 | 5.41 / 6 | 6.43 / 6 | Kokoro drops "Mm" and the question at the end. Turbo is clean apart from "Holden". |
| S3 warm (P1) | 2.27 / 10 | 4.04 / 6 | 6.91 / 11 | 7.02 / 5 | clean |
| S4 dry (P2) | 3.02 / 9 | 1.87 / 5 | 6.57 / 11 | 10.12 / 5 | Kokoro: "Morning John, so?", "bored prep". |
| S5 calm (P3) | 2.24 / 9 | 4.62 / 6 | 6.19 / 11 | 5.72 / 4 | Turbo: "hold in renewal", "half too", "I nudge". |

What the numbers say:
- Within one voice, changing the script barely moves the pitch variation. Kokoro stays around 2–4.6 whatever it reads, and Turbo stays around 5.4–7. The script changes *what* is said and its rhythm: no symbols, no "GRE-9412", contractions, a point of view.
- Changing the voice roughly doubles to triples the pitch variation on the same script.
- The written S1 script is actively harmful with an expressive model: Turbo hallucinates on symbols.

## Part B — voice only (script fixed)

Fixed lines: P3 calm brief, P3 calm call, P2 dry call. For models without a sigh tag the tags were stripped; CosyVoice got `[breath]` for `[sigh]` and Qwen3 got "(sighs)".

| Setup | Licence | Voice | First sentence ("One sec... okay.") | Streaming first chunk | Brief RTF | Peak VRAM (torch / nvidia-smi) | CPU? |
|---|---|---|---|---|---|---|---|
| `kokoro` (A_s5/A_s4 clips) | Apache-2.0 | bf_emma | 0.05 s | n/a | 0.01 | 1.4 GB | yes, fast |
| `turbo-lively` (A_s5/A_s4 clips) | MIT, **retired** (see below) | clone of ref_lively | 0.44 s | no | 0.18 | 5.6 GB (incl. 2 voices) | yes but RTF ~1.5 (round 1) |
| `cosyvoice3-clone` | Apache-2.0 | Fun-CosyVoice3-0.5B-2512, clone of ref_lively + instruction | 1.44 s | yes, ~1.7 s | **0.43** | **3.6 / 3.9 GB** | likely too slow for calls (not tested) |
| `voxcpm2-design` | Apache-2.0 | VoxCPM2, voice designed from a text description | 1.40 s | **yes, 0.09 s** | 0.70 | 6.1 / 7.4 GB | no, too slow (2B diffusion) |
| `qwen3-1.7b-design` | Apache-2.0 | Qwen3-TTS-12Hz-1.7B-VoiceDesign, designed voice | 3.17 s | not in the Python package | **1.10 (slower than real time)** | 4.7 / 5.7 GB | no |

Settings:
- Qwen3: instruct "A warm, confident British woman in her thirties, a chief of staff speaking to her boss. Relaxed and conversational, with a little dry humour and natural pauses. Southern English accent.", seed 5 per line, sdpa attention. flash-attn isn't installed, which partly explains the speed.
- VoxCPM2: the same description in parentheses before the text, cfg 2.0, 10 timesteps, `optimize=False` (torch.compile can't build here without Python headers). No fixed seed, so the voice may differ a little between clips.
- CosyVoice3: `inference_instruct2` with "Speak like a warm, relaxed British chief of staff, conversational, with natural pauses" and ref_lively as the speaker.

Pitch SD / pauses and transcript check (Whisper large-v3-turbo):

| Setup | P3 brief | P3 call | P2 call | Transcript problems |
|---|---|---|---|---|
| kokoro | 2.24 / 9 | 4.62 / 6 | 1.87 / 5 | run-on sentences, questions read flat |
| turbo-lively | 6.19 / 11 | 5.72 / 4 | 10.12 / 5 | "hold in renewal", "half too", "I nudge" |
| cosyvoice3-clone | 4.16 / 8 | 6.13 / 6 | 5.25 / 9 | **none** (word-perfect, incl. "Halden", "I'd nudge") |
| qwen3-1.7b-design | 5.45 / 13 | 4.72 / 5 | 3.89 / 9 | **none** (word-perfect); longest natural pauses (up to 1.15 s); slow pace (33 s brief) |
| voxcpm2-design | 4.46 / 7 | 3.37 / 6 | 4.00 / 1 | "Holden"; P2 call runs together ("let me look right") |

## Chatterbox status

The resemble-ai/chatterbox README now says: *"As of August 2026, Chatterbox is retired research and is no longer maintained."* The code stays public under MIT with no support or updates; the last PyPI release is 0.1.7 (March 2026). We could still use it legally, but we'd be building on an abandoned dependency that already needs workarounds on the RTX 5080 (it pins torch 2.6). Every clip also carries Resemble's Perth watermark.

## Skipped

- Orpheus 3B and GPT-SoVITS were optional. I skipped them for time: about 2 hours were spent on the three main models, with CosyVoice's dependencies taking the longest. Orpheus's voices are American anyway.
- I didn't time Part B models on CPU. The numbers above are judged from their GPU speeds: all three are 0.5–2B models that already run at 0.4–1.1× real time on a 5080.

## Setup problems

- CosyVoice: its requirements pin torch 2.3, which doesn't support this GPU. I ran it on torch 2.11 with hand-picked dependencies. `pyworld` (used only for training) is stubbed, and audio loading uses soundfile because torchaudio 2.11 needs torchcodec.
- VoxCPM2: torch.compile fails without Python headers, so it runs with `optimize=False`. Expect it to be faster once compiled.

## Exact texts

- S1 brief: Good morning John. Overnight: 3 replies are waiting in your Drafts: Ben (Acme), Sarah (Northwind), and the Halden renewal. GRE-9412 is blocked on the pricing sign-off. Today: 10:00 call with Acme, 14:30 board prep. Pipeline: £48,500 in proposals, 2 deals went quiet for 10+ days.
- S1 call: I checked the pipeline. Northwind's proposal was sent on 12 December and has not been opened. I recommend sending a follow-up today. Would you like me to draft it?
- S2 brief: Morning, John. Right, quick one from overnight. There are three replies sitting in your drafts... Ben at Acme, Sarah at Northwind, and the Halden renewal. One thing's stuck, though. The pricing work is waiting on your sign-off. Today you've got Acme at ten, then board prep at half two. Oh, and two deals have gone a bit quiet, over a week now, so might be worth a nudge. That's it from me. Have a good one.
- S2 call: Mm, let me have a look... okay. So the Northwind proposal went out on the twelfth, and, honestly, they haven't even opened it yet. I'd send a quick nudge today. Want me to draft it?
- S3 brief (P1 warm): Morning, John! Right, you're in good shape today. Three replies are sitting in your drafts, ready to go... Ben at Acme, Sarah at Northwind, and the Halden renewal. Just one thing needs you: the pricing sign-off. Give it five minutes and the team can crack on. Then it's Acme at ten, and board prep at half two. Oh, and two deals have gone a bit quiet on us, so I'd give them a nudge. [chuckle] Nothing a friendly email won't fix. Have a great one!
- S3 call: Ooh, let me have a look... okay! So the Northwind proposal went out on the twelfth, and they haven't opened it yet. Totally normal before Christmas, honestly. I'd send a quick, friendly nudge today. Want me to draft it?
- S4 brief (P2 dry): Morning, John. So... overnight I wrote three replies for you. Ben at Acme, Sarah at Northwind, and the Halden renewal. They're in your drafts, looking very professional, if I say so myself. [chuckle] The pricing work is still waiting on your sign-off. It's been patient. It won't stay patient. Acme at ten, board prep at half two. And two deals have gone suspiciously quiet for over a week... I'd poke them before they forget who we are. That's me. Coffee first, then pricing.
- S4 call: Hang on, let me look... right. Northwind's proposal went out on the twelfth, and they haven't so much as opened it. [sigh] Classic. I'd give them a gentle nudge today, nothing needy. Shall I draft it?
- S5 brief (P3 calm): Morning, John. If you only do one thing today, sign off the pricing. It's what's holding everyone else up. Beyond that, you're in decent shape. Three replies are drafted and waiting... Ben at Acme, Sarah at Northwind, and the Halden renewal. You've got Acme at ten, so I'd send Ben's before then. Board prep's at half two. And two deals have gone quiet for over a week. My honest read? One of them is cooling off. I'll draft nudges for both, and you decide.
- S5 call: One sec... okay. It went out on the twelfth and hasn't been opened. That's eleven days, which tells me it's sitting in an inbox, not being weighed up. I'd nudge today, short and specific. Want me to write it?

Kokoro and Chatterbox original never get tags. Ladder labels: "Version one." / "Version two." / "Version three."
