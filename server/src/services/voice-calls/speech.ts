/**
 * Speech for voice calls, behind one interface so each install picks its own:
 * the local voice service (faster-whisper and Kokoro, GPU or CPU, free) or
 * hosted OpenAI speech on an API key (metered).
 */

export const DEFAULT_VOICE_SPEECH_URL = "http://127.0.0.1:8890";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface Transcript {
  text: string;
  /** Words the speech model was least sure it heard (local service only). */
  unsure: string[];
}

export interface TranscribeOptions {
  signal?: AbortSignal;
  /** Names and terms to listen for, as a short comma-separated glossary. */
  prompt?: string;
}

export interface SpeechClient {
  provider: "local" | "openai";
  health(): Promise<{ ok: boolean; detail?: string }>;
  transcribe(audio: Buffer, contentType: string, opts?: TranscribeOptions): Promise<Transcript>;
  /** style "note": a relaxed voice note rather than a quick answer on a call (local: a slower pace). */
  synthesize(text: string, signal?: AbortSignal, opts?: { style?: "call" | "note" }): Promise<{ audio: Buffer; contentType: string }>;
  /** Encodes a WAV as an Opus CAF voice note, where the service can; null where it cannot. */
  voiceNote?(wav: Buffer, signal?: AbortSignal): Promise<Buffer | null>;
}

