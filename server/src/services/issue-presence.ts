import { and, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import {
  agents,
  authUsers,
  heartbeatRuns,
  issueComments,
  issueParticipants,
  issueReadStates,
} from "@greatstone/db";
import type { IssueReadReceipt, IssueTypingEntry } from "@greatstone/shared";
import { publishLiveEvent } from "./live-events.js";
import { isTeamChat } from "./team-chats.js";

// Chat presence (GRE-8763): typing dots and "Seen" receipts for any issue
// thread (agent chats, team chats, task comments).
//
// A person's typing lives in memory only and lapses TYPING_TTL_MS after the
// last "true", so a closed app never leaves dots on. An agent is typing while
// it has a running run on the issue, and has seen every message posted before
// its latest run there started (the run reads the thread).

export const TYPING_TTL_MS = 6_000;

type PresenceIssue = {
  id: string;
  companyId: string;
  originKind?: string | null;
  executionRunId?: string | null;
};

export type PresenceCaller = { userId?: string | null; agentId?: string | null };

// issueId -> userId -> expiry (epoch ms). Process-wide, like live events.
const typingByIssue = new Map<string, Map<string, number>>();

/** Test hook: forget all typing state. */
export function resetIssueTypingState() {
  typingByIssue.clear();
}

export function issuePresenceService(db: Db, options: { now?: () => number } = {}) {
  const now = () => options.now?.() ?? Date.now();

  function liveTypists(issueId: string) {
    const entries = typingByIssue.get(issueId);
    if (!entries) return [];
    const at = now();
    for (const [userId, expiresAt] of entries) {
      if (expiresAt <= at) entries.delete(userId);
    }
    if (!entries.size) typingByIssue.delete(issueId);
    return [...entries];
  }

  async function names(userIds: string[], agentIds: string[]) {
    const [userRows, agentRows] = await Promise.all([
      userIds.length
        ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds))
        : [],
      agentIds.length
        ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds))
        : [],
    ]);
    const users = new Map(userRows.map((row) => [row.id, row.name]));
    const agentNames = new Map(agentRows.map((row) => [row.id, row.name]));
    return {
      user: (id: string) => users.get(id) || (id === "local-board" ? "Board" : "Someone"),
      agent: (id: string) => agentNames.get(id) || "Agent",
    };
  }

  /** Team chat members by type; null when the issue is not a team chat (everyone with access counts). */
  async function teamChatMembers(issue: PresenceIssue) {
    if (!isTeamChat(issue)) return null;
    const rows = await db
      .select({ type: issueParticipants.principalType, id: issueParticipants.principalId })
      .from(issueParticipants)
      .where(eq(issueParticipants.issueId, issue.id));
    return {
      users: new Set(rows.filter((row) => row.type === "user").map((row) => row.id)),
      agents: new Set(rows.filter((row) => row.type === "agent").map((row) => row.id)),
    };
  }

  function runsOnIssue(issue: PresenceIssue) {
    const issueIdFromContext = sql<string | null>`${heartbeatRuns.contextSnapshot} ->> 'issueId'`;
    return and(
      eq(heartbeatRuns.companyId, issue.companyId),
      issue.executionRunId
        ? or(eq(heartbeatRuns.id, issue.executionRunId), eq(issueIdFromContext, issue.id))
        : eq(issueIdFromContext, issue.id),
    );
  }

  async function setTyping(issue: PresenceIssue, userId: string, typing: boolean) {
    const entries = typingByIssue.get(issue.id) ?? new Map<string, number>();
    const expiresAt = now() + TYPING_TTL_MS;
    const wasTyping = (entries.get(userId) ?? 0) > now();
    if (typing) {
      entries.set(userId, expiresAt);
      typingByIssue.set(issue.id, entries);
    } else {
      entries.delete(userId);
      if (!entries.size) typingByIssue.delete(issue.id);
    }
    // Only edges go out live: the start of typing and its end. Refreshes
    // while typing are silent; the website's own timer covers expiry.
    if (typing === wasTyping) return;
    const { user } = await names([userId], []);
    publishLiveEvent({
      companyId: issue.companyId,
      type: "issue.typing",
      payload: {
        issueId: issue.id,
        typing,
        actorType: "user",
        userId,
        agentId: null,
        name: user(userId),
        expiresAt: typing ? new Date(expiresAt).toISOString() : null,
      },
    });
  }

  async function listTyping(issue: PresenceIssue, caller: PresenceCaller): Promise<IssueTypingEntry[]> {
    const people = liveTypists(issue.id).filter(([userId]) => userId !== caller.userId);
    const runRows = await db
      .selectDistinct({ agentId: heartbeatRuns.agentId })
      .from(heartbeatRuns)
      .where(and(runsOnIssue(issue), eq(heartbeatRuns.status, "running")));
    const agentIds = runRows.map((row) => row.agentId).filter((id) => id !== caller.agentId);
    const name = await names(people.map(([userId]) => userId), agentIds);
    return [
      ...people.map(([userId, expiresAt]) => ({
        actorType: "user" as const,
        userId,
        agentId: null,
        name: name.user(userId),
        expiresAt: new Date(expiresAt).toISOString(),
      })),
      ...agentIds.map((agentId) => ({
        actorType: "agent" as const,
        userId: null,
        agentId,
        name: name.agent(agentId),
        expiresAt: null,
      })),
    ];
  }

  async function lastCommentAtOrBefore(issueId: string, at: Date) {
    const [row] = await db
      .select({ id: issueComments.id })
      .from(issueComments)
      .where(and(eq(issueComments.issueId, issueId), isNull(issueComments.deletedAt), lte(issueComments.createdAt, at)))
      .orderBy(desc(issueComments.createdAt), desc(issueComments.id))
      .limit(1);
    return row?.id ?? null;
  }

  async function listReadReceipts(issue: PresenceIssue, caller: PresenceCaller): Promise<IssueReadReceipt[]> {
    const [members, userRows, agentRows] = await Promise.all([
      teamChatMembers(issue),
      db
        .select({ userId: issueReadStates.userId, lastReadAt: issueReadStates.lastReadAt })
        .from(issueReadStates)
        .where(and(
          eq(issueReadStates.companyId, issue.companyId),
          eq(issueReadStates.issueId, issue.id),
          caller.userId ? ne(issueReadStates.userId, caller.userId) : undefined,
        )),
      // Each agent's latest started run on this issue.
      db
        .selectDistinctOn([heartbeatRuns.agentId], {
          agentId: heartbeatRuns.agentId,
          startedAt: heartbeatRuns.startedAt,
        })
        .from(heartbeatRuns)
        .where(and(
          runsOnIssue(issue),
          isNotNull(heartbeatRuns.startedAt),
          caller.agentId ? ne(heartbeatRuns.agentId, caller.agentId) : undefined,
        ))
        .orderBy(heartbeatRuns.agentId, desc(heartbeatRuns.startedAt)),
    ]);
    const users = userRows.filter((row) => !members || members.users.has(row.userId));
    const agentReads = agentRows.filter(
      (row): row is { agentId: string; startedAt: Date } => row.startedAt !== null && (!members || members.agents.has(row.agentId)),
    );
    const name = await names(users.map((row) => row.userId), agentReads.map((row) => row.agentId));
    const receipts = await Promise.all([
      ...users.map(async (row) => ({
        actorType: "user" as const,
        userId: row.userId,
        agentId: null,
        name: name.user(row.userId),
        lastReadAt: row.lastReadAt.toISOString(),
        lastReadCommentId: await lastCommentAtOrBefore(issue.id, row.lastReadAt),
      })),
      ...agentReads.map(async (row) => ({
        actorType: "agent" as const,
        userId: null,
        agentId: row.agentId,
        name: name.agent(row.agentId),
        lastReadAt: row.startedAt.toISOString(),
        lastReadCommentId: await lastCommentAtOrBefore(issue.id, row.startedAt),
      })),
    ]);
    return receipts;
  }

  function publishRead(issue: PresenceIssue, userId: string, lastReadAt: Date) {
    publishLiveEvent({
      companyId: issue.companyId,
      type: "issue.read",
      payload: { issueId: issue.id, actorType: "user", userId, agentId: null, lastReadAt: lastReadAt.toISOString() },
    });
  }

  return { setTyping, listTyping, listReadReceipts, publishRead };
}

export type IssuePresenceService = ReturnType<typeof issuePresenceService>;
