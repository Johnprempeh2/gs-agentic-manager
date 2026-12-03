import { sql, type SQL } from "drizzle-orm";
import { heartbeatRuns, issueThreadInteractions } from "@greatstone/db";

/**
 * GRE-7019 (register row 176): a pending ask_agent question is a live wait
 * only for a while. Before this, any pending question counted as live with no
 * age limit, so a blocked task could sit off the attention list for weeks.
 *
 * A question stops counting as live after 24 hours, or once the asked agent
 * has finished a run on the task after it was asked, whichever comes first.
 * Then the task shows as needing attention, the asking agent is woken once,
 * and if it does not act, its manager is woken once.
 */
export const AGENT_QUESTION_LIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * After the asker's wake, how long the sweep waits for the asker to finish a
 * run on the task before it wakes the manager anyway (a lost or held wake).
 */
export const AGENT_QUESTION_ASKER_GRACE_MS = 24 * 60 * 60 * 1000;

export function agentQuestionLiveCutoff(now: Date) {
  return new Date(now.getTime() - AGENT_QUESTION_LIVE_WINDOW_MS);
}

/**
 * True for an ask_agent row that no longer counts as a live wait. Reads the
 * columns of `issue_thread_interactions`, so the query must select from it.
 */
export function staleAgentQuestionCondition(now: Date): SQL {
  const cutoff = agentQuestionLiveCutoff(now).toISOString();
  return sql`(${issueThreadInteractions.kind} = 'ask_agent' and (
    ${issueThreadInteractions.createdAt} <= ${cutoff}::timestamptz
    or ${issueThreadInteractions.addresseeAgentId} is null
    or exists (
      select 1 from ${heartbeatRuns}
      where ${heartbeatRuns.companyId} = ${issueThreadInteractions.companyId}
        and ${heartbeatRuns.agentId} = ${issueThreadInteractions.addresseeAgentId}
        and ${heartbeatRuns.contextSnapshot} ->> 'issueId' = ${issueThreadInteractions.issueId}::text
        and ${heartbeatRuns.startedAt} >= ${issueThreadInteractions.createdAt}
        and ${heartbeatRuns.finishedAt} is not null
    )
  ))`;
}

export function buildAgentQuestionStaleIdempotencyKey(interactionId: string) {
  return `agent-question-stale:${interactionId}`;
}

export function buildAgentQuestionStaleManagerIdempotencyKey(interactionId: string) {
  return `agent-question-stale-manager:${interactionId}`;
}
