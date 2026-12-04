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

type WakeComment = {
  id: string;
  issueId: string;
  body: string;
  authorUserId?: string | null;
  authorAgentId?: string | null;
  createdAt?: Date | string | null;
};

/** The comment ids a run was woken by, from its context snapshot. */
export function wakeCommentIdsFromContext(context: unknown): string[] {
  if (!context || typeof context !== "object") return [];
  const record = context as Record<string, unknown>;
  const ids = new Set<string>();
  for (const key of ["wakeCommentId", "commentId"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) ids.add(value.trim());
  }
  const many = record.wakeCommentIds;
  if (Array.isArray(many)) {
    for (const value of many) if (typeof value === "string" && value.trim()) ids.add(value.trim());
  }
  return [...ids];
}

/**
 * The reviewer's message that lets the work owner take a task back from
 * review (GRE-6542). The reviewer only writes in the chat; the agent reads it
 * and, when it asks for changes, takes the task back with in_progress. That
 * counts as the reviewer's change request, with the reviewer's own words as
 * the decision. Only a run woken by the reviewer's comment may do this, and
 * only the agent the stage returns work to.
 */
export function reviewerTakeBackComment(input: {
  issueId: string;
  issueStatus: string;
  executionState: unknown;
  actorAgentId: string | null;
  requestedStatus: string | undefined;
  wakeComments: readonly WakeComment[];
  reviewerUserIdAliases?: readonly string[];
}): { reviewerUserId: string; comment: WakeComment } | null {
  if (input.issueStatus !== "in_review" || input.requestedStatus !== "in_progress") return null;
  if (!input.actorAgentId) return null;
  const state = parseIssueExecutionState(input.executionState);
  if (state?.status !== "pending") return null;
  const reviewer = state.currentParticipant;
  if (reviewer?.type !== "user" || !reviewer.userId) return null;
  const owner = state.returnAssignee;
  if (owner?.type !== "agent" || owner.agentId !== input.actorAgentId) return null;
  const reviewerIds = new Set([reviewer.userId, ...(input.reviewerUserIdAliases ?? [])]);
  const candidates = input.wakeComments
    .filter((comment) =>
      comment.issueId === input.issueId &&
      !comment.authorAgentId &&
      Boolean(comment.authorUserId && reviewerIds.has(comment.authorUserId)) &&
      comment.body.trim().length > 0)
    .sort((left, right) => new Date(right.createdAt ?? 0).getTime() - new Date(left.createdAt ?? 0).getTime());
  const comment = candidates[0];
  return comment ? { reviewerUserId: reviewer.userId, comment } : null;
}
