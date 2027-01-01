import { HttpError } from "../errors.js";

/**
 * Wake a Claude chat (John, 1 Jan 2027): an agent fires the person's Claude
 * scheduled task (formerly a routine) through its API trigger. Claude opens a
 * new Claude Code session on the person's own subscription and answers with
 * the session's claude.ai link, which the agent hands to the person.
 *
 * Set up once on the server (never in the database, never in memory):
 * - GSAM_CLAUDE_WAKE_URL: the task's Fire URL, copied from claude.ai/code/routines
 * - GSAM_CLAUDE_WAKE_TOKEN: the token shown once when the API trigger is made
 *
 * The text arrives in Claude wrapped as an untrusted fire payload, so the
 * task's own saved prompt must say to act on it. Docs:
 * https://code.claude.com/docs/en/routines#add-an-api-trigger
 */

export const CLAUDE_WAKE_BETA = "experimental-cc-routine-2026-04-01";
export const CLAUDE_WAKE_MAX_TEXT = 20_000;
// Claude allows 30 fires an hour per task; stay under it so a busy hour
// never leaves the person's task refusing their own Run now.
export const CLAUDE_WAKE_PER_HOUR = 20;
const FIRE_PATH = /^\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]+\/fire$/;
const TIMEOUT_MS = 20_000;

export type ClaudeWakeConfig = { url: string; token: string };

export type ClaudeWakeResult = { sessionId: string; sessionUrl: string };

export const CLAUDE_WAKE_NOT_SET_UP =
  "Waking a Claude chat is not set up on this server yet. The owner creates a Claude scheduled task with an API trigger and gives the server its Fire URL and token.";

/** Reads the fire URL and token, and refuses any URL that is not Anthropic's fire endpoint. */
export function claudeWakeConfig(env: NodeJS.ProcessEnv = process.env): ClaudeWakeConfig | null {
  const url = env.GSAM_CLAUDE_WAKE_URL?.trim();
  const token = env.GSAM_CLAUDE_WAKE_TOKEN?.trim();
  if (!url || !token) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "api.anthropic.com" || !FIRE_PATH.test(parsed.pathname) || parsed.search) return null;
  return { url: parsed.toString(), token };
}

/** The text Claude receives: who is asking, then the agent's brief. */
export function claudeWakeText(input: { agentName: string; companyName?: string | null; text: string; link?: string | null }) {
  const from = input.companyName ? `${input.agentName} (GSAM, ${input.companyName})` : `${input.agentName} (GSAM)`;
  const lines = [`From: ${from}`];
  if (input.link) lines.push(`GSAM link: ${input.link}`);
  lines.push("", input.text.trim());
  return lines.join("\n");
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export async function fireClaudeWake(config: ClaudeWakeConfig, text: string, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<ClaudeWakeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "anthropic-beta": CLAUDE_WAKE_BETA,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: text.slice(0, CLAUDE_WAKE_MAX_TEXT) }),
      signal: controller.signal,
    });
  } catch {
    throw new HttpError(502, "Claude did not answer the wake. Try again in a minute.");
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401 || response.status === 403) {
    throw new HttpError(502, "Claude refused the wake token. The owner needs to make a new token for the Claude task and give it to the server.");
  }
  if (response.status === 429) throw new HttpError(429, "Claude's hourly limit for this task is reached. Try again later.");
  if (!response.ok) throw new HttpError(502, `Claude could not start the chat (HTTP ${response.status}).`);
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  const sessionId = typeof body?.claude_code_session_id === "string" ? body.claude_code_session_id : null;
  const sessionUrl = typeof body?.claude_code_session_url === "string" ? body.claude_code_session_url : null;
  if (!sessionId || !sessionUrl || !sessionUrl.startsWith("https://claude.ai/")) {
    throw new HttpError(502, "Claude started something but did not return a chat link.");
  }
  return { sessionId, sessionUrl };
}

/** A per-company hourly count, kept in this process. */
export function claudeWakeLimiter(limit = CLAUDE_WAKE_PER_HOUR, now: () => number = Date.now) {
  const fires = new Map<string, number[]>();
  return {
    take(companyId: string) {
      const cutoff = now() - 60 * 60 * 1000;
      const recent = (fires.get(companyId) ?? []).filter((at) => at > cutoff);
      if (recent.length >= limit) {
        fires.set(companyId, recent);
        return false;
      }
      recent.push(now());
      fires.set(companyId, recent);
      return true;
    },
  };
}
