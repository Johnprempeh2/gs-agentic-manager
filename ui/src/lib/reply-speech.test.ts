// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const speak = vi.fn();
vi.mock("@/api/voiceCalls", async () => {
  const actual = await vi.importActual<typeof import("@/api/voiceCalls")>("@/api/voiceCalls");
  return { ...actual, voiceCallsApi: { speak } };
});

const { replySpeech, plainWords } = await import("./reply-speech");
const { SpeechUnavailableError } = await import("@/api/voiceCalls");

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reply speech player", () => {
  let play: ReturnType<typeof vi.fn>;
  let pause: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    play = vi.fn(async () => undefined);
    pause = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:clip"), revokeObjectURL: vi.fn() });
    Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
    Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: pause });
    Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: vi.fn() });
    speak.mockReset();
    speak.mockResolvedValue({ audio: new Blob(["wav"]), truncated: false });
  });

  afterEach(() => {
    replySpeech.stop();
    vi.unstubAllGlobals();
  });

  it("fetches the server voice once per reply and plays, stops, and resumes it", async () => {
    const request = { companyId: "c1", id: "m1", text: "**Done.** The deck is in your chat." };
    replySpeech.toggle(request);
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "loading", id: "m1" });
    await flush();
    expect(speak).toHaveBeenCalledWith("c1", request.text, expect.any(AbortSignal));
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "playing", id: "m1", deviceVoice: false });

    replySpeech.toggle(request);
    expect(replySpeech.getSnapshot().status).toBe("paused");
    expect(pause).toHaveBeenCalled();
    replySpeech.toggle(request);
    expect(replySpeech.getSnapshot().status).toBe("playing");

    replySpeech.stop();
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "idle", id: null });

    // Listening again costs no second request: the clip is kept.
    replySpeech.toggle(request);
    await flush();
    expect(speak).toHaveBeenCalledTimes(1);
    expect(replySpeech.getSnapshot().status).toBe("playing");
  });

  it("reads queued replies one after another and marks a long one as read in part", async () => {
    speak.mockResolvedValueOnce({ audio: new Blob(["a"]), truncated: true });
    replySpeech.enqueue({ companyId: "c1", id: "q1", text: "First reply." });
    replySpeech.enqueue({ companyId: "c1", id: "q2", text: "Second reply." });
    replySpeech.enqueue({ companyId: "c1", id: "q2", text: "Second reply." });
    await flush();
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "playing", id: "q1", truncated: true });
    expect(speak).toHaveBeenCalledTimes(1);

    // The clip ends: the next one starts on its own.
    (replySpeech as unknown as { audio: HTMLAudioElement }).audio.dispatchEvent(new Event("ended"));
    await flush();
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "playing", id: "q2", truncated: false });
    expect(speak).toHaveBeenCalledTimes(2);

    (replySpeech as unknown as { audio: HTMLAudioElement }).audio.dispatchEvent(new Event("ended"));
    expect(replySpeech.getSnapshot().status).toBe("idle");
  });

  it("falls back to the device voice when the server has no speech", async () => {
    speak.mockRejectedValueOnce(new SpeechUnavailableError("Speech is not available", true));
    const utterances: string[] = [];
    class FakeUtterance {
      text: string;
      voice: unknown = null;
      lang = "";
      onend: (() => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    const synth = {
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      getVoices: () => [],
      speak: vi.fn((utterance: FakeUtterance) => utterances.push(utterance.text)),
    };
    vi.stubGlobal("speechSynthesis", synth);
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);

    replySpeech.toggle({ companyId: "c1", id: "d1", text: "See [the deck](https://x.test) *today*." });
    await flush();
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "playing", id: "d1", deviceVoice: true });
    expect(utterances).toEqual(["See the deck today."]);
  });

  it("shows the server's reason when speech fails for another reason", async () => {
    speak.mockRejectedValueOnce(new SpeechUnavailableError("Could not read this aloud (500)", false));
    replySpeech.toggle({ companyId: "c1", id: "e1", text: "Hello" });
    await flush();
    expect(replySpeech.getSnapshot()).toMatchObject({ status: "error", id: "e1", error: "Could not read this aloud (500)" });
  });
});

describe("plainWords", () => {
  it("drops markdown marks, code and links before the device voice reads them", () => {
    expect(plainWords("## Plan\n- **Step** `one`\n- [docs](https://x.test/d) at https://y.test")).toBe(
      "Plan Step one docs at the link",
    );
  });
});
