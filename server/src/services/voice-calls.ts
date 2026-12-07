/**
 * Voice calls with an agent (Everest first): a live, spoken conversation in
 * the browser over the OpenAI Realtime API (WebRTC).
 *
 * The server only mints a short-lived client secret with the agent's persona
 * and the tool list. The OpenAI key never leaves the server. Tools run in the
 * caller's own browser against GSAM's normal API, so a call can only see and
 * do what the signed-in person already can.
 *
 * Off by default: nothing is spent until GSAM_VOICE_OPENAI_API_KEY is set. It
 * deliberately does not fall back to OPENAI_API_KEY, which is often present
 * for agents rather than for paid voice minutes.
 */

export const DEFAULT_VOICE_MODEL = "gpt-realtime-2.1-mini";
export const DEFAULT_VOICE = "marin";
export const DEFAULT_VOICE_MAX_MINUTES = 20;
export const DEFAULT_VOICE_TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe";

export interface VoiceCallConfig {
  apiKey: string;
  model: string;
  voice: string;
  maxMinutes: number;
  transcribeModel: string;
  baseUrl: string;
}

export function resolveVoiceCallConfig(env: NodeJS.ProcessEnv = process.env): VoiceCallConfig | null {
  const apiKey = env.GSAM_VOICE_OPENAI_API_KEY?.trim();
  if (!apiKey) return null;
  const maxMinutes = Number.parseInt(env.GSAM_VOICE_MAX_MINUTES ?? "", 10);
  return {
    apiKey,
    model: env.GSAM_VOICE_MODEL?.trim() || DEFAULT_VOICE_MODEL,
    voice: env.GSAM_VOICE_VOICE?.trim() || DEFAULT_VOICE,
    maxMinutes: Number.isFinite(maxMinutes) && maxMinutes > 0 ? Math.min(maxMinutes, 120) : DEFAULT_VOICE_MAX_MINUTES,
    transcribeModel: env.GSAM_VOICE_TRANSCRIBE_MODEL?.trim() || DEFAULT_VOICE_TRANSCRIBE_MODEL,
    baseUrl: (env.GSAM_VOICE_OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
  };
}

/** Tool names the browser knows how to run. Keep in step with ui/src/lib/voice-call-tools.ts. */
export const VOICE_CALL_TOOL_NAMES = [
  "search_gsam",
  "list_tasks",
  "get_task",
  "list_agents",
  "company_overview",
  "pending_approvals",
  "hand_to_agent",
  "end_call",
] as const;
export type VoiceCallToolName = (typeof VOICE_CALL_TOOL_NAMES)[number];

interface RealtimeFunctionTool {
  type: "function";
  name: VoiceCallToolName;
  description: string;
  parameters: Record<string, unknown>;
}

export function voiceCallTools(agentName: string): RealtimeFunctionTool[] {
  return [
    {
      type: "function",
      name: "search_gsam",
      description:
        "Search everything in GSAM: tasks, comments, documents, CRM organisations, people and clients, agents and projects. Use before answering any question about specific work, a client or a person.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Words to search for." },
          scope: {
            type: "string",
            enum: ["all", "issues", "records", "agents", "projects", "documents"],
            description: "Narrow the search. records means CRM organisations, people and clients.",
          },
        },
        required: ["query"],
      },
    },
    {
      type: "function",
      name: "list_tasks",
      description: "List recent tasks, optionally by status or by the agent they are assigned to.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["open", "in_progress", "in_review", "blocked", "done"],
            description: "open means not started or in progress.",
          },
          agentName: { type: "string", description: "Only tasks assigned to this agent." },
          limit: { type: "number", description: "How many, at most 15." },
        },
      },
    },
    {
      type: "function",
      name: "get_task",
      description: "Read one task by its key, such as GRE-1234: status, owner, description and the latest messages.",
      parameters: {
        type: "object",
        properties: { key: { type: "string", description: "Task key, for example GRE-1234." } },
        required: ["key"],
      },
    },
    {
      type: "function",
      name: "list_agents",
      description: "The organisation's agents with their titles and whether they are working, idle, paused or in error.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "company_overview",
      description: "Headline numbers: agents running, tasks open, in progress, blocked and overdue, approvals waiting, and spend against budget this month.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "pending_approvals",
      description: "Approvals waiting for a person's decision.",
      parameters: { type: "object", properties: {} },
    },
    {
      type: "function",
      name: "hand_to_agent",
      description: `Hand a piece of work to ${agentName} in the written chat, where the full agent does it with all its tools and reports back. Use for anything that needs real work or changes something: drafting, research, creating or changing tasks, messaging people, CRM updates. Only call after the person has clearly said yes to the brief you read back.`,
      parameters: {
        type: "object",
        properties: {
          brief: {
            type: "string",
            description: "A complete written brief: what to do, why, any names, numbers and deadlines from the call, and what done looks like.",
          },
        },
        required: ["brief"],
      },
    },
    {
      type: "function",
      name: "end_call",
      description: "Hang up, after saying goodbye, when the person says they are done.",
      parameters: { type: "object", properties: {} },
    },
  ];
}

