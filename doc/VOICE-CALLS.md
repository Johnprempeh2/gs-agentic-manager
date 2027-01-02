# Voice calls with agents

Members can call an agent (Everest first) from its chat and talk hands-free.
The agent answers out loud, looks things up in GSAM while it talks, and hands
bigger jobs to its written chat. The transcript is saved as a document on the
chat when the call ends.

## How a call works

1. The browser listens all the time, cuts each thing the person says at a
   natural pause, and sends it to GSAM as 16 kHz WAV
   (`POST /api/voice-calls/:callId/turns`).
2. GSAM turns the audio into text with the install's **speech provider**.
3. The agent's **brain** answers: one Claude Code process kept open for the
   whole call, so there is no start-up wait per turn. It can use only this
   call's GSAM tools (search, tasks, agents, overview, approvals, hand over to
   the chat, end the call) through the call's own MCP endpoint.
4. Each sentence is turned into speech the moment it is written and streamed
   back, so the agent starts talking before it has finished thinking.
5. If the person talks over the agent's voice, playback stops at once and the
   brain is interrupted (barge-in). Talking while the agent is still thinking
   cancels nothing: those words are answered next, after the answer in
   progress, so the person always hears a reply.

## Choosing the setup (Settings, Voice calls)

Instance admins choose in Settings. Nothing needs a code change.

| Choice | Options |
|---|---|
| Speech | **Local voice service** (free, GPU or CPU), **Hosted speech** (OpenAI, billed per use), **Off** |
| Voice | Local: Emma, Isabella, George, Lewis (British). Hosted: Marin, Cedar, Sage, Ash |
| Brain | **Quickest replies** (Claude Haiku) or **Deeper answers** (Claude Sonnet) |
| Longest call | 15, 30 or 60 minutes |

The brain always runs on the **agent's own AI account**, picked for the person
on the call exactly as for the agent's normal work (their own default, else
the company's shared account, or the install-wide AI access route). So a
client's install works on whatever they already set up for their agents: a
Claude subscription or a Claude API key. An agent with no managed account uses
the server's own Claude sign-in. Agents on ChatGPT or OpenAI accounts cannot
take calls yet.

## Setting up speech

### Local voice service (recommended)

Free and private: audio never leaves your servers.

- **On a machine with an NVIDIA graphics card** (for example the Greatstone PC):
  `scripts/voice-service/install.sh`, then `scripts/voice-service/start.sh`.
  It listens on `127.0.0.1:8890`, which is GSAM's default
  (`GSAM_VOICE_SPEECH_URL`). Whisper large-v3-turbo uses about 2 GB of graphics
  memory; the voice (Phonon) runs on the processor. Add `start.sh` to the machine's autostart.
- **On a client server without a graphics card**: run the CPU container
  (`scripts/voice-service/Dockerfile`) next to GSAM on a private network. It
  uses Whisper small.en, which is quick on four processor cores.
- **On a client server with a graphics card**: `Dockerfile.gpu`.

When the service listens anywhere but `127.0.0.1` (containers), set the same
random token on both sides: `GSAM_VOICE_SERVICE_TOKEN` on the service and
`GSAM_VOICE_SPEECH_TOKEN` on GSAM. The service refuses to start without one.
Never publish its port to the internet.

### Hosted speech (OpenAI)

Set `GSAM_VOICE_OPENAI_API_KEY` on the GSAM server (it is listed in Settings,
Integrations) and choose Hosted speech. Roughly 1 to 3 pence a minute of
talking. It is a separate key from any agent's OpenAI account, so voice spend
is never mixed with agent spend.

## How Everest sounds

Calls and spoken voice notes (morning briefs, phone replies) share one personality, set in `server/src/services/voice-calls/personality.ts`: a calm, confident chief of staff with a view, who leads with what matters most, gives an honest read and a recommendation, and speaks in short sentences with natural pauses. John chose it on 24 Dec 2026 after hearing three scripted personalities read by the same voice. Voice notes are rewritten for speech first (`spoken-rewrite.ts`), so the written message is never read out word for word.

