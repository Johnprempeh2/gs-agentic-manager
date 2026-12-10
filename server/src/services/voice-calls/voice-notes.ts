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

/** Joins WAV clips of one format into one. */
export function joinPcm(clips: Pcm[]): Pcm {
  if (clips.length === 0) throw new Error("No speech to join");
  const [first] = clips;
  for (const clip of clips) {
    if (clip.sampleRate !== first.sampleRate || clip.channels !== first.channels) {
      throw new Error("Speech clips differ in format");
    }
  }
  return { ...first, data: Buffer.concat(clips.map((clip) => clip.data)) };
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

/** Speaks the text and returns a CAF voice note. */
export async function synthesizeVoiceNote(speech: SpeechClient, text: string, signal?: AbortSignal): Promise<Buffer> {
  const spoken = speakable(text);
  if (!spoken) throw new Error("There is nothing to say");
  if (spoken.length > MAX_VOICE_NOTE_CHARS) {
    throw new Error(`A voice note can hold about ${MAX_VOICE_NOTE_CHARS} characters; send the rest as text`);
  }
  const clips: Pcm[] = [];
  for (const chunk of speechChunks(spoken)) {
    const { audio } = await speech.synthesize(chunk, signal);
    clips.push(readWav(audio));
  }
  return pcmToCaf(joinPcm(clips));
}

/** Marks a phone message's transcript so a retried delivery does not add it twice. */
export const VOICE_NOTE_TRANSCRIPT_PREFIX = "Voice note, transcribed:";

/** Adds a voice note's transcript to the message it came with. */
export function withVoiceNoteTranscript(body: string, transcripts: string[]): string {
  const said = transcripts.map((text) => text.trim()).filter(Boolean);
  if (said.length === 0 || body.includes(VOICE_NOTE_TRANSCRIPT_PREFIX)) return body;
  const note = `${VOICE_NOTE_TRANSCRIPT_PREFIX} "${said.join(" ")}"`;
  return body.trim() ? `${body.trim()}\n\n${note}` : note;
}
