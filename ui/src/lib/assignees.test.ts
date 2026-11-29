import { describe, expect, it } from "vitest";
import {
  assigneeValueFromSelection,
  currentUserAssigneeOption,
  formatAssigneeUserLabel,
  formatUserLabel,
  parseAssigneeValue,
  reviewerChatRecipientValue,
  reviewReplyTarget,
  suggestedCommentAssigneeValue,
} from "./assignees";

describe("assignee selection helpers", () => {
  it("encodes and parses agent assignees", () => {
    const value = assigneeValueFromSelection({ assigneeAgentId: "agent-123" });

    expect(value).toBe("agent:agent-123");
    expect(parseAssigneeValue(value)).toEqual({
      assigneeAgentId: "agent-123",
      assigneeUserId: null,
    });
  });

  it("encodes and parses current-user assignees", () => {
    const [option] = currentUserAssigneeOption("local-board");

    expect(option).toEqual({
      id: "user:local-board",
      label: "Me",
      searchText: "me board human local-board",
    });
    expect(parseAssigneeValue(option.id)).toEqual({
      assigneeAgentId: null,
      assigneeUserId: "local-board",
    });
  });

  it("treats an empty selection as no assignee", () => {
    expect(parseAssigneeValue("")).toEqual({
      assigneeAgentId: null,
      assigneeUserId: null,
    });
  });

  it("keeps backward compatibility for raw agent ids in saved drafts", () => {
    expect(parseAssigneeValue("legacy-agent-id")).toEqual({
      assigneeAgentId: "legacy-agent-id",
      assigneeUserId: null,
    });
  });

  it("formats current and board user labels consistently", () => {
    expect(formatAssigneeUserLabel("user-1", "user-1")).toBe("You");
    expect(formatAssigneeUserLabel("local-board", "someone-else")).toBe("Board");
    expect(formatAssigneeUserLabel("user-abcdef", "someone-else")).toBe("user-");
  });

  it("formats actual user labels without current-user substitution", () => {
    expect(formatUserLabel("user-1", new Map([["user-1", "Dotta"]]))).toBe("Dotta");
    expect(formatUserLabel("user-1", new Map([["user-2", "Someone Else"]]))).toBe("user-");
    expect(formatUserLabel("local-board")).toBe("Board");
  });

  it("suggests the last non-me commenter without changing the actual assignee encoding", () => {
    expect(
      suggestedCommentAssigneeValue(
        { assigneeUserId: "board-user" },
        [
          { authorUserId: "board-user" },
          { authorAgentId: "agent-123" },
        ],
        "board-user",
      ),
    ).toBe("agent:agent-123");
  });

  it("falls back to the actual assignee when there is no better commenter hint", () => {
    expect(
      suggestedCommentAssigneeValue(
        { assigneeUserId: "board-user" },
        [{ authorUserId: "board-user" }],
        "board-user",
      ),
    ).toBe("user:board-user");
  });

  it("skips the current agent when choosing a suggested commenter assignee", () => {
    expect(
      suggestedCommentAssigneeValue(
        { assigneeUserId: "board-user" },
        [
          { authorUserId: "board-user" },
          { authorAgentId: "agent-self" },
          { authorAgentId: "agent-123" },
        ],
        null,
        "agent-self",
      ),
    ).toBe("agent:agent-123");
  });

  describe("reviewerChatRecipientValue (GRE-6542)", () => {
    const pendingReview = {
      status: "in_review",
      executionState: {
        status: "pending",
        currentParticipant: { type: "user" as const, userId: "user-john" },
        returnAssignee: { type: "agent" as const, agentId: "agent-ridge" },
      },
    };

    it("sends the reviewer's message to the agent that asked for the review", () => {
      expect(reviewerChatRecipientValue(pendingReview, "user-john")).toBe("agent:agent-ridge");
    });

    it("leaves other viewers and other states on the normal recipient", () => {
      expect(reviewerChatRecipientValue(pendingReview, "user-ben")).toBeNull();
      expect(reviewerChatRecipientValue(pendingReview, null)).toBeNull();
      expect(reviewerChatRecipientValue({ ...pendingReview, status: "in_progress" }, "user-john")).toBeNull();
      expect(
        reviewerChatRecipientValue(
          { ...pendingReview, executionState: { ...pendingReview.executionState, status: "changes_requested" } },
          "user-john",
        ),
      ).toBeNull();
      expect(
        reviewerChatRecipientValue(
          {
            ...pendingReview,
            executionState: { ...pendingReview.executionState, returnAssignee: { type: "user", userId: "user-ben" } },
          },
          "user-john",
        ),
      ).toBeNull();
    });
  });

  describe("reviewReplyTarget (GRE-6603)", () => {
    const stageReview = {
      status: "in_review",
      assigneeAgentId: null,
      assigneeUserId: "user-john",
      executionState: {
        status: "pending",
        currentParticipant: { type: "user" as const, userId: "user-john" },
        returnAssignee: { type: "agent" as const, agentId: "agent-everest" },
      },
    };

    it("targets the work owner through the review stage", () => {
      expect(reviewReplyTarget(stageReview, "user-john")).toEqual({
        agentId: "agent-everest",
        recipientValue: "agent:agent-everest",
        viaReviewStage: true,
      });
    });

    it("is null for anyone but the reviewer, and outside review", () => {
      expect(reviewReplyTarget(stageReview, "user-ben")).toBeNull();
      expect(reviewReplyTarget({ ...stageReview, status: "in_progress" }, "user-john")).toBeNull();
    });

    it("falls back to the last agent in the chat for a plain handoff to the viewer", () => {
      const handoff = { status: "in_review", assigneeAgentId: null, assigneeUserId: "user-john", executionState: null };
      expect(
        reviewReplyTarget(handoff, "user-john", [
          { authorAgentId: "agent-lintel", authorUserId: null },
          { authorAgentId: null, authorUserId: "user-john" },
        ]),
      ).toEqual({ agentId: "agent-lintel", recipientValue: "agent:agent-lintel", viaReviewStage: false });
      expect(
        reviewReplyTarget({ ...handoff, createdByAgentId: "agent-flint" }, "user-john", []),
      ).toMatchObject({ agentId: "agent-flint", viaReviewStage: false });
      expect(reviewReplyTarget(handoff, "user-john", [])).toBeNull();
    });
  });
});
