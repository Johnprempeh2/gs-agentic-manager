import { describe, expect, it } from "vitest";
import { reviewerTakeBackComment, wakeCommentIdsFromContext } from "../services/reviewer-comment-recipient.ts";

const issueId = "issue-1";
const ownerAgentId = "22222222-2222-4222-8222-222222222222";
const state = {
  status: "pending",
  currentStageId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  currentStageIndex: 0,
  currentStageType: "review",
  currentParticipant: { type: "user", userId: "user-john" },
  returnAssignee: { type: "agent", agentId: ownerAgentId },
  completedStageIds: [],
  lastDecisionId: null,
  lastDecisionOutcome: null,
};
const reviewerComment = {
  id: "c1",
  issueId,
  body: "Shorten the second paragraph.",
  authorUserId: "user-john",
  authorAgentId: null,
  createdAt: "2026-11-29T12:00:00Z",
};

function takeBack(overrides: Partial<Parameters<typeof reviewerTakeBackComment>[0]> = {}) {
  return reviewerTakeBackComment({
    issueId,
    issueStatus: "in_review",
    executionState: state,
    actorAgentId: ownerAgentId,
    requestedStatus: "in_progress",
    wakeComments: [reviewerComment],
    ...overrides,
  });
}

describe("reviewer take-back (GRE-6542)", () => {
  it("lets the work owner take the task back on the reviewer's message", () => {
    expect(takeBack()).toEqual({ reviewerUserId: "user-john", comment: reviewerComment });
  });

  it("uses the newest reviewer message", () => {
    const later = { ...reviewerComment, id: "c2", body: "Also add pricing.", createdAt: "2026-11-29T12:05:00Z" };
    expect(takeBack({ wakeComments: [reviewerComment, later] })?.comment.id).toBe("c2");
  });

  it("accepts a reviewer alias", () => {
    const aliasComment = { ...reviewerComment, authorUserId: "user-john-real" };
    expect(takeBack({ wakeComments: [aliasComment] })).toBeNull();
    expect(takeBack({ wakeComments: [aliasComment], reviewerUserIdAliases: ["user-john-real"] })?.comment.id).toBe("c1");
  });

  it("refuses anyone but the stage's work owner", () => {
    expect(takeBack({ actorAgentId: "44444444-4444-4444-8444-444444444444" })).toBeNull();
  });

  it("refuses without a wake by the reviewer's own message", () => {
    expect(takeBack({ wakeComments: [] })).toBeNull();
    expect(takeBack({ wakeComments: [{ ...reviewerComment, authorUserId: "user-ben" }] })).toBeNull();
    expect(takeBack({ wakeComments: [{ ...reviewerComment, authorUserId: null, authorAgentId: "agent-x" }] })).toBeNull();
    expect(takeBack({ wakeComments: [{ ...reviewerComment, issueId: "issue-2" }] })).toBeNull();
  });

  it("only applies to moving a pending review back to in_progress", () => {
    expect(takeBack({ requestedStatus: "done" })).toBeNull();
    expect(takeBack({ issueStatus: "in_progress" })).toBeNull();
    expect(takeBack({ executionState: { ...state, status: "changes_requested" } })).toBeNull();
    expect(takeBack({ executionState: { ...state, currentParticipant: { type: "agent", agentId: "33333333-3333-4333-8333-333333333333" } } })).toBeNull();
  });

  it("reads wake comment ids from a run context", () => {
    expect(wakeCommentIdsFromContext({ wakeCommentId: "c1", wakeCommentIds: ["c1", "c2"], commentId: "c3" }).sort())
      .toEqual(["c1", "c2", "c3"]);
    expect(wakeCommentIdsFromContext(null)).toEqual([]);
  });
});
