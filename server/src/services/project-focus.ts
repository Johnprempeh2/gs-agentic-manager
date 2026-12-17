import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, authUsers, issueFollows, issueRelations, issueThreadInteractions, issues } from "@greatstone/db";
import type {
  IssuePriority,
  IssueStatus,
  ProjectFocus,
  ProjectFocusItem,
  ProjectFocusLastMessage,
  ProjectFocusNextStep,
} from "@greatstone/shared";
import type { CanReadIssue, IssueAccessFields } from "./issue-follows.js";

/** Recent chats shown on a project's Focus view. */
export const PROJECT_FOCUS_RECENT_LIMIT = 8;
/** Open tasks that need the viewer, shown on a project's Focus view. */
export const PROJECT_FOCUS_NEEDS_YOU_LIMIT = 6;
/** Candidates read before access checks trim them down. */
const CANDIDATE_LIMIT = 40;
const EXCERPT_LENGTH = 140;
/** Agent housekeeping is not something a person goes back to. */
const HOUSEKEEPING_ORIGINS = ["project_task_placement"];

type FocusRow = IssueAccessFields & {
  identifier: string | null;
  title: string;
  priority: string;
  originKind: string;
  updatedAt: Date;
  createdByUserId: string | null;
};

const focusColumns = {
  id: issues.id,
  companyId: issues.companyId,
  projectId: issues.projectId,
  parentId: issues.parentId,
  assigneeAgentId: issues.assigneeAgentId,
  assigneeUserId: issues.assigneeUserId,
  identifier: issues.identifier,
  title: issues.title,
  status: issues.status,
  priority: issues.priority,
  originKind: issues.originKind,
  updatedAt: issues.updatedAt,
  createdByUserId: issues.createdByUserId,
};

function rowsOf(result: unknown): Record<string, unknown>[] {
  return Array.isArray(result) ? result : ((result as { rows?: Record<string, unknown>[] }).rows ?? []);
}

function excerpt(body: string) {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_LENGTH ? `${flat.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…` : flat;
}

function taskLabel(task: { identifier: string | null; title: string }) {
  return task.identifier ? `${task.identifier}: ${task.title}` : task.title;
}

interface StepFacts {
  userId: string;
  pendingQuestion: boolean;
  openBlocker: { identifier: string | null; title: string } | null;
  agentName: string | null;
  personName: string | null;
}

/**
 * One line on what moves the task on, checked in the order a person would
 * ask: is it finished, is someone waiting on me, is it stuck, who has it.
 */
export function projectFocusNextStep(row: FocusRow, facts: StepFacts): ProjectFocusNextStep {
  const mine = row.assigneeUserId === facts.userId;
  const asked = row.createdByUserId === facts.userId;
  if (row.status === "done") return { kind: "done", text: "Finished", onYou: false };
  if (row.status === "cancelled") return { kind: "done", text: "Cancelled", onYou: false };
  if (facts.pendingQuestion) {
    return { kind: "answer", text: "A question in the chat is waiting for an answer", onYou: true };
  }
  if (row.status === "in_review") {
    return mine || asked
      ? { kind: "review", text: "Ready for you to check", onYou: true }
      : { kind: "review", text: "Waiting for its check", onYou: false };
  }
  if (facts.openBlocker) {
    return { kind: "blocked", text: `Waiting on ${taskLabel(facts.openBlocker)}`, onYou: false };
  }
  if (row.status === "blocked") return { kind: "blocked", text: "Blocked: open the chat to see why", onYou: false };
  if (mine) return { kind: "your_move", text: "Your move: it is assigned to you", onYou: true };
  if (row.assigneeUserId) return { kind: "person", text: `With ${facts.personName ?? "a teammate"}`, onYou: false };
  if (row.assigneeAgentId) {
    const name = facts.agentName ?? "An agent";
    return row.status === "in_progress"
      ? { kind: "agent_working", text: `${name} is working on it`, onYou: false }
      : { kind: "queued", text: `${name} will pick it up next`, onYou: false };
  }
  return { kind: "unassigned", text: "No one owns it yet: assign it to get it moving", onYou: false };
}

/**
 * The Focus view of a project for one person: their recent chats in it,
 * their pinned tasks in it and the open work waiting on them, each with the
 * next step and the latest message, so they can get straight back to work.
 */
