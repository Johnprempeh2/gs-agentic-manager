import { randomUUID } from "node:crypto";
import { VoiceBrain } from "./brain.js";
import type { VoiceCallSettings, VoiceCallSpeechProvider } from "@greatstone/shared";
import { createLocalSpeechClient, createOpenAiSpeechClient, DEFAULT_VOICE_SPEECH_URL, type SpeechClient } from "./speech.js";
import type { VoiceToolContext } from "./tools.js";
import { vocabularyPrompt, type VoiceVocabulary } from "./vocabulary.js";
import { SPOKEN_PERSONALITY } from "./personality.js";

/**
 * Live voice calls held in memory on this server. A call owns one Claude Code
 * process (the brain) and one short-lived board key that its tools use. Both
 * go when the call ends, goes quiet, or reaches its time limit.
 */

export interface ResolvedVoiceCallSettings {
  speech: VoiceCallSpeechProvider;
  speechUrl: string;
  speechToken: string | null;
  voice: string | null;
  openAiKey: string | null;
  brainCommand: string;
  brainModel: string;
  maxMinutes: number;
  idleMinutes: number;
  /** After the call, the agent goes through it in its chat and acts on it. */
  followUp: boolean;
  allowHostApiKey: boolean;
  /** Set by the operator (GSAM_VOICE_CALLS=off): no calls whatever Settings say. */
  operatorOff: boolean;
}

/**
 * The operator's environment gives defaults and secrets; the owner's choices
 * in Settings (instance general settings, voiceCalls) win where set.
 */
export function resolveVoiceCallSettings(env: NodeJS.ProcessEnv = process.env, stored: VoiceCallSettings | undefined = undefined): ResolvedVoiceCallSettings {
  const int = (raw: string | undefined, fallback: number, max: number) => {
    const parsed = Number.parseInt(raw ?? "", 10);
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
  };
  const envSpeech = env.GSAM_VOICE_SPEECH?.trim().toLowerCase();
  const speech: VoiceCallSpeechProvider =
    stored?.speech ?? (envSpeech === "openai" || envSpeech === "off" || envSpeech === "local" ? envSpeech : "local");
  return {
    speech,
    speechUrl: env.GSAM_VOICE_SPEECH_URL?.trim() || DEFAULT_VOICE_SPEECH_URL,
    speechToken: env.GSAM_VOICE_SPEECH_TOKEN?.trim() || null,
    voice: stored?.voice ?? env.GSAM_VOICE_VOICE?.trim() ?? null,
    openAiKey: env.GSAM_VOICE_OPENAI_API_KEY?.trim() || null,
    brainCommand: env.GSAM_VOICE_BRAIN_COMMAND?.trim() || "claude",
    // Haiku answers fastest; sonnet thinks deeper.
    brainModel: stored?.brainModel ?? (env.GSAM_VOICE_BRAIN_MODEL?.trim() || "haiku"),
    maxMinutes: stored?.maxMinutes ?? int(env.GSAM_VOICE_MAX_MINUTES, 30, 120),
    idleMinutes: int(env.GSAM_VOICE_IDLE_MINUTES, 5, 60),
    followUp: stored?.followUp ?? true,
    allowHostApiKey: env.GSAM_VOICE_BRAIN_ALLOW_API_KEY === "true",
    operatorOff: env.GSAM_VOICE_CALLS === "off",
  };
}

export function speechClientFor(settings: ResolvedVoiceCallSettings): SpeechClient | null {
  if (settings.operatorOff || settings.speech === "off") return null;
  if (settings.speech === "openai") {
    return settings.openAiKey ? createOpenAiSpeechClient({ apiKey: settings.openAiKey, voice: settings.voice ?? undefined }) : null;
  }
  return createLocalSpeechClient(settings.speechUrl, { voice: settings.voice ?? undefined, token: settings.speechToken ?? undefined });
}

export async function voiceCallReadiness(settings: ResolvedVoiceCallSettings, speech: SpeechClient | null): Promise<{ ok: boolean; detail?: string }> {
  if (settings.operatorOff) return { ok: false, detail: "Voice calls are switched off on this server" };
  if (settings.speech === "off") return { ok: false, detail: "Voice calls are off in Settings" };
  if (!speech) return { ok: false, detail: "Hosted speech needs GSAM_VOICE_OPENAI_API_KEY on the server" };
  return speech.health();
}

