import { useSyncExternalStore } from "react";
import { SpeechUnavailableError, voiceCallsApi } from "@/api/voiceCalls";
import { preferredVoice } from "@/components/ListenButton";

/**
 * One player for every "Listen" button and the "read replies aloud" switch
 * (GRE-8807). The voice comes from the server, the same one the phone voice
 * notes use; when that install has no speech set up, the device's own voice
 * reads the words instead so the button still does something.
 *
 * A single shared <audio> element matters on iPhone: Safari lets audio start
 * only inside a tap, and after that only on an element that has already
 * played. The first tap plays a moment of silence on the element, which
 * unlocks it for the fetched reply and for every auto-read reply after.
 */

export type ReplySpeechStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface ReplySpeechState {
  status: ReplySpeechStatus;
  /** The reply being read, loading or paused; null when idle. */
  id: string | null;
  /** True while the device voice reads because the server has no speech. */
  deviceVoice: boolean;
  /** True when the server spoke only the first part of a long reply. */
  truncated: boolean;
  error: string | null;
}

export interface SpeakRequest {
  companyId: string;
  /** The message's id: one reply, one audio clip, however many buttons show it. */
  id: string;
  text: string;
}

const IDLE: ReplySpeechState = { status: "idle", id: null, deviceVoice: false, truncated: false, error: null };

// A 24 kHz, 16-bit, one-sample WAV: the quietest thing that counts as playback.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQIAAAAAAA==";

const CLIP_CACHE_MAX = 12;

type Listener = () => void;

