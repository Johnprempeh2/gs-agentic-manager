/**
 * Voice notes on the phone (John, 10 Dec 2026): Everest can answer an iMessage
 * or WhatsApp chat with a spoken voice note, and voice notes the person sends
 * are written out for the agent, which cannot listen to audio.
 *
 * Speech comes from the same place as voice calls (Settings > Organisation >
 * Voice calls): the local voice service or hosted OpenAI speech. Both return
 * 16-bit PCM WAV. Messages shows a native voice-note bubble only for CAF, so
 * the WAV is rewrapped as Core Audio Format with the samples unchanged.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SpeechClient } from "./speech.js";
import { speakable } from "./speech.js";

/** The longest note we speak: about two minutes, well under the 10 MB attachment ceiling. */
export const MAX_VOICE_NOTE_CHARS = 2000;
/** The local voice service speaks at most 1,000 characters a request. */
const SPEECH_CHUNK_CHARS = 900;

interface Pcm {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  data: Buffer;
}

/** Reads a PCM WAV file: its format and its sample data. */
export function readWav(wav: Buffer): Pcm {
  if (wav.length < 12 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Speech did not come back as WAV audio");
  }
  let offset = 12;
  let format: Omit<Pcm, "data"> | null = null;
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt ") {
      const audioFormat = wav.readUInt16LE(start);
      // 1 is PCM; 0xFFFE is WAVE_FORMAT_EXTENSIBLE, used by some encoders for PCM too.
      if (audioFormat !== 1 && audioFormat !== 0xfffe) throw new Error("Speech audio is not PCM");
      format = {
        channels: wav.readUInt16LE(start + 2),
        sampleRate: wav.readUInt32LE(start + 4),
        bitsPerSample: wav.readUInt16LE(start + 14),
      };
      if (format.bitsPerSample !== 16) throw new Error("Speech audio is not 16-bit");
    } else if (id === "data") {
      if (!format) throw new Error("Speech audio has no format");
      // A streamed WAV may give 0 or 0xFFFFFFFF as its data size: take the rest.
      const end = size === 0 || size === 0xffffffff || start + size > wav.length ? wav.length : start + size;
      const usable = end - start - ((end - start) % (format.channels * 2));
      return { ...format, data: wav.subarray(start, start + usable) };
    }
    offset = start + size + (size % 2);
  }
  throw new Error("Speech audio has no samples");
}

/** Joins WAV clips of one format into one, with `gapMs` of silence between them. */
export function joinPcm(clips: Pcm[], gapMs = 0): Pcm {
  if (clips.length === 0) throw new Error("No speech to join");
  const [first] = clips;
  for (const clip of clips) {
    if (clip.sampleRate !== first.sampleRate || clip.channels !== first.channels) {
      throw new Error("Speech clips differ in format");
    }
  }
  const gap = Buffer.alloc(Math.round((first.sampleRate * gapMs) / 1000) * first.channels * 2);
  return { ...first, data: Buffer.concat(clips.flatMap((clip, index) => (index === 0 ? [clip.data] : [gap, clip.data]))) };
}

/** A breath between the pieces a long note is spoken in, so sentences do not run together (GRE-9363). */
export const VOICE_NOTE_GAP_MS = 350;
/** Speech level a phone plays comfortably: about -18 dBFS RMS (GRE-9363). */
const TARGET_RMS = 0.126 * 32767;
/** Highest peak after the boost: -1 dBFS, so nothing clips. */
const PEAK_CEILING = 0.89 * 32767;
/** Never boost more than 12 dB, so a near-silent clip does not turn into hiss. */
const MAX_GAIN = 4;

/**
 * Brings quiet speech up to phone level. The local voice speaks at about
 * -24 LUFS, which sounds thin and far away on an iPhone speaker. Only boosts,
 * never past -1 dBFS peak.
 */
export function louder(pcm: Pcm): Pcm {
  const count = Math.floor(pcm.data.length / 2);
  if (count === 0) return pcm;
  let peak = 0;
  let sumSquares = 0;
  for (let index = 0; index < count; index += 1) {
    const sample = pcm.data.readInt16LE(index * 2);
    peak = Math.max(peak, Math.abs(sample));
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / count);
  if (peak === 0) return pcm;
  const gain = Math.min(TARGET_RMS / rms, PEAK_CEILING / peak, MAX_GAIN);
  if (gain <= 1.01) return pcm;
  const data = Buffer.alloc(count * 2);
  for (let index = 0; index < count; index += 1) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.data.readInt16LE(index * 2) * gain))), index * 2);
  }
  return { ...pcm, data };
}