export function projectFocusService(db: Db) {
  async function loadRows(companyId: string, projectId: string, ids: readonly string[]) {
    if (ids.length === 0) return new Map<string, FocusRow>();
    const rows = await db
      .select(focusColumns)
      .from(issues)
      .where(
        and(
          eq(issues.companyId, companyId),
          eq(issues.projectId, projectId),
          inArray(issues.id, [...ids]),
          isNull(issues.hiddenAt),
          isNull(issues.conversationAgentId),
        ),
      );
    return new Map(rows.filter((row) => !HOUSEKEEPING_ORIGINS.includes(row.originKind)).map((row) => [row.id, row as FocusRow]));
  }

  async function recentTouches(companyId: string, projectId: string, userId: string) {
    const result = await db.execute(sql`
      WITH touches AS (
        SELECT v.issue_id, v.viewed_at AS at
        FROM issue_recent_views v
        WHERE v.company_id = ${companyId} AND v.user_id = ${userId}
        UNION ALL
        SELECT c.issue_id, max(c.created_at) AS at
        FROM issue_comments c
        WHERE c.company_id = ${companyId} AND c.author_user_id = ${userId} AND c.deleted_at IS NULL
        GROUP BY c.issue_id
        UNION ALL
        SELECT i.id AS issue_id, i.created_at AS at
        FROM issues i
        WHERE i.company_id = ${companyId} AND i.project_id = ${projectId} AND i.created_by_user_id = ${userId}
      )
      SELECT t.issue_id::text AS issue_id, max(t.at) AS last_at
      FROM touches t
      JOIN issues i ON i.id = t.issue_id
      WHERE i.company_id = ${companyId}
        AND i.project_id = ${projectId}
        AND i.hidden_at IS NULL
        AND i.conversation_agent_id IS NULL
        AND i.status <> 'cancelled'
      GROUP BY t.issue_id
      ORDER BY last_at DESC
      LIMIT ${CANDIDATE_LIMIT}
    `);
    return rowsOf(result).map((row) => ({ issueId: String(row.issue_id), at: new Date(String(row.last_at)) }));
  }

  async function needsYouIds(companyId: string, projectId: string, userId: string) {
    const result = await db.execute(sql`
      SELECT i.id::text AS issue_id
      FROM issues i
      WHERE i.company_id = ${companyId}
        AND i.project_id = ${projectId}
        AND i.hidden_at IS NULL
        AND i.conversation_agent_id IS NULL
        AND i.status NOT IN ('done', 'cancelled')
        AND (
          i.assignee_user_id = ${userId}
          OR (i.status = 'in_review' AND i.created_by_user_id = ${userId})
          OR (
            (i.assignee_user_id = ${userId} OR i.created_by_user_id = ${userId})
            AND EXISTS (
              SELECT 1 FROM issue_thread_interactions q
              WHERE q.issue_id = i.id AND q.company_id = i.company_id AND q.status = 'pending'
            )
          )
        )
      ORDER BY i.updated_at DESC
      LIMIT ${CANDIDATE_LIMIT}
    `);
    return rowsOf(result).map((row) => String(row.issue_id));
  }

  async function pendingQuestionIds(companyId: string, ids: string[]) {
    if (ids.length === 0) return new Set<string>();
    const rows = await db
      .selectDistinct({ issueId: issueThreadInteractions.issueId })
      .from(issueThreadInteractions)
      .where(
        and(
          eq(issueThreadInteractions.companyId, companyId),
          inArray(issueThreadInteractions.issueId, ids),
          eq(issueThreadInteractions.status, "pending"),
        ),
      );
    return new Set(rows.map((row) => row.issueId));
  }

  async function openBlockers(companyId: string, ids: string[]) {
    const map = new Map<string, { identifier: string | null; title: string }>();
    if (ids.length === 0) return map;
    const rows = await db
      .select({ issueId: issueRelations.relatedIssueId, identifier: issues.identifier, title: issues.title })
      .from(issueRelations)
      .innerJoin(issues, eq(issueRelations.issueId, issues.id))
      .where(
        and(
          eq(issueRelations.companyId, companyId),
          eq(issueRelations.type, "blocks"),
          inArray(issueRelations.relatedIssueId, ids),
          sql`${issues.status} NOT IN ('done', 'cancelled')`,
          isNull(issues.hiddenAt),
        ),
      );
    for (const row of rows) if (!map.has(row.issueId)) map.set(row.issueId, { identifier: row.identifier, title: row.title });
    return map;
  }

  async function lastMessages(companyId: string, ids: string[], userId: string) {
    const map = new Map<string, ProjectFocusLastMessage>();
    if (ids.length === 0) return map;
    const idList = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const result = await db.execute(sql`
      SELECT DISTINCT ON (c.issue_id)
        c.issue_id::text AS issue_id, c.body, c.created_at, c.author_user_id, a.name AS agent_name, u.name AS user_name
      FROM issue_comments c
      LEFT JOIN agents a ON a.id = c.author_agent_id
      LEFT JOIN "user" u ON u.id = c.author_user_id
      WHERE c.company_id = ${companyId} AND c.issue_id IN (${idList}) AND c.deleted_at IS NULL
      ORDER BY c.issue_id, c.created_at DESC
    `);
    for (const row of rowsOf(result)) {
      const authorUserId = row.author_user_id ? String(row.author_user_id) : null;
      const author = authorUserId === userId
        ? "You"
        : row.agent_name
          ? String(row.agent_name)
          : row.user_name
            ? String(row.user_name)
            : "GSAM";
      map.set(String(row.issue_id), {
        author,
        excerpt: excerpt(String(row.body ?? "")),
        at: new Date(String(row.created_at)),
      });
    }
    return map;
  }

  async function names(rows: FocusRow[]) {
    const agentIds = [...new Set(rows.map((row) => row.assigneeAgentId).filter((id): id is string => Boolean(id)))];
    const userIds = [...new Set(rows.map((row) => row.assigneeUserId).filter((id): id is string => Boolean(id)))];
    const [agentRows, userRows] = await Promise.all([
      agentIds.length ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds)) : [],
      userIds.length ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds)) : [],
    ]);
    return {
      agents: new Map(agentRows.map((row) => [row.id, row.name])),
      users: new Map(userRows.map((row) => [row.id, row.name])),
    };
  }

  return {
    get: async (companyId: string, projectId: string, userId: string, canRead?: CanReadIssue): Promise<ProjectFocus> => {
      const [touches, needIds, follows] = await Promise.all([
        recentTouches(companyId, projectId, userId),
        needsYouIds(companyId, projectId, userId),
        db
          .select({ issueId: issueFollows.issueId })
          .from(issueFollows)
          .where(and(eq(issueFollows.companyId, companyId), eq(issueFollows.userId, userId)))
          .orderBy(sql`${issueFollows.createdAt} DESC`),
      ]);
      const followIds = follows.map((row) => row.issueId);
      const allIds = [...new Set([...touches.map((t) => t.issueId), ...needIds, ...followIds])];
      const loaded = await loadRows(companyId, projectId, allIds);
      const readableRows = canRead
        ? (await Promise.all([...loaded.values()].map(async (row) => ((await canRead(row)) ? row : null)))).filter(
          (row): row is FocusRow => row !== null,
        )
        : [...loaded.values()];
      const rows = new Map(readableRows.map((row) => [row.id, row]));
      const touchedAt = new Map(touches.map((t) => [t.issueId, t.at]));
      const pinnedSet = new Set(followIds);

      const recentIds = touches.map((t) => t.issueId).filter((id) => rows.has(id)).slice(0, PROJECT_FOCUS_RECENT_LIMIT);
      const pinnedIds = followIds.filter((id) => rows.has(id));
      const needsIds = needIds.filter((id) => rows.has(id)).slice(0, PROJECT_FOCUS_NEEDS_YOU_LIMIT);
      const shownIds = [...new Set([...recentIds, ...pinnedIds, ...needsIds])];
      const shownRows = shownIds.map((id) => rows.get(id)!);

      const [questions, blockers, messages, people] = await Promise.all([
        pendingQuestionIds(companyId, shownIds),
        openBlockers(companyId, shownIds),
        lastMessages(companyId, shownIds, userId),
        names(shownRows),
      ]);

      const items = new Map<string, ProjectFocusItem>();
      for (const row of shownRows) {
        items.set(row.id, {
          issue: {
            id: row.id,
            identifier: row.identifier,
            title: row.title,
            status: row.status as IssueStatus,
            priority: row.priority as IssuePriority,
            originKind: row.originKind,
            updatedAt: row.updatedAt,
          },
          lastTouchedAt: touchedAt.get(row.id) ?? null,
          pinned: pinnedSet.has(row.id),
          nextStep: projectFocusNextStep(row, {
            userId,
            pendingQuestion: questions.has(row.id),
            openBlocker: blockers.get(row.id) ?? null,
            agentName: row.assigneeAgentId ? people.agents.get(row.assigneeAgentId) ?? null : null,
            personName: row.assigneeUserId ? people.users.get(row.assigneeUserId) ?? null : null,
          }),
          lastMessage: messages.get(row.id) ?? null,
        });
      }

      return {
        projectId,
        recent: recentIds.map((id) => items.get(id)!),
        pinned: pinnedIds.map((id) => items.get(id)!),
        needsYou: needsIds.map((id) => items.get(id)!),
      };
    },
  };
}
