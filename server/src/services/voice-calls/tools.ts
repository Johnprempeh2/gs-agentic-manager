/**
 * GSAM tools for a voice call. Each runs against GSAM's own API over loopback
 * with the caller's call-scoped board key, so a call sees and does exactly
 * what the person who started it could do in the app, nothing more.
 */

import { randomUUID } from "node:crypto";
import { gsamRequest as gsam, type FetchLike } from "./loopback.js";

export interface VoiceToolContext {
  baseUrl: string;
  token: string;
  companyId: string;
  agentId: string;
  agentName: string;
  fetchImpl?: FetchLike;
  /** Called by end_call. */
  onEndCall?: () => void;
  /** Called when work is handed to the agent's written chat. */
  onHandOff?: (issueId: string) => void;
  /** Called by remember_term, to save a learned mis-hearing. */
  onRememberTerm?: (heard: string, meant: string) => Promise<void>;
}

export interface VoiceToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (input: Record<string, unknown>, ctx: VoiceToolContext) => Promise<unknown>;
}

const MAX_RESULT_CHARS = 6000;

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function num(value: unknown, fallback: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), max) : fallback;
}

interface AgentRow { id: string; name: string; title: string | null; status: string; role?: string }

async function listAgents(ctx: VoiceToolContext) {
  return gsam<AgentRow[]>(ctx, `/companies/${ctx.companyId}/agents`);
}

function agentNameMap(agents: AgentRow[]) {
  return new Map(agents.map((agent) => [agent.id, agent.name]));
}

const STATUS_FILTERS: Record<string, string> = {
  open: "backlog,todo,in_progress",
  in_progress: "in_progress",
  in_review: "in_review",
  blocked: "blocked",
  done: "done",
};

