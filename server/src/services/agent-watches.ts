import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, inArray, isNull, lte, ne, or } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agentWatches, agents, issueComments, issues, pipelineCaseEvents, pipelineCases, pipelineStages } from "@greatstone/db";
import { AGENT_WATCH_MAX_ACTIVE_PER_AGENT, type AgentWatch, type CreateAgentWatch } from "@greatstone/shared";
import { notFound, tooManyRequests, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import { agentMessageService } from "./agent-messages.js";
import { ATTENTION_IDLE_MS, attentionState, isQuietHours, quietHoursEnd, type AttentionEvent } from "./attention-watch.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "./issue-assignment-wakeup.js";
import { issueService } from "./issues.js";
import { guardedRemoteHttpFetch } from "./remote-http-fetch.js";

/**
 * Watches (ideas lab, 11 Dec 2026): "keep an eye on it". A person texts
 * Everest "tell me when Ben replies on the proposal task", "watch the BA081
 * status page until it says Landed", "tell me when the Acme deal moves".
 * Everest sets a watch. The server checks it with plain code, so a check
 * costs no AI, and only when the thing changed does it wake Everest (who
 * decides what to say) or send the person a short note directly.
 *
 * Like OpenClaw's heartbeat and Hermes's monitor mode, but scoped to the
 * company and wired into the org chart, approvals and Messages.
 */

export const AGENT_WATCH_ISSUE_ORIGIN_KIND = "agent_watch";
const DEFAULT_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 6;
const PAGE_BYTES = 1_500_000;
const SNAPSHOT_TEXT = 20_000;
const SWEEP_BATCH = 20;

type WatchRow = typeof agentWatches.$inferSelect;

export interface WatchCheck {
  fingerprint: string;
  snapshot: Record<string, unknown>;
}

/** What a fired watch says changed, in plain words. */
export interface WatchChange {
  summary: string;
  detail: string[];
}

export type PageFetch = (url: string) => Promise<{ status: number; body: string }>;

const guardError = (message: string, code: string) => Object.assign(new Error(message), { code });

export const guardedPageFetch: PageFetch = async (url) => {
  const response = await guardedRemoteHttpFetch(
    url,
    {
      method: "GET",
      headers: { accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5", "user-agent": "Mozilla/5.0 (compatible; GS Agentic Manager watch)" },
      signal: AbortSignal.timeout(20_000),
    },
    { error: guardError, connectTimeoutMs: 8_000, responseTimeoutMs: 15_000 },
  );
  const reader = response.body?.getReader();
  if (!reader) return { status: response.status, body: "" };
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return { status: response.status, body: Buffer.concat(chunks).toString("utf8") };
};

/** Visible text of a page: scripts, styles and tags out, whitespace folded, one block per line. */
export function pageText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

/** The page check: with `contains`, only whether the text is there; without it, the whole visible text. */
export function pageCheck(text: string, contains?: string): WatchCheck {
  const clipped = text.slice(0, SNAPSHOT_TEXT);
  if (contains) {
    const present = text.toLowerCase().includes(contains.toLowerCase());
    let excerpt: string | null = null;
    if (present) {
      const at = text.toLowerCase().indexOf(contains.toLowerCase());
      excerpt = text.slice(Math.max(0, at - 120), at + contains.length + 120).replace(/\n/g, " ");
    }
    return { fingerprint: present ? "present" : "absent", snapshot: { present, excerpt } };
  }
  return { fingerprint: sha(text), snapshot: { text: clipped } };
}

/** Lines that are new in `next`, so a page change can be told in a sentence. */
export function newLines(previous: string, next: string, limit = 6): string[] {
  const before = new Set(previous.split("\n"));
  return next.split("\n").filter((line) => line.length > 2 && !before.has(line)).slice(0, limit).map((line) => line.slice(0, 240));
}

export function describeChange(watch: Pick<WatchRow, "kind" | "label" | "target">, previous: Record<string, unknown> | null, next: Record<string, unknown>): WatchChange {
  if (watch.kind === "page") {
    const contains = typeof watch.target.contains === "string" ? watch.target.contains : null;
    if (contains) {
      return next.present
        ? { summary: `"${contains}" now shows on the page.`, detail: next.excerpt ? [`…${String(next.excerpt)}…`] : [] }
        : { summary: `"${contains}" is no longer on the page.`, detail: [] };
    }
    const added = newLines(String(previous?.text ?? ""), String(next.text ?? ""));
    return { summary: "The page changed.", detail: added.length ? added.map((line) => `New: ${line}`) : ["Text was removed or reordered."] };
  }
  if (watch.kind === "task") {
    const detail: string[] = [];
    if (previous?.status !== next.status) detail.push(`Status: ${String(previous?.status ?? "?")} to ${String(next.status)}.`);
    if (next.latestCommentId && previous?.latestCommentId !== next.latestCommentId) {
      detail.push(`New comment${next.latestCommentAuthor ? ` from ${String(next.latestCommentAuthor)}` : ""}: ${String(next.latestCommentBody ?? "").slice(0, 300)}`);
    }
    return { summary: `${String(next.identifier ?? "The task")} changed.`, detail };
  }
  const detail: string[] = [];
  if (previous?.stage !== next.stage) detail.push(`Stage: ${String(previous?.stage ?? "?")} to ${String(next.stage)}.`);
  if (next.closed && !previous?.closed) detail.push(`Closed as ${String(next.closed)}.`);
  if (next.latestEventId && previous?.latestEventId !== next.latestEventId && !detail.length) detail.push(`New activity: ${String(next.latestEventType ?? "update")}.`);
  return { summary: `${String(next.title ?? "The deal")} moved.`, detail };
}

function toApi(row: WatchRow): AgentWatch {
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    target: row.target,
    onChange: row.onChange,
    userId: row.userId,
    instructions: row.instructions,
    everyMinutes: row.everyMinutes,
    once: row.once,
    status: row.status,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: row.nextCheckAt.toISOString(),
    lastFiredAt: row.lastFiredAt?.toISOString() ?? null,
    fireCount: row.fireCount,
    lastError: row.lastError,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AgentWatchDeps {
  fetchPage?: PageFetch;
  heartbeat?: IssueAssignmentWakeupDeps | null;
  sendMessage?: (companyId: string, agentId: string, input: { userId: string; body: string; subjectKey: string }) => Promise<unknown>;
  /** Throws unless the agent may message this person. */
  assertMayMessage?: (companyId: string, agentId: string, userId: string) => Promise<unknown>;
  now?: () => Date;
}

export function agentWatchService(db: Db, deps: AgentWatchDeps = {}) {
  const fetchPage = deps.fetchPage ?? guardedPageFetch;
  const now = deps.now ?? (() => new Date());
  const assertMayMessage = deps.assertMayMessage
    ?? ((companyId: string, agentId: string, userId: string) => agentMessageService(db).listChats(companyId, agentId, userId));
  const sendMessage = deps.sendMessage
    ?? ((companyId, agentId, input) =>
      agentMessageService(db).send(companyId, agentId, { userId: input.userId, body: input.body, priority: "normal", subjectKey: input.subjectKey }));

  async function check(row: WatchRow): Promise<WatchCheck> {
    if (row.kind === "page") {
      const url = String(row.target.url);
      const page = await fetchPage(url);
      if (page.status >= 400) throw new Error(`The page answered ${page.status}`);
      const text = /<html|<body|<div|<p[\s>]/i.test(page.body) ? pageText(page.body) : page.body.trim();
      return pageCheck(text, typeof row.target.contains === "string" ? row.target.contains : undefined);
    }
    if (row.kind === "task") {
      const issueId = String(row.target.issueId);
      const [issue] = await db
        .select({ id: issues.id, identifier: issues.identifier, title: issues.title, status: issues.status })
        .from(issues)
        .where(and(eq(issues.companyId, row.companyId), eq(issues.id, issueId)))
        .limit(1);
      if (!issue) throw new Error("The task no longer exists");
      const [latest] = await db
        .select({ id: issueComments.id, body: issueComments.body, authorAgentId: issueComments.authorAgentId, authorUserId: issueComments.authorUserId })
        .from(issueComments)
        .where(and(eq(issueComments.issueId, issueId), or(isNull(issueComments.authorAgentId), ne(issueComments.authorAgentId, row.agentId))))
        .orderBy(desc(issueComments.createdAt), desc(issueComments.id))
        .limit(1);
      let author: string | null = null;
      if (latest?.authorAgentId) {
        const [agent] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, latest.authorAgentId)).limit(1);
        author = agent?.name ?? null;
      } else if (latest?.authorUserId) {
        author = "a person";
      }
      const snapshot = {
        identifier: issue.identifier ?? issue.title,
        status: issue.status,
        latestCommentId: latest?.id ?? null,
        latestCommentAuthor: author,
        latestCommentBody: latest?.body?.slice(0, 600) ?? null,
      };
      return { fingerprint: `${issue.status}:${latest?.id ?? "-"}`, snapshot };
    }
    const caseId = String(row.target.caseId);
    const [deal] = await db
      .select({ id: pipelineCases.id, title: pipelineCases.title, stage: pipelineStages.name, terminalKind: pipelineCases.terminalKind })
      .from(pipelineCases)
      .innerJoin(pipelineStages, eq(pipelineStages.id, pipelineCases.stageId))
      .where(and(eq(pipelineCases.companyId, row.companyId), eq(pipelineCases.id, caseId)))
      .limit(1);
    if (!deal) throw new Error("The deal no longer exists");
    const [event] = await db
      .select({ id: pipelineCaseEvents.id, type: pipelineCaseEvents.type })
      .from(pipelineCaseEvents)
      .where(eq(pipelineCaseEvents.caseId, caseId))
      .orderBy(desc(pipelineCaseEvents.createdAt), desc(pipelineCaseEvents.id))
      .limit(1);
    return {
      fingerprint: `${deal.stage}:${deal.terminalKind ?? "-"}:${event?.id ?? "-"}`,
      snapshot: { title: deal.title, stage: deal.stage, closed: deal.terminalKind, latestEventId: event?.id ?? null, latestEventType: event?.type ?? null },
    };
  }

  async function fire(row: WatchRow, change: WatchChange) {
    const lines = [change.summary, ...change.detail];
    if (row.onChange === "message" && row.userId) {
      await sendMessage(row.companyId, row.agentId, {
        userId: row.userId,
        subjectKey: `watch-${row.id}`,
        body: [`👀 ${row.label}`, ...lines, ...(row.target.url ? [String(row.target.url)] : [])].join("\n"),
      });
      return;
    }
    const issue = await issueService(db).create(row.companyId, {
      title: `Watch: ${row.label}`.slice(0, 240),
      description: [
        `A watch you set has fired. ${change.summary}`,
        "",
        ...change.detail.map((line) => `- ${line}`),
        "",
        `What you watch: ${row.kind}${row.target.url ? ` ${String(row.target.url)}` : ""}${row.target.contains ? ` (until it says "${String(row.target.contains)}")` : ""}.`,
        row.instructions ? `What you asked to do when it fires: ${row.instructions}` : "Decide whether this matters. If it does, tell the person it is for with `messaging_send`; if not, do nothing.",
        row.userId ? `It is for person \`${row.userId}\`.` : "",
        row.once ? "This watch has now stopped." : `The watch keeps running (every ${row.everyMinutes} minutes). Stop it with \`DELETE /api/agents/me/watches/${row.id}\` once it has done its job.`,
        "",
        "Close this task with one line on what you did.",
      ].filter((line) => line !== "").join("\n"),
      status: "todo",
      priority: "medium",
      assigneeAgentId: row.agentId,
      originKind: AGENT_WATCH_ISSUE_ORIGIN_KIND,
      originId: row.id,
      idempotencyKey: `${AGENT_WATCH_ISSUE_ORIGIN_KIND}:${row.id}:${row.fireCount + 1}`,
    });
    if (deps.heartbeat) {
      await queueIssueAssignmentWakeup({
        heartbeat: deps.heartbeat,
        issue,
        reason: "issue_assigned",
        mutation: "create",
        contextSource: "agent_watch.fired",
        requestedByActorType: "system",
      });
    }
  }

  /** An attention watch's events, told in one task and one wake. */
  async function fireAttention(row: WatchRow, events: AttentionEvent[], fireNumber: number) {
    const issue = await issueService(db).create(row.companyId, {
      title: `${row.label}: ${events.length === 1 ? events[0]!.summary : `${events.length} updates`}`.slice(0, 240),
      description: [
        `Things that matter to the person this watch is for happened just now (${events.length}).`,
        "",
        ...events.map((event) => `- ${event.urgent ? "**Urgent.** " : ""}${event.summary}${event.issueId ? ` (task \`${event.issueId}\`)` : ""}`),
        "",
        row.instructions ?? "Tell the person what changed and what they need to do, in one short message with `messaging_send`. Skip anything they already know.",
        row.userId ? `It is for person \`${row.userId}\`.` : "",
        "",
        "Close this task with one line on what you did.",
      ].filter((line) => line !== "").join("\n"),
      status: "todo",
      priority: events.some((event) => event.urgent) ? "high" : "medium",
      assigneeAgentId: row.agentId,
      originKind: AGENT_WATCH_ISSUE_ORIGIN_KIND,
      originId: row.id,
      idempotencyKey: `${AGENT_WATCH_ISSUE_ORIGIN_KIND}:${row.id}:${fireNumber}`,
    });
    if (!deps.heartbeat) return;
    const attentionEvents = events.map(({ kind, summary, urgent, issueId, at }) => ({ kind, summary, urgent, issueId, at }));
    await deps.heartbeat.wakeup(row.agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "attention_events",
      idempotencyKey: `${AGENT_WATCH_ISSUE_ORIGIN_KIND}:${row.id}:${fireNumber}`,
      requestedByActorType: "system",
      requestedByActorId: "agent_watch",
      payload: { issueId: issue.id, mutation: "create", attentionEvents },
      contextSnapshot: { issueId: issue.id, source: "agent_watch.attention", attentionEvents },
    });
  }

  /** Not polled: sends what events queued, after the 5-minute window, outside quiet hours unless urgent. */
  async function runAttention(row: WatchRow) {
    const at = now();
    const idle = new Date(at.getTime() + ATTENTION_IDLE_MS);
    const claimed = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(agentWatches).where(eq(agentWatches.id, row.id)).for("update");
      if (!locked || locked.nextCheckAt > at || !["active", "failing"].includes(locked.status)) return { outcome: "unchanged" as const };
      const state = attentionState(locked.lastSnapshot);
      if (!state.pending.length) {
        await tx.update(agentWatches).set({ lastCheckedAt: at, nextCheckAt: idle, updatedAt: at }).where(eq(agentWatches.id, row.id));
        return { outcome: "unchanged" as const };
      }
      if (isQuietHours(at) && !state.pending.some((event) => event.urgent)) {
        await tx.update(agentWatches).set({ lastCheckedAt: at, nextCheckAt: quietHoursEnd(at), updatedAt: at }).where(eq(agentWatches.id, row.id));
        return { outcome: "held" as const };
      }
      await tx.update(agentWatches).set({
        lastSnapshot: { pending: [], seen: state.seen },
        lastCheckedAt: at,
        nextCheckAt: idle,
        lastFiredAt: at,
        fireCount: locked.fireCount + 1,
        failureCount: 0,
        lastError: null,
        status: "active",
        updatedAt: at,
      }).where(eq(agentWatches.id, row.id));
      return { outcome: "fired" as const, events: state.pending, fireNumber: locked.fireCount + 1 };
    });
    if (claimed.outcome !== "fired") return claimed.outcome;
    try {
      await fireAttention(row, claimed.events, claimed.fireNumber);
    } catch (error) {
      logger.warn({ err: error, watchId: row.id }, "an attention watch had events but could not wake its agent");
    }
    return "fired" as const;
  }

  async function runOne(row: WatchRow) {
    const at = now();
    if (row.expiresAt && row.expiresAt <= at) {
      await db.update(agentWatches).set({ status: "done", updatedAt: at }).where(eq(agentWatches.id, row.id));
      return "expired" as const;
    }
    if (row.kind === "attention") return runAttention(row);
    const nextCheckAt = new Date(at.getTime() + row.everyMinutes * 60_000);
    let result: WatchCheck;
    try {
      result = await check(row);
    } catch (error) {
      const failures = row.failureCount + 1;
      const backoff = Math.min(row.everyMinutes * 2 ** Math.min(failures, 5), 24 * 60);
      await db.update(agentWatches).set({
        failureCount: failures,
        lastError: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
        lastCheckedAt: at,
        nextCheckAt: new Date(at.getTime() + backoff * 60_000),
        status: failures >= MAX_FAILURES ? "failing" : row.status,
        updatedAt: at,
      }).where(eq(agentWatches.id, row.id));
      return "failed" as const;
    }
    const base = { lastCheckedAt: at, nextCheckAt, failureCount: 0, lastError: null, updatedAt: at };
    if (row.fingerprint === null) {
      // First look: remember how it is now. A `contains` watch whose text is already there fires at once.
      const alreadyThere = row.kind === "page" && result.fingerprint === "present";
      if (!alreadyThere) {
        await db.update(agentWatches).set({ ...base, fingerprint: result.fingerprint, lastSnapshot: result.snapshot }).where(eq(agentWatches.id, row.id));
        return "baseline" as const;
      }
    } else if (row.fingerprint === result.fingerprint) {
      await db.update(agentWatches).set(base).where(eq(agentWatches.id, row.id));
      return "unchanged" as const;
    }
    const change = describeChange(row, row.lastSnapshot ?? null, result.snapshot);
    // Claim the change first, so two sweeps never fire the same change twice.
    const claimed = await db
      .update(agentWatches)
      .set({
        ...base,
        fingerprint: result.fingerprint,
        lastSnapshot: result.snapshot,
        lastFiredAt: at,
        fireCount: row.fireCount + 1,
        status: row.once ? "done" : row.status === "failing" ? "active" : row.status,
      })
      .where(and(eq(agentWatches.id, row.id), eq(agentWatches.fireCount, row.fireCount)))
      .returning({ id: agentWatches.id });
    if (!claimed.length) return "unchanged" as const;
    try {
      await fire(row, change);
    } catch (error) {
      logger.warn({ err: error, watchId: row.id }, "a watch changed but could not wake its agent or message the person");
    }
    return "fired" as const;
  }

  return {
    async create(companyId: string, agentId: string, input: CreateAgentWatch, meta: { runId?: string | null } = {}): Promise<AgentWatch> {
      const [{ value: active }] = await db
        .select({ value: count() })
        .from(agentWatches)
        .where(and(eq(agentWatches.companyId, companyId), eq(agentWatches.agentId, agentId), inArray(agentWatches.status, ["active", "failing"])));
      if (active >= AGENT_WATCH_MAX_ACTIVE_PER_AGENT) {
        throw tooManyRequests(`You already have ${active} watches running. Stop one you no longer need first.`);
      }
      if (input.kind === "task") {
        const [issue] = await db.select({ id: issues.id }).from(issues)
          .where(and(eq(issues.companyId, companyId), eq(issues.id, String(input.target.issueId)))).limit(1);
        if (!issue) throw notFound("No task with that id in this company");
      }
      if (input.kind === "deal") {
        const [deal] = await db.select({ id: pipelineCases.id }).from(pipelineCases)
          .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.id, String(input.target.caseId)))).limit(1);
        if (!deal) throw notFound("No deal with that id in this company");
      }
      if (input.kind === "attention") {
        // One per person: setting it again returns the one already running.
        const [existing] = await db.select().from(agentWatches).where(and(
          eq(agentWatches.companyId, companyId),
          eq(agentWatches.agentId, agentId),
          eq(agentWatches.kind, "attention"),
          eq(agentWatches.userId, String(input.userId)),
          inArray(agentWatches.status, ["active", "failing"]),
        )).limit(1);
        if (existing) return toApi(existing);
        // It wakes the agent to text this person, so the agent must be allowed to.
        await assertMayMessage(companyId, agentId, String(input.userId));
      }
      if (input.onChange === "message" && input.userId) {
        // Fails fast with the same 403/404 a send would, so the agent learns now, not when it fires.
        await assertMayMessage(companyId, agentId, input.userId);
      }
      const at = now();
      const attention = input.kind === "attention";
      // An attention watch runs until stopped, unless it is given an end.
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : attention ? null : new Date(at.getTime() + DEFAULT_LIFETIME_MS);
      if (expiresAt && expiresAt <= at) throw unprocessable("expiresAt must be in the future");
      const [row] = await db.insert(agentWatches).values({
        companyId,
        agentId,
        userId: input.userId ?? null,
        label: input.label,
        kind: input.kind,
        target: input.target,
        onChange: input.onChange,
        instructions: input.instructions ?? null,
        everyMinutes: input.everyMinutes,
        once: input.once,
        expiresAt,
        nextCheckAt: attention ? new Date(at.getTime() + ATTENTION_IDLE_MS) : at,
        ...(attention ? { lastSnapshot: { pending: [], seen: [] } } : {}),
      }).returning();
      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "agent.watch_created", entityType: "agent", entityId: agentId,
        details: { watchId: row!.id, kind: input.kind, label: input.label, onChange: input.onChange },
      });
      return toApi(row!);
    },

    async list(companyId: string, agentId: string, opts: { all?: boolean } = {}): Promise<AgentWatch[]> {
      const rows = await db.select().from(agentWatches)
        .where(and(
          eq(agentWatches.companyId, companyId),
          eq(agentWatches.agentId, agentId),
          ...(opts.all ? [] : [inArray(agentWatches.status, ["active", "failing"])]),
        ))
        .orderBy(desc(agentWatches.createdAt))
        .limit(200);
      return rows.map(toApi);
    },

    /** Stop a watch: by the agent that set it, or by a person on the board (meta.userId). */
    async cancel(companyId: string, agentId: string, watchId: string, meta: { runId?: string | null; userId?: string | null } = {}): Promise<AgentWatch> {
      const [row] = await db.update(agentWatches)
        .set({ status: "cancelled", updatedAt: now() })
        .where(and(eq(agentWatches.companyId, companyId), eq(agentWatches.agentId, agentId), eq(agentWatches.id, watchId)))
        .returning();
      if (!row) throw notFound("No watch with that id of yours");
      await logActivity(db, {
        companyId,
        ...(meta.userId ? { actorType: "user" as const, actorId: meta.userId } : { actorType: "agent" as const, actorId: agentId, runId: meta.runId ?? null }),
        agentId,
        action: "agent.watch_cancelled", entityType: "agent", entityId: agentId,
        details: { watchId, label: row.label },
      });
      return toApi(row);
    },

    /** One pass over the watches that are due. Returns how each went, for logs and tests. */
    async sweep(): Promise<Record<string, number>> {
      const at = now();
      const due = await db.select().from(agentWatches)
        .where(and(inArray(agentWatches.status, ["active", "failing"]), lte(agentWatches.nextCheckAt, at)))
        .orderBy(asc(agentWatches.nextCheckAt))
        .limit(SWEEP_BATCH);
      const tally: Record<string, number> = {};
      for (const row of due) {
        const outcome = await runOne(row).catch((error) => {
          logger.warn({ err: error, watchId: row.id }, "watch check crashed");
          return "crashed" as const;
        });
        tally[outcome] = (tally[outcome] ?? 0) + 1;
      }
      return tally;
    },
  };
}

export type AgentWatchService = ReturnType<typeof agentWatchService>;