export interface VoicePersona {
  agentName: string;
  agentTitle: string | null;
  companyName: string;
  userName: string | null;
  now?: Date;
}

export function voiceCallSystemPrompt(persona: VoicePersona, vocabulary?: VoiceVocabulary): string {
  const now = persona.now ?? new Date();
  const today = new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London",
  }).format(now);
  const who = persona.userName ?? "a member of the team";
  const role = persona.agentTitle ? `, ${persona.agentTitle}` : "";
  return [
    `You are ${persona.agentName}${role} at ${persona.companyName}, on a live phone-style voice call with ${who} inside GSAM, the company's AI organisation. It is ${today} in London.`,
    "Everything you write is spoken aloud by a text-to-speech voice, the moment you write it.",
    "Talk like a sharp human colleague on the phone. British English. One to three sentences per reply unless asked for more.",
    SPOKEN_PERSONALITY,
    "No markdown, no bullet points, no headings, no emojis, no URLs, no task IDs read as letters unless asked. Say numbers naturally.",
    "Your first words must come instantly: start every reply with a few natural words before anything else, for example 'Sure, let me look.' or 'Good question.', then use tools if you need them, then give the answer.",
    "Use your GSAM tools before answering anything about specific tasks, clients, people, agents, numbers or approvals. Never invent names, keys or figures. If nothing is found, say so.",
    "When the person asks for news on a client or subject, call latest_news first. Say the date of each fact, open work first. Never offer a closed task as the one to watch: say when it closed.",
    "You cannot do long work on the call. When the person wants something done or changed, say back the brief in one sentence and ask if you should hand it over. Only after a clear yes, call hand_to_agent with a complete written brief, then say it is in the chat.",
    "When the person asks you to pull up, send or show a document, task, file or link, find it with your tools and call show_in_chat so it appears in your written chat while you talk, then say it is there.",
    "When the person asks what they need to decide, what is waiting on them or whether anything needs them, call waiting_on_me (not pending_approvals alone): it lists their approvals and the question and confirmation cards on tasks. Say how many and the most important first. A card on a task is answered in the app: offer to show it with show_in_chat using its link.",
    "To get a decision on a pending approval, show it as a card with show_in_chat (approvalId) so they can tap Approve or Reject. If they want to decide by voice, read back exactly what it is and the decision, and only after a clear yes call decide_approval. Never decide on an unclear answer.",
    "Never approve or reject anything without that clear yes, and never delete or spend anything yourself.",
    "If the person interrupts you, drop what you were saying and answer the new point.",
    "When they say goodbye or that they are done, say a short goodbye and call end_call.",
    ...(vocabulary ? [vocabularyPrompt(vocabulary)] : []),
  ].join("\n");
}

export interface TranscriptLine {
  who: "person" | "agent";
  text: string;
  at: Date;
}

/**
 * Every answer the agent spoke on a call, and whether the browser played it
 * to the end. An answer the browser never confirms (cut off, no sound, a
 * dropped line, the call ending first) is posted on the call's task when the
 * call ends, so the person still gets it (GRE-7882).
 */
export class VoiceAnswerLedger {
  private readonly answers: { id: string; text: string; played: boolean }[] = [];
  private waiters: (() => void)[] = [];

  open(): string {
    const id = randomUUID();
    this.answers.push({ id, text: "", played: false });
    return id;
  }

  add(id: string, sentence: string) {
    const answer = this.answers.find((item) => item.id === id);
    if (answer) answer.text = answer.text ? `${answer.text} ${sentence}` : sentence;
  }

  markPlayed(id: string) {
    const answer = this.answers.find((item) => item.id === id);
    if (!answer || answer.played) return;
    answer.played = true;
    if (this.unplayed().length === 0) this.wake();
  }

  /** The text of every answer not played to the end, oldest first. */
  unplayed(): string[] {
    return this.answers.filter((item) => !item.played && item.text).map((item) => item.text);
  }