/** Core Audio Format, linear PCM, little-endian 16-bit samples: what Messages plays as a voice note. */
export function pcmToCaf(pcm: Pcm): Buffer {
  const header = Buffer.alloc(8);
  header.write("caff", 0, "ascii");
  header.writeUInt16BE(1, 4); // version
  header.writeUInt16BE(0, 6); // flags

  const desc = Buffer.alloc(12 + 32);
  desc.write("desc", 0, "ascii");
  desc.writeBigInt64BE(32n, 4);
  desc.writeDoubleBE(pcm.sampleRate, 12);
  desc.write("lpcm", 20, "ascii");
  desc.writeUInt32BE(2, 24); // kCAFLinearPCMFormatFlagIsLittleEndian
  desc.writeUInt32BE(2 * pcm.channels, 28); // bytes per packet
  desc.writeUInt32BE(1, 32); // frames per packet
  desc.writeUInt32BE(pcm.channels, 36);
  desc.writeUInt32BE(16, 40); // bits per channel

  const dataHeader = Buffer.alloc(12 + 4);
  dataHeader.write("data", 0, "ascii");
  dataHeader.writeBigInt64BE(BigInt(4 + pcm.data.length), 4);
  dataHeader.writeUInt32BE(0, 12); // edit count
  return Buffer.concat([header, desc, dataHeader, pcm.data]);
}

/** Splits text at sentence ends into pieces the speech service accepts. */
export function speechChunks(text: string, max = SPEECH_CHUNK_CHARS): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (const sentence of sentences) {
    if (current.length + sentence.length > max) push();
    if (sentence.length > max) {
      // One very long sentence: cut it at spaces.
      for (const word of sentence.split(/\s+/)) {
        if (current.length + word.length + 1 > max) push();
        current += `${word} `;
      }
    } else {
      current += sentence;
    }
  }
  push();
  return chunks;
}

/** A 16-bit PCM WAV file, to hand to an encoder. */
export function pcmToWav(pcm: Pcm): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(pcm.channels, 22);
  header.writeUInt32LE(pcm.sampleRate, 24);
  header.writeUInt32LE(pcm.sampleRate * pcm.channels * 2, 28);
  header.writeUInt16LE(pcm.channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.data.length, 40);
  return Buffer.concat([header, pcm.data]);
}

/** True when the bytes are a CAF file carrying Opus, the format an iPhone records voice notes in. */
export function isOpusCaf(audio: Buffer): boolean {
  return audio.length > 32 && audio.toString("ascii", 0, 4) === "caff" && audio.toString("ascii", 28, 32) === "opus";
}

/** Opus bitrate for voice notes: 64 kb/s keeps the voice clear; 32 kb/s made it dull (GRE-9363). */
export const VOICE_NOTE_OPUS_BITRATE = "64k";

/**
 * Opus in CAF with FFmpeg, when it is installed on this machine: about an
 * eighth of the size of plain PCM, and exactly what Messages records.
 */
export async function ffmpegOpusVoiceNote(wav: Buffer, ffmpegPath = process.env.GSAM_FFMPEG_PATH?.trim() || "ffmpeg"): Promise<Buffer | null> {
  const dir = await mkdtemp(path.join(tmpdir(), "gsam-voice-note-"));
  try {
    const input = path.join(dir, "in.wav");
    const output = path.join(dir, "out.caf");
    await writeFile(input, wav);
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-c:a", "libopus", "-b:a", VOICE_NOTE_OPUS_BITRATE, "-ar", "48000", "-ac", "1", output], { stdio: "ignore" });
      const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
      child.on("error", () => { clearTimeout(timer); resolve(false); });
      child.on("close", (code) => { clearTimeout(timer); resolve(code === 0); });
    });
    if (!ok) return null;
    const audio = await readFile(output);
    return isOpusCaf(audio) ? audio : null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Speaks the text and returns a CAF voice note. */
export async function synthesizeVoiceNote(
  speech: SpeechClient,
  text: string,
  signal?: AbortSignal,
  options: { encode?: (wav: Buffer) => Promise<Buffer | null> } = {},
): Promise<Buffer> {
  const spoken = speakable(text);
  if (!spoken) throw new Error("There is nothing to say");
  if (spoken.length > MAX_VOICE_NOTE_CHARS) {
    throw new Error(`A voice note can hold about ${MAX_VOICE_NOTE_CHARS} characters; send the rest as text`);
  }
  const clips: Pcm[] = [];
  for (const chunk of speechChunks(spoken)) {
    const { audio } = await speech.synthesize(chunk, signal, { style: "note" });
    clips.push(readWav(audio));
  }
  const pcm = louder(joinPcm(clips, VOICE_NOTE_GAP_MS));
  // Compressed Opus first: FFmpeg here (at our bitrate), then the voice
  // service (for installs without FFmpeg); plain PCM if neither can.
  const wav = pcmToWav(pcm);
  const fromFfmpeg = await (options.encode ?? ffmpegOpusVoiceNote)(wav);
  if (fromFfmpeg) return fromFfmpeg;
  const fromService = await speech.voiceNote?.(wav, signal).catch(() => null);
  if (fromService && isOpusCaf(fromService)) return fromService;
  return pcmToCaf(pcm);
}

