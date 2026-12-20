import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agentWakeupRequests, issueRelations, issues } from "@greatstone/db";
import { conflict, notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import type { IssueAssignmentWakeupDeps } from "./issue-assignment-wakeup.js";
import type { issueService } from "./issues.js";

// GRE-8958: when a task is parked in backlog, the tasks blocked on it used to
// sit in `blocked` for weeks. Now each one's agent is asked once to find
// another way first. A task that has none is parked behind the blocker (tabled
// with no person, from `blocked`), and comes back to `blocked`, with a wake,
// when the blocker leaves backlog.

type IssueService = ReturnType<typeof issueService>;
type Deps = { svc?: Pick<IssueService, "addComment">; heartbeat: IssueAssignmentWakeupDeps; now?: () => Date };

// issues.ts imports the tabling service, which calls in here, so the issue
// service is loaded when first needed rather than at import time.
async function issueSvc(db: Db, deps: Deps) {
  return deps.svc ?? (await import("./issues.js")).issueService(db);
}

export const ISSUE_BLOCKER_PARKED_WAKE_REASON = "issue_blocker_parked";
export const ISSUE_BLOCKER_UNPARKED_WAKE_REASON = "issue_blocker_unparked";

/** These wakes go to a task whose blocker is still open, on purpose. */
const PARKED_BLOCKER_WAKE_REASONS: ReadonlySet<string> = new Set([
  ISSUE_BLOCKER_PARKED_WAKE_REASON,
  ISSUE_BLOCKER_UNPARKED_WAKE_REASON,
]);

export function isParkedBlockerWake(contextSnapshot: Record<string, unknown> | null | undefined) {
  const wakeReason = contextSnapshot?.wakeReason;
  return typeof wakeReason === "string" && PARKED_BLOCKER_WAKE_REASONS.has(wakeReason);
}

const PARKED_STATUS = "backlog";
const CLOSED_STATUSES = ["done", "cancelled"];

/**
 * A task parked behind its blocker is tabled from `blocked` by no person.
 * Every person or agent that tables a task is recorded in tabledByUserId.
 */
export function isParkedBehindBlocker(issue: {
  tabledAt: Date | null;
  tabledByUserId: string | null;
  tabledFromStatus: string | null;
}) {
  return Boolean(issue.tabledAt) && issue.tabledByUserId === null && issue.tabledFromStatus === "blocked";
}

type Actor = { actorType: "user" | "agent" | "system"; actorId: string; agentId?: string | null; runId?: string | null };
type BlockerRef = { id: string; companyId: string; identifier: string | null };

function label(issue: { id: string; identifier: string | null }) {
  return issue.identifier ?? issue.id;
}

function dependentsOf(db: Db, companyId: string, blockerIssueId: string) {
  return db
    .select({
      id: issues.id,
      identifier: issues.identifier,
      status: issues.status,
      assigneeAgentId: issues.assigneeAgentId,
      tabledAt: issues.tabledAt,
      tabledByUserId: issues.tabledByUserId,
      tabledFromStatus: issues.tabledFromStatus,
    })
    .from(issueRelations)
    .innerJoin(issues, eq(issueRelations.relatedIssueId, issues.id))
    .where(and(
      eq(issueRelations.companyId, companyId),
      eq(issueRelations.type, "blocks"),
      eq(issueRelations.issueId, blockerIssueId),
      eq(issues.companyId, companyId),
      isNull(issues.conversationAgentId),
    ));
}

/** Open blockers of the task that are parked in backlog. */
async function parkedBlockerIdsOf(db: Db, companyId: string, issueId: string) {
  const rows = await db
    .select({ id: issues.id })
    .from(issueRelations)
    .innerJoin(issues, eq(issueRelations.issueId, issues.id))
    .where(and(
      eq(issueRelations.companyId, companyId),
      eq(issueRelations.type, "blocks"),
      eq(issueRelations.relatedIssueId, issueId),
      eq(issues.status, PARKED_STATUS),
    ));
  return rows.map((row) => row.id);
}

async function wakeDependent(
  heartbeat: IssueAssignmentWakeupDeps,
  input: {
    companyId: string;
    agentId: string;
    dependentIssueId: string;
    blocker: BlockerRef;
    reason: string;
    idempotencyKey: string;
    commentId: string;
    actor: Actor;
  },
) {
  await heartbeat.wakeup(input.agentId, {
    source: "automation",
    triggerDetail: "system",
    reason: input.reason,
    payload: {
      issueId: input.dependentIssueId,
      commentId: input.commentId,
      parkedBlockerIssueId: input.blocker.id,
      mutation: input.reason === ISSUE_BLOCKER_PARKED_WAKE_REASON ? "blocker_parked" : "blocker_unparked",
    },
    idempotencyKey: input.idempotencyKey,
    requestedByActorType: input.actor.actorType,
    requestedByActorId: input.actor.actorId,
    contextSnapshot: {
      issueId: input.dependentIssueId,
      taskId: input.dependentIssueId,
      wakeReason: input.reason,
      source: input.reason === ISSUE_BLOCKER_PARKED_WAKE_REASON ? "issue.blocker_parked" : "issue.blocker_unparked",
      commentId: input.commentId,
      wakeCommentId: input.commentId,
      parkedBlockerIssueId: input.blocker.id,
    },
  });
}

export function parkedBlockerWakeKey(input: { dependentIssueId: string; blockerIssueId: string; parkedAt: Date }) {
  return [ISSUE_BLOCKER_PARKED_WAKE_REASON, input.dependentIssueId, input.blockerIssueId, input.parkedAt.toISOString()].join(":");
}

/**
 * The blocker was just parked: ask each blocked dependent's agent, once, to
 * look for another way. `parkedAt` names this park, so a second call for the
 * same park wakes nobody.
 */
export async function askDependentsOfParkedBlocker(
  db: Db,
  deps: Deps,
  input: { blocker: BlockerRef; parkedAt: Date; actor: Actor },
) {
  const { blocker } = input;
  const dependents = (await dependentsOf(db, blocker.companyId, blocker.id)).filter(
    (dependent) => dependent.status === "blocked" && dependent.assigneeAgentId && !dependent.tabledAt,
  );
  const woken: string[] = [];
  for (const dependent of dependents) {
    const idempotencyKey = parkedBlockerWakeKey({
      dependentIssueId: dependent.id,
      blockerIssueId: blocker.id,
      parkedAt: input.parkedAt,
    });
    // One wake per dependent per park: a row with this key (queued, skipped or
    // done) means this park already reached the agent.
    const sent = await db
      .select({ id: agentWakeupRequests.id })
      .from(agentWakeupRequests)
      .where(and(eq(agentWakeupRequests.companyId, blocker.companyId), eq(agentWakeupRequests.idempotencyKey, idempotencyKey)))
      .limit(1);
    if (sent.length > 0) continue;
    try {
      const comment = await (await issueSvc(db, deps)).addComment(
        dependent.id,
        `${label(blocker)}, which this task waits on, was parked in backlog. ` +
          "Look for another way first: can this task be done without it (drop or replace the blocker, or do part of it now)? " +
          `If not, say why in one line and park this task behind ${label(blocker)}; it comes back to blocked when ${label(blocker)} leaves backlog.`,
        {},
        { authorType: "system" },
      );
      await wakeDependent(deps.heartbeat, {
        companyId: blocker.companyId,
        agentId: dependent.assigneeAgentId!,
        dependentIssueId: dependent.id,
        blocker,
        reason: ISSUE_BLOCKER_PARKED_WAKE_REASON,
        idempotencyKey,
        commentId: comment.id,
        actor: input.actor,
      });
      woken.push(dependent.id);
      await logActivity(db, {
        companyId: blocker.companyId,
        actorType: "system",
        actorId: "parked_blocker",
        agentId: dependent.assigneeAgentId,
        runId: input.actor.runId ?? null,
        action: "issue.blocker_parked_wake_emitted",
        entityType: "issue",
        entityId: dependent.id,
        issueId: dependent.id,
        details: { parkedBlockerIssueId: blocker.id, idempotencyKey, commentId: comment.id },
      });
    } catch (err) {
      logger.warn({ err, issueId: dependent.id, blockerIssueId: blocker.id }, "failed to ask dependent of parked blocker for another way");
    }
  }
  return { woken };
}

/**
 * Parks a blocked task behind a blocker that is itself parked in backlog.
 * Allowed only while that blocker is parked. Its own blocked dependents are
 * then asked for another way in turn.
 */
export async function parkDependentBehindBlocker(
  db: Db,
  deps: Deps,
  input: { dependentIssueId: string; blockerIssueId: string; reason: string; actor: Actor & { userId?: string | null } },
) {
  const at = deps.now?.() ?? new Date();
  const { dependent, blocker } = await db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(issues)
      .where(eq(issues.id, input.dependentIssueId))
      .for("update")
      .then((rows) => rows[0] ?? null);
    if (!existing) throw notFound("Issue not found");
    if (existing.status !== "blocked") {
      throw conflict("Only a blocked task can be parked behind its blocker", { status: existing.status });
    }
    const blockerRow = await tx
      .select({ id: issues.id, companyId: issues.companyId, identifier: issues.identifier, status: issues.status })
      .from(issueRelations)
      .innerJoin(issues, eq(issueRelations.issueId, issues.id))
      .where(and(
        eq(issueRelations.companyId, existing.companyId),
        eq(issueRelations.type, "blocks"),
        eq(issueRelations.issueId, input.blockerIssueId),
        eq(issueRelations.relatedIssueId, existing.id),
      ))
      .then((rows) => rows[0] ?? null);
    if (!blockerRow) throw unprocessable("blockerIssueId is not a blocker of this task");
    if (blockerRow.status !== PARKED_STATUS) {
      throw conflict("A task can be parked only behind a blocker that is parked in backlog", {
        blockerIssueId: blockerRow.id,
        blockerStatus: blockerRow.status,
      });
    }
    const [updated] = await tx
      .update(issues)
      .set({
        status: PARKED_STATUS,
        tabledAt: at,
        tabledUntil: null,
        tabledByUserId: null,
        tabledFromStatus: "blocked",
        checkoutRunId: null,
        executionLockedAt: null,
        updatedAt: at,
      })
      .where(eq(issues.id, existing.id))
      .returning();
    return { dependent: updated!, blocker: blockerRow };
  });

  await (await issueSvc(db, deps)).addComment(
    dependent.id,
    `Parked behind ${label(blocker)}: ${input.reason.trim()}`,
    input.actor.actorType === "agent"
      ? { agentId: input.actor.agentId ?? undefined, runId: input.actor.runId ?? null }
      : input.actor.userId
        ? { userId: input.actor.userId }
        : {},
    input.actor.actorType === "system" ? { authorType: "system" } : undefined,
  );
  await logActivity(db, {
    companyId: dependent.companyId,
    actorType: input.actor.actorType,
    actorId: input.actor.actorId,
    agentId: input.actor.agentId ?? null,
    runId: input.actor.runId ?? null,
    action: "issue.parked_behind_blocker",
    entityType: "issue",
    entityId: dependent.id,
    issueId: dependent.id,
    details: { blockerIssueId: blocker.id, reason: input.reason.trim() },
  });
  // The parked task may block others in turn; they get the same ask.
  await askDependentsOfParkedBlocker(db, deps, {
    blocker: { id: dependent.id, companyId: dependent.companyId, identifier: dependent.identifier },
    parkedAt: at,
    actor: input.actor,
  });
  return dependent;
}

