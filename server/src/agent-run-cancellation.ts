import { and, eq } from "drizzle-orm";
import { heartbeatRuns, type Db } from "@greatstone/db";
import { forbidden } from "./errors.js";

/** Stop revokes write authority before waiting for the executor to settle. */
export function agentRunWritesRevoked(run: {
  status: string;
  resultJson?: Record<string, unknown> | null;
} | null | undefined): boolean {
  const cancellation = run?.resultJson?.executionCancellation;
  return run?.status === "cancelled" || Boolean(cancellation && typeof cancellation === "object"
    && "state" in cancellation && cancellation.state === "requested");
}

const LIVE_AGENT_RUN_STATUSES = new Set(["queued", "scheduled_retry", "running"]);
/** A cancelled run keeps diagnostic reads while its executor settles. */
export const CANCELLED_RUN_READ_GRACE_MS = 5 * 60 * 1000;

/**
 * A run token dies with its run (GRE-7176). The JWT itself lives 48 hours, so
 * without this a token copied out of a finished run keeps full API access.
 * A missing run row also ends the token.
 */
export function agentRunTokenEnded(run: {
  status: string;
  finishedAt?: Date | null;
  updatedAt?: Date | null;
} | null | undefined, now = Date.now()): boolean {
  if (!run) return true;
  if (LIVE_AGENT_RUN_STATUSES.has(run.status)) return false;
  if (run.status !== "cancelled") return true;
  const endedAt = run.finishedAt ?? run.updatedAt ?? null;
  return endedAt !== null && now - endedAt.getTime() > CANCELLED_RUN_READ_GRACE_MS;
}

/** The caller must supply its write transaction, so Stop and commit serialize. */
export async function assertAgentRunWriteAllowed(tx: Db, companyId: string, actor: {
  agentId?: string | null;
  runId?: string | null;
  stopId?: string | null;
}) {
  if (!actor.agentId || !actor.runId) return;
  const [run] = await tx.select({ status: heartbeatRuns.status, resultJson: heartbeatRuns.resultJson })
    .from(heartbeatRuns).where(and(eq(heartbeatRuns.id, actor.runId),
      eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.agentId, actor.agentId)))
    .for("share");
  const stoppedForThisMutation = run?.status === "cancelled" && actor.stopId &&
    run.resultJson?.issueMutationStopId === actor.stopId;
  if (agentRunWritesRevoked(run) && !stoppedForThisMutation) {
    throw forbidden("This run was cancelled", { code: "agent_run_cancelled" });
  }
}
