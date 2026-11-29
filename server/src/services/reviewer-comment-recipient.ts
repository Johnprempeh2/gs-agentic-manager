import type { IssueExecutionStagePrincipal } from "@greatstone/shared";
import { parseIssueExecutionState } from "./issue-execution-policy.js";

type CommentActor = { actorType: "user" | "agent"; actorId: string };

type RecentComment = {
  authorType?: string | null;
  authorAgentId?: string | null;
  authorUserId?: string | null;
};

/**
 * Agent comments in a row, after the last human one, at which a reviewing
 * agent's message stops waking the work owner. Each hop is a paid run; the
 * reviewer still holds the stage, so the task keeps an owner when this stops.
 */
export const REVIEWER_CHAT_AGENT_HOP_LIMIT = 6;

export function actorMatchesExecutionParticipant(
  actor: CommentActor,
  participant: IssueExecutionStagePrincipal | null,
  actorUserIdAliases?: readonly string[],
) {
  if (!participant) return false;
  // Require the actor kind to match the participant kind before comparing ids. Without this
  // an agent and a user that happen to share an id value would falsely satisfy participant
  // gating on the auto-approval path.
  if (participant.type !== actor.actorType) return false;
  if (participant.type === "agent") return participant.agentId === actor.actorId;
  return participant.userId === actor.actorId ||
    Boolean(participant.userId && actorUserIdAliases?.includes(participant.userId));
}

/**
 * The agent a reviewer's message is for (GRE-6542). While a review or
 * approval stage waits, the task is assigned to its reviewer, so a comment
 * from the reviewer woke nobody and the chat stranded. The message goes to
 * the work owner who sent the task for review. A comment never decides the
 * stage; that still takes the review decision controls.
 */
export function reviewerCommentWorkOwnerAgentId(input: {
  issueStatus: string;
  executionState: unknown;
  actor: CommentActor;
  actorUserIdAliases?: readonly string[];
}): string | null {
  if (input.issueStatus !== "in_review") return null;
  const state = parseIssueExecutionState(input.executionState);
  if (state?.status !== "pending") return null;
  if (
    !actorMatchesExecutionParticipant(
      input.actor,
      state.currentParticipant ?? null,
      input.actorUserIdAliases,
    )
  ) {
    return null;
  }
  const owner = state.returnAssignee;
  if (owner?.type !== "agent" || !owner.agentId) return null;
  if (input.actor.actorType === "agent" && owner.agentId === input.actor.actorId) return null;
  return owner.agentId;
}

/** Agent comments since the last human one, newest first; system notes are skipped. */
export function trailingAgentCommentCount(newestFirst: readonly RecentComment[]) {
  let count = 0;
  for (const comment of newestFirst) {
    if (comment.authorType === "system") continue;
    if (comment.authorType === "user" || (comment.authorUserId && !comment.authorAgentId)) break;
    if (comment.authorAgentId) count += 1;
  }
  return count;
}
