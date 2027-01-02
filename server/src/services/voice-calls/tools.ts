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
  /** The caller's user id and the ids they stand in for (an owner also answers `local-board` cards). */
  viewerUserIds?: string[];
  fetchImpl?: FetchLike;
  /** Called by end_call. */
  onEndCall?: () => void;
  /** Called when work is handed to the agent's written chat. */
  onHandOff?: (issueId: string) => void;
  /** Called by show_in_chat: posts a message from the agent in its chat with the caller. */
  onShowInChat?: (message: { body: string; approvalId?: string }) => Promise<void>;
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

/** A GSAM path (not protocol-relative) or an https address, with nothing that breaks a markdown link. */
export function isSafeLink(link: string): boolean {
  if (/[\s()<>]/.test(link)) return false;
  if (link.startsWith("/") && !link.startsWith("//")) return true;
  try {
    return new URL(link).protocol === "https:";
  } catch {
    return false;
  }
}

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

/** Issue-thread cards, in the words the agent says them. */
const CARD_KINDS: Record<string, string> = {
  ask_user_questions: "questions",
  request_confirmation: "confirmation",
  suggest_tasks: "suggested tasks",
  request_steps: "steps to do",
};

/**
 * A pending approval or card that waits on the caller: not one routed to
 * someone else, not one already answered or withdrawn, and not one addressed
 * to another person.
 */
function isWaitingOnCaller(item: Record<string, any>, viewerUserIds: string[] | undefined): boolean {
  if (item.routedTo) return false;
  if (item.subject?.status !== "pending") return false;
  if (item.sourceKind === "approval") return true;
  if (item.sourceKind !== "issue_thread_interaction") return false;
  if (item.subject.metadata?.kind === "ask_agent") return false;
  const audience = item.resolverAudience;
  if (!audience || !viewerUserIds?.length) return true;
  const resolvers: string[] = Array.isArray(audience.resolverUserIds) ? audience.resolverUserIds : [];
  if (resolvers.length) return resolvers.some((id) => viewerUserIds.includes(id));
  return !audience.addresseeUserId || viewerUserIds.includes(audience.addresseeUserId);
}

