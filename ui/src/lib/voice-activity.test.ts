import { describe, expect, it } from "vitest";
import { createVoiceActivityDetector, rmsLevel } from "./voice-activity";
import { encodeWav } from "./voice-call-session";

describe("voice activity", () => {
  it("starts after sustained speech and ends after a pause", () => {
    const vad = createVoiceActivityDetector({ threshold: 0.02, minSpeechMs: 100, endSilenceMs: 600 });
    expect(vad.step(0.05, 0)).toBeNull();
    expect(vad.step(0.05, 50)).toBeNull();
    expect(vad.step(0.05, 120)).toBe("start");
    expect(vad.step(0.001, 200)).toBeNull();
    expect(vad.step(0.05, 400)).toBeNull(); // a short gap between words does not end it
    expect(vad.step(0.001, 500)).toBeNull();
    expect(vad.step(0.001, 1150)).toBe("end");
  });

  it("ignores a short click", () => {
    const vad = createVoiceActivityDetector({ threshold: 0.02, minSpeechMs: 100, endSilenceMs: 600 });
    expect(vad.step(0.5, 0)).toBeNull();
    expect(vad.step(0.001, 40)).toBeNull();
    expect(vad.step(0.5, 80)).toBeNull();
    expect(vad.speaking).toBe(false);
  });

  it("needs louder speech to interrupt the agent", () => {
    const vad = createVoiceActivityDetector({ threshold: 0.02, minSpeechMs: 100, endSilenceMs: 600 });
    expect(vad.step(0.03, 0, 0.05)).toBeNull();
    expect(vad.step(0.03, 200, 0.05)).toBeNull();
    expect(vad.speaking).toBe(false);
  });

  it("measures level", () => {
    expect(rmsLevel(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rmsLevel(new Float32Array())).toBe(0);
  });
});

describe("encodeWav", () => {
  it("writes 16 kHz mono PCM from 48 kHz input", async () => {
    const blob = encodeWav([new Float32Array(4800).fill(0.25)], 48_000);
    const bytes = new DataView(await blob.arrayBuffer());
    expect(blob.type).toBe("audio/wav");
    expect(bytes.getUint32(24, true)).toBe(16_000);
    expect(bytes.getUint32(40, true)).toBe(1600 * 2);
    expect(bytes.getInt16(44, true)).toBe(Math.trunc(0.25 * 0x7fff));
  });
});