const MAX_RETURN_DEPTH = 20;

/**
 * The blocker left backlog: tasks parked behind it return to `blocked` and
 * their agents are woken once. A task that is still behind another parked
 * blocker stays parked.
 */
export async function returnDependentsOfUnparkedBlocker(
  db: Db,
  deps: Deps,
  input: { blocker: BlockerRef; actor: Actor },
  depth = 0,
): Promise<{ returned: string[] }> {
  const { blocker } = input;
  const parked = (await dependentsOf(db, blocker.companyId, blocker.id)).filter(isParkedBehindBlocker);
  const returned: string[] = [];
  for (const dependent of parked) {
    try {
      const stillParkedBehind = await parkedBlockerIdsOf(db, blocker.companyId, dependent.id);
      if (stillParkedBehind.length > 0) continue;
      const at = deps.now?.() ?? new Date();
      const [updated] = await db
        .update(issues)
        .set({
          status: "blocked",
          tabledAt: null,
          tabledUntil: null,
          tabledByUserId: null,
          tabledFromStatus: null,
          blockedTransitionAt: at,
          blockedOwnerNotifiedAt: null,
          updatedAt: at,
        })
        // Guarded on the parked state, so a racing call returns it once.
        .where(and(
          eq(issues.id, dependent.id),
          eq(issues.status, PARKED_STATUS),
          isNotNull(issues.tabledAt),
          isNull(issues.tabledByUserId),
          eq(issues.tabledFromStatus, "blocked"),
        ))
        .returning();
      if (!updated) continue;
      returned.push(updated.id);
      const comment = await (await issueSvc(db, deps)).addComment(
        updated.id,
        `${label(blocker)} left backlog, so this task is back in blocked and waits on it again.`,
        {},
        { authorType: "system" },
      );
      await logActivity(db, {
        companyId: updated.companyId,
        actorType: "system",
        actorId: "parked_blocker",
        agentId: updated.assigneeAgentId,
        runId: input.actor.runId ?? null,
        action: "issue.unparked_behind_blocker",
        entityType: "issue",
        entityId: updated.id,
        issueId: updated.id,
        details: { blockerIssueId: blocker.id },
      });
      if (updated.assigneeAgentId) {
        await wakeDependent(deps.heartbeat, {
          companyId: updated.companyId,
          agentId: updated.assigneeAgentId,
          dependentIssueId: updated.id,
          blocker,
          reason: ISSUE_BLOCKER_UNPARKED_WAKE_REASON,
          idempotencyKey: [ISSUE_BLOCKER_UNPARKED_WAKE_REASON, updated.id, blocker.id, at.toISOString()].join(":"),
          commentId: comment.id,
          actor: input.actor,
        });
      }
      // It left backlog too, so tasks parked behind it come back with it.
      if (depth < MAX_RETURN_DEPTH) {
        await returnDependentsOfUnparkedBlocker(
          db,
          deps,
          { blocker: { id: updated.id, companyId: updated.companyId, identifier: updated.identifier }, actor: input.actor },
          depth + 1,
        );
      }
    } catch (err) {
      logger.warn({ err, issueId: dependent.id, blockerIssueId: blocker.id }, "failed to return task parked behind blocker");
    }
  }
  return { returned };
}