/** The local voice service (scripts/voice-service): free, on this machine or a container next to it. */
export function createLocalSpeechClient(
  baseUrl: string,
  opts: { voice?: string; token?: string; fetchImpl?: FetchLike } = {},
): SpeechClient {
  const root = baseUrl.replace(/\/+$/, "");
  const baseFetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  // A shared token, required by the service whenever it listens beyond localhost.
  const fetchImpl: FetchLike = (input, init) =>
    baseFetch(input, opts.token ? { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Authorization: `Bearer ${opts.token}` } } : init);
  return {
    provider: "local",
    async health() {
      try {
        const response = await fetchImpl(`${root}/health`, { signal: AbortSignal.timeout(1500) });
        if (!response.ok) return { ok: false, detail: `The voice service answered ${response.status}` };
        return { ok: true };
      } catch {
        return { ok: false, detail: "The voice service is not running" };
      }
    },
    async transcribe(audio, contentType, transcribeOpts = {}) {
      const query = transcribeOpts.prompt ? `?${new URLSearchParams({ prompt: transcribeOpts.prompt })}` : "";
      const post = (path: string) =>
        fetchImpl(`${root}${path}`, {
          method: "POST",
          headers: { "Content-Type": contentType || "application/octet-stream" },
          body: new Uint8Array(audio),
          signal: transcribeOpts.signal,
        });
      let response = await post(`/stt${query}`);
      // A voice service started before word lists existed matches "/stt" only,
      // so it answers 404 to "/stt?prompt=". Transcribe without the word list
      // rather than drop the call; restarting the service brings it back.
      if (response.status === 404 && query) response = await post("/stt");
      if (!response.ok) throw new Error(`Speech to text failed (${response.status}): ${(await response.text()).slice(0, 200)}`);
      const body = (await response.json()) as { text?: string; unsure?: unknown };
      const unsure = Array.isArray(body.unsure) ? body.unsure.filter((word): word is string => typeof word === "string").slice(0, 20) : [];
      return { text: (body.text ?? "").trim(), unsure };
    },
    async synthesize(text, signal, synthOpts = {}) {
      const response = await fetchImpl(`${root}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // A service started before styles existed ignores "style" and speaks at call pace.
        body: JSON.stringify({ text, ...(opts.voice ? { voice: opts.voice } : {}), ...(synthOpts.style === "note" ? { style: "note" } : {}) }),
        signal,
      });
      if (!response.ok) throw new Error(`Text to speech failed (${response.status}): ${(await response.text()).slice(0, 200)}`);
      return {
        audio: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get("content-type") ?? "audio/wav",
      };
    },
    async voiceNote(wav, signal) {
      const response = await fetchImpl(`${root}/voice-note`, {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: new Uint8Array(wav),
        signal,
      });
      // A service started before voice notes answers 404: the caller falls back.
      if (!response.ok) return null;
      return Buffer.from(await response.arrayBuffer());
    },
  };
}

export const DEFAULT_OPENAI_SPEECH = {
  transcribeModel: "gpt-4o-mini-transcribe",
  speechModel: "gpt-4o-mini-tts",
  voice: "marin",
} as const;

const OPENAI_CALL_STYLE = "Warm, quick and natural, like a sharp colleague on the phone. British English.";
/** A voice note is listened to later: slower, relaxed, never read-out (GRE-8692). */
export const OPENAI_VOICE_NOTE_STYLE =
  "Warm, relaxed British colleague leaving a quick voice note for someone they work with. Easy natural pace, friendly and conversational, small natural pauses; talking, not reading out a report. British English.";

/**
 * The file name hosted speech reads the format from. An iPhone records AAC in
 * an MP4 container (Safari and the native app), which named ".webm" fails.
 */
export function recordingExtension(contentType: string): string {
  const type = contentType.toLowerCase();
  if (type.includes("wav")) return "wav";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("mp4") || type.includes("m4a") || type.includes("aac")) return "m4a";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  return "webm";
}

/** Hosted speech on an OpenAI API key, for installs that do not run the voice service. Metered. */
export function createOpenAiSpeechClient(opts: {
  apiKey: string;
  voice?: string;
  transcribeModel?: string;
  speechModel?: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): SpeechClient {
  const root = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const auth = { Authorization: `Bearer ${opts.apiKey}` };
  return {
    provider: "openai",
    async health() {
      return { ok: true };
    },
    async transcribe(audio, contentType, transcribeOpts = {}) {
      const form = new FormData();
      const extension = recordingExtension(contentType);
      form.append("file", new Blob([new Uint8Array(audio)], { type: contentType || "audio/wav" }), `turn.${extension}`);
      form.append("model", opts.transcribeModel ?? DEFAULT_OPENAI_SPEECH.transcribeModel);
      form.append("language", "en");
      if (transcribeOpts.prompt) form.append("prompt", transcribeOpts.prompt);
      const response = await fetchImpl(`${root}/audio/transcriptions`, { method: "POST", headers: auth, body: form, signal: transcribeOpts.signal });
      if (!response.ok) throw new Error(`Speech to text failed (${response.status})`);
      const body = (await response.json()) as { text?: string };
      return { text: (body.text ?? "").trim(), unsure: [] };
    },
    async synthesize(text, signal, synthOpts = {}) {
      const response = await fetchImpl(`${root}/audio/speech`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: opts.speechModel ?? DEFAULT_OPENAI_SPEECH.speechModel,
          voice: opts.voice ?? DEFAULT_OPENAI_SPEECH.voice,
          input: text,
          response_format: "wav",
          instructions: synthOpts.style === "note" ? OPENAI_VOICE_NOTE_STYLE : OPENAI_CALL_STYLE,
        }),
        signal,
      });
      if (!response.ok) throw new Error(`Text to speech failed (${response.status})`);
      return { audio: Buffer.from(await response.arrayBuffer()), contentType: "audio/wav" };
    },
  };
}

/**
 * Splits streamed text into speakable sentences, so the first sentence can be
 * voiced while the rest is still being written.
 */
export class SentenceChunker {
  private buffer = "";

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const match = /[.!?…](?=\s|$)|\n/.exec(this.buffer);
      if (!match) break;
      const end = match.index + match[0].length;
      // Need the following character to know the sentence really ended
      // (so "3.5" or "e.g." mid-stream is not cut).
      if (end >= this.buffer.length && match[0] !== "\n") break;
      const sentence = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end);
      if (sentence.length > 0) out.push(sentence);
    }
    return out;
  }

  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    return rest ? [rest] : [];
  }
}

/** Markdown and symbols read badly aloud; strip them before speaking. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "the link")
    .replace(/[*_#>|]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
