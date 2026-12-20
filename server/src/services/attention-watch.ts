import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agentWatches, agents, authUsers, issueComments, issueThreadInteractions, issues } from "@greatstone/db";
import type { LiveEvent } from "@greatstone/shared";
import { logger } from "../middleware/logger.js";
import { subscribeAllCompanyLiveEvents } from "./live-events.js";

/**
 * Attention watches (GRE-9094). John: "It shouldn't be every 2 hours. You
 * should be made aware when something changes and text me about it."
 *
 * An agent (Everest) sets one watch of kind "attention" for a person. It is
 * not polled: company events that matter to that person are queued on the
 * watch as they happen, and the watch sweep turns the queue into one wake:
 *
 *   1. a task goes to in_review with the person as a reviewer, or is assigned to them;
 *   2. a card waits on them (an interaction or an approval);
 *   3. a task goes to blocked and names them, a run fails, or a task is marked stuck;
 *   4. a new email arrives on a connected inbox, or a new website lead;
 *   5. a release goes live, or a release card waits on them.
 *
 * Events within DEBOUNCE_MS of the first queued one go in the same wake. No
 * wake between 21:00 and 07:00 UK time unless one of the events is urgent
 * (a client email, a security fix, a live outage). Each event has a key, and a
 * key already queued or sent is never queued again.
 */

export const ATTENTION_DEBOUNCE_MS = 5 * 60_000;
/** When nothing is queued the sweep need not look; a new event pulls the check forward. */
export const ATTENTION_IDLE_MS = 24 * 60 * 60_000;
const QUIET_FROM_HOUR = 21;
const QUIET_UNTIL_HOUR = 7;
const QUIET_TIME_ZONE = "Europe/London";
const MAX_PENDING = 50;
const MAX_SEEN = 500;

export type AttentionEventKind = "review" | "card" | "blocked" | "inbound" | "release";

export interface AttentionEvent {
  /** Stable per real-world event, so the same event is never sent twice. */
  key: string;
  kind: AttentionEventKind;
  summary: string;
  urgent: boolean;
  issueId: string | null;
  at: string;
}

export interface AttentionState {
  pending: AttentionEvent[];
  seen: string[];
}

type WatchRow = typeof agentWatches.$inferSelect;
type Details = Record<string, unknown>;

export function attentionState(snapshot: Record<string, unknown> | null | undefined): AttentionState {
  const pending = Array.isArray(snapshot?.pending) ? (snapshot!.pending as AttentionEvent[]) : [];
  const seen = Array.isArray(snapshot?.seen) ? (snapshot!.seen as string[]) : [];
  return { pending, seen };
}

function londonClock(at: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: QUIET_TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { hour: read("hour"), minute: read("minute") };
}

/** 21:00 to 07:00 UK time. */
export function isQuietHours(at: Date): boolean {
  const { hour } = londonClock(at);
  return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR;
}

/** The next 07:00 UK time after `at`. */
export function quietHoursEnd(at: Date): Date {
  const { hour, minute } = londonClock(at);
  const minutesNow = hour * 60 + minute;
  const minutesUntil = (QUIET_UNTIL_HOUR * 60 - minutesNow + 24 * 60) % (24 * 60) || 24 * 60;
  const end = new Date(at.getTime() + minutesUntil * 60_000);
  end.setUTCSeconds(0, 0);
  return end;
}

const URGENT_TEXT = /\b(security|vulnerab\w*|outage|incident|live (?:is )?down)\b/i;

