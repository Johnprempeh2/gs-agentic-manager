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
5. If the person talks over the agent, playback stops at once and the brain
   is interrupted (barge-in).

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
  (`GSAM_VOICE_SPEECH_URL`). Whisper large-v3-turbo and Kokoro use about 3 GB of
  graphics memory. Add `start.sh` to the machine's autostart.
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

## Security

- Only signed-in members can start a call, and only with agents in their own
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
