import { voiceCallsApi, type VoiceTurnEvent } from "@/api/voiceCalls";
import { DEFAULT_VOICE_ACTIVITY, createVoiceActivityDetector, rmsLevel } from "./voice-activity";

/**
 * A hands-free voice call in the browser. Listens all the time, cuts each
 * utterance at a natural pause, sends it as 16 kHz WAV, plays back each
 * sentence of the answer the moment it arrives, and stops talking as soon as
 * the person talks over it (barge-in).
 *
 * An answer is only cut off once the person can hear it. Sound while the agent
 * is still thinking (the person saying "hello?", a noise in the room) cancels
 * nothing: words said then are answered next, in order. Cancelling on any
 * sound threw away every answer before it played, so the person heard silence,
 * spoke again and cancelled the next one too (GRE-7828).
 *
 * The browser tells the server each answer that played to the end. Any answer
 * it never confirms (cut off, no sound, a dropped line) is posted on the
 * call's task when the call ends, so the person still gets it (GRE-7882).
 */

export type VoiceCallPhase = "idle" | "connecting" | "listening" | "hearing" | "thinking" | "speaking" | "ended" | "error";

export interface VoiceCallSnapshot {
  phase: VoiceCallPhase;
  /** What the agent is doing right now, such as "Checking tasks". */
  activity: string | null;
  heard: string;
  reply: string;
  error: string | null;
  muted: boolean;
  startedAt: number | null;
}

const TARGET_RATE = 16_000;
const PRE_ROLL_MS = 350;
/** While the agent speaks, only clearly louder speech counts as an interruption. */
const BARGE_IN_FACTOR = 2.5;