/**
 * Status-change hook for every path that moves a task into or out of
 * backlog (PATCH, Not now, bring back). Never throws.
 */
export async function handleBlockerParkTransition(
  db: Db,
  deps: Deps,
  input: {
    issue: { id: string; companyId: string; identifier: string | null; status: string; updatedAt: Date; tabledAt?: Date | null };
    previousStatus: string;
    actor: Actor;
  },
) {
  const { issue, previousStatus } = input;
  const blocker = { id: issue.id, companyId: issue.companyId, identifier: issue.identifier };
  try {
    if (previousStatus !== PARKED_STATUS && issue.status === PARKED_STATUS && !CLOSED_STATUSES.includes(previousStatus)) {
      // A board move to backlog is tabled; tabledAt names the park and does
      // not move when the parked task is saved again.
      await askDependentsOfParkedBlocker(db, deps, { blocker, parkedAt: issue.tabledAt ?? issue.updatedAt, actor: input.actor });
    } else if (previousStatus === PARKED_STATUS && issue.status !== PARKED_STATUS) {
      await returnDependentsOfUnparkedBlocker(db, deps, { blocker, actor: input.actor });
    }
  } catch (err) {
    logger.warn({ err, issueId: issue.id }, "failed to handle dependents of parked blocker");
  }
}