function isUrgentIssue(issue: { title: string; priority: string }) {
  return issue.priority === "critical" || URGENT_TEXT.test(issue.title);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** A field's change in an issue.updated entry: `changes` when the route recorded it, else `_previous`. */
export function fieldChange(details: Details, key: string): { from: unknown; to: unknown } | null {
  const changes = details.changes as Record<string, { from?: unknown; to?: unknown }> | undefined;
  const change = changes?.[key];
  if (change && typeof change === "object" && "to" in change) return { from: change.from ?? null, to: change.to ?? null };
  const previous = details._previous as Details | undefined;
  if (previous && key in previous && key in details) return { from: previous[key] ?? null, to: details[key] ?? null };
  return null;
}

export function reviewIncludesUser(executionPolicy: Record<string, unknown> | null | undefined, userId: string): boolean {
  const stages = Array.isArray(executionPolicy?.stages) ? (executionPolicy!.stages as Array<Record<string, unknown>>) : [];
  return stages.some((stage) =>
    stage?.type === "review"
    && Array.isArray(stage.participants)
    && (stage.participants as Array<Record<string, unknown>>).some((participant) => participant?.type === "user" && participant.userId === userId));
}

function mentions(text: string | null | undefined, userId: string, firstName: string | null) {
  if (!text) return false;
  if (text.includes(userId)) return true;
  if (!firstName) return false;
  return new RegExp(`\\b${firstName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
}

const ISSUE_ACTIONS = new Set(["issue.created", "issue.updated"]);
const STUCK_ACTIONS = new Set(["issue.stall_routed_to_lead", "issue.task_watchdog_triggered"]);
const RELEVANT_ACTIONS = new Set([
  ...ISSUE_ACTIONS,
  ...STUCK_ACTIONS,
  "issue.thread_interaction_created",
  "approval.created",
  "email.received",
  "website.enquiry.imported",
  "instance.live_released",
]);
const FAILED_RUN_STATUSES = new Set(["failed", "timed_out"]);

/** Cheap filter before any database read: most live events never matter here. */
export function mightMatterToAttention(event: Pick<LiveEvent, "type" | "payload">): boolean {
  if (event.type === "heartbeat.run.status") return FAILED_RUN_STATUSES.has(String(event.payload.status));
  if (event.type === "activity.logged") return RELEVANT_ACTIONS.has(String(event.payload.action));
  return false;
}

export interface AttentionWatchDeps {
  now?: () => Date;
}

export function attentionWatchService(db: Db, deps: AttentionWatchDeps = {}) {
  const now = deps.now ?? (() => new Date());

  async function loadIssue(companyId: string, issueId: string) {
    const [issue] = await db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
        description: issues.description,
        assigneeUserId: issues.assigneeUserId,
        executionPolicy: issues.executionPolicy,
      })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)))
      .limit(1);
    return issue ?? null;
  }

  async function firstName(userId: string) {
    const [user] = await db.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId)).limit(1);
    return user?.name?.trim().split(/\s+/)[0] || null;
  }

  async function namesUser(issue: NonNullable<Awaited<ReturnType<typeof loadIssue>>>, userId: string) {
    if (issue.assigneeUserId === userId) return true;
    const name = await firstName(userId);
    const [latest] = await db
      .select({ body: issueComments.body })
      .from(issueComments)
      .where(eq(issueComments.issueId, issue.id))
      .orderBy(desc(issueComments.createdAt), desc(issueComments.id))
      .limit(1);
    return mentions(latest?.body, userId, name) || mentions(issue.description, userId, name);
  }

  /** What this live event means for the person a watch is for, or null if it does not concern them. */
  async function classify(watch: Pick<WatchRow, "companyId" | "agentId" | "userId">, event: LiveEvent): Promise<AttentionEvent | null> {
    const userId = watch.userId;
    if (!userId) return null;
    const at = event.createdAt;
    const payload = event.payload;

    if (event.type === "heartbeat.run.status") {
      if (!FAILED_RUN_STATUSES.has(String(payload.status))) return null;
      // The watching agent's own failed runs would wake it to report on itself, in a loop.
      if (payload.agentId === watch.agentId) return null;
      const runId = str(payload.runId);
      if (!runId) return null;
      const [agent] = await db.select({ name: agents.name }).from(agents)
        .where(and(eq(agents.companyId, watch.companyId), eq(agents.id, String(payload.agentId)))).limit(1);
      const issueId = str(payload.issueId);
      const issue = issueId ? await loadIssue(watch.companyId, issueId) : null;
      return {
        key: `run:${runId}`,
        kind: "blocked",
        summary: `${agent?.name ?? "An agent"}'s run ${payload.status === "timed_out" ? "timed out" : "failed"}${issue ? ` on ${issue.identifier ?? issue.title}` : ""}${str(payload.error) ? `: ${String(payload.error).slice(0, 200)}` : "."}`,
        urgent: false,
        issueId: issue?.id ?? null,
        at,
      };
    }

    if (event.type !== "activity.logged") return null;
    const action = String(payload.action);
    const details = (payload.details ?? {}) as Details;
    const entityId = String(payload.entityId ?? "");
    const activityKey = str(payload.activityId) ?? at;
    // Nothing to tell the person about what they did themselves, or the agent about its own steps.
    if (payload.actorType === "user" && payload.actorId === userId) return null;
    if (payload.actorType === "agent" && payload.actorId === watch.agentId) return null;

    if (ISSUE_ACTIONS.has(action) && payload.entityType === "issue") {
      const issue = await loadIssue(watch.companyId, entityId);
      if (!issue) return null;
      const name = issue.identifier ?? issue.title;
      const created = action === "issue.created";
      const status = created ? { from: null, to: issue.status } : fieldChange(details, "status");
      const assignee = created ? { from: null, to: issue.assigneeUserId } : fieldChange(details, "assigneeUserId");
      const urgent = isUrgentIssue(issue);
      if (status?.to === "in_review" && status.from !== "in_review" && reviewIncludesUser(issue.executionPolicy, userId)) {
        return { key: `review:${issue.id}:${activityKey}`, kind: "review", summary: `${name} "${issue.title}" is ready for your review.`, urgent, issueId: issue.id, at };
      }
      if (assignee?.to === userId && assignee.from !== userId) {
        return { key: `assigned:${issue.id}:${activityKey}`, kind: "review", summary: `${name} "${issue.title}" was assigned to you.`, urgent, issueId: issue.id, at };
      }
      if (status?.to === "blocked" && status.from !== "blocked" && (await namesUser(issue, userId))) {
        return { key: `blocked:${issue.id}:${activityKey}`, kind: "blocked", summary: `${name} "${issue.title}" is blocked and needs you.`, urgent, issueId: issue.id, at };
      }
      return null;
    }

    if (STUCK_ACTIONS.has(action)) {
      const issueId = payload.entityType === "issue" ? entityId : str(details.issueId);
      const issue = issueId ? await loadIssue(watch.companyId, issueId) : null;
      if (!issue) return null;
      return {
        key: `stuck:${issue.id}:${activityKey}`,
        kind: "blocked",
        summary: `${issue.identifier ?? issue.title} "${issue.title}" was marked stuck.`,
        urgent: isUrgentIssue(issue),
        issueId: issue.id,
        at,
      };
    }

    if (action === "issue.thread_interaction_created") {
      const interactionId = str(details.interactionId);
      if (!interactionId) return null;
      const [card] = await db
        .select({
          id: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          kind: issueThreadInteractions.kind,
          status: issueThreadInteractions.status,
          title: issueThreadInteractions.title,
          idempotencyKey: issueThreadInteractions.idempotencyKey,
          addresseeAgentId: issueThreadInteractions.addresseeAgentId,
          addresseeUserId: issueThreadInteractions.addresseeUserId,
          resolverUserIds: issueThreadInteractions.resolverUserIds,
        })
        .from(issueThreadInteractions)
        .where(and(eq(issueThreadInteractions.companyId, watch.companyId), eq(issueThreadInteractions.id, interactionId)))
        .limit(1);
      if (!card || card.status !== "pending") return null;
      const waitsOnUser = card.addresseeUserId === userId
        || card.resolverUserIds.includes(userId)
        || (!card.addresseeAgentId && !card.addresseeUserId && card.resolverUserIds.length === 0);
      if (!waitsOnUser) return null;
      const issue = await loadIssue(watch.companyId, card.issueId);
      const where = issue ? ` on ${issue.identifier ?? issue.title}` : "";
      if (card.idempotencyKey?.startsWith("live-release:")) {
        return { key: `card:${card.id}`, kind: "release", summary: `A release waits on you: ${card.idempotencyKey.slice("live-release:".length)}${where}.`, urgent: false, issueId: card.issueId, at };
      }
      return {
        key: `card:${card.id}`,
        kind: "card",
        summary: `A card waits on you${where}${card.title ? `: ${card.title}` : ""}.`,
        urgent: issue ? isUrgentIssue(issue) : false,
        issueId: card.issueId,
        at,
      };
    }

    if (action === "approval.created") {
      return { key: `approval:${entityId}`, kind: "card", summary: `An approval waits on you${str(details.type) ? ` (${String(details.type)})` : ""}.`, urgent: false, issueId: str(details.issueId), at };
    }

    if (action === "email.received") {
      const messageId = str(details.providerMessageId) ?? activityKey;
      return { key: `email:${messageId}`, kind: "inbound", summary: "A new email arrived on a connected inbox.", urgent: true, issueId: str(details.issueId), at };
    }

    if (action === "website.enquiry.imported") {
      return { key: `lead:${entityId}`, kind: "inbound", summary: "A new website lead arrived.", urgent: false, issueId: null, at };
    }

    if (action === "instance.live_released") {
      const tag = str(details.tag);
      return { key: `release:${entityId}`, kind: "release", summary: `A release went live: ${tag ?? entityId.slice(0, 10)}.`, urgent: false, issueId: null, at };
    }
    return null;
  }

  /** Queue an event on a watch. False when the watch is gone or already has the event. */
  async function enqueue(watchId: string, event: AttentionEvent): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [row] = await tx.select().from(agentWatches).where(eq(agentWatches.id, watchId)).for("update");
      if (!row || row.kind !== "attention" || row.status !== "active") return false;
      const state = attentionState(row.lastSnapshot);
      if (state.seen.includes(event.key)) return false;
      const at = now();
      const firstInWindow = state.pending.length === 0;
      const pending = [...state.pending, event].slice(-MAX_PENDING);
      const seen = [...state.seen, event.key].slice(-MAX_SEEN);
      await tx.update(agentWatches).set({
        lastSnapshot: { pending, seen },
        // The 5-minute window starts at the first event; later ones join it.
        nextCheckAt: firstInWindow ? new Date(at.getTime() + ATTENTION_DEBOUNCE_MS) : row.nextCheckAt,
        updatedAt: at,
      }).where(eq(agentWatches.id, row.id));
      return true;
    });
  }

  return {
    classify,
    enqueue,

    /** Route one live event to every attention watch in its company. Returns how many queued it. */
    async handleLiveEvent(event: LiveEvent): Promise<number> {
      if (event.companyId === "*" || !mightMatterToAttention(event)) return 0;
      const watches = await db
        .select({ id: agentWatches.id, companyId: agentWatches.companyId, agentId: agentWatches.agentId, userId: agentWatches.userId })
        .from(agentWatches)
        .where(and(eq(agentWatches.companyId, event.companyId), eq(agentWatches.kind, "attention"), eq(agentWatches.status, "active")));
      let queued = 0;
      for (const watch of watches) {
        const attention = await classify(watch, event);
        if (attention && (await enqueue(watch.id, attention))) queued += 1;
      }
      return queued;
    },
  };
}

export type AttentionWatchService = ReturnType<typeof attentionWatchService>;

/** Feeds company live events to attention watches. Start it before anything that may announce at startup. */
export function startAttentionWatchListener(db: Db) {
  const service = attentionWatchService(db);
  return subscribeAllCompanyLiveEvents((event) => {
    if (!mightMatterToAttention(event)) return;
    void service.handleLiveEvent(event).catch((err) => {
      logger.warn({ err, type: event.type }, "attention watch: could not queue an event; the person is not told about it");
    });
  });
}