function ageText(ms: number): string | undefined {
  if (!Number.isFinite(ms)) return undefined;
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return minutes <= 1 ? "just now" : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours === 1 ? "1 hour" : `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

const STATUS_FILTERS: Record<string, string> = {
  open: "backlog,todo,in_progress",
  in_progress: "in_progress",
  in_review: "in_review",
  blocked: "blocked",
  done: "done",
};

/** When a closed task closed. `updatedAt` cannot say this: a bulk change moves it on every task at once (GRE-10670). */
function closedDate(issue: Record<string, any>) {
  if (issue.status === "done") return { completed: issue.completedAt ?? undefined };
  if (issue.status === "cancelled") return { cancelled: issue.cancelledAt ?? undefined };
  return {};
}

/** Null when the caller may not read it, or it has gone. Any other failure is thrown. */
async function readable<T>(request: Promise<T>): Promise<T | null> {
  return request.catch((error: unknown) => {
    if (error instanceof Error && /^GSAM said 40[34]:/.test(error.message)) return null;
    throw error;
  });
}

const NEWS_OPEN_STATUSES = "backlog,todo,in_progress,in_review,blocked";
const NEWS_CLOSED_STATUSES = "done,cancelled";
const NEWS_BATCH = 8;
const NEWS_MAX_READ = 64;

interface NewsItem { at: string; what: string; from?: string; text?: string }
interface NewsTask { issue: Record<string, any>; news: NewsItem[]; date: string }

function commentNews(comment: Record<string, any>, names: Map<string, string>): NewsItem {
  return {
    at: comment.createdAt,
    what: "comment",
    from: comment.authorAgentId ? names.get(comment.authorAgentId) ?? "an agent" : "a person",
    text: String(comment.body ?? "").trim(),
  };
}

function documentNews(document: Record<string, any>): NewsItem {
  return { at: document.updatedAt, what: "document changed", text: document.title ?? document.key };
}

function newsTask(issue: Record<string, any>, news: NewsItem[]): NewsTask {
  news.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  const closed = closedDate(issue);
  return { issue, news, date: news[0]?.at ?? closed.completed ?? closed.cancelled ?? issue.createdAt ?? "" };
}

/**
 * The tasks with the newest news. `updatedAt` is never the date of news, but no
 * news is later than it, so reading can stop once nothing unread can be newer.
 */
async function newestNews(
  issues: Array<Record<string, any>>,
  want: number,
  load: (issue: Record<string, any>) => Promise<NewsTask | null>,
): Promise<NewsTask[]> {
  const queue = [...issues].sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)).slice(0, NEWS_MAX_READ);
  let found: NewsTask[] = [];
  for (let index = 0; index < queue.length; index += NEWS_BATCH) {
    const last = found[want - 1];
    if (last && Date.parse(last.date) >= Date.parse(queue[index]!.updatedAt)) break;
    const batch = await Promise.all(queue.slice(index, index + NEWS_BATCH).map(load));
    found = [...found, ...batch.filter((task): task is NewsTask => !!task)]
      .sort((left, right) => (Date.parse(right.date) || 0) - (Date.parse(left.date) || 0));
  }
  return found.slice(0, want);
}

/** Tasks named after the subject: everything said on them is news about it. */
async function newsOnSubjectTasks(ctx: VoiceToolContext, subject: string, statuses: string, want: number, names: Map<string, string>) {
  const params = new URLSearchParams({
    q: subject, status: statuses, limit: "200", view: "compact", sortField: "updated", sortDir: "desc", excludeRoutineExecutions: "true",
  });
  const words = subject.toLowerCase().split(/\s+/);
  const issues = (await gsam<Array<Record<string, any>>>(ctx, `/companies/${ctx.companyId}/issues?${params}`))
    .filter((issue) => words.every((word) => String(issue.title).toLowerCase().includes(word)));
  return newestNews(issues, want, async (issue) => {
    const [comments, documents] = await Promise.all([
      readable(gsam<Array<Record<string, any>>>(ctx, `/issues/${issue.id}/comments?order=desc&limit=3`)),
      readable(gsam<Array<Record<string, any>>>(ctx, `/issues/${issue.id}/documents`)),
    ]);
    if (!comments || !documents) return null;
    return newsTask(issue, [
      ...comments.filter((comment) => !comment.deletedAt && comment.authorType !== "system").map((comment) => commentNews(comment, names)),
      ...documents.map(documentNews),
    ]);
  });
}

/** Other tasks where a comment or document title names the subject, such as a chat: only that comment, or a document named after it, is news. */
async function newsMentions(ctx: VoiceToolContext, subject: string, statuses: string, want: number, names: Map<string, string>) {
  const searches = await Promise.all(["comments", "documents"].map((scope) => {
    const params = new URLSearchParams({ q: subject, scope, status: statuses, sort: "updated", limit: "20" });
    return gsam<{ results: Array<Record<string, any>> }>(ctx, `/companies/${ctx.companyId}/search?${params}`);
  }));
  const hits = new Map(searches.flatMap((search) => search.results)
    .filter((hit) => hit.issue && !hit.matchedFields?.includes("title"))
    .map((hit) => [hit.issue.id as string, hit]));
  return newestNews([...hits.values()].map((hit) => hit.issue), want, async (issue) => {
    const hit = hits.get(issue.id)!;
    const commentId = /#comment-([0-9a-f-]+)$/i.exec(String(hit.href))?.[1];
    const [full, comment, documents] = await Promise.all([
      readable(gsam<Record<string, any>>(ctx, `/issues/${issue.id}`)),
      commentId ? readable(gsam<Record<string, any>>(ctx, `/issues/${issue.id}/comments/${commentId}`)) : null,
      hit.matchedFields?.includes("document") ? readable(gsam<Array<Record<string, any>>>(ctx, `/issues/${issue.id}/documents`)) : null,
    ]);
    if (!full) return null;
    // The search snippet is the part of a long comment that names the subject.
    const snippet = hit.snippets?.find((candidate: Record<string, any>) => candidate.field === "comment")?.text;
    const news = [
      ...(comment ? [{ ...commentNews(comment, names), ...(snippet ? { text: String(snippet) } : {}) }] : []),
      ...(documents ?? [])
        // A register or log that names the subject somewhere changes for other reasons, so only its title counts.
        .filter((document) => String(document.title ?? "").toLowerCase().includes(subject.toLowerCase()))
        .map(documentNews),
    ];
    return news.length ? newsTask(full, news) : null;
  });
}

function spokenNews(task: NewsTask, items: number, chars: number) {
  return {
    key: task.issue.identifier,
    title: String(task.issue.title).slice(0, 120),
    status: task.issue.status,
    ...closedDate(task.issue),
    news: task.news.slice(0, items).map((item) => ({ ...item, text: item.text?.slice(0, chars) })),
  };
}

export const VOICE_CALL_TOOLS: VoiceToolDefinition[] = [
  {
    name: "latest_news",
    description:
      "The latest news on a client, person, project or subject: the newest comments and document changes, newest first, each with its own date (at). open lists open tasks about it, mentions lists other open tasks or chats that name it, closed lists finished tasks with the date they closed. Use first for \"what is new with\", \"any news on\" or \"where are we with\".",
    inputSchema: {
      type: "object",
      properties: { subject: { type: "string", description: "The client or subject, as short as possible, for example Northwind." } },
      required: ["subject"],
    },
    async run(input, ctx) {
      const subject = str(input.subject);
      if (!subject) throw new Error("subject is required");
      const names = agentNameMap(await listAgents(ctx));
      const [open, mentions, closed] = await Promise.all([
        newsOnSubjectTasks(ctx, subject, NEWS_OPEN_STATUSES, 4, names),
        newsMentions(ctx, subject, NEWS_OPEN_STATUSES, 3, names),
        newsOnSubjectTasks(ctx, subject, NEWS_CLOSED_STATUSES, 3, names),
      ]);
      return {
        open: open.map((task) => spokenNews(task, 2, 350)),
        mentions: mentions.map((task) => spokenNews(task, 1, 250)),
        closed: (closed.length ? closed : await newsMentions(ctx, subject, NEWS_CLOSED_STATUSES, 3, names)).map((task) => spokenNews(task, 1, 200)),
      };
    },
  },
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
      const closed = new Map(await Promise.all(body.results
        .filter((result) => result.issue && NEWS_CLOSED_STATUSES.split(",").includes(result.issue.status))
        .map(async (result) => {
          const issue = await readable(gsam<Record<string, any>>(ctx, `/issues/${result.issue.id}`));
          return [result.issue.id as string, issue ? closedDate(issue) : {}] as const;
        })));
      return body.results.map((result) => ({
        title: result.title,
        type: result.record?.kind ?? result.type,
        key: result.issue?.identifier ?? undefined,
        status: result.issue?.status ?? undefined,
        detail: result.record?.subtitle ?? result.snippet ?? undefined,
        link: typeof result.href === "string" ? result.href : undefined,
        // A task's updatedAt can be a bulk change, so it is not passed on as a date of news.
        ...(result.issue ? closed.get(result.issue.id) : { updated: result.updatedAt ?? undefined }),
      }));
    },
  },
  {
    name: "list_tasks",
    description: "List the most recently updated tasks, optionally by status or by the agent they are assigned to. updated is the last change of any kind, not the date of news.",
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
        ...closedDate(issue),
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
        ...closedDate(issue),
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
        id: approval.id,
        type: approval.type,
        about: str(approval.payload?.title) ?? str(approval.payload?.summary) ?? str(approval.payload?.name) ?? undefined,
        requestedBy: approval.requestedByAgentId ? names.get(approval.requestedByAgentId) ?? "an agent" : "a person",
        since: approval.createdAt,
      }));
    },
  },
  {
    name: "waiting_on_me",
    description:
      "Everything waiting for the person on this call to decide, newest first: approvals and question or confirmation cards on tasks. Use for \"what do I need to decide\", \"what is waiting on me\" or \"anything for me\".",
    inputSchema: { type: "object", properties: {} },
    async run(_input, ctx) {
      // The same feed as the person's Decisions page: already limited to what they may see.
      const [feed, agents] = await Promise.all([
        gsam<{ items: Array<Record<string, any>> }>(ctx, `/companies/${ctx.companyId}/attention?all=true`),
        listAgents(ctx),
      ]);
      const names = agentNameMap(agents);
      const now = Date.now();
      return feed.items
        .filter((item) => isWaitingOnCaller(item, ctx.viewerUserIds))
        .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
        .slice(0, 15)
        .map((item) => {
          const approval = item.sourceKind === "approval";
          const fromAgentId = approval ? item.subject.metadata?.requestedByAgentId : item.subject.metadata?.createdByAgentId;
          return {
            kind: approval ? "approval" : CARD_KINDS[item.subject.metadata?.kind] ?? "card",
            task: item.relatedIssue?.identifier ?? undefined,
            taskTitle: item.relatedIssue?.title ?? undefined,
            about: str(item.subject.title)?.slice(0, 200),
            from: fromAgentId ? names.get(fromAgentId) ?? "an agent" : undefined,
            age: ageText(now - Date.parse(item.createdAt)),
            approvalId: approval ? item.subject.id : undefined,
            link: typeof item.subject.href === "string" ? item.subject.href : undefined,
          };
        });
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
    name: "show_in_chat",
    description:
      "Put something in front of the person in your written chat with them while you talk: links to tasks, documents, files or web pages, a short written note, or an approval card they can tap to approve or reject. Use whenever they ask you to pull something up, send them a link or show them something. Get links from search_gsam (link) or list_tasks, and approval ids from waiting_on_me or pending_approvals.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "A short written note to go with it, for example: Here is the Northwind proposal." },
        links: {
          type: "array",
          description: "What to link: each with a title and a link (a GSAM path starting with / from search results, or an https web address).",
          items: {
            type: "object",
            properties: { title: { type: "string" }, link: { type: "string" } },
            required: ["title", "link"],
          },
        },
        approvalId: { type: "string", description: "A pending approval's id, to show it as a card with Approve and Reject." },
      },
      required: ["message"],
    },
    async run(input, ctx) {
      const message = str(input.message);
      if (!message) throw new Error("message is required");
      const links = (Array.isArray(input.links) ? input.links : [])
        .slice(0, 10)
        .map((item) => ({ title: str((item as Record<string, unknown>)?.title), link: str((item as Record<string, unknown>)?.link) }))
        .filter((item): item is { title: string; link: string } => !!item.title && !!item.link && isSafeLink(item.link));
      const approvalId = str(input.approvalId);
      if (approvalId && !/^[0-9a-f-]{36}$/i.test(approvalId)) throw new Error("approvalId must be an approval's id from pending_approvals");
      if (!ctx.onShowInChat) throw new Error("Showing things in the chat is not available on this call");
      const body = [message.slice(0, 2000), ...(links.length ? ["", ...links.map((item) => `- [${item.title.replace(/[[\]]/g, "")}](${item.link})`)] : [])].join("\n");
      await ctx.onShowInChat({ body, ...(approvalId ? { approvalId } : {}) });
      return { shown: true, links: links.length, approvalCard: !!approvalId };
    },
  },
  {
    name: "decide_approval",
    description:
      "Approve or reject a pending approval for the person, in their name. Only after you have read back exactly what it is and what you will do (\"Approve Mica's homepage publish, yes?\") and they have clearly said yes on this call. Never on an unclear or possibly mis-heard answer: then show it in the chat with show_in_chat so they can tap it instead.",
    inputSchema: {
      type: "object",
      properties: {
        approvalId: { type: "string", description: "The approval's id from pending_approvals." },
        decision: { type: "string", enum: ["approve", "reject"] },
        confirmedByPerson: { type: "boolean", description: "True only if the person clearly said yes after you read the decision back." },
        note: { type: "string", description: "Their reason, if they gave one." },
      },
      required: ["approvalId", "decision", "confirmedByPerson"],
    },
    async run(input, ctx) {
      const approvalId = str(input.approvalId);
      const decision = input.decision === "approve" || input.decision === "reject" ? input.decision : null;
      if (!approvalId || !/^[0-9a-f-]{36}$/i.test(approvalId) || !decision) throw new Error("approvalId and decision (approve or reject) are required");
      if (input.confirmedByPerson !== true) throw new Error("Read the decision back and get a clear yes first, or show it in the chat instead");
      const note = str(input.note);
      await gsam(ctx, `/approvals/${approvalId}/${decision}`, {
        method: "POST",
        body: { decisionNote: `${decision === "approve" ? "Approved" : "Rejected"} by voice on a call with ${ctx.agentName}.${note ? ` ${note.slice(0, 500)}` : ""}` },
      });
      return { ok: true, decision };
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