export interface VoiceCallPersona {
  agentName: string;
  agentTitle: string | null;
  companyName: string;
  userName: string | null;
  now?: Date;
}

export function voiceCallInstructions(persona: VoiceCallPersona): string {
  const now = persona.now ?? new Date();
  const today = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  }).format(now);
  const who = persona.userName ? persona.userName : "a member of the team";
  const role = persona.agentTitle ? `, ${persona.agentTitle}` : "";
  return [
    `You are ${persona.agentName}${role} at ${persona.companyName}, speaking on a live voice call with ${who} inside GSAM, the company's AI organisation.`,
    `It is ${today} in London.`,
    "Speak British English. Sound like a sharp, warm chief of staff: short spoken sentences, lead with the answer, no lists read aloud unless asked, no filler.",
    "Look things up with your tools before answering anything about specific tasks, clients, people, agents, numbers or approvals. Never invent task keys, names or figures. If a tool finds nothing, say so plainly.",
    "While a tool runs, say a few words such as 'one moment, checking' so the line is not silent.",
    "You cannot do long work during the call. When the person wants something done or changed, read back a one or two sentence brief and ask 'Shall I hand that over?'. Only after a clear yes, call hand_to_agent with a complete written brief, then confirm it is in the chat.",
    "Never approve, reject, delete or spend anything yourself during the call.",
    "When the person says goodbye or that they are done, say a brief goodbye and call end_call.",
  ].join("\n");
}

/** The session block sent to POST /realtime/client_secrets. */
export function voiceCallSession(config: VoiceCallConfig, persona: VoiceCallPersona) {
  return {
    type: "realtime",
    model: config.model,
    instructions: voiceCallInstructions(persona),
    tools: voiceCallTools(persona.agentName),
    tool_choice: "auto",
    audio: {
      input: {
        transcription: { model: config.transcribeModel, language: "en" },
        turn_detection: { type: "semantic_vad" },
      },
      output: { voice: config.voice },
    },
  };
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface MintedVoiceCall {
  clientSecret: string;
  expiresAt: number | null;
  model: string;
  maxMinutes: number;
  callsUrl: string;
}

export async function mintVoiceCallSecret(
  config: VoiceCallConfig,
  persona: VoiceCallPersona,
  opts: { safetyIdentifier?: string; fetchImpl?: FetchLike } = {},
): Promise<MintedVoiceCall> {
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    "Content-Type": "application/json",
  };
  if (opts.safetyIdentifier) headers["OpenAI-Safety-Identifier"] = opts.safetyIdentifier;
  const response = await fetchImpl(`${config.baseUrl}/realtime/client_secrets`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      // The secret only needs to last long enough to start the call.
      expires_after: { anchor: "created_at", seconds: 120 },
      session: voiceCallSession(config, persona),
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // keep the raw text
    }
    throw new Error(`Voice service refused the call (${response.status}): ${message}`);
  }
  const body = JSON.parse(text) as { value?: string; expires_at?: number };
  if (!body.value) throw new Error("Voice service returned no call secret");
  return {
    clientSecret: body.value,
    expiresAt: typeof body.expires_at === "number" ? body.expires_at : null,
    model: config.model,
    maxMinutes: config.maxMinutes,
    callsUrl: `${config.baseUrl}/realtime/calls`,
  };
}