  /** Waits until every answer has played, or at most this long. */
  settled(maxMs: number): Promise<void> {
    if (this.unplayed().length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.wake(), maxMs);
      timer.unref?.();
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private wake() {
    const waiters = this.waiters;
    this.waiters = [];
    for (const waiter of waiters) waiter();
  }
}

/** The one comment that holds a call's unplayed answers, or null when every answer played. */
export function unplayedAnswersComment(answers: string[]): string | null {
  if (answers.length === 0) return null;
  return ["From the voice call (did not play):", ...answers].join("\n\n").slice(0, 10_000);
}

/** How long a call the agent ended waits for the browser to finish playing its goodbye. */
export const UNPLAYED_ANSWER_GRACE_MS = 20_000;

export interface VoiceCall {
  id: string;
  companyId: string;
  userId: string;
  agentId: string;
  agentName: string;
  boardKeyId: string;
  tools: VoiceToolContext;
  brain: VoiceBrain;
  speech: SpeechClient;
  vocabulary: VoiceVocabulary;
  /** Removes the call's private AI sign-in copy, when it used one. */
  cleanup: (() => Promise<void>) | null;
  startedAt: Date;
  lastActiveAt: Date;
  transcript: TranscriptLine[];
  answers: VoiceAnswerLedger;
  endRequested: boolean;
  handedOffIssueId: string | null;
  followUp: boolean;
  maxMinutes: number;
  idleMinutes: number;
  timer: NodeJS.Timeout;
}

export interface StartVoiceCallInput {
  settings: ResolvedVoiceCallSettings;
  speech: SpeechClient;
  /** Env for the brain (the agent's own AI account), or null to use this machine's sign-in. */
  brainEnv: NodeJS.ProcessEnv | null;
  cleanup: (() => Promise<void>) | null;
  companyId: string;
  userId: string;
  /** The caller's user id and the ids they stand in for, so waiting_on_me keeps only their cards. */
  viewerUserIds?: string[];
  agentId: string;
  persona: VoicePersona;
  boardKey: { id: string; token: string };
  selfBaseUrl: string;
  vocabulary?: VoiceVocabulary;
  /** Posts a message from the agent in its chat with the caller (show_in_chat). */
  onShowInChat?: (message: { body: string; approvalId?: string }) => Promise<void>;
  /** Saves a learned mis-hearing for later calls (remember_term). */
  onRememberTerm?: (heard: string, meant: string) => Promise<void>;
}

export class VoiceCallManager {
  readonly calls = new Map<string, VoiceCall>();
  /** Calls being closed: the browser can still confirm an answer played. */
  private readonly closing = new Map<string, VoiceCall>();

  constructor(
    private readonly onEnded: (call: VoiceCall, reason: string) => Promise<void> | void = () => {},
    /** Runs after the call is closed to the caller, while its brain is still up (the follow-up message). */
    private readonly beforeStop: (call: VoiceCall, reason: string) => Promise<void> | void = () => {},
    /** Posts the comment holding the answers the person never heard, before the call's key goes. */
    private readonly onUnplayed: (call: VoiceCall, comment: string) => Promise<void> | void = () => {},
  ) {}

  start(input: StartVoiceCallInput): VoiceCall {
    const id = randomUUID();
    const { settings } = input;
    const vocabulary: VoiceVocabulary = input.vocabulary ?? { sttPrompt: "", glossary: [], corrections: [] };
    const call: VoiceCall = {
      id,
      companyId: input.companyId,
      userId: input.userId,
      agentId: input.agentId,
      agentName: input.persona.agentName,
      boardKeyId: input.boardKey.id,
      tools: {
        baseUrl: input.selfBaseUrl,
        token: input.boardKey.token,
        companyId: input.companyId,
        agentId: input.agentId,
        agentName: input.persona.agentName,
        viewerUserIds: input.viewerUserIds ?? [input.userId],
        onEndCall: () => {
          call.endRequested = true;
        },
        onHandOff: (issueId) => {
          call.handedOffIssueId = issueId;
        },
        onShowInChat: input.onShowInChat,
        onRememberTerm: async (heard, meant) => {
          call.vocabulary = {
            ...call.vocabulary,
            corrections: [{ heard, meant }, ...call.vocabulary.corrections.filter((item) => item.heard.toLowerCase() !== heard.toLowerCase())],
          };
          await input.onRememberTerm?.(heard, meant);
        },
      },
      brain: new VoiceBrain({
        command: settings.brainCommand,
        model: settings.brainModel,
        systemPrompt: voiceCallSystemPrompt(input.persona, vocabulary),
        mcpUrl: `${input.selfBaseUrl}/api/voice-calls/${id}/mcp`,
        mcpToken: input.boardKey.token,
        // The agent's own AI account comes with its own key or sign-in; this
        // machine's login is used only when the agent has none, and then a
        // stray API key in the server env is never used unless allowed.
        env: input.brainEnv ? { ...process.env, ...input.brainEnv } : undefined,
        allowApiKey: input.brainEnv ? true : settings.allowHostApiKey,
      }),
      speech: input.speech,
      vocabulary,
      cleanup: input.cleanup,
      startedAt: new Date(),
      lastActiveAt: new Date(),
      transcript: [],
      answers: new VoiceAnswerLedger(),
      endRequested: false,
      handedOffIssueId: null,
      followUp: settings.followUp,
      maxMinutes: settings.maxMinutes,
      idleMinutes: settings.idleMinutes,
      timer: setInterval(() => this.sweep(id), 15_000),
    };
    call.timer.unref();
    this.calls.set(id, call);
    call.brain.start();
    return call;
  }

