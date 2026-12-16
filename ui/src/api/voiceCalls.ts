import { api } from "./client";

export interface VoiceCallStatus {
  enabled: boolean;
  detail: string | null;
  speech: "local" | "openai" | "off";
  model: string | null;
  maxMinutes: number | null;
}

export interface VoiceCallStarted {
  callId: string;
  agentName: string;
  maxMinutes: number;
}

/** One line of a spoken turn's answer stream. */
export type VoiceTurnEvent =
  | { type: "heard"; text: string }
  | { type: "status"; text: string }
  | { type: "say"; seq: number; text: string; audio: string | null; contentType: string | null; answerId?: string | null }
  | { type: "error"; text: string }
  | { type: "end" }
  | { type: "done" };

/** Thrown when the server could not speak; `unavailable` means no speech is set up here. */
export class SpeechUnavailableError extends Error {
  unavailable: boolean;
  constructor(message: string, unavailable: boolean) {
    super(message);
    this.name = "SpeechUnavailableError";
    this.unavailable = unavailable;
  }
}

export const voiceCallsApi = {
  status: (companyId: string) => api.get<VoiceCallStatus>(`/companies/${companyId}/voice-calls/status`),
  /**
   * Reads text aloud in the voice-note voice (GRE-8807): WAV audio to play in
   * the browser. `truncated` is true when only the first part was spoken.
   */
  speak: async (companyId: string, text: string, signal?: AbortSignal): Promise<{ audio: Blob; truncated: boolean }> => {
    const response = await fetch(`/api/companies/${companyId}/speech`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new SpeechUnavailableError(body?.error ?? `Could not read this aloud (${response.status})`, response.status === 422 || response.status === 503);
    }
    return { audio: await response.blob(), truncated: response.headers.get("x-speech-truncated") === "1" };
  },
  start: (companyId: string, agentId: string) =>
    api.post<VoiceCallStarted>(`/companies/${companyId}/voice-calls`, { agentId }),
  end: (callId: string) => api.delete<void>(`/voice-calls/${callId}`),
  /** Tells the server an answer played to the end; an answer never confirmed is posted on the task. */
  played: (callId: string, answerId: string) =>
    api.post<void>(`/voice-calls/${callId}/answers/${encodeURIComponent(answerId)}/played`, {}),
  /**
   * Sends one spoken turn (or, with no audio, asks the agent to open the call)
   * and calls onEvent for each line of the streamed answer.
   */
  turn: async (
    callId: string,
    audio: Blob | null,
    onEvent: (event: VoiceTurnEvent) => void,
    signal: AbortSignal,
  ) => {
    const response = await fetch(`/api/voice-calls/${callId}/turns${audio ? "" : "?greet=1"}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": audio?.type || "application/octet-stream" },
      body: audio ?? new Blob([]),
      signal,
    });
    if (!response.ok || !response.body) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? `The call stopped (${response.status})`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) onEvent(JSON.parse(line) as VoiceTurnEvent);
        newline = buffer.indexOf("\n");
      }
    }
  },
};