The voice is **Tilly**, from Phonon 31M (Gradium, Apache-2.0 weights), chosen by John on 24 Dec 2026 over Kokoro's Emma after four rounds of samples (`/mnt/project-files/voice/`). Phonon ranks above Kokoro in public listening tests, varies its pitch more and pauses more naturally, and runs on four processor cores (first audio in about 0.02 s, a 30 second brief in under 3 s), so a client server needs no graphics card for it. Other Phonon voices (Imogen, Maeve, Hugh, Alfie) and the older Kokoro voices (`bf_emma`, `bm_george`...) are in Settings > Organisation > Voice calls. Only the Phonon 31M model may be used: Gradium's larger 40M models are non-commercial. If `ptts` is not installed, the service falls back to Kokoro's Emma.

## Hearing names and jargon right

Speech-to-text does not know a company's own words. Calls handle this in three ways.

1. **The glossary.** Each call builds a glossary in this order: corrections learned on earlier calls, the owner's custom words, then the company, agent, project and recent CRM names. Speech-to-text gets the start of the glossary as its prompt. The local service uses Whisper's `initial_prompt`, about 650 characters. OpenAI uses the `prompt` field.
2. **Doubtful words.** The local service reports the words it heard with less than 50% confidence (`GSAM_VOICE_UNSURE_BELOW`). The brain gets these words with the turn, together with the full glossary. When a word is likely a mis-hearing of a known name, the brain matches it to that name and says the name back. If the word matters and no name clearly matches, the brain asks before it acts.
3. **Corrections.** When the person corrects a word, the brain calls `remember_term`. The correction goes in Settings (`voiceCalls.corrections`, 300 at most) and the activity log records `voice_call.term_learned`. Later calls apply the correction to what speech-to-text hears, before the brain sees it.

Settings > Voice calls > Words to listen for holds the custom words and the learned corrections, with Forget.

## Showing things and deciding approvals during a call

- `latest_news`: the newest comments and document changes on a client or subject, each with its own date. Open tasks come first, then other open tasks and chats that name the subject, then closed tasks with the date they closed. A task's `updatedAt` is never given as the date of news, because a bulk change moves it.
- `show_in_chat`: posts a message from the agent in its chat with the caller, while the call goes on. The message has a note, links and, if needed, an approval card. A link is a GSAM path from search results or an `https` address. The tool drops any other link. An executive agent sends an agent message, with a push notification and an optional Approve or Reject card. Any other agent posts in the caller's chat, without a card.
- `decide_approval`: approves or rejects in the caller's name, with all the usual approval checks. The agent first reads back the approval and the decision and gets a clear yes. The tool refuses unless `confirmedByPerson` is true. If the answer is unclear, the agent shows the card instead. The decision note records that the decision was made by voice.

## After the call

When a call ends, its transcript is saved as a document on the agent's chat. If the person spoke, the call's own brain writes one short follow-up message, which goes in the chat as the agent's message. The follow-up is two to four sentences: what the agent does next and anything it needs. It does not recap the call, because the transcript is already saved. After a test call, or when there is nothing to follow up, the brain replies NONE and nothing is posted. The person does not wait for the follow-up when they hang up. Work agreed on the call goes to the chat during the call, through `hand_to_agent`. To turn the follow-up off, go to Settings > Voice calls > After the call and choose "Just save the transcript".

The browser tells the server each answer that played to the end (`POST /api/voice-calls/:callId/answers/:answerId/played`). When the call ends, any answer that did not play (the person talked over it, there was no sound, the line dropped, or the call ended first) is posted as one comment from the agent on its chat, under "From the voice call (did not play):", oldest first. When every answer played, nothing is posted. The greeting is not kept. When the agent ends the call, the server waits up to 20 seconds for the goodbye to finish playing.

## Voice call from the app

The iPhone app runs the same call over the same routes as the browser. It
needs no phone number and no new provider. Every request sends the app's
saved token as `Authorization: Bearer <token>` (the board key from the sign-in
challenge). No cookie and no `Origin` header are needed.

| Step | Request | Answer |
| --- | --- | --- |
| Can I call? | `GET /api/companies/:companyId/voice-calls/status` | `{ enabled, detail, speech, model, maxMinutes }`. Hide or grey the Call button when `enabled` is false and show `detail`. |
| Start | `POST /api/companies/:companyId/voice-calls` with `{ "agentId": "<agent id>" }` | `201 { callId, agentName, maxMinutes }`. A new call ends the person's other open call (browser or phone). |
| Greeting | `POST /api/voice-calls/:callId/turns?greet=1` with an empty body | The answer stream below. The agent says hello. |
| One turn | `POST /api/voice-calls/:callId/turns`, body = one thing the person said, `Content-Type` = its format | The answer stream below. |
| Played | `POST /api/voice-calls/:callId/answers/:answerId/played` | `204`. Send it when every clip of one `answerId` has played to the end. |
| Hang up | `DELETE /api/voice-calls/:callId` | `204`. A `404` means the call has already ended. |