export function encodeWav(chunks: Float32Array[], inputRate: number, targetRate = TARGET_RATE): Blob {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const ratio = inputRate / targetRate;
  const outLength = Math.floor(total / ratio);
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);
  const writeString = (at: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(at + i, text.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + outLength * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, outLength * 2, true);
  for (let i = 0; i < outLength; i += 1) {
    // Average the input samples that fall into this output sample.
    const start = Math.floor(i * ratio);
    const end = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += merged[j]!;
    const sample = Math.max(-1, Math.min(1, end > start ? sum / (end - start) : 0));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function base64ToBytes(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

const sessions = new Map<string, VoiceCallSession>();

/**
 * One call session per agent chat, shared by the call bar and the phone
 * header's call button so both show and control the same call.
 */
export function voiceCallSessionFor(companyId: string, agentId: string): VoiceCallSession {
  const key = `${companyId}:${agentId}`;
  let session = sessions.get(key);
  if (!session) {
    session = new VoiceCallSession(companyId, agentId);
    sessions.set(key, session);
  }
  return session;
}

export function isVoiceCallLive(phase: VoiceCallPhase) {
  return !["idle", "ended", "error"].includes(phase);
}

export class VoiceCallSession {
  private snapshot: VoiceCallSnapshot = { phase: "idle", activity: null, heard: "", reply: "", error: null, muted: false, startedAt: null };
  private listeners = new Set<(snapshot: VoiceCallSnapshot) => void>();
  private callId: string | null = null;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private vad = createVoiceActivityDetector();
  private preRoll: Float32Array[] = [];
  private utterance: Float32Array[] | null = null;
  /** Turns still being answered, oldest first; more than one when the person spoke while the agent thought. */
  private turns = new Set<AbortController>();
  private playing: AudioBufferSourceNode | null = null;
  private playQueue: Promise<void> = Promise.resolve();
  private playGeneration = 0;
  private pendingAudio = 0;
  /** "Played" confirmations still being sent; hanging up waits for them. */
  private confirmations = new Set<Promise<void>>();

  constructor(private readonly companyId: string, private readonly agentId: string) {}

  get state() {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: VoiceCallSnapshot) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(patch: Partial<VoiceCallSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.snapshot);
  }

  async start() {
    if (this.snapshot.phase !== "idle" && this.snapshot.phase !== "ended" && this.snapshot.phase !== "error") return;
    this.set({ phase: "connecting", error: null, heard: "", reply: "", activity: null });
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      this.fail("This browser cannot use the microphone here. Open GSAM over its https address and try again.");
      return;
    }
    try {
      // Phones (iOS Safari above all) only let audio play from a context made
      // and resumed inside the tap itself, so do it before the first await.
      const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) throw new Error("This browser cannot play call audio.");
      // iPhones treat plain web audio as background sound, which the silent
      // switch mutes: the person heard nothing while the agent spoke. A call
      // session plays through silent mode, as a phone call does.
      setPhoneAudioSession("play-and-record");
      this.context = new AudioContextClass();
      const resumed = this.context.resume().catch(() => undefined);
      // Ask for the microphone first, so a refusal does not leave a call open.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      await resumed;
      if (!this.context) return; // hung up while asking for the microphone
      const started = await voiceCallsApi.start(this.companyId, this.agentId);
      if (!this.context) {
        void voiceCallsApi.end(started.callId).catch(() => undefined);
        return;
      }
      this.callId = started.callId;
      if (this.context.state !== "running") await this.context.resume();
      this.source = this.context.createMediaStreamSource(this.stream);
      this.processor = this.context.createScriptProcessor(2048, 1, 1);
      this.processor.onaudioprocess = (event) => this.onAudio(event.inputBuffer.getChannelData(0));
      this.source.connect(this.processor);
      // A script processor only runs when connected; its output is silent.
      this.processor.connect(this.context.destination);
      this.set({ startedAt: Date.now() });
      void this.runTurn(null);
    } catch (error) {
      this.fail(error instanceof Error && error.name === "NotAllowedError" ? "Microphone access was refused. Allow the microphone for GSAM in your browser or phone settings, then try again." : error);
    }
  }

  toggleMute() {
    this.set({ muted: !this.snapshot.muted });
    if (this.snapshot.muted) {
      this.utterance = null;
      this.vad.reset();
    }
  }

  /** Ends a call in progress when the page goes away; does nothing otherwise. */
  dispose() {
    if (this.callId || this.snapshot.phase === "connecting") void this.hangUp();
  }

  async hangUp() {
    const callId = this.callId;
    this.teardown();
    this.set({ phase: "ended", activity: null });
    if (!callId) return;
    // An answer that played just before the hang-up must not be posted as unplayed.
    await Promise.all(this.confirmations);
    await voiceCallsApi.end(callId).catch(() => undefined);
  }

  private fail(error: unknown) {
    const callId = this.callId;
    this.teardown();
    this.set({ phase: "error", activity: null, error: error instanceof Error ? error.message : String(error) });
    if (callId) void voiceCallsApi.end(callId).catch(() => undefined);
  }

  private abortTurns() {
    for (const turn of this.turns) turn.abort();
    this.turns.clear();
  }

  private teardown() {
    this.abortTurns();
    this.stopPlayback();
    this.processor?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.context?.close().catch(() => undefined);
    setPhoneAudioSession("auto");
    this.processor = null;
    this.source = null;
    this.stream = null;
    this.context = null;
    this.callId = null;
    this.utterance = null;
    this.vad.reset();
  }

  private onAudio(input: Float32Array) {
    if (!this.context || this.snapshot.muted) return;
    const samples = new Float32Array(input);
    const now = performance.now();
    const agentTalking = this.snapshot.phase === "speaking" || this.pendingAudio > 0;
    const threshold = DEFAULT_VOICE_ACTIVITY.threshold * (agentTalking ? BARGE_IN_FACTOR : 1);
    const event = this.vad.step(rmsLevel(samples), now, threshold);

    if (this.utterance) this.utterance.push(samples);
    else {
      this.preRoll.push(samples);
      const keep = Math.ceil((PRE_ROLL_MS / 1000) * this.context.sampleRate / samples.length);
      while (this.preRoll.length > keep) this.preRoll.shift();
    }

    if (event === "start") {
      // Barge-in: the person talks over the agent, so stop it at once. Only
      // while its voice is playing or queued: an answer still being thought
      // out keeps going, or the person would never hear one.
      if (agentTalking) {
        this.abortTurns();
        this.stopPlayback();
      }
      this.utterance = [...this.preRoll];
      this.preRoll = [];
      this.set({ phase: "hearing", activity: null });
    } else if (event === "end" && this.utterance) {
      const audio = encodeWav(this.utterance, this.context.sampleRate);
      this.utterance = null;
      void this.runTurn(audio);
    }
  }

  private stopPlayback() {
    this.playGeneration += 1;
    this.pendingAudio = 0;
    try {
      this.playing?.stop();
    } catch {
      // already stopped
    }
    this.playing = null;
    this.playQueue = Promise.resolve();
  }

  /** Queues one clip; resolves true only once it has played to the end. */
  private enqueueAudio(base64: string): Promise<boolean> {
    const context = this.context;
    if (!context) return Promise.resolve(false);
    const generation = this.playGeneration;
    this.pendingAudio += 1;
    const decoded = context.decodeAudioData(base64ToBytes(base64));
    const played = this.playQueue.then(async () => {
      let buffer: AudioBuffer;
      try {
        buffer = await decoded;
      } catch {
        return false;
      }
      if (generation !== this.playGeneration || !this.context) return false;
      // iOS can suspend or interrupt the context mid-call (the microphone
      // starting, a notification), and a stopped context plays nothing.
      if (context.state !== "running") await context.resume().catch(() => undefined);
      this.set({ phase: "speaking", activity: null });
      await new Promise<void>((resolve) => {
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(context.destination);
        node.onended = () => resolve();
        this.playing = node;
        node.start();
      });
      // Stopped part way (barge-in, hang-up) is not played.
      return generation === this.playGeneration;
    });
    this.playQueue = played.then(() => undefined).finally(() => {
      if (generation !== this.playGeneration) return;
      this.pendingAudio = Math.max(0, this.pendingAudio - 1);
      if (this.pendingAudio === 0 && this.snapshot.phase === "speaking") this.set({ phase: "listening" });
    });
    return played.catch(() => false);
  }

  /** Once every clip of an answer has played to the end, tells the server so it is not posted on the task. */
  private confirmWhenPlayed(callId: string, answerId: string, clips: Promise<boolean>[]) {
    void Promise.all(clips).then((done) => {
      if (!done.every(Boolean)) return;
      const sent = voiceCallsApi.played(callId, answerId).catch(() => undefined);
      this.confirmations.add(sent);
      void sent.finally(() => this.confirmations.delete(sent));
    });
  }

  private async runTurn(audio: Blob | null) {
    const callId = this.callId;
    if (!callId) return;
    const abort = new AbortController();
    this.turns.add(abort);
    this.set({ phase: "thinking", activity: audio ? null : "Connecting", reply: "" });
    let endAfter = false;
    let answerId: string | null = null;
    const clips: Promise<boolean>[] = [];
    try {
      await voiceCallsApi.turn(callId, audio, (event: VoiceTurnEvent) => {
        if (abort.signal.aborted) return;
        switch (event.type) {
          case "heard":
            if (event.text) this.set({ heard: event.text });
            break;
          case "status":
            this.set({ activity: event.text });
            break;
          case "say":
            this.set({ reply: this.snapshot.reply ? `${this.snapshot.reply} ${event.text}` : event.text });
            if (event.answerId) answerId = event.answerId;
            // A sentence with no audio can never be heard.
            clips.push(event.audio ? this.enqueueAudio(event.audio) : Promise.resolve(false));
            break;
          case "error":
            this.set({ error: event.text });
            break;
          case "end":
            endAfter = true;
            break;
          case "done":
            break;
        }
      }, abort.signal);
      this.turns.delete(abort);
      if (abort.signal.aborted) return;
      if (answerId) this.confirmWhenPlayed(callId, answerId, clips);
      if (endAfter) {
        await this.playQueue;
        this.teardown();
        this.set({ phase: "ended", activity: null });
        return;
      }
      if (this.turns.size === 0 && this.pendingAudio === 0 && this.snapshot.phase === "thinking") this.set({ phase: "listening", activity: null });
    } catch (error) {
      this.turns.delete(abort);
      if (abort.signal.aborted) return;
      this.fail(error);
    }
  }
}

type AudioSessionType = "auto" | "playback" | "transient" | "transient-solo" | "ambient" | "play-and-record";

/** Sets Safari's audio session type (iOS 16.4 and later); other browsers have none. */
function setPhoneAudioSession(type: AudioSessionType) {
  if (typeof navigator === "undefined") return;
  const session = (navigator as Navigator & { audioSession?: { type: AudioSessionType } }).audioSession;
  if (!session) return;
  try {
    session.type = type;
  } catch {
    // An unsupported type is ignored; the call still works where sound is on.
  }
}