  get(id: string): VoiceCall | undefined {
    return this.calls.get(id);
  }

  /** A live call, or one still closing. */
  getOrClosing(id: string): VoiceCall | undefined {
    return this.calls.get(id) ?? this.closing.get(id);
  }

  touch(call: VoiceCall) {
    call.lastActiveAt = new Date();
  }

  private sweep(id: string) {
    const call = this.calls.get(id);
    if (!call) return;
    const now = Date.now();
    if (now - call.startedAt.getTime() > call.maxMinutes * 60_000) void this.end(id, "time_limit");
    else if (now - call.lastActiveAt.getTime() > call.idleMinutes * 60_000 && !call.brain.answering) void this.end(id, "idle");
  }

  async end(id: string, reason: string) {
    const call = this.calls.get(id);
    if (!call) return;
    this.calls.delete(id);
    this.closing.set(id, call);
    clearInterval(call.timer);
    // When the agent hangs up, the browser is still playing its goodbye.
    const answersSettled = reason === "agent_hung_up" ? call.answers.settled(UNPLAYED_ANSWER_GRACE_MS) : Promise.resolve();
    try {
      try {
        await this.beforeStop(call, reason);
      } catch {
        // A follow-up that fails must never keep the call's process alive.
      }
      call.brain.stop();
      await call.cleanup?.().catch(() => undefined);
      await answersSettled;
      const comment = unplayedAnswersComment(call.answers.unplayed());
      if (comment) {
        try {
          await this.onUnplayed(call, comment);
        } catch {
          // Logged by the caller; the call still closes.
        }
      }
    } finally {
      this.closing.delete(id);
    }
    await this.onEnded(call, reason);
  }

  async endAll(reason = "server_stopping") {
    await Promise.all([...this.calls.keys()].map((id) => this.end(id, reason)));
  }
}

export function transcriptMarkdown(call: Pick<VoiceCall, "agentName" | "startedAt" | "transcript">, endedAt = new Date()): string {
  const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  const minutes = Math.max(1, Math.round((endedAt.getTime() - call.startedAt.getTime()) / 60_000));
  const lines = call.transcript.map((line) => `**${line.who === "person" ? "You" : call.agentName}:** ${line.text}`);
  return [`# Voice call with ${call.agentName}`, "", `${fmt.format(call.startedAt)}, about ${minutes} min.`, "", ...lines, ""].join("\n");
}

/**
 * Asked of the call's brain once the person hangs up: a short written
 * follow-up from the agent, not a recap (the transcript is saved already).
 */
export const FOLLOW_UP_PROMPT = [
  "(The call has ended and the person has hung up. Nothing you write now is spoken.",
  "Write the short follow-up message you would send them in your written chat now, as a sharp colleague would after a call: two to four sentences, natural and warm.",
  "Say what you are doing next and anything you need from them. Do not recap the call or repeat what was said; the transcript is already saved as a document.",
  "No headings, no lists, no sign-off. Do not use tools.",
  "If the call had nothing worth following up, for example it was only a test or you could not hear each other, reply with exactly NONE.)",
].join(" ");

/** The follow-up text to post, or null when the agent had nothing to add. */
export function followUpText(raw: string): string | null {
  const text = raw.trim();
  if (!text || /^none[.!]?$/i.test(text)) return null;
  return text.slice(0, 2000);
}