**Audio the app sends.** One utterance per request, at most 8 MB. Best is
16 kHz mono 16-bit WAV (`audio/wav`), as the browser sends. AAC in MP4
(`audio/mp4` or `audio/x-m4a`, what `AVAudioRecorder` writes) also works with
both speech providers. A body under 1000 bytes is treated as silence. Cut a
turn at a natural pause (the browser waits for about 0.65 s of quiet) and keep
about 0.3 s of audio from before speech started.

**The answer stream.** `application/x-ndjson`: one JSON object per line, sent
as it happens. Read it line by line (`URLSession.bytes(for:)` and `lines`).

- `{"type":"heard","text":"…","unsure":[…]}`: what the agent heard. An empty
  `text` means nothing was heard; no answer follows.
- `{"type":"status","text":"Checking tasks"}`: the agent is using a tool.
- `{"type":"say","seq":0,"text":"…","audio":"<base64>","contentType":"audio/wav","answerId":"…"}`:
  one sentence. Play the clips in `seq` order. `audio` can be null when speech
  failed; show `text` then. The greeting has `answerId: null`.
- `{"type":"error","text":"…"}`: show it; the call is still open.
- `{"type":"end"}`: the agent hung up. Play the rest of the clips, then close.
- `{"type":"done"}`: the turn is finished.

**Talking over the agent.** Stop playback, cancel that turn's request (the
server then stops the answer), and send what the person said as the next turn.
Talking while the agent is still thinking cancels nothing.

**iPhone notes.** Add `NSMicrophoneUsageDescription` to `Info.plist` and ask
for the microphone when the person first taps Call. Use `AVAudioSession`
category `.playAndRecord`, mode `.voiceChat` (echo cancellation), options
`.defaultToSpeaker` and `.allowBluetooth`, so the agent is heard in silent
mode and through AirPods. To keep a call alive when the screen locks, add the
`audio` background mode. The call ends by itself after `maxMinutes` or 5
minutes of quiet.

**Where the transcript goes.** When the call ends, the transcript is saved as
a document named `voice-call-YYYYMMDD-HHMM` on the agent's chat task (the task
`POST /api/companies/:companyId/chats/:agentId` returns). Any follow-up
message and any answers that did not play are posted on the same chat. The
app can list them with `GET /api/issues/:chatId/documents`.

## Security

- Only signed-in members (browser session or app token) can start a call, and only with agents in their own
  organisation.
- Each call gets its own board key for the caller, which expires shortly after
  the longest call and is revoked when the call ends. The call's tools act as
  the caller, so a call sees and does only what that person could in the app.
- The call's MCP endpoint accepts only that call's key; a browser session
  cannot use it.
- The brain has no files, shell or web access, only the call's GSAM tools. It
  never approves, rejects, deletes or spends anything; real work goes to the
  agent's chat as a brief the person agreed to out loud.
- Starting and ending a call are written to the activity log.

## Server settings (environment)

| Variable | Default | Meaning |
|---|---|---|
| `GSAM_VOICE_CALLS` | on | `off` turns calls off whatever Settings say |
| `GSAM_VOICE_SPEECH` | `local` | Default speech provider until Settings choose one |
| `GSAM_VOICE_SPEECH_URL` | `http://127.0.0.1:8890` | Local voice service address |
| `GSAM_VOICE_SPEECH_TOKEN` | none | Shared token for the voice service |
| `GSAM_VOICE_OPENAI_API_KEY` | none | Key for hosted speech |
| `GSAM_VOICE_BRAIN_COMMAND` | `claude` | Claude Code command |
| `GSAM_VOICE_BRAIN_MODEL` | `haiku` | Default brain model until Settings choose one |
| `GSAM_VOICE_MAX_MINUTES` | 30 | Default longest call |
| `GSAM_VOICE_IDLE_MINUTES` | 5 | A quiet call ends after this long |
| `GSAM_VOICE_BRAIN_ALLOW_API_KEY` | false | Let the server's own `ANTHROPIC_API_KEY` pay for calls when the agent has no managed account |
