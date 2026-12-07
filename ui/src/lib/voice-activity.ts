/**
 * A small voice activity detector for hands-free calls: given the microphone
 * level every few milliseconds, says when someone starts talking and when
 * they have finished.
 */

export interface VoiceActivityOptions {
  /** Level (0 to 1, RMS) above which sound counts as speech. */
  threshold: number;
  /** Speech must last this long to count as the start of an utterance. */
  minSpeechMs: number;
  /** This much quiet ends the utterance. */
  endSilenceMs: number;
}

export const DEFAULT_VOICE_ACTIVITY: VoiceActivityOptions = {
  threshold: 0.02,
  minSpeechMs: 120,
  endSilenceMs: 650,
};

export type VoiceActivityEvent = "start" | "end" | null;

export function createVoiceActivityDetector(options: VoiceActivityOptions = DEFAULT_VOICE_ACTIVITY) {
  let speaking = false;
  let loudSince: number | null = null;
  let quietSince: number | null = null;
  return {
    get speaking() {
      return speaking;
    },
    reset() {
      speaking = false;
      loudSince = null;
      quietSince = null;
    },
    /** Feed one level reading; the threshold can be raised while the agent talks. */
    step(level: number, now: number, threshold = options.threshold): VoiceActivityEvent {
      const loud = level >= threshold;
      if (!speaking) {
        if (!loud) {
          loudSince = null;
          return null;
        }
        loudSince ??= now;
        if (now - loudSince >= options.minSpeechMs) {
          speaking = true;
          quietSince = null;
          return "start";
        }
        return null;
      }
      if (loud) {
        quietSince = null;
        return null;
      }
      quietSince ??= now;
      if (now - quietSince >= options.endSilenceMs) {
        speaking = false;
        loudSince = null;
        quietSince = null;
        return "end";
      }
      return null;
    },
  };
}

/** Root mean square of a block of samples (-1 to 1). */
export function rmsLevel(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}
