import { describe, expect, it } from "vitest";
import type { SpeechClient } from "./speech.js";
import { execFileSync } from "node:child_process";
import {
  ffmpegOpusVoiceNote,
  isOpusCaf,
  joinPcm,
  louder,
  pcmToWav,
  pcmToCaf,
  readWav,
  speechChunks,
  synthesizeReadAloud,
  synthesizeVoiceNote,
  trimSpokenText,
  VOICE_NOTE_GAP_MS,
  VOICE_NOTE_TRANSCRIPT_PREFIX,
  withVoiceNoteTranscript,
} from "./voice-notes.js";

function wav(samples: number[], opts: { sampleRate?: number; dataSize?: number; extraChunk?: boolean } = {}) {
  const sampleRate = opts.sampleRate ?? 24000;
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => data.writeInt16LE(sample, index * 2));
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "ascii");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(1, 10);
  fmt.writeUInt32LE(sampleRate, 12);
  fmt.writeUInt32LE(sampleRate * 2, 16);
  fmt.writeUInt16LE(2, 20);
  fmt.writeUInt16LE(16, 22);
  const extra = opts.extraChunk ? Buffer.concat([Buffer.from("LIST", "ascii"), Buffer.from([3, 0, 0, 0]), Buffer.from([1, 2, 3, 0])]) : Buffer.alloc(0);
  const dataHeader = Buffer.alloc(8);
  dataHeader.write("data", 0, "ascii");
  dataHeader.writeUInt32LE(opts.dataSize ?? data.length, 4);
  const body = Buffer.concat([Buffer.from("WAVE", "ascii"), fmt, extra, dataHeader, data]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

describe("voice notes", () => {
  it("reads PCM from a WAV, past other chunks and with a streamed data size", () => {
    expect(readWav(wav([1, -2, 3], { extraChunk: true })).data).toEqual(wav([1, -2, 3]).subarray(44));
    const streamed = readWav(wav([5, 6], { dataSize: 0xffffffff }));
    expect(streamed.data.length).toBe(4);
    expect(streamed.sampleRate).toBe(24000);
    expect(() => readWav(Buffer.from("not audio"))).toThrow(/WAV/);
  });

  it("wraps PCM as a linear PCM CAF file", () => {
    const pcm = joinPcm([readWav(wav([1, 2])), readWav(wav([3]))]);
    const caf = pcmToCaf(pcm);
    expect(caf.toString("ascii", 0, 4)).toBe("caff");
    expect(caf.readUInt16BE(4)).toBe(1);
    expect(caf.toString("ascii", 8, 12)).toBe("desc");
    expect(caf.readBigInt64BE(12)).toBe(32n);
    expect(caf.readDoubleBE(20)).toBe(24000);
    expect(caf.toString("ascii", 28, 32)).toBe("lpcm");
    expect(caf.readUInt32BE(32)).toBe(2); // little-endian flag
    expect(caf.readUInt32BE(44)).toBe(1); // channels
    expect(caf.readUInt32BE(48)).toBe(16);
    expect(caf.toString("ascii", 52, 56)).toBe("data");
    expect(caf.readBigInt64BE(56)).toBe(BigInt(4 + 6));
    expect(caf.subarray(68)).toEqual(pcm.data);
    expect(() => joinPcm([readWav(wav([1])), readWav(wav([1], { sampleRate: 16000 }))])).toThrow(/format/);
  });

  it("splits long text at sentence ends under the speech limit", () => {
    const sentence = "This is one sentence of about forty characters. ";
    const chunks = speechChunks(sentence.repeat(50), 200);
    expect(chunks.every((chunk) => chunk.length <= 200)).toBe(true);
    expect(chunks.join(" ").replace(/\s+/g, " ").trim()).toBe(sentence.repeat(50).trim());
    expect(speechChunks("word ".repeat(100), 50).every((chunk) => chunk.length <= 50)).toBe(true);
  });

  it("speaks each piece and joins them into one voice note", async () => {
    const spoken: string[] = [];
    const speech: SpeechClient = {
      provider: "local",
      health: async () => ({ ok: true }),
      transcribe: async () => ({ text: "", unsure: [] }),
      synthesize: async (text) => {
        spoken.push(text);
        return { audio: wav([1, 2]), contentType: "audio/wav" };
      },
    };
    const caf = await synthesizeVoiceNote(speech, `**Morning John.** ${"All good here. ".repeat(80)}`, undefined, { encode: async () => null });
    expect(spoken.length).toBeGreaterThan(1);
    expect(spoken[0]).toMatch(/^Morning John\./);
    // Each piece, with a short pause between pieces so sentences do not run together.
    const gapBytes = ((24000 * VOICE_NOTE_GAP_MS) / 1000) * 2;
    expect(caf.readBigInt64BE(56)).toBe(BigInt(4 + spoken.length * 4 + (spoken.length - 1) * gapBytes));
    await expect(synthesizeVoiceNote(speech, "a".repeat(2001))).rejects.toThrow(/2000/);
  });

  it("reads a reply aloud as WAV in the voice-note voice, cut at a sentence when very long", async () => {
    const spoken: string[] = [];
    const styles: Array<string | undefined> = [];
    const speech: SpeechClient = {
      provider: "local",
      health: async () => ({ ok: true }),
      transcribe: async () => ({ text: "", unsure: [] }),
      synthesize: async (text, _signal, opts) => {
        spoken.push(text);
        styles.push(opts?.style);
        return { audio: wav([1, 2]), contentType: "audio/wav" };
      },
    };
    const short = await synthesizeReadAloud(speech, "**Done.** The [deck](https://x.test/deck) is in your chat.");
    expect(short.truncated).toBe(false);
    expect(short.wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(spoken).toEqual(["Done. The deck is in your chat."]);
    expect(styles).toEqual(["note"]);

    spoken.length = 0;
    const long = await synthesizeReadAloud(speech, "All good here. ".repeat(400));
    expect(long.truncated).toBe(true);
    expect(spoken.join(" ").length).toBeLessThanOrEqual(4000);
    expect(spoken.join(" ").endsWith("here.")).toBe(true);

    await expect(synthesizeReadAloud(speech, "```code only```")).rejects.toThrow(/nothing to say/);
  });

  it("trims spoken text at the last sentence end before the ceiling", () => {
    expect(trimSpokenText("Short.", 100)).toEqual({ text: "Short.", truncated: false });
    expect(trimSpokenText("One two. Three four. Five six seven.", 22)).toEqual({ text: "One two. Three four.", truncated: true });
    // No sentence end in reach: cut at a word instead.
    expect(trimSpokenText("alpha beta gamma delta", 12)).toEqual({ text: "alpha beta", truncated: true });
  });

  it("puts silence between joined clips", () => {
    const joined = joinPcm([readWav(wav([7])), readWav(wav([8])), readWav(wav([9]))], 1000 / 24000 * 2);
    expect([...Array(joined.data.length / 2).keys()].map((index) => joined.data.readInt16LE(index * 2))).toEqual([7, 0, 0, 8, 0, 0, 9]);
  });

  it("brings quiet speech up to phone level without clipping", () => {
    const quiet = readWav(wav(Array.from({ length: 2400 }, (_, index) => Math.round(1000 * Math.sin(index / 5)))));
    const boosted = louder(quiet);
    const peak = (pcm: typeof quiet) => Math.max(...Array.from({ length: pcm.data.length / 2 }, (_, index) => Math.abs(pcm.data.readInt16LE(index * 2))));
    expect(peak(boosted)).toBeGreaterThan(peak(quiet) * 3);
    expect(peak(boosted)).toBeLessThanOrEqual(0.89 * 32767 + 1);
    // A spike limits the boost so it never clips.
    const spiky = readWav(wav([...Array(2400).fill(500), 20000]));
    expect(peak(louder(spiky))).toBeGreaterThan(20000);
    expect(peak(louder(spiky))).toBeLessThanOrEqual(0.89 * 32767 + 1);
    // Already loud speech and silence are left as they are.
    const loud = readWav(wav(Array.from({ length: 2400 }, (_, index) => Math.round(20000 * Math.sin(index / 5)))));
    expect(louder(loud)).toBe(loud);
    const silent = readWav(wav([0, 0, 0]));
    expect(louder(silent)).toBe(silent);
  });

  it("prefers a compressed Opus voice note from FFmpeg, then the voice service", async () => {
    const opus = Buffer.alloc(40);
    opus.write("caff", 0, "ascii");
    opus.write("opus", 28, "ascii");
    expect(isOpusCaf(opus)).toBe(true);
    const base: SpeechClient = {
      provider: "local",
      health: async () => ({ ok: true }),
      transcribe: async () => ({ text: "", unsure: [] }),
      synthesize: async () => ({ audio: wav([1, 2, 3]), contentType: "audio/wav" }),
    };
    const fromService = await synthesizeVoiceNote({ ...base, voiceNote: async () => opus }, "Hello.", undefined, { encode: async () => null });
    expect(fromService).toBe(opus);
    const encoded: Buffer[] = [];
    let serviceAsked = false;
    const fromEncoder = await synthesizeVoiceNote({ ...base, voiceNote: async () => { serviceAsked = true; return opus; } }, "Hello.", undefined, {
      encode: async (input) => { encoded.push(input); return opus; },
    });
    expect(fromEncoder).toBe(opus);
    expect(serviceAsked).toBe(false);
    // The quiet clip goes to the encoder boosted (at most 12 dB).
    expect(readWav(encoded[0]).data).toEqual(readWav(wav([4, 8, 12])).data);
  });

  const hasFfmpeg = (() => { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; } })();
  it.skipIf(!hasFfmpeg)("encodes Opus in CAF with FFmpeg", async () => {
    const tone = Array.from({ length: 24000 }, (_, index) => Math.round(8000 * Math.sin(index / 10)));
    const note = await ffmpegOpusVoiceNote(pcmToWav(readWav(wav(tone))));
    expect(note && isOpusCaf(note)).toBe(true);
    expect(await ffmpegOpusVoiceNote(Buffer.from("x"), "/no/such/ffmpeg")).toBeNull();
  });

  it("adds a transcript once, under the message it came with", () => {
    const first = withVoiceNoteTranscript("", ["Can you send me the deck?"]);
    expect(first).toBe(`${VOICE_NOTE_TRANSCRIPT_PREFIX} "Can you send me the deck?"`);
    expect(withVoiceNoteTranscript(first, ["again"])).toBe(first);
    expect(withVoiceNoteTranscript("See this", ["  "])).toBe("See this");
    expect(withVoiceNoteTranscript("See this", ["hello"])).toBe(`See this\n\n${VOICE_NOTE_TRANSCRIPT_PREFIX} "hello"`);
  });

  it("replaces the empty attachment box Messages sends with the transcript (GRE-8691)", () => {
    expect(withVoiceNoteTranscript("\uFFFC", ["hello"])).toBe(`${VOICE_NOTE_TRANSCRIPT_PREFIX} "hello"`);
    expect(withVoiceNoteTranscript("Listen \uFFFC", ["hello"])).toBe(`Listen\n\n${VOICE_NOTE_TRANSCRIPT_PREFIX} "hello"`);
  });
});

describe("withUntranscribedVoiceNote", () => {
  it("says a voice note came but has no words, once, and gives way to a later transcript", async () => {
    const { withUntranscribedVoiceNote, VOICE_NOTE_UNTRANSCRIBED_LINE } = await import("./voice-notes.js");
    const failed = withUntranscribedVoiceNote("\uFFFC");
    expect(failed).toBe(VOICE_NOTE_UNTRANSCRIBED_LINE);
    expect(withUntranscribedVoiceNote(failed)).toBe(failed);
    expect(withUntranscribedVoiceNote("Quick one")).toBe(`Quick one\n\n${VOICE_NOTE_UNTRANSCRIBED_LINE}`);
    expect(withVoiceNoteTranscript(failed, ["hello"])).toBe(`${VOICE_NOTE_TRANSCRIPT_PREFIX} "hello"`);
    const heard = withVoiceNoteTranscript("", ["hello"]);
    expect(withUntranscribedVoiceNote(heard)).toBe(heard);
  });
});

describe("spokenReplyText", () => {
  it("drops links and markdown, and keeps long or code replies as text only", async () => {
    const { spokenReplyText, SPOKEN_REPLY_MAX_CHARS } = await import("./voice-notes.js");
    expect(spokenReplyText("**Done.** See [the deck](https://example.com/deck) or https://example.com/x")).toBe("Done. See the deck or");
    expect(spokenReplyText("- one\n- two")).toBe("one\ntwo");
    expect(spokenReplyText("https://example.com")).toBeNull();
    expect(spokenReplyText("```ts\nconst a = 1;\n```")).toBeNull();
    expect(spokenReplyText("a".repeat(SPOKEN_REPLY_MAX_CHARS + 1))).toBeNull();
  });
});
