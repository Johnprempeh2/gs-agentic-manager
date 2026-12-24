# Everest voice samples, round 2 — 24 Dec 2026

Made on Greatstone-Deck (RTX 5080 16 GB, WSL) in `~/GSAM/voice-lab`. Nothing live was changed or restarted. Nothing paid, no sign-ups, no API keys, no real person's voice cloned. Round 1's findings are in branch `voice-samples-2026-12-23`.

File names: `<personality>_<brief|call|reaction>_<setup>.mp3`. Personalities: `p1-warm`, `p2-dry`, `p3-calm`.

## Setups

| Setup | Model (licence) | Voice | Settings |
|---|---|---|---|
| `kokoro` | Kokoro-82M (Apache-2.0), same as live | bf_emma | speed 0.98; P2 only, tags stripped (baseline) |
| `chatterbox-exag06` | Chatterbox original 500M (MIT) | built-in voice | exaggeration 0.6, cfg_weight 0.3, no tags (not supported) |
| `chatterbox-exag09` | Chatterbox original 500M (MIT) | built-in voice | exaggeration 0.9, cfg_weight 0.3, no tags |
| `turbo-lively` | Chatterbox Turbo 350M (MIT) | cloned from `ref_lively` (8.9 s, made by Chatterbox original's built-in voice at exaggeration 0.9) | tags kept |
| `turbo-george` | Chatterbox Turbo 350M (MIT) | cloned from `ref_george` (16.2 s, Kokoro bm_george, male British) | tags kept |
| `dia2-2b` (partial) | Dia2-2B (Apache-2.0, ungated) | prefix-conditioned on `ref_lively` | cfg 2.0, temp 0.8; tags mapped to (chuckles)/(laughs)/(sighs). Stopped after 2 clips, see below |

`ref_lively` came out at 8.9 s instead of 12–15 s, because exaggeration 0.9 speaks fast. Turbo only uses about 10 s of the reference, so this matters little.

## Timing and VRAM (warm)

| Setup | First sentence ("Ooh, let me have a look... okay!") | Real-time factor (briefs) | Extra VRAM, torch peak (nvidia-smi delta) |
|---|---|---|---|
| kokoro | 0.05 s | 0.01 | ~1.4 GB (round 1) |
| chatterbox-exag06 | 1.09 s | ~0.36 | 4.4 GB (4.7 GB), both exaggerations in one process |
| chatterbox-exag09 | 0.86 s | ~0.35 | same |
| turbo-lively | 0.44 s | ~0.18 | 5.6 GB (6.0 GB), both clones in one process |
| turbo-george | 0.56 s | ~0.20 | same |
| dia2-2b | not measured | about 6 (≈90 s for a 14.6 s clip) | filled the GPU to 16 GB |

## Expressiveness proxy: pitch SD (semitones around the speaker's median) / pauses ≥ 0.25 s

Higher pitch SD means more melodic variation. Kokoro is the flat baseline.

| Line | kokoro | chatterbox-exag06 | chatterbox-exag09 | turbo-lively | turbo-george |
|---|---|---|---|---|---|
| p1-warm_brief | — | 5.52 / 4 | 6.13 / 0 | 6.91 / 11 | 9.25 / 15 |
| p1-warm_call | — | 6.32 / 1 | 5.55 / 0 | 7.02 / 5 | 8.83 / 7 |
| p1-warm_reaction | — | 3.5 / 0 | 2.06 / 0 | 5.15 / 2 | 6.62 / 2 |
| p2-dry_brief | 3.02 / 9 | 5.3 / 3 | 5.32 / 1 | 6.57 / 11 | 9.11 / 16 (take 1) |
| p2-dry_call | 2.07 / 6 | 6.64 / 0 | 5.17 / 0 | 10.12 / 5 | 10.67 / 7 |
| p2-dry_reaction | 1.79 / 2 | 4.91 / 0 | 5.19 / 0 | 5.79 / 1 | 4.9 / 1 |
| p3-calm_brief | — | 5.14 / 2 | 4.79 / 1 | 6.19 / 11 | 9.7 / 14 |
| p3-calm_call | — | 5.18 / 0 | 3.78 / 1 | 5.72 / 4 | 10.04 / 5 |
| p3-calm_reaction | — | 6.68 / 1 | 4.23 / 1 | 6.34 / 1 | 6.29 / 2 |
| **mean** | **2.29 / 5.7** | **5.47 / 1.2** | **4.69 / 0.4** | **6.65 / 5.7** | **8.38 / 7.7** |

(The male voice's pitch SD may be slightly inflated by pitch-tracker octave jumps.)

## Transcript check (Whisper large-v3-turbo)

- **turbo-lively: cleanest overall.** All facts read correctly. The [laugh] came out as an audible "Haha". Minor: "Holden"/"hold in" for Halden, "half too" once, "I nudge" for "I'd nudge" once.
- **chatterbox-exag06/09: clean words, but almost no pauses** (0–4 per clip). With cfg 0.3 and high exaggeration they run sentences together, so the delivery is lively but breathless. exag09 also showed *less* pitch variation than exag06, so higher exaggeration isn't more expressive here.
- **turbo-george: most melodic, least reliable.** Take 1 of `p2-dry_brief` looped "It won't stay patient" three times and then made up an ending ("I've got a couple of days"); it's kept as `p2-dry_brief_turbo-george-take1` for honesty. Take 2 (`p2-dry_brief_turbo-george`) says "free replies" and cuts off at "That's me, Coch…". `p1-warm_brief` dropped "Have a great one" and said "friend in the email"; `p3-calm_brief` said "honest treat" and "we decide". Long text (~34 s) seems to push Turbo past its limit with this slow-paced voice. Splitting briefs into sentences would likely fix this (calls already go sentence by sentence).
- **kokoro (P2):** "Bennet Acme", "Morning, John, so?". Flat pitch (SD ~2).
- **dia2-2b (2 clips):** transcripts clean and natural phrasing, but about 6x slower than real time. It filled the GPU to 16 GB, which pushed the live voice service's memory out to system RAM. I stopped it after 2 clips. Live stayed up (same process, `/health` OK, a test `/tts` returned 200 and its memory came back). Not viable alongside live on this card.

## Skipped

- Orpheus 3B: an ungated Apache-2.0 mirror exists (`unsloth/orpheus-3b-0.1-ft`), but its voices are American, and a 3B model would face the same GPU-sharing problem as Dia2. Skipped for time and safety.

## Exact texts

Original Chatterbox and Kokoro used these texts with the [tags] removed. Dia2 used (chuckles)/(laughs)/(sighs).

P1 WARM AND UPBEAT
- brief: Morning, John! Right, you're in good shape today. Three replies are sitting in your drafts, ready to go... Ben at Acme, Sarah at Northwind, and the Halden renewal. Just one thing needs you: the pricing sign-off. Give it five minutes and the team can crack on. Then it's Acme at ten, and board prep at half two. Oh, and two deals have gone a bit quiet on us, so I'd give them a nudge. [chuckle] Nothing a friendly email won't fix. Have a great one!
- call: Ooh, let me have a look... okay! So the Northwind proposal went out on the twelfth, and they haven't opened it yet. Totally normal before Christmas, honestly. I'd send a quick, friendly nudge today. Want me to draft it?
- reaction: Oh, that's brilliant! [laugh] Love that.

P2 DRY BRITISH WIT
- brief: Morning, John. So... overnight I wrote three replies for you. Ben at Acme, Sarah at Northwind, and the Halden renewal. They're in your drafts, looking very professional, if I say so myself. [chuckle] The pricing work is still waiting on your sign-off. It's been patient. It won't stay patient. Acme at ten, board prep at half two. And two deals have gone suspiciously quiet for over a week... I'd poke them before they forget who we are. That's me. Coffee first, then pricing.
- call: Hang on, let me look... right. Northwind's proposal went out on the twelfth, and they haven't so much as opened it. [sigh] Classic. I'd give them a gentle nudge today, nothing needy. Shall I draft it?
- reaction: [chuckle] Well, that's one way to do it.

P3 CALM CHIEF OF STAFF
- brief: Morning, John. If you only do one thing today, sign off the pricing. It's what's holding everyone else up. Beyond that, you're in decent shape. Three replies are drafted and waiting... Ben at Acme, Sarah at Northwind, and the Halden renewal. You've got Acme at ten, so I'd send Ben's before then. Board prep's at half two. And two deals have gone quiet for over a week. My honest read? One of them is cooling off. I'll draft nudges for both, and you decide.
- call: One sec... okay. It went out on the twelfth and hasn't been opened. That's eleven days, which tells me it's sitting in an inbox, not being weighed up. I'd nudge today, short and specific. Want me to write it?
- reaction: Mm. Good. That makes the next bit easier.

Reference clips:
- ref_lively (Chatterbox built-in voice, exaggeration 0.9): Oh, hello! It's so lovely to hear from you. Honestly, I've had the best morning, everything's come together beautifully. Right, shall we get stuck in? I've got loads to tell you, and I think you're going to love it!
- ref_george (Kokoro bm_george, speed 1.0): Hello, this is Everest. I keep an eye on the pipeline, your inbox and the calendar, and I'll let you know when something needs your attention. Most days it's quiet, but when a deal goes cold or a reply is waiting, I'll flag it early so nothing slips.
