import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { activityLog, heartbeatRuns, issueComments, issues } from "@greatstone/db";
export {
  isParentWakeCoverageCandidate,
  PARENT_WAKE_COVERAGE_REASONS,
} from "../modules/wake-queue/domain/policy.js";

// GRE-7018 (register row 171): a child closing wakes its parent's assignee.
// When that agent already had a run on the parent that started after the
// close, or already commented on the parent after it, the wake only costs a
// "nothing new to do" run. Both checks look for proof the agent saw the close;
// with no proof the wake goes ahead as before.
export const PARENT_WAKE_SKIPPED_ACTION = "issue.parent_wake_skipped";

export type ParentWakeCoverage = {
  closedIssueIds: string[];
  closedAt: Date;
  coveredBy: { kind: "run"; runId: string } | { kind: "comment"; commentId: string };
};

function readString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The child or blocker ids whose close this wake reports, from its payload or context. */
export function closedIssueIdsForParentWake(...sources: Array<Record<string, unknown> | null | undefined>) {
  const ids = new Set<string>();
  for (const source of sources) {
    if (!source) continue;
    for (const key of ["completedChildIssueId", "resolvedBlockerIssueId"]) {
      const id = readString(source[key]);
      if (id) ids.add(id);
    }
    if (Array.isArray(source.blockerIssueIds)) {
      for (const entry of source.blockerIssueIds) {
        const id = readString(entry);
        if (id) ids.add(id);
      }
    }
  }
  return [...ids];
}

/**
 * Returns the run or comment that shows `agentId` already saw the close, or
 * null. Any doubt returns null so the wake still goes ahead: a wake comment
 * that is not a system note (new input), a listed issue that is missing or
 * not closed, or no proof after the latest close.
 */
export async function findParentWakeCoverage(
  db: Db,
  input: {
    companyId: string;
    issueId: string;
    agentId: string;
    closedIssueIds: string[];
    wakeCommentIds: string[];
    excludeRunId?: string | null;
  },
): Promise<ParentWakeCoverage | null> {
  const closedIssueIds = [...new Set(input.closedIssueIds)];
  if (closedIssueIds.length === 0) return null;

  const wakeCommentIds = [...new Set(input.wakeCommentIds)];
  if (wakeCommentIds.length > 0) {
    const comments = await db
      .select({ authorType: issueComments.authorType })
      .from(issueComments)
      .where(and(eq(issueComments.companyId, input.companyId), inArray(issueComments.id, wakeCommentIds)));
    if (comments.length !== wakeCommentIds.length || comments.some((comment) => comment.authorType !== "system")) {
      return null;
    }
  }

  const closed = await db
    .select({ status: issues.status, completedAt: issues.completedAt, cancelledAt: issues.cancelledAt })
    .from(issues)
    .where(and(eq(issues.companyId, input.companyId), inArray(issues.id, closedIssueIds)));
  if (closed.length !== closedIssueIds.length) return null;
  let closedAt: Date | null = null;
  for (const row of closed) {
    const at = row.status === "done" ? row.completedAt : row.status === "cancelled" ? row.cancelledAt : null;
    if (!at) return null;
    if (!closedAt || at > closedAt) closedAt = at;
  }
  if (!closedAt) return null;

  const [run] = await db
    .select({ id: heartbeatRuns.id })
    .from(heartbeatRuns)
    .where(and(
      eq(heartbeatRuns.companyId, input.companyId),
      eq(heartbeatRuns.agentId, input.agentId),
      or(
        eq(heartbeatRuns.nativeIssueId, input.issueId),
        sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${input.issueId}`,
      ),
      inArray(heartbeatRuns.status, ["running", "succeeded"]),
      gt(heartbeatRuns.startedAt, closedAt),
      input.excludeRunId ? ne(heartbeatRuns.id, input.excludeRunId) : undefined,
    ))
    .orderBy(desc(heartbeatRuns.startedAt))
    .limit(1);
  if (run) return { closedIssueIds, closedAt, coveredBy: { kind: "run", runId: run.id } };

  const [comment] = await db
    .select({ id: issueComments.id })
    .from(issueComments)
    .where(and(
      eq(issueComments.companyId, input.companyId),
      eq(issueComments.issueId, input.issueId),
      eq(issueComments.authorAgentId, input.agentId),
      isNull(issueComments.deletedAt),
      gt(issueComments.createdAt, closedAt),
    ))
    .orderBy(desc(issueComments.createdAt))
    .limit(1);
  if (comment) return { closedIssueIds, closedAt, coveredBy: { kind: "comment", commentId: comment.id } };
  return null;
}

/** The one activity line that says why no run was created for this wake. */
export async function logParentWakeSkipped(
  db: Db,
  input: {
    companyId: string;
    issueId: string;
    agentId: string;
    wakeReason: string;
    wakeupRequestId: string | null;
    coverage: ParentWakeCoverage;
  },
) {
  const { coverage } = input;
  await db.insert(activityLog).values({
    companyId: input.companyId,
    actorType: "system",
    actorId: "heartbeat",
    action: PARENT_WAKE_SKIPPED_ACTION,
    entityType: "issue",
    entityId: input.issueId,
    agentId: input.agentId,
    details: {
      wakeReason: input.wakeReason,
      wakeupRequestId: input.wakeupRequestId,
      closedIssueIds: coverage.closedIssueIds,
      closedAt: coverage.closedAt.toISOString(),
      ...(coverage.coveredBy.kind === "run"
        ? { coveredByRunId: coverage.coveredBy.runId }
        : { coveredByCommentId: coverage.coveredBy.commentId }),
    },
  });
}