export const VOICE_CALL_TOOLS: VoiceToolDefinition[] = [
  {
    name: "search_gsam",
    description:
      "Search everything in GSAM: tasks, comments, documents, CRM organisations, people and clients, agents and projects. Use before answering any question about specific work, a client or a person.",
    inputSchema: {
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
    async run(input, ctx) {
      const query = str(input.query);
      if (!query) throw new Error("query is required");
      const params = new URLSearchParams({ q: query, limit: "8" });
      const scope = str(input.scope);
      if (scope) params.set("scope", scope);
      const body = await gsam<{ results: Array<Record<string, any>> }>(ctx, `/companies/${ctx.companyId}/search?${params}`);
      return body.results.map((result) => ({
        title: result.title,
        type: result.record?.kind ?? result.type,
        key: result.issue?.identifier ?? undefined,
        status: result.issue?.status ?? undefined,
        detail: result.record?.subtitle ?? result.snippet ?? undefined,
        updated: result.updatedAt ?? undefined,
      }));
    },
  },
  {
    name: "list_tasks",
    description: "List the most recently updated tasks, optionally by status or by the agent they are assigned to.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: Object.keys(STATUS_FILTERS), description: "open means not started or in progress." },
        agentName: { type: "string", description: "Only tasks assigned to this agent." },
        limit: { type: "number", description: "How many, at most 15. Default 8." },
      },
    },
    async run(input, ctx) {
      const agents = await listAgents(ctx);
      const params = new URLSearchParams({ limit: String(num(input.limit, 8, 15)), sortField: "updated", sortDir: "desc", excludeParked: "true" });
      const status = str(input.status);
      if (status && STATUS_FILTERS[status]) params.set("status", STATUS_FILTERS[status]);
      const agentName = str(input.agentName)?.toLowerCase();
      if (agentName) {
        const match = agents.find((agent) => agent.name.toLowerCase() === agentName)
          ?? agents.find((agent) => agent.name.toLowerCase().includes(agentName));
        if (!match) return { error: `No agent called ${input.agentName}`, agents: agents.map((agent) => agent.name) };
        params.set("assigneeAgentId", match.id);
      }
      const names = agentNameMap(agents);
      const issues = await gsam<Array<Record<string, any>>>(ctx, `/companies/${ctx.companyId}/issues?${params}`);
      return issues.map((issue) => ({
        key: issue.identifier,
        title: issue.title,
        status: issue.status,
        priority: issue.priority,
        owner: issue.assigneeAgentId ? names.get(issue.assigneeAgentId) ?? "an agent" : issue.assigneeUserId ? "a person" : "nobody",
        due: issue.dueDate ?? undefined,
        updated: issue.updatedAt,
      }));
    },
  },
  {
    name: "get_task",
    description: "Read one task by its key, such as GRE-1234: status, owner, description and the latest messages.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string", description: "Task key, for example GRE-1234." } },
      required: ["key"],
    },
    async run(input, ctx) {
      const key = str(input.key)?.toUpperCase().replace(/\s+/g, "");
      if (!key) throw new Error("key is required");
      const [issue, agents] = await Promise.all([
        gsam<Record<string, any>>(ctx, `/issues/${encodeURIComponent(key)}`),
        listAgents(ctx),
      ]);
      if (issue.companyId !== ctx.companyId) throw new Error("That task is in another organisation");
      const comments = await gsam<Array<Record<string, any>>>(ctx, `/issues/${issue.id}/comments?order=desc&limit=4`);
      const names = agentNameMap(agents);
      return {
        key: issue.identifier,
        title: issue.title,
        status: issue.status,
        priority: issue.priority,
        owner: issue.assigneeAgentId ? names.get(issue.assigneeAgentId) ?? "an agent" : issue.assigneeUserId ? "a person" : "nobody",
        due: issue.dueDate ?? undefined,
        description: typeof issue.description === "string" ? issue.description.slice(0, 1200) : undefined,
        latestMessages: comments.reverse().map((comment) => ({
          from: comment.authorAgentId ? names.get(comment.authorAgentId) ?? "an agent" : "a person",
          at: comment.createdAt,
          text: String(comment.body ?? "").slice(0, 600),
        })),
      };
    },
  },
  {
    name: "list_agents",
    description: "The organisation's agents with their titles and whether they are working, idle, paused or in error.",
    inputSchema: { type: "object", properties: {} },
    async run(_input, ctx) {
      const agents = await listAgents(ctx);
      return agents.map((agent) => ({ name: agent.name, title: agent.title, status: agent.status }));
    },
  },
  {
    name: "company_overview",
    description: "Headline numbers: agents running, tasks open, in progress, blocked and overdue, approvals waiting, and spend against budget this month.",
    inputSchema: { type: "object", properties: {} },
    async run(_input, ctx) {
      const summary = await gsam<Record<string, any>>(ctx, `/companies/${ctx.companyId}/dashboard`);
      return {
        agents: summary.agents,
        tasks: summary.tasks,
        approvalsWaiting: summary.pendingApprovals,
        spendThisMonth: summary.costs
          ? { spentPounds: (summary.costs.monthSpendCents ?? 0) / 100, budgetPounds: (summary.costs.monthBudgetCents ?? 0) / 100 }
          : undefined,
      };
    },
  },
  {
    name: "pending_approvals",
    description: "Approvals waiting for a person's decision.",
    inputSchema: { type: "object", properties: {} },
    async run(_input, ctx) {
      const [approvals, agents] = await Promise.all([
        gsam<Array<Record<string, any>>>(ctx, `/companies/${ctx.companyId}/approvals?status=pending`),
        listAgents(ctx),
      ]);
      const names = agentNameMap(agents);
      return approvals.slice(0, 12).map((approval) => ({
        type: approval.type,
        about: str(approval.payload?.title) ?? str(approval.payload?.summary) ?? str(approval.payload?.name) ?? undefined,
        requestedBy: approval.requestedByAgentId ? names.get(approval.requestedByAgentId) ?? "an agent" : "a person",
        since: approval.createdAt,
      }));
    },
  },
  {
    name: "hand_to_agent",
    description:
      "Hand a piece of work to the agent's written chat, where the full agent does it with all its tools and reports back. Use for anything that needs real work or changes something: drafting, research, creating or changing tasks, messaging people, CRM updates. Only call after the person has clearly said yes to the brief you read back.",
    inputSchema: {
      type: "object",
      properties: {
        brief: {
          type: "string",
          description: "A complete written brief: what to do, why, any names, numbers and deadlines from the call, and what done looks like.",
        },
      },
      required: ["brief"],
    },
    async run(input, ctx) {
      const brief = str(input.brief);
      if (!brief) throw new Error("brief is required");
      const chat = await gsam<{ id: string; identifier?: string }>(ctx, `/companies/${ctx.companyId}/chats/${encodeURIComponent(ctx.agentId)}`, { method: "POST", body: {} });
      await gsam(ctx, `/issues/${chat.id}/comments`, { method: "POST", body: { body: `From our call:\n\n${brief}`, clientRequestId: randomUUID() } });
      ctx.onHandOff?.(chat.id);
      return { handedTo: ctx.agentName, where: "your written chat", ok: true };
    },
  },
  {
    name: "remember_term",
    description:
      "Save a word speech-to-text mis-heard and what the person really said, so every later call hears it right. Use when the person corrects a mis-heard name or term, or confirms an unclear word meant a known name.",
    inputSchema: {
      type: "object",
      properties: {
        heard: { type: "string", description: "What speech-to-text wrote, e.g. strata freak." },
        meant: { type: "string", description: "What the person said, spelt properly, e.g. Strata Freight." },
      },
      required: ["heard", "meant"],
    },
    async run(input, ctx) {
      const heard = str(input.heard)?.slice(0, 80);
      const meant = str(input.meant)?.slice(0, 80);
      if (!heard || !meant) throw new Error("heard and meant are required");
      if (heard.toLowerCase() === meant.toLowerCase()) return { ok: true, unchanged: true };
      if (!ctx.onRememberTerm) throw new Error("Learning words is not available on this call");
      await ctx.onRememberTerm(heard, meant);
      return { ok: true, remembered: { heard, meant } };
    },
  },
  {
    name: "end_call",
    description: "Hang up, after saying goodbye, when the person says they are done.",
    inputSchema: { type: "object", properties: {} },
    async run(_input, ctx) {
      ctx.onEndCall?.();
      return { ok: true };
    },
  },
];

export async function runVoiceTool(name: string, input: Record<string, unknown>, ctx: VoiceToolContext): Promise<{ text: string; isError: boolean }> {
  const tool = VOICE_CALL_TOOLS.find((candidate) => candidate.name === name);
  if (!tool) return { text: `Unknown tool ${name}`, isError: true };
  try {
    const result = await tool.run(input ?? {}, ctx);
    const text = JSON.stringify(result);
    return { text: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…(cut)` : text, isError: false };
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}