class ReplySpeechPlayer {
  private state: ReplySpeechState = IDLE;
  private listeners = new Set<Listener>();
  private audio: HTMLAudioElement | null = null;
  private unlocked = false;
  private fetchAbort: AbortController | null = null;
  /** Fetched clips by reply id, so Listen twice costs one request. */
  private clips = new Map<string, { url: string; truncated: boolean }>();
  private queue: SpeakRequest[] = [];
  private utterance: SpeechSynthesisUtterance | null = null;
  /** Bumped on every start or stop so late events from an older clip are ignored. */
  private generation = 0;

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private set(next: Partial<ReplySpeechState>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  /** True where this browser can play audio at all. */
  get supported(): boolean {
    return typeof window !== "undefined" && typeof window.Audio === "function";
  }

  private element(): HTMLAudioElement {
    if (!this.audio) {
      const audio = new Audio();
      audio.preload = "auto";
      audio.addEventListener("ended", () => this.onEnded());
      audio.addEventListener("error", () => {
        if (this.state.status === "loading" || this.state.status === "playing") this.fail("The audio could not be played.");
      });
      this.audio = audio;
    }
    return this.audio;
  }

  /**
   * Call inside a tap or click: wakes the audio element so later playback,
   * including replies that arrive on their own, is allowed on iPhone.
   */
  unlock() {
    if (this.unlocked || !this.supported) return;
    this.unlocked = true;
    const audio = this.element();
    if (!audio.src) {
      audio.src = SILENT_WAV;
      void audio.play().catch(() => undefined);
    }
  }

  /** Listen to one reply. Pressing again pauses; pressing a paused reply resumes. */
  toggle(request: SpeakRequest) {
    this.unlock();
    if (this.state.id === request.id) {
      if (this.state.status === "playing") return this.pause();
      if (this.state.status === "paused") return this.resume();
      if (this.state.status === "loading") return this.stop();
    }
    this.queue = [];
    void this.start(request);
  }

  /** Read this reply once the current one has finished (the auto-read switch). */
  enqueue(request: SpeakRequest) {
    if (this.state.id === request.id || this.queue.some((entry) => entry.id === request.id)) return;
    if (this.state.status === "idle" || this.state.status === "error") {
      void this.start(request);
    } else {
      this.queue.push(request);
    }
  }

  pause() {
    if (this.state.status !== "playing") return;
    if (this.utterance) {
      window.speechSynthesis.pause();
    } else {
      this.audio?.pause();
    }
    this.set({ status: "paused" });
  }

  resume() {
    if (this.state.status !== "paused") return;
    if (this.utterance) {
      window.speechSynthesis.resume();
    } else {
      void this.audio?.play().catch(() => this.fail("The audio could not be played."));
    }
    this.set({ status: "playing" });
  }

  /** Stops the reply being read and drops anything waiting behind it. */
  stop() {
    this.generation += 1;
    this.queue = [];
    this.fetchAbort?.abort();
    this.fetchAbort = null;
    if (this.utterance) {
      this.utterance = null;
      window.speechSynthesis?.cancel();
    }
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    this.set(IDLE);
  }

  private async start(request: SpeakRequest) {
    this.generation += 1;
    const generation = this.generation;
    this.fetchAbort?.abort();
    if (this.utterance) {
      this.utterance = null;
      window.speechSynthesis?.cancel();
    }
    this.audio?.pause();
    this.set({ status: "loading", id: request.id, deviceVoice: false, truncated: false, error: null });

    let clip = this.clips.get(request.id);
    if (!clip) {
      const abort = new AbortController();
      this.fetchAbort = abort;
      try {
        const spoken = await voiceCallsApi.speak(request.companyId, request.text, abort.signal);
        clip = { url: URL.createObjectURL(spoken.audio), truncated: spoken.truncated };
        this.remember(request.id, clip);
      } catch (error) {
        if (generation !== this.generation) return;
        if (error instanceof SpeechUnavailableError && error.unavailable) {
          this.speakWithDevice(request, generation);
          return;
        }
        this.fail(error instanceof Error ? error.message : "Could not read this aloud.");
        return;
      } finally {
        if (this.fetchAbort === abort) this.fetchAbort = null;
      }
    }
    if (generation !== this.generation) return;

    const audio = this.element();
    audio.src = clip.url;
    try {
      await audio.play();
    } catch {
      if (generation !== this.generation) return;
      this.fail("Tap Listen again to hear this reply.");
      return;
    }
    if (generation !== this.generation) return;
    this.set({ status: "playing", truncated: clip.truncated });
  }

  /** The browser's own voice, for installs with no speech on the server. */
  private speakWithDevice(request: SpeakRequest, generation: number) {
    const synth = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
    if (!synth || typeof window.SpeechSynthesisUtterance !== "function") {
      this.fail("Speech is not set up. Ask for it in Settings > Organisation > Voice calls.");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(plainWords(request.text));
    const voice = preferredVoice(synth.getVoices());
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.onend = () => {
      if (generation !== this.generation) return;
      this.utterance = null;
      this.onEnded();
    };
    utterance.onerror = (event) => {
      if (generation !== this.generation) return;
      if (event.error === "interrupted" || event.error === "canceled") return;
      this.utterance = null;
      this.fail("The device voice could not read this.");
    };
    this.utterance = utterance;
    synth.cancel();
    synth.speak(utterance);
    this.set({ status: "playing", deviceVoice: true });
  }

  private onEnded() {
    const next = this.queue.shift();
    if (next) {
      void this.start(next);
      return;
    }
    this.set(IDLE);
  }

  private fail(message: string) {
    this.queue = [];
    this.set({ status: "error", error: message });
  }

  private remember(id: string, clip: { url: string; truncated: boolean }) {
    this.clips.set(id, clip);
    if (this.clips.size > CLIP_CACHE_MAX) {
      const oldest = this.clips.keys().next().value;
      if (oldest !== undefined) {
        const dropped = this.clips.get(oldest);
        this.clips.delete(oldest);
        if (dropped) URL.revokeObjectURL(dropped.url);
      }
    }
  }
}

/** Markdown and links read badly; the server strips them too, this is for the device voice. */
export function plainWords(text: string): string {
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

export const replySpeech = new ReplySpeechPlayer();

/** The shared player's state, for any button or switch that shows it. */
export function useReplySpeech(): ReplySpeechState {
  return useSyncExternalStore(replySpeech.subscribe, replySpeech.getSnapshot, () => IDLE);
}
