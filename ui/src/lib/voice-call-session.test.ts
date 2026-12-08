// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceTurnEvent } from "@/api/voiceCalls";
import { VoiceCallSession } from "./voice-call-session";

const mockVoiceCallsApi = vi.hoisted(() => ({ status: vi.fn(), start: vi.fn(), end: vi.fn(), turn: vi.fn(), played: vi.fn() }));
vi.mock("@/api/voiceCalls", () => ({ voiceCallsApi: mockVoiceCallsApi }));

interface PendingTurn {
  audio: Blob | null;
  onEvent: (event: VoiceTurnEvent) => void;
  signal: AbortSignal;
  finish: () => void;
}

const SAMPLE_RATE = 48_000;
const FRAME = 2048;
const FRAME_MS = (FRAME / SAMPLE_RATE) * 1000;

describe("voice call session", () => {
  let clock = 0;
  let processor: { onaudioprocess: ((event: unknown) => void) | null; connect: () => void; disconnect: () => void };
  let played: number;
  /** False keeps the agent's voice playing until the test ends it. */
  let voiceEnds: boolean;
  let turns: PendingTurn[];
  const saved = {
    mediaDevices: Object.getOwnPropertyDescriptor(navigator, "mediaDevices"),
    audioContext: (window as { AudioContext?: unknown }).AudioContext,
  };

  beforeEach(() => {
    clock = 0;
    played = 0;
    voiceEnds = true;
    turns = [];
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    processor = { onaudioprocess: null, connect: () => undefined, disconnect: () => undefined };
    class FakeAudioContext {
      state = "running";
      sampleRate = SAMPLE_RATE;
      destination = {};
      resume() { return Promise.resolve(); }
      close() { return Promise.resolve(); }
      createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined }; }
      createScriptProcessor() { return processor; }
      decodeAudioData() { return Promise.resolve({}); }
      createBufferSource() {
        const node = {
          buffer: null as unknown,
          onended: null as (() => void) | null,
          connect: () => undefined,
          start: () => {
            played += 1;
            if (voiceEnds) setTimeout(() => node.onended?.(), 0);
          },
          stop: () => undefined,
        };
        return node;
      }
    }
    (window as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [] }) },
      configurable: true,
    });
    mockVoiceCallsApi.start.mockResolvedValue({ callId: "call-1", agentName: "Mikey", maxMinutes: 30 });
    mockVoiceCallsApi.end.mockResolvedValue(undefined);
    mockVoiceCallsApi.played.mockResolvedValue(undefined);
    mockVoiceCallsApi.turn.mockImplementation(
      (_callId: string, audio: Blob | null, onEvent: (event: VoiceTurnEvent) => void, signal: AbortSignal) =>
        new Promise<void>((resolve) => turns.push({ audio, onEvent, signal, finish: resolve })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    if (saved.mediaDevices) Object.defineProperty(navigator, "mediaDevices", saved.mediaDevices);
    else delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    (window as { AudioContext?: unknown }).AudioContext = saved.audioContext;
  });

  /** Feeds the microphone: loud (talking) or quiet frames for about this long. */
  const mic = (level: number, ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += FRAME_MS) {
      clock += FRAME_MS;
      processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(FRAME).fill(level) } });
    }
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  // GRE-7828 (GRE-612, 8 Dec): John spoke while Mikey was still thinking, and
  // each sound cancelled Mikey's answer before it played. He heard nothing.
  it("plays the agent's answer when the person talks while the agent is still thinking", async () => {
    const session = new VoiceCallSession("c1", "mikey");
    await session.start();
    await settle();
    expect(turns).toHaveLength(1);
    const greeting = turns[0]!;
    expect(greeting.audio).toBeNull();

    // "Hi, Mikey, can you hear me?" while the greeting is being written.
    mic(0.2, 1000);
    expect(greeting.signal.aborted).toBe(false);
    mic(0, 800);
    await settle();
    expect(turns).toHaveLength(2);
    expect(greeting.signal.aborted).toBe(false);

    // The greeting arrives and is played, then the answer to the question.
    greeting.onEvent({ type: "say", seq: 0, text: "Hello John.", audio: btoa("RIFF"), contentType: "audio/wav" });
    greeting.finish();
    await settle();
    await settle();
    expect(played).toBe(1);
    const answer = turns[1]!;
    expect(answer.signal.aborted).toBe(false);
    answer.onEvent({ type: "heard", text: "Hi, Mikey, can you hear me?" });
    answer.onEvent({ type: "say", seq: 0, text: "Yes, loud and clear.", audio: btoa("RIFF"), contentType: "audio/wav" });
    answer.finish();
    await settle();
    await settle();
    expect(played).toBe(2);
    expect(session.state.reply).toContain("Yes, loud and clear.");
    await session.hangUp();
  });

  it("still stops the agent when the person talks over its voice", async () => {
    const session = new VoiceCallSession("c1", "mikey-2");
    await session.start();
    await settle();
    const greeting = turns[0]!;
    voiceEnds = false;
    greeting.onEvent({ type: "say", seq: 0, text: "Hello John.", audio: btoa("RIFF"), contentType: "audio/wav" });
    await settle();
    expect(session.state.phase).toBe("speaking");
    mic(0.5, 1000);
    expect(greeting.signal.aborted).toBe(true);
    await session.hangUp();
  });

  // GRE-7882: an answer the browser does not confirm as played is posted on
  // the task when the call ends, so only answers heard to the end are confirmed.
  describe("confirming answers that played", () => {
    const say = (turn: PendingTurn, text: string, answerId: string | null, audio: string | null = btoa("RIFF")) =>
      turn.onEvent({ type: "say", seq: 0, text, audio, contentType: "audio/wav", answerId });

    const askOnce = async (session: VoiceCallSession) => {
      await session.start();
      await settle();
      const greeting = turns[0]!;
      say(greeting, "Hello John.", null);
      greeting.finish();
      await settle();
      await settle();
      mic(0.2, 1000);
      mic(0, 800);
      await settle();
      return turns[1]!;
    };

    it("confirms an answer once every sentence has played to the end", async () => {
      const session = new VoiceCallSession("c1", "confirm-1");
      const answer = await askOnce(session);
      say(answer, "Yes,", "answer-1");
      say(answer, "loud and clear.", "answer-1");
      answer.finish();
      await settle();
      await settle();
      await settle();
      expect(played).toBe(3);
      expect(mockVoiceCallsApi.played).toHaveBeenCalledTimes(1);
      expect(mockVoiceCallsApi.played).toHaveBeenCalledWith("call-1", "answer-1");
      await session.hangUp();
    });

    it("does not confirm an answer cut off before it finished", async () => {
      const session = new VoiceCallSession("c1", "confirm-2");
      const answer = await askOnce(session);
      voiceEnds = false;
      say(answer, "Two tasks are blocked.", "answer-2");
      answer.finish();
      await settle();
      expect(session.state.phase).toBe("speaking");
      await session.hangUp();
      await settle();
      expect(mockVoiceCallsApi.played).not.toHaveBeenCalled();
      expect(mockVoiceCallsApi.end).toHaveBeenCalledWith("call-1");
    });

    it("does not confirm an answer with a sentence that had no sound", async () => {
      const session = new VoiceCallSession("c1", "confirm-3");
      const answer = await askOnce(session);
      say(answer, "Sure.", "answer-3");
      say(answer, "Two tasks are blocked.", "answer-3", null);
      answer.finish();
      await settle();
      await settle();
      await settle();
      expect(mockVoiceCallsApi.played).not.toHaveBeenCalled();
      await session.hangUp();
    });

    it("sends the confirmation before it hangs up", async () => {
      const session = new VoiceCallSession("c1", "confirm-4");
      const order: string[] = [];
      let confirm!: () => void;
      mockVoiceCallsApi.played.mockImplementation(() => new Promise<void>((resolve) => (confirm = () => { order.push("played"); resolve(); })));
      mockVoiceCallsApi.end.mockImplementation(async () => { order.push("end"); });
      const answer = await askOnce(session);
      say(answer, "Done.", "answer-4");
      answer.finish();
      await settle();
      await settle();
      await settle();
      const hangingUp = session.hangUp();
      await settle();
      expect(order).toEqual([]);
      confirm();
      await hangingUp;
      expect(order).toEqual(["played", "end"]);
    });
  });
});