/** The most of a reply the app reads aloud (GRE-8807): about four minutes of speech. */
export const MAX_READ_ALOUD_CHARS = 4000;

/** Cuts spoken text at the last sentence end before `max`, or at a word when there is none. */
export function trimSpokenText(spoken: string, max = MAX_READ_ALOUD_CHARS): { text: string; truncated: boolean } {
  if (spoken.length <= max) return { text: spoken, truncated: false };
  const head = spoken.slice(0, max);
  const sentenceEnd = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  const cut = sentenceEnd > max / 2 ? sentenceEnd + 1 : Math.max(head.lastIndexOf(" "), max / 2);
  return { text: head.slice(0, cut).trim(), truncated: true };
}

/**
 * Speaks a reply for the app's Listen button (GRE-8807) in the voice-note
 * voice, and returns plain WAV, which every browser plays. A reply longer than
 * the ceiling is read up to its last whole sentence and marked truncated.
 */
export async function synthesizeReadAloud(
  speech: SpeechClient,
  text: string,
  signal?: AbortSignal,
): Promise<{ wav: Buffer; truncated: boolean }> {
  const spoken = speakable(text);
  if (!spoken) throw new Error("There is nothing to say");
  const trimmed = trimSpokenText(spoken);
  const clips: Pcm[] = [];
  for (const chunk of speechChunks(trimmed.text)) {
    const { audio } = await speech.synthesize(chunk, signal, { style: "note" });
    clips.push(readWav(audio));
  }
  return { wav: pcmToWav(joinPcm(clips)), truncated: trimmed.truncated };
}

/** Marks a phone message's transcript so a retried delivery does not add it twice. */
export const VOICE_NOTE_TRANSCRIPT_PREFIX = "Voice note, transcribed:";

/** What the agent reads when a voice note arrived but no words came out of it (GRE-8691). */
export const VOICE_NOTE_UNTRANSCRIBED_LINE = "Voice note received but could not be transcribed.";

/**
 * Messages puts U+FFFC (object replacement character) in the text where an
 * attachment sits; on its own it reads as an empty box.
 */
function withoutAttachmentPlaceholders(body: string): string {
  return body.replace(/￼/gu, "").replace(VOICE_NOTE_UNTRANSCRIBED_LINE, "").trim();
}

/** Adds a voice note's transcript to the message it came with. */
export function withVoiceNoteTranscript(body: string, transcripts: string[]): string {
  const said = transcripts.map((text) => text.trim()).filter(Boolean);
  if (said.length === 0 || body.includes(VOICE_NOTE_TRANSCRIPT_PREFIX)) return body;
  const note = `${VOICE_NOTE_TRANSCRIPT_PREFIX} "${said.join(" ")}"`;
  const text = withoutAttachmentPlaceholders(body);
  return text ? `${text}\n\n${note}` : note;
}

/** Says plainly that a voice note came but could not be written out. */
export function withUntranscribedVoiceNote(body: string): string {
  if (body.includes(VOICE_NOTE_TRANSCRIPT_PREFIX) || body.includes(VOICE_NOTE_UNTRANSCRIBED_LINE)) return body;
  const text = withoutAttachmentPlaceholders(body);
  return text ? `${text}\n\n${VOICE_NOTE_UNTRANSCRIBED_LINE}` : VOICE_NOTE_UNTRANSCRIBED_LINE;
}

/** Longest reply, in characters, that is also sent as a voice note; longer ones stay text only. */
export const SPOKEN_REPLY_MAX_CHARS = 1200;

/**
 * The words of a text reply as they should be spoken: no links, code or
 * markdown marks. Null when nothing is left to say or the reply is too long
 * to listen to comfortably.
 */
export function spokenReplyText(text: string): string | null {
  if (text.includes("```")) return null;
  const spoken = text
    .replace(/\[([^\]]+)\]\((?:https?:\/\/)[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>|]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (!spoken || !/[A-Za-z0-9]/.test(spoken) || spoken.length > SPOKEN_REPLY_MAX_CHARS) return null;
  return spoken;
}
