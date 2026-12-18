/**
 * Which agent a new chat opens with (GRE-8806). The board picks one in
 * company settings; when none is set, or the one set cannot chat, the team's
 * lead is used. Web and phone both read this, so they open the same agent.
 */

type ChatAgentCandidate = { id: string; role?: string | null; status?: string | null; reportsTo?: string | null };

/** Agents that cannot take a new chat: removed, paused, or not yet approved. */
const NOT_CHATTABLE = new Set(["terminated", "paused", "pending_approval"]);

export function canOpenDefaultChat(agent: { status?: string | null }): boolean {
  return !NOT_CHATTABLE.has(agent.status ?? "");
}

/**
 * The team's lead: a `ceo` agent if there is one, else the top of the org
 * chart (no manager) with the most direct reports. An agent with no reports,
 * such as an on-demand helper, is never the lead. Everest in Greatstone's
 * team; whoever leads on a client install.
 */
export function resolveLeadAgent<T extends ChatAgentCandidate>(agents: readonly T[]): T | null {
  const active = agents.filter((agent) => agent.status !== "terminated");
  const chattable = active.filter(canOpenDefaultChat);
  const ceo = chattable.find((agent) => agent.role === "ceo");
  if (ceo) return ceo;
  const reports = new Map<string, number>();
  for (const agent of active) {
    if (agent.reportsTo) reports.set(agent.reportsTo, (reports.get(agent.reportsTo) ?? 0) + 1);
  }
  const roots = chattable
    .filter((agent) => !agent.reportsTo && (reports.get(agent.id) ?? 0) > 0)
    .sort((a, b) => (reports.get(b.id) ?? 0) - (reports.get(a.id) ?? 0));
  return roots[0] ?? null;
}

export type DefaultChatAgentSource = "setting" | "lead";

/** The company's chosen chat agent when it can chat, else the lead. */
export function resolveDefaultChatAgent<T extends ChatAgentCandidate>(
  agents: readonly T[],
  defaultChatAgentId: string | null | undefined,
): { agent: T; source: DefaultChatAgentSource } | null {
  const chosen = defaultChatAgentId ? agents.find((agent) => agent.id === defaultChatAgentId) : undefined;
  if (chosen && canOpenDefaultChat(chosen)) return { agent: chosen, source: "setting" };
  const lead = resolveLeadAgent(agents);
  return lead ? { agent: lead, source: "lead" } : null;
}

/** GET /companies/:companyId/default-chat-agent */
export interface DefaultChatAgentResponse {
  /** The agent a new chat opens with; null when the company has no agent that can chat. */
  agent: { id: string; name: string; urlKey: string } | null;
  /** "setting" when the board's choice is used, "lead" for the fallback. */
  source: DefaultChatAgentSource | null;
  /** The saved choice, even when it cannot be used now (paused or removed). */
  defaultChatAgentId: string | null;
}
