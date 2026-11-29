export interface AssigneeSelection {
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}

export interface AssigneeOption {
  id: string;
  label: string;
  searchText?: string;
}

interface CommentAssigneeSuggestionInput {
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
}

interface CommentAssigneeSuggestionComment {
  authorAgentId?: string | null;
  authorUserId?: string | null;
}

export function assigneeValueFromSelection(selection: Partial<AssigneeSelection>): string {
  if (selection.assigneeAgentId) return `agent:${selection.assigneeAgentId}`;
  if (selection.assigneeUserId) return `user:${selection.assigneeUserId}`;
  return "";
}

export function suggestedCommentAssigneeValue(
  issue: CommentAssigneeSuggestionInput,
  comments: CommentAssigneeSuggestionComment[] | null | undefined,
  currentUserId: string | null | undefined,
  currentAgentId?: string | null | undefined,
): string {
  if (comments && comments.length > 0 && (currentUserId || currentAgentId)) {
    for (let i = comments.length - 1; i >= 0; i--) {
      const comment = comments[i];
      if (comment.authorAgentId && comment.authorAgentId !== currentAgentId) {
        return assigneeValueFromSelection({ assigneeAgentId: comment.authorAgentId });
      }
      if (comment.authorUserId && comment.authorUserId !== currentUserId) {
        return assigneeValueFromSelection({ assigneeUserId: comment.authorUserId });
      }
    }
  }

  return assigneeValueFromSelection(issue);
}

interface ReviewRecipientPrincipal {
  type: "agent" | "user";
  agentId?: string | null;
  userId?: string | null;
}

interface ReviewRecipientIssue {
  status?: string | null;
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
  createdByAgentId?: string | null;
  executionState?: {
    status?: string | null;
    currentParticipant?: ReviewRecipientPrincipal | null;
    returnAssignee?: ReviewRecipientPrincipal | null;
  } | null;
}

/**
 * The agent a reviewer is talking to while a task waits on the viewer's
 * review. `viaReviewStage` is true when a review stage holds the task: a
 * change request then goes through the stage, which records the decision and
 * hands the task back. Without a stage the task was simply handed to the
 * viewer, and a change request moves it back to To do with that agent.
 */
export interface ReviewReplyTarget {
  agentId: string;
  recipientValue: string;
  viaReviewStage: boolean;
}

/**
 * Who the viewer's message goes to while a task waits on the viewer's review
 * (GRE-6542, GRE-6603): the agent that sent it for review, never the viewer.
 * Falls back to the last agent that wrote in the task, then the agent that
 * created it, when the review was a plain handoff with no review stage.
 */
export function reviewReplyTarget(
  issue: ReviewRecipientIssue,
  currentUserId: string | null | undefined,
  comments?: ReadonlyArray<CommentAssigneeSuggestionComment> | null,
): ReviewReplyTarget | null {
  if (!currentUserId || issue.status !== "in_review") return null;
  const state = issue.executionState;
  const stagePending = state?.status === "pending";
  const reviewer = stagePending ? state?.currentParticipant ?? null : null;
  const viewerHoldsStage = reviewer?.type === "user" && reviewer.userId === currentUserId;
  const viewerIsAssignee = !issue.assigneeAgentId && issue.assigneeUserId === currentUserId;
  if (!viewerHoldsStage && !viewerIsAssignee) return null;
  // Someone else holds the stage: the viewer is not the reviewer.
  if (reviewer && !viewerHoldsStage) return null;

  const owner = stagePending ? state?.returnAssignee ?? null : null;
  let agentId = owner?.type === "agent" && owner.agentId ? owner.agentId : null;
  const viaReviewStage = Boolean(agentId && viewerHoldsStage);
  if (!agentId && comments) {
    for (let i = comments.length - 1; i >= 0; i--) {
      const authorAgentId = comments[i]?.authorAgentId;
      if (authorAgentId) {
        agentId = authorAgentId;
        break;
      }
    }
  }
  if (!agentId) agentId = issue.createdByAgentId ?? null;
  if (!agentId) return null;
  return {
    agentId,
    recipientValue: assigneeValueFromSelection({ assigneeAgentId: agentId }),
    viaReviewStage,
  };
}

/**
 * The classic composer's recipient while a review stage waits on the viewer
 * (GRE-6542): the agent that sent it for review, not the viewer themselves.
 */
export function reviewerChatRecipientValue(
  issue: ReviewRecipientIssue,
  currentUserId: string | null | undefined,
): string | null {
  const target = reviewReplyTarget(issue, currentUserId);
  return target?.viaReviewStage ? target.recipientValue : null;
}

export function parseAssigneeValue(value: string): AssigneeSelection {
  if (!value) {
    return { assigneeAgentId: null, assigneeUserId: null };
  }
  if (value.startsWith("agent:")) {
    const assigneeAgentId = value.slice("agent:".length);
    return { assigneeAgentId: assigneeAgentId || null, assigneeUserId: null };
  }
  if (value.startsWith("user:")) {
    const assigneeUserId = value.slice("user:".length);
    return { assigneeAgentId: null, assigneeUserId: assigneeUserId || null };
  }
  // Backward compatibility for older drafts/defaults that stored a raw agent id.
  return { assigneeAgentId: value, assigneeUserId: null };
}

export function currentUserAssigneeOption(currentUserId: string | null | undefined): AssigneeOption[] {
  if (!currentUserId) return [];
  return [{
    id: assigneeValueFromSelection({ assigneeUserId: currentUserId }),
    label: "Me",
    searchText: currentUserId === "local-board" ? "me board human local-board" : `me human ${currentUserId}`,
  }];
}

export function formatAssigneeUserLabel(
  userId: string | null | undefined,
  currentUserId: string | null | undefined,
  userLabels?: ReadonlyMap<string, string> | Record<string, string> | null,
): string | null {
  if (!userId) return null;
  if (currentUserId && userId === currentUserId) return "You";
  return formatUserLabel(userId, userLabels);
}

export type TaskOwnerKind = "agent" | "you" | "person";

export interface TaskOwner {
  kind: TaskOwnerKind;
  label: string;
}

/**
 * Who a task row is for: "Agent task" for an agent, "Your task" for the viewer,
 * or the other person's name. Unassigned tasks get no label (null).
 */
export function resolveTaskOwner(
  issue: CommentAssigneeSuggestionInput,
  currentUserId: string | null | undefined,
  userLabels?: ReadonlyMap<string, string> | Record<string, string> | null,
): TaskOwner | null {
  if (issue.assigneeAgentId) return { kind: "agent", label: "Agent task" };
  if (!issue.assigneeUserId) return null;
  if (currentUserId && issue.assigneeUserId === currentUserId) return { kind: "you", label: "Your task" };
  return { kind: "person", label: formatUserLabel(issue.assigneeUserId, userLabels) ?? "" };
}

export function formatUserLabel(
  userId: string | null | undefined,
  userLabels?: ReadonlyMap<string, string> | Record<string, string> | null,
): string | null {
  if (!userId) return null;
  if (userLabels) {
    const label = userLabels instanceof Map
      ? userLabels.get(userId)
      : (userLabels as Record<string, string>)[userId];
    if (typeof label === "string" && label.trim()) return label;
  }
  if (userId === "local-board") return "Board";
  return userId.slice(0, 5);
}
