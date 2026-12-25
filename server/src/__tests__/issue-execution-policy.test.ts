import { describe, expect, it } from "vitest";
import {
  applyIssueExecutionPolicyTransition,
  buildIssueMonitorClearedPatch,
  buildIssueMonitorTriggeredPatch,
  DEFAULT_MONITOR_MAX_ATTEMPTS,
  DEFAULT_MONITOR_WINDOW_MS,
  normalizeIssueExecutionPolicy,
  parseIssueExecutionState,
} from "../services/issue-execution-policy.ts";
import { prepareIssueMonitorUpdate, summarizeIssueMonitor } from "../services/issue-monitors.ts";
import type { IssueExecutionPolicy, IssueExecutionState } from "@greatstone/shared";

const coderAgentId = "11111111-1111-4111-8111-111111111111";
const qaAgentId = "22222222-2222-4222-8222-222222222222";
const ctoAgentId = "33333333-3333-4333-8333-333333333333";
const ctoUserId = "cto-user";
const boardUserId = "board-user";

function makePolicy(
  stages: Array<{ type: "review" | "approval"; participants: Array<{ type: "agent" | "user"; agentId?: string; userId?: string }> }>,
) {
  return normalizeIssueExecutionPolicy({ stages })!;
}

function twoStagePolicy() {
  return makePolicy([
    { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
    { type: "approval", participants: [{ type: "user", userId: ctoUserId }] },
  ]);
}

function reviewOnlyPolicy() {
  return makePolicy([
    { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
  ]);
}

function approvalOnlyPolicy() {
  return makePolicy([
    { type: "approval", participants: [{ type: "user", userId: ctoUserId }] },
  ]);
}

describe("normalizeIssueExecutionPolicy", () => {
  it("returns null for null/undefined input", () => {
    expect(normalizeIssueExecutionPolicy(null)).toBeNull();
    expect(normalizeIssueExecutionPolicy(undefined)).toBeNull();
  });

  it("returns null when stages are empty", () => {
    expect(normalizeIssueExecutionPolicy({ stages: [] })).toBeNull();
  });

  it("throws when all participants are invalid (missing agentId)", () => {
    expect(() =>
      normalizeIssueExecutionPolicy({
        stages: [{ type: "review", participants: [{ type: "agent" }] }],
      }),
    ).toThrow("Invalid execution policy");
  });

  it("deduplicates participants within a stage", () => {
    const result = normalizeIssueExecutionPolicy({
      stages: [
        {
          type: "review",
          participants: [
            { type: "agent", agentId: qaAgentId },
            { type: "agent", agentId: qaAgentId },
          ],
        },
      ],
    });
    expect(result!.stages[0].participants).toHaveLength(1);
  });

  it("assigns UUIDs to stages and participants", () => {
    const result = normalizeIssueExecutionPolicy({
      stages: [
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
      ],
    });
    expect(result!.stages[0].id).toBeDefined();
    expect(result!.stages[0].participants[0].id).toBeDefined();
  });

  it("always sets commentRequired to true", () => {
    const result = normalizeIssueExecutionPolicy({
      commentRequired: false,
      stages: [
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
      ],
    });
    expect(result!.commentRequired).toBe(true);
  });

  it("defaults mode to normal", () => {
    const result = normalizeIssueExecutionPolicy({
      stages: [
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
      ],
    });
    expect(result!.mode).toBe("normal");
  });

  it("rejects approvalsNeeded values above 1", () => {
    expect(() =>
      normalizeIssueExecutionPolicy({
        stages: [
          {
            type: "review",
            approvalsNeeded: 2,
            participants: [{ type: "agent", agentId: qaAgentId }],
          },
        ],
      }),
    ).toThrow("Invalid execution policy");
  });

  it("throws for invalid input", () => {
    expect(() => normalizeIssueExecutionPolicy({ stages: [{ type: "invalid_type" }] })).toThrow();
  });

  it("keeps monitor-only policies", () => {
    const result = normalizeIssueExecutionPolicy({
      monitor: {
        nextCheckAt: "2026-04-11T12:30:00.000Z",
        notes: "Check deployment",
        externalRef: "https://example.test/deploy?token=secret",
      },
      stages: [],
    });
    expect(result).toMatchObject({
      stages: [],
      monitor: {
        nextCheckAt: "2026-04-11T12:30:00.000Z",
        notes: "Check deployment",
        scheduledBy: "assignee",
        externalRef: "[redacted]",
      },
    });
  });

  it("keeps the commit a live-release monitor waits for and redacts anything else", () => {
    const monitor = (serviceName: string, externalRef: string) =>
      normalizeIssueExecutionPolicy({ monitor: { nextCheckAt: "2026-10-01T00:00:00.000Z", serviceName, externalRef }, stages: [] })
        ?.monitor?.externalRef;
    expect(monitor("GSAM live release", "f70ae74dc")).toBe("f70ae74dc");
    expect(monitor("GSAM live release", "rc-2026-09-27.3")).toBe("rc-2026-09-27.3");
    expect(monitor("GSAM live release", "https://example.test/deploy?token=secret")).toBe("[redacted]");
    expect(monitor("Vendor deploy", "f70ae74dc")).toBe("[redacted]");
  });
});

describe("parseIssueExecutionState", () => {
  it("returns null for null/undefined", () => {
    expect(parseIssueExecutionState(null)).toBeNull();
    expect(parseIssueExecutionState(undefined)).toBeNull();
  });

  it("returns null for invalid shape", () => {
    expect(parseIssueExecutionState({ status: "bogus" })).toBeNull();
  });

  it("parses a valid state", () => {
    const state = parseIssueExecutionState({
      status: "pending",
      currentStageId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      currentStageIndex: 0,
      currentStageType: "review",
      currentParticipant: { type: "agent", agentId: qaAgentId },
      returnAssignee: { type: "agent", agentId: coderAgentId },
      completedStageIds: [],
      lastDecisionId: null,
      lastDecisionOutcome: null,
    });
    expect(state).not.toBeNull();
    expect(state!.status).toBe("pending");
  });
});

describe("issue execution policy transitions", () => {
  describe("happy path: executor → review → approval → done", () => {
    const policy = twoStagePolicy();

    it("routes executor completion into review", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Implemented the feature",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageType: "review",
        returnAssignee: { type: "agent", agentId: coderAgentId },
      });
      expect(result.decision).toBeUndefined();
    });

    it("carries loose review instructions on the pending handoff", () => {
      const reviewInstructions = [
        "Please focus on whether the migration path is reversible.",
        "",
        "- Check failure handling",
        "- Call out any unclear operator instructions",
      ].join("\n");

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Implemented the migration",
        reviewRequest: { instructions: reviewInstructions },
      });

      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        reviewRequest: { instructions: reviewInstructions },
      });
    });

    it("clears loose review instructions with explicit null during a stage transition", () => {
      const reviewStageId = policy.stages[0].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            reviewRequest: { instructions: "Old review request" },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "in_review",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Ready for review",
        reviewRequest: null,
      });

      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        reviewRequest: null,
      });
    });

    it("reviewer approves → advances to approval stage", () => {
      const reviewStageId = policy.stages[0].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "QA signoff complete",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBeNull();
      expect(result.patch.assigneeUserId).toBe(ctoUserId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageType: "approval",
        completedStageIds: [reviewStageId],
        currentParticipant: { type: "user", userId: ctoUserId },
      });
      expect(result.decision).toMatchObject({
        stageId: reviewStageId,
        stageType: "review",
        outcome: "approved",
      });
    });

    it("lets a reviewer provide loose instructions for the next approval stage", () => {
      const reviewStageId = policy.stages[0].id;
      const approvalInstructions = "Please decide whether this is ready to ship, with any launch caveats.";
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            reviewRequest: { instructions: "Review the implementation details." },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "QA signoff complete",
        reviewRequest: { instructions: approvalInstructions },
      });

      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageType: "approval",
        currentParticipant: { type: "user", userId: ctoUserId },
        reviewRequest: { instructions: approvalInstructions },
      });
    });

    it("approver approves → marks completed (allows done)", () => {
      const reviewStageId = policy.stages[0].id;
      const approvalStageId = policy.stages[1].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: ctoUserId,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: approvalStageId,
            currentStageIndex: 1,
            currentStageType: "approval",
            currentParticipant: { type: "user", userId: ctoUserId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [reviewStageId],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { userId: ctoUserId },
        commentBody: "Approved, ship it",
      });

      expect(result.patch.executionState).toMatchObject({
        status: "completed",
        completedStageIds: expect.arrayContaining([reviewStageId, approvalStageId]),
        lastDecisionOutcome: "approved",
      });
      expect(result.decision).toMatchObject({
        stageId: approvalStageId,
        stageType: "approval",
        outcome: "approved",
      });
      // status should NOT be overridden — caller can set done
      expect(result.patch.status).toBeUndefined();
    });
  });

  describe("changes requested flow", () => {
    const policy = twoStagePolicy();
    const reviewStageId = policy.stages[0].id;

    it("reviewer requests changes → returns to executor", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "Needs another pass on edge cases",
      });

      expect(result.patch.status).toBe("in_progress");
      expect(result.patch.assigneeAgentId).toBe(coderAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "changes_requested",
        currentStageType: "review",
        returnAssignee: { type: "agent", agentId: coderAgentId },
        lastDecisionOutcome: "changes_requested",
      });
      expect(result.decision).toMatchObject({
        stageId: reviewStageId,
        stageType: "review",
        outcome: "changes_requested",
      });
    });

    it("executor re-submits after changes → returns to same review stage", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "changes_requested",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: "changes_requested",
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Fixed edge cases",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageId: reviewStageId,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
      });
    });
  });

  describe("review-only policy (no approval stage)", () => {
    const policy = reviewOnlyPolicy();
    const reviewStageId = policy.stages[0].id;

    it("reviewer approval completes the policy", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "LGTM",
      });

      expect(result.patch.executionState).toMatchObject({
        status: "completed",
        completedStageIds: [reviewStageId],
        lastDecisionOutcome: "approved",
      });
      expect(result.decision).toMatchObject({
        stageType: "review",
        outcome: "approved",
      });
    });
  });

  describe("approval-only policy (no review stage)", () => {
    const policy = approvalOnlyPolicy();

    it("executor completion routes directly to approval", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Done",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeUserId).toBe(ctoUserId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageType: "approval",
      });
    });
  });

  describe("access control", () => {
    const policy = twoStagePolicy();
    const reviewStageId = policy.stages[0].id;

    it("non-participant cannot advance the active stage", () => {
      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "in_review",
            assigneeAgentId: qaAgentId,
            assigneeUserId: null,
            executionPolicy: policy,
            executionState: {
              status: "pending",
              currentStageId: reviewStageId,
              currentStageIndex: 0,
              currentStageType: "review",
              currentParticipant: { type: "agent", agentId: qaAgentId },
              returnAssignee: { type: "agent", agentId: coderAgentId },
              completedStageIds: [],
              lastDecisionId: null,
              lastDecisionOutcome: null,
            },
          },
          policy,
          requestedStatus: "done",
          requestedAssigneePatch: { assigneeUserId: boardUserId },
          actor: { agentId: coderAgentId },
          commentBody: "Trying to bypass review",
        }),
      ).toThrow("Only the active reviewer or approver can advance");
    });

    it("board override can cancel an active review without recording an approval decision", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "cancelled",
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Cancelling this task",
      });

      expect(result.patch).toEqual({ executionState: null });
      expect(result.decision).toBeUndefined();
      expect(result.workflowControlledAssignment).toBeUndefined();
    });

    it("board override can cancel a drifted pending review without rebuilding the pending stage", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "blocked",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "cancelled",
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Cancelling this drifted task",
      });

      expect(result.patch).toEqual({ executionState: null });
      expect(result.decision).toBeUndefined();
      expect(result.workflowControlledAssignment).toBeUndefined();
    });

    it("board override reassignment to an eligible participant re-pends the stage", () => {
      const multiReviewerPolicy = makePolicy([
        {
          type: "review",
          participants: [
            { type: "agent", agentId: qaAgentId },
            { type: "agent", agentId: ctoAgentId },
          ],
        },
      ]);
      const multiReviewerStageId = multiReviewerPolicy.stages[0].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: multiReviewerPolicy,
          executionState: {
            status: "pending",
            currentStageId: multiReviewerStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy: multiReviewerPolicy,
        requestedAssigneePatch: { assigneeAgentId: ctoAgentId },
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Swapping the reviewer",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(ctoAgentId);
      expect(result.patch.assigneeUserId).toBeNull();
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageId: multiReviewerStageId,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: ctoAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
      });
      expect(result.decision).toBeUndefined();
    });

    // GRE-3724: reassigning GRE-2274 and GRE-2296 away from Keystone's
    // pending review cleared the stage, and Keystone had to be put back by hand.
    it("board reassignment of an in_review issue to a non-participant keeps the review stage", () => {
      const pendingState = {
        status: "pending",
        currentStageId: reviewStageId,
        currentStageIndex: 0,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [],
        lastDecisionId: null,
        lastDecisionOutcome: null,
      };
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: pendingState,
        },
        policy,
        requestedAssigneePatch: { assigneeAgentId: ctoAgentId },
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Moved to the CTO",
      });

      expect(result.patch).not.toHaveProperty("executionPolicy");
      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageId: reviewStageId,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: ctoAgentId },
        completedStageIds: [],
      });
      expect(result.workflowControlledAssignment).toBe(true);
      expect(result.reviewKeptOnReassignment).toMatchObject({
        workOwner: { type: "agent", agentId: ctoAgentId },
      });
      expect(result.decision).toBeUndefined();

      // The kept stage still decides: the reviewer approves it as before.
      const approved = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: result.patch.executionState as Record<string, unknown>,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "Approved",
      });
      expect(approved.decision?.outcome).toBe("approved");
    });

    it("board reassignment keeps a later stage and the stages already completed", () => {
      const approvalStageId = policy.stages[1].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: ctoUserId,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: approvalStageId,
            currentStageIndex: 1,
            currentStageType: "approval",
            currentParticipant: { type: "user", userId: ctoUserId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [reviewStageId],
            lastDecisionId: null,
            lastDecisionOutcome: "approved",
          },
        },
        policy,
        requestedStatus: "in_review",
        requestedAssigneePatch: { assigneeAgentId: ctoAgentId, assigneeUserId: null },
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Moved to the CTO agent",
      });

      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageId: approvalStageId,
        currentParticipant: { type: "user", userId: ctoUserId },
        returnAssignee: { type: "agent", agentId: ctoAgentId },
        completedStageIds: [reviewStageId],
      });
      expect(result.patch.assigneeUserId).toBe(ctoUserId);
      expect(result.patch.assigneeAgentId).toBeNull();
    });

    // The 24 Oct requests found the review issue at todo (a resolved blocker
    // had moved it) and echoed that status with the new assignee.
    it("board reassignment that repeats the current status keeps the review stage", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "todo",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "todo",
        requestedAssigneePatch: { assigneeAgentId: ctoAgentId },
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Moved to the CTO",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: ctoAgentId },
      });
    });

    it("board status change out of review with a reassignment still clears the stage", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: { assigneeAgentId: coderAgentId },
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Handing the task back",
      });

      expect(result.patch).toEqual({ executionState: null });
      expect(result.reviewKeptOnReassignment).toBeUndefined();
    });

    it("board override unassignment keeps the review with its reviewer", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedAssigneePatch: { assigneeAgentId: null, assigneeUserId: null },
        actor: { userId: boardUserId },
        allowBoardOverride: true,
        commentBody: "Unassigning the reviewer",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
      });
      expect(result.reviewKeptOnReassignment).toEqual({ workOwner: null });
      expect(result.decision).toBeUndefined();
    });

    it("non-participant can still post non-advancing updates", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: undefined,
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Just a note",
      });

      // No error — just no patch modifications
      expect(result.patch).toEqual({});
    });
  });

  describe("comment requirements", () => {
    const policy = twoStagePolicy();
    const reviewStageId = policy.stages[0].id;

    it("approval without comment throws", () => {
      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "in_review",
            assigneeAgentId: qaAgentId,
            assigneeUserId: null,
            executionPolicy: policy,
            executionState: {
              status: "pending",
              currentStageId: reviewStageId,
              currentStageIndex: 0,
              currentStageType: "review",
              currentParticipant: { type: "agent", agentId: qaAgentId },
              returnAssignee: { type: "agent", agentId: coderAgentId },
              completedStageIds: [],
              lastDecisionId: null,
              lastDecisionOutcome: null,
            },
          },
          policy,
          requestedStatus: "done",
          requestedAssigneePatch: {},
          actor: { agentId: qaAgentId },
          commentBody: "",
        }),
      ).toThrow(/Approving a review or approval stage requires a comment.*same PATCH request.*prior comments are not considered/);
    });

    it("changes requested without comment throws", () => {
      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "in_review",
            assigneeAgentId: qaAgentId,
            assigneeUserId: null,
            executionPolicy: policy,
            executionState: {
              status: "pending",
              currentStageId: reviewStageId,
              currentStageIndex: 0,
              currentStageType: "review",
              currentParticipant: { type: "agent", agentId: qaAgentId },
              returnAssignee: { type: "agent", agentId: coderAgentId },
              completedStageIds: [],
              lastDecisionId: null,
              lastDecisionOutcome: null,
            },
          },
          policy,
          requestedStatus: "in_progress",
          requestedAssigneePatch: {},
          actor: { agentId: qaAgentId },
          commentBody: null,
        }),
      ).toThrow(/Requesting changes requires a comment.*same PATCH request.*prior comments are not considered/);
    });

    it("whitespace-only comment is treated as empty", () => {
      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "in_review",
            assigneeAgentId: qaAgentId,
            assigneeUserId: null,
            executionPolicy: policy,
            executionState: {
              status: "pending",
              currentStageId: reviewStageId,
              currentStageIndex: 0,
              currentStageType: "review",
              currentParticipant: { type: "agent", agentId: qaAgentId },
              returnAssignee: { type: "agent", agentId: coderAgentId },
              completedStageIds: [],
              lastDecisionId: null,
              lastDecisionOutcome: null,
            },
          },
          policy,
          requestedStatus: "done",
          requestedAssigneePatch: {},
          actor: { agentId: qaAgentId },
          commentBody: "   ",
        }),
      ).toThrow("requires a comment");
    });
  });

  describe("policy removal mid-flow", () => {
    it("clears execution state when policy removed and returns to executor", () => {
      // Use a real UUID for currentStageId so parseIssueExecutionState succeeds
      const stageId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: null,
          executionState: {
            status: "pending",
            currentStageId: stageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy: null,
        requestedStatus: undefined,
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
      });

      expect(result.patch.executionState).toBeNull();
      expect(result.patch.status).toBe("in_progress");
      expect(result.patch.assigneeAgentId).toBe(coderAgentId);
    });

    it("clears execution state without assignee change when not in_review", () => {
      const stageId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: null,
          executionState: {
            status: "changes_requested",
            currentStageId: stageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: "changes_requested",
          },
        },
        policy: null,
        requestedStatus: undefined,
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
      });

      expect(result.patch.executionState).toBeNull();
      // Not in_review, so no status/assignee change
      expect(result.patch.status).toBeUndefined();
    });
  });

  describe("reopening from done/cancelled clears state", () => {
    it("reopening a done issue clears execution state", () => {
      const policy = twoStagePolicy();
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "done",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "completed",
            currentStageId: null,
            currentStageIndex: null,
            currentStageType: null,
            currentParticipant: null,
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [policy.stages[0].id, policy.stages[1].id],
            lastDecisionId: null,
            lastDecisionOutcome: "approved",
          },
        },
        policy,
        requestedStatus: "todo",
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
      });

      expect(result.patch.executionState).toBeNull();
    });
  });

  describe("no-op transitions", () => {
    const policy = twoStagePolicy();
    const reviewStageId = policy.stages[0].id;

    it("non-done status change without review context is a no-op", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "blocked",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
      });

      expect(result.patch).toEqual({});
    });

    it("coerces a malformed executor in_review patch into the first policy stage", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "in_review",
        requestedAssigneePatch: { assigneeUserId: boardUserId },
        actor: { agentId: coderAgentId },
      });

      expect(result.patch).toMatchObject({
        status: "in_review",
        assigneeAgentId: qaAgentId,
        assigneeUserId: null,
        executionState: {
          status: "pending",
          currentStageType: "review",
          currentParticipant: { type: "agent", agentId: qaAgentId },
          returnAssignee: { type: "agent", agentId: coderAgentId },
        },
      });
    });

    it("reasserts the active stage when issue status drifted out of in_review", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: reviewStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: { assigneeAgentId: coderAgentId },
        actor: { agentId: coderAgentId },
      });

      expect(result.patch).toMatchObject({
        status: "in_review",
        assigneeAgentId: qaAgentId,
        assigneeUserId: null,
        executionState: {
          status: "pending",
          currentStageId: reviewStageId,
          currentStageType: "review",
          currentParticipant: { type: "agent", agentId: qaAgentId },
        },
      });
    });

    it("no policy and no state is a no-op", () => {
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: null,
          executionState: null,
        },
        policy: null,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
      });

      expect(result.patch).toEqual({});
    });

    it("does not auto-start workflow when policy is added to an already in_review issue", () => {
      const reviewOnly = reviewOnlyPolicy();
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: boardUserId,
          executionPolicy: null,
          executionState: null,
        },
        policy: reviewOnly,
        requestedStatus: undefined,
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
      });

      expect(result.patch).toEqual({});
    });
  });

  describe("multi-participant stages", () => {
    it("selects the preferred participant when explicitly requested", () => {
      const policy = makePolicy([
        {
          type: "review",
          participants: [
            { type: "agent", agentId: qaAgentId },
            { type: "agent", agentId: ctoAgentId },
          ],
        },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: { assigneeAgentId: ctoAgentId },
        actor: { agentId: coderAgentId },
        commentBody: "Ready for review",
      });

      expect(result.patch.assigneeAgentId).toBe(ctoAgentId);
    });

    it("falls back to first participant when no preference given", () => {
      const policy = makePolicy([
        {
          type: "review",
          participants: [
            { type: "agent", agentId: qaAgentId },
            { type: "agent", agentId: ctoAgentId },
          ],
        },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Ready for review",
      });

      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    });

    it("excludes the return assignee from participant selection", () => {
      const policy = makePolicy([
        {
          type: "review",
          participants: [
            { type: "agent", agentId: coderAgentId },
            { type: "agent", agentId: qaAgentId },
          ],
        },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Done",
      });

      // coderAgentId is the returnAssignee, so QA should be selected
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    });

    it("skips a self-review-only stage and completes the workflow", () => {
      const policy = makePolicy([
        {
          type: "review",
          participants: [{ type: "agent", agentId: coderAgentId }],
        },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Done",
      });

      expect(result.patch).toMatchObject({
        executionState: {
          status: "completed",
          currentStageType: null,
          currentParticipant: null,
          returnAssignee: { type: "agent", agentId: coderAgentId },
          completedStageIds: [policy.stages[0].id],
        },
      });
      expect(result.patch.status).toBeUndefined();
      expect(result.patch.assigneeAgentId).toBeUndefined();
    });

    it("skips a self-review-only review stage and advances to approval", () => {
      const policy = makePolicy([
        {
          type: "review",
          participants: [{ type: "agent", agentId: coderAgentId }],
        },
        {
          type: "approval",
          participants: [{ type: "user", userId: ctoUserId }],
        },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Done",
      });

      expect(result.patch).toMatchObject({
        status: "in_review",
        assigneeAgentId: null,
        assigneeUserId: ctoUserId,
        executionState: {
          status: "pending",
          currentStageType: "approval",
          currentParticipant: { type: "user", userId: ctoUserId },
          returnAssignee: { type: "agent", agentId: coderAgentId },
          completedStageIds: [policy.stages[0].id],
        },
      });
    });
  });

  describe("approval hands off past a later stage the work owner reviews (GRE-1903)", () => {
    function approveFirstStage(policy: IssueExecutionPolicy) {
      return applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: policy.stages[0].id,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "QA pass",
      });
    }

    it("skips the owner-only final review stage and completes the workflow", () => {
      const policy = makePolicy([
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
        { type: "review", participants: [{ type: "agent", agentId: coderAgentId }] },
      ]);

      const result = approveFirstStage(policy);

      expect(result.patch.executionState).toMatchObject({
        status: "completed",
        currentParticipant: null,
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [policy.stages[0].id, policy.stages[1].id],
        lastDecisionOutcome: "approved",
      });
      expect(result.patch.status).toBeUndefined();
      expect(result.decision).toMatchObject({ stageId: policy.stages[0].id, outcome: "approved", body: "QA pass" });
      expect(result.skippedStageNote).toBe(
        "Skipped stage 2 (review): the only participant is the work owner, who cannot review their own work.",
      );
    });

    it("skips the owner-only middle review stage and hands to the stage after it", () => {
      const policy = makePolicy([
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
        { type: "review", participants: [{ type: "agent", agentId: coderAgentId }] },
        { type: "approval", participants: [{ type: "user", userId: ctoUserId }] },
      ]);

      const result = approveFirstStage(policy);

      expect(result.patch).toMatchObject({
        status: "in_review",
        assigneeAgentId: null,
        assigneeUserId: ctoUserId,
        executionState: {
          status: "pending",
          currentStageId: policy.stages[2].id,
          currentStageIndex: 2,
          currentParticipant: { type: "user", userId: ctoUserId },
          returnAssignee: { type: "agent", agentId: coderAgentId },
          completedStageIds: [policy.stages[0].id, policy.stages[1].id],
        },
      });
      expect(result.skippedStageNote).toContain("stage 2 (review)");
    });

    it("does not skip anything when the next stage has another reviewer", () => {
      const policy = makePolicy([
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
        {
          type: "review",
          participants: [
            { type: "agent", agentId: coderAgentId },
            { type: "agent", agentId: ctoAgentId },
          ],
        },
      ]);

      const result = approveFirstStage(policy);

      expect(result.patch.assigneeAgentId).toBe(ctoAgentId);
      expect(result.skippedStageNote).toBeUndefined();
    });

    it("names the stage and the reason when an owner-only approval stage cannot be handed off", () => {
      const policy = makePolicy([
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
        { type: "approval", participants: [{ type: "agent", agentId: coderAgentId }] },
      ]);

      expect(() => approveFirstStage(policy)).toThrow(
        "No eligible participant for stage 2 (approval): its only participant is the work owner, who cannot review their own work",
      );
    });
  });

  describe("final stage completion terminates the policy (#7893)", () => {
    function threeStagePolicy() {
      return makePolicy([
        { type: "review", participants: [{ type: "agent", agentId: qaAgentId }] },
        { type: "review", participants: [{ type: "agent", agentId: ctoAgentId }] },
        { type: "approval", participants: [{ type: "user", userId: ctoUserId }] },
      ]);
    }

    it("final-stage approval completes even when earlier completedStageIds are stale", () => {
      const policy = threeStagePolicy();
      const approvalStageId = policy.stages[2].id;
      // completedStageIds reference stage ids from a previous version of the
      // embedded policy (stage ids regenerate when the policy is re-sent or
      // edited mid-flow); only the active final stage id still matches.
      const staleStageIds = [
        "99999999-9999-4999-8999-999999999991",
        "99999999-9999-4999-8999-999999999992",
      ];
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: ctoUserId,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: approvalStageId,
            currentStageIndex: 2,
            currentStageType: "approval",
            currentParticipant: { type: "user", userId: ctoUserId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: staleStageIds,
            lastDecisionId: null,
            lastDecisionOutcome: "approved",
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { userId: ctoUserId },
        commentBody: "Approved, ship it",
      });

      // Must terminate the policy, not wrap around to the first stage.
      expect(result.patch.executionState).toMatchObject({
        status: "completed",
        completedStageIds: expect.arrayContaining([...staleStageIds, approvalStageId]),
        lastDecisionOutcome: "approved",
      });
      expect(result.patch.status).toBeUndefined();
      expect(result.patch.assigneeAgentId).toBeUndefined();
      expect(result.decision).toMatchObject({
        stageId: approvalStageId,
        stageType: "approval",
        outcome: "approved",
      });
    });

    it("non-final stage approval still advances forward to the next stage", () => {
      const policy = threeStagePolicy();
      const firstStageId = policy.stages[0].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: firstStageId,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: "QA pass",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(ctoAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageId: policy.stages[1].id,
        currentStageIndex: 1,
        completedStageIds: [firstStageId],
      });
    });

    it("final-stage changes requested still returns to the executor", () => {
      const policy = threeStagePolicy();
      const approvalStageId = policy.stages[2].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: ctoUserId,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: approvalStageId,
            currentStageIndex: 2,
            currentStageType: "approval",
            currentParticipant: { type: "user", userId: ctoUserId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [policy.stages[0].id, policy.stages[1].id],
            lastDecisionId: null,
            lastDecisionOutcome: "approved",
          },
        },
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: {},
        actor: { userId: ctoUserId },
        commentBody: "Needs rework before release",
      });

      expect(result.patch.status).toBe("in_progress");
      expect(result.patch.assigneeAgentId).toBe(coderAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "changes_requested",
        currentStageId: approvalStageId,
        lastDecisionOutcome: "changes_requested",
      });
    });

    it("a completed execution state does not restart the workflow on done", () => {
      const policy = threeStagePolicy();
      // Completed state whose stage ids no longer match the current policy
      // (e.g. policy re-sent with regenerated ids after the chain finished).
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: ctoUserId,
          executionPolicy: policy,
          executionState: {
            status: "completed",
            currentStageId: null,
            currentStageIndex: null,
            currentStageType: null,
            currentParticipant: null,
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [
              "99999999-9999-4999-8999-999999999991",
              "99999999-9999-4999-8999-999999999992",
              "99999999-9999-4999-8999-999999999993",
            ],
            lastDecisionId: null,
            lastDecisionOutcome: "approved",
          },
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { userId: ctoUserId },
        commentBody: "Closing out",
      });

      // No rewind to the first stage — the caller's done is allowed through.
      expect(result.patch).toEqual({});
    });
  });

  describe("changes requested with no return assignee", () => {
    it("throws when requesting changes with no return assignee", () => {
      const policy = twoStagePolicy();
      const reviewStageId = policy.stages[0].id;
      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "in_review",
            assigneeAgentId: qaAgentId,
            assigneeUserId: null,
            executionPolicy: policy,
            executionState: {
              status: "pending",
              currentStageId: reviewStageId,
              currentStageIndex: 0,
              currentStageType: "review",
              currentParticipant: { type: "agent", agentId: qaAgentId },
              returnAssignee: null,
              completedStageIds: [],
              lastDecisionId: null,
              lastDecisionOutcome: null,
            },
          },
          policy,
          requestedStatus: "in_progress",
          requestedAssigneePatch: {},
          actor: { agentId: qaAgentId },
          commentBody: "Changes needed",
        }),
      ).toThrow("no return assignee");
    });
  });

  describe("approval stage changes requested → bounces back to executor", () => {
    it("approver requests changes during approval stage", () => {
      const policy = twoStagePolicy();
      const reviewStageId = policy.stages[0].id;
      const approvalStageId = policy.stages[1].id;
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: ctoUserId,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: approvalStageId,
            currentStageIndex: 1,
            currentStageType: "approval",
            currentParticipant: { type: "user", userId: ctoUserId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [reviewStageId],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: {},
        actor: { userId: ctoUserId },
        commentBody: "Not happy with the approach, needs rework",
      });

      expect(result.patch.status).toBe("in_progress");
      expect(result.patch.assigneeAgentId).toBe(coderAgentId);
      expect(result.patch.executionState).toMatchObject({
        status: "changes_requested",
        currentStageType: "approval",
        lastDecisionOutcome: "changes_requested",
      });
      expect(result.decision).toMatchObject({
        stageId: approvalStageId,
        stageType: "approval",
        outcome: "changes_requested",
      });
    });
  });

  describe("user participants", () => {
    it("handles user-type reviewer participant correctly", () => {
      const policy = makePolicy([
        { type: "review", participants: [{ type: "user", userId: boardUserId }] },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: null,
        },
        policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Done",
      });

      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBeNull();
      expect(result.patch.assigneeUserId).toBe(boardUserId);
    });

    // GRE-6542: the task chat's "Request changes" sends the comment, the
    // work owner as assignee and in_progress in one PATCH.
    it("returns the task to the work owner when the user reviewer requests changes from the chat", () => {
      const policy = makePolicy([
        { type: "review", participants: [{ type: "user", userId: boardUserId }] },
      ]);
      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: null,
          assigneeUserId: boardUserId,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: policy.stages[0].id,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "user", userId: boardUserId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: { assigneeAgentId: coderAgentId, assigneeUserId: null },
        actor: { userId: boardUserId },
        commentBody: "Shorten the second paragraph",
        allowBoardOverride: true,
      });

      expect(result.patch.status).toBe("in_progress");
      expect(result.patch.assigneeAgentId).toBe(coderAgentId);
      expect(result.patch.assigneeUserId).toBeNull();
      expect(result.patch.executionState).toMatchObject({
        status: "changes_requested",
        lastDecisionOutcome: "changes_requested",
      });
      expect(result.decision).toMatchObject({ outcome: "changes_requested" });
      expect(result.workflowControlledAssignment).toBe(true);
    });
  });

  describe("policy edits while a stage is active", () => {
    it.each(["pending", "changes_requested"] as const)("rejects done when a replacement policy drops a %s review", (status) => {
      const originalPolicy = twoStagePolicy();
      const replacementPolicy = twoStagePolicy();
      expect(() => applyIssueExecutionPolicyTransition({
        issue: {
          status: status === "pending" ? "in_review" : "in_progress",
          assigneeAgentId: status === "pending" ? qaAgentId : coderAgentId,
          assigneeUserId: null,
          executionPolicy: originalPolicy,
          executionState: {
            status,
            currentStageId: originalPolicy.stages[0].id,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: status === "pending" ? null : "changes_requested",
          },
        },
        policy: replacementPolicy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: status === "pending" ? qaAgentId : coderAgentId },
      })).toThrow(expect.objectContaining({ status: 422, details: { code: "unexecuted_review_stage" } }));
    });

    it("clears the active execution state when its stage is removed from the policy", () => {
      const reviewAndApproval = twoStagePolicy();
      const approvalOnly = approvalOnlyPolicy();

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: reviewAndApproval,
          executionState: {
            status: "pending",
            currentStageId: reviewAndApproval.stages[0].id,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy: approvalOnly,
        requestedStatus: undefined,
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
      });

      expect(result.patch).toMatchObject({
        status: "in_progress",
        assigneeAgentId: coderAgentId,
        assigneeUserId: null,
        executionState: null,
      });
    });

    it("reassigns the active stage when the current participant is removed", () => {
      const policy = makePolicy([
        {
          type: "review",
          participants: [
            { type: "agent", agentId: qaAgentId },
            { type: "agent", agentId: ctoAgentId },
          ],
        },
      ]);
      const updatedPolicy = makePolicy([
        {
          type: "review",
          participants: [{ type: "agent", agentId: ctoAgentId }],
        },
      ]);

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_review",
          assigneeAgentId: qaAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "pending",
            currentStageId: policy.stages[0].id,
            currentStageIndex: 0,
            currentStageType: "review",
            currentParticipant: { type: "agent", agentId: qaAgentId },
            returnAssignee: { type: "agent", agentId: coderAgentId },
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
          },
        },
        policy: {
          ...updatedPolicy,
          stages: [{ ...updatedPolicy.stages[0], id: policy.stages[0].id }],
        },
        requestedStatus: undefined,
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
      });

      expect(result.patch).toMatchObject({
        status: "in_review",
        assigneeAgentId: ctoAgentId,
        assigneeUserId: null,
        executionState: {
          status: "pending",
          currentStageId: policy.stages[0].id,
          currentStageType: "review",
          currentParticipant: { type: "agent", agentId: ctoAgentId },
          returnAssignee: { type: "agent", agentId: coderAgentId },
        },
      });
    });
  });

  describe("monitor policy", () => {
    it("schedules a one-shot monitor on an active agent-owned issue", () => {
      const policy = normalizeIssueExecutionPolicy({
        stages: [],
        monitor: {
          nextCheckAt: "2026-04-11T12:30:00.000Z",
          notes: "Check deployment",
          scheduledBy: "board",
        },
      })!;

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: null,
          executionState: null,
          monitorAttemptCount: 0,
          monitorNextCheckAt: null,
          monitorLastTriggeredAt: null,
          monitorNotes: null,
          monitorScheduledBy: null,
        },
        policy,
        previousPolicy: null,
        requestedAssigneePatch: {},
        actor: { userId: boardUserId },
        monitorExplicitlyUpdated: true,
      });

      expect(result.patch.monitorNextCheckAt).toEqual(new Date("2026-04-11T12:30:00.000Z"));
      expect(result.patch.monitorScheduledBy).toBe("board");
      expect(result.patch.executionState).toMatchObject({
        status: "idle",
        monitor: {
          status: "scheduled",
          nextCheckAt: "2026-04-11T12:30:00.000Z",
          notes: "Check deployment",
          scheduledBy: "board",
        },
      });
    });

    it("auto-clears a scheduled monitor when the issue moves to done", () => {
      const policy = normalizeIssueExecutionPolicy({
        stages: [],
        monitor: {
          nextCheckAt: "2026-04-11T12:30:00.000Z",
          notes: "Check deployment",
          scheduledBy: "assignee",
        },
      })!;

      const result = applyIssueExecutionPolicyTransition({
        issue: {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: policy,
          executionState: {
            status: "idle",
            currentStageId: null,
            currentStageIndex: null,
            currentStageType: null,
            currentParticipant: null,
            returnAssignee: null,
            completedStageIds: [],
            lastDecisionId: null,
            lastDecisionOutcome: null,
            monitor: {
              status: "scheduled",
              nextCheckAt: "2026-04-11T12:30:00.000Z",
              lastTriggeredAt: null,
              attemptCount: 0,
              notes: "Check deployment",
              scheduledBy: "assignee",
              clearedAt: null,
              clearReason: null,
            },
          },
          monitorAttemptCount: 0,
          monitorNextCheckAt: new Date("2026-04-11T12:30:00.000Z"),
          monitorLastTriggeredAt: null,
          monitorNotes: "Check deployment",
          monitorScheduledBy: "assignee",
        },
        policy,
        previousPolicy: policy,
        requestedStatus: "done",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
      });

      expect(result.patch.executionPolicy).toBeNull();
      expect(result.patch.monitorNextCheckAt).toBeNull();
      expect(result.patch.executionState).toMatchObject({
        monitor: {
          status: "cleared",
          clearReason: "done",
        },
      });
    });

    it("rejects explicitly scheduling a monitor on an invalid issue state", () => {
      const policy = normalizeIssueExecutionPolicy({
        stages: [],
        monitor: {
          nextCheckAt: "2026-04-11T12:30:00.000Z",
          notes: "Check deployment",
        },
      })!;

      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "blocked",
            assigneeAgentId: coderAgentId,
            assigneeUserId: null,
            executionPolicy: null,
            executionState: null,
          },
          policy,
          previousPolicy: null,
          requestedAssigneePatch: {},
          actor: { agentId: coderAgentId },
          monitorExplicitlyUpdated: true,
        }),
      ).toThrow("Monitor can only be scheduled");
    });

    it("rejects explicitly re-arming a monitor after max attempts are exhausted", () => {
      const policy = normalizeIssueExecutionPolicy({
        stages: [],
        monitor: {
          nextCheckAt: "2099-04-11T12:30:00.000Z",
          maxAttempts: 1,
          scheduledBy: "assignee",
        },
      })!;

      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue: {
            status: "in_review",
            assigneeAgentId: coderAgentId,
            assigneeUserId: null,
            executionPolicy: null,
            executionState: null,
            monitorAttemptCount: 1,
            monitorNextCheckAt: null,
            monitorLastTriggeredAt: null,
            monitorNotes: null,
            monitorScheduledBy: "assignee",
          },
          policy,
          previousPolicy: null,
          requestedAssigneePatch: {},
          actor: { agentId: coderAgentId },
          monitorExplicitlyUpdated: true,
        }),
      ).toThrow("Monitor bounds are already exhausted");
    });

    describe("attempts count per wait (GRE-9807)", () => {
      type MonitorIssue = Record<string, unknown> & { executionPolicy: unknown };

      function waitPolicy(serviceName: string, nextCheckAt = "2099-04-11T12:30:00.000Z") {
        return normalizeIssueExecutionPolicy({
          stages: [],
          monitor: { nextCheckAt, kind: "external_service", serviceName, maxAttempts: 3, scheduledBy: "assignee" },
        })!;
      }

      function schedule(issue: MonitorIssue, policy: IssueExecutionPolicy): MonitorIssue {
        const result = applyIssueExecutionPolicyTransition({
          issue: issue as never,
          policy,
          previousPolicy: normalizeIssueExecutionPolicy(issue.executionPolicy),
          requestedAssigneePatch: {},
          actor: { agentId: coderAgentId },
          monitorExplicitlyUpdated: true,
        });
        return { ...issue, executionPolicy: policy, ...result.patch };
      }

      function wake(issue: MonitorIssue): MonitorIssue {
        return {
          ...issue,
          ...buildIssueMonitorTriggeredPatch({
            issue: issue as never,
            policy: normalizeIssueExecutionPolicy(issue.executionPolicy),
            triggeredAt: new Date("2099-04-11T12:31:00.000Z"),
          }),
        };
      }

      function freshIssue(): MonitorIssue {
        return {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: null,
          executionState: null,
          monitorAttemptCount: 0,
          monitorNextCheckAt: null,
          monitorLastTriggeredAt: null,
          monitorNotes: null,
          monitorScheduledBy: null,
        };
      }

      function useAllAttempts(serviceName: string): MonitorIssue {
        let issue = freshIssue();
        for (let i = 0; i < 3; i += 1) issue = wake(schedule(issue, waitPolicy(serviceName)));
        expect(issue.monitorAttemptCount).toBe(3);
        return issue;
      }

      it("gives a new wait the full count after an earlier wait used all its attempts", () => {
        let issue = useAllAttempts("GitHub CI");

        issue = schedule(issue, waitPolicy("PR review"));
        expect(issue.monitorAttemptCount).toBe(0);
        expect(parseIssueExecutionState(issue.executionState)?.monitor).toMatchObject({
          status: "scheduled",
          serviceName: "PR review",
          attemptCount: 0,
        });

        for (let i = 0; i < 2; i += 1) issue = schedule(wake(issue), waitPolicy("PR review"));
        issue = wake(issue);
        expect(issue.monitorAttemptCount).toBe(3);
      });

      it("still stops repeated wakes inside one wait at maxAttempts", () => {
        const issue = useAllAttempts("GitHub CI");

        expect(() => schedule(issue, waitPolicy("GitHub CI"))).toThrow(
          "Monitor bounds are already exhausted: this wait's monitor has already woken the task 3 times",
        );
      });

      it("keeps the count when a scheduled check is moved inside the same wait", () => {
        let issue = schedule(wake(schedule(freshIssue(), waitPolicy("GitHub CI"))), waitPolicy("GitHub CI"));
        issue = schedule(issue, waitPolicy("GitHub CI", "2099-04-12T12:30:00.000Z"));

        expect(parseIssueExecutionState(issue.executionState)?.monitor).toMatchObject({
          status: "scheduled",
          nextCheckAt: "2099-04-12T12:30:00.000Z",
          attemptCount: 1,
        });
      });

      it("starts a new count after the last wait was cleared by hand", () => {
        let issue = freshIssue();
        for (let i = 0; i < 2; i += 1) issue = wake(schedule(issue, waitPolicy("GitHub CI")));
        issue = schedule(issue, waitPolicy("GitHub CI"));
        const cleared = applyIssueExecutionPolicyTransition({
          issue: issue as never,
          policy: null,
          previousPolicy: normalizeIssueExecutionPolicy(issue.executionPolicy),
          requestedAssigneePatch: {},
          actor: { agentId: coderAgentId },
          monitorExplicitlyUpdated: true,
        });
        issue = { ...issue, executionPolicy: null, ...cleared.patch };
        expect(issue.monitorAttemptCount).toBe(2);
        expect(parseIssueExecutionState(issue.executionState)?.monitor).toMatchObject({ clearReason: "manual" });

        issue = schedule(issue, waitPolicy("GitHub CI"));
        expect(issue.monitorAttemptCount).toBe(0);
      });

      it("keeps the count when the last wait was cleared for running out", () => {
        const issue = useAllAttempts("GitHub CI");
        const state = parseIssueExecutionState(issue.executionState)!;
        const exhausted: MonitorIssue = {
          ...issue,
          executionState: {
            ...state,
            monitor: { ...state.monitor!, status: "cleared", clearReason: "max_attempts_exhausted", clearedAt: "2099-04-11T12:32:00.000Z" },
          },
        };

        expect(() => schedule(exhausted, waitPolicy("GitHub CI"))).toThrow("Monitor bounds are already exhausted");
      });
    });

    describe("default bound for a monitor set with no bound (GRE-9910)", () => {
      type MonitorIssue = Record<string, unknown> & { executionPolicy: unknown };
      const now = new Date("2099-01-01T00:00:00.000Z");
      const sixWeeksOn = new Date(now.getTime() + DEFAULT_MONITOR_WINDOW_MS).toISOString();
      const actor = { type: "agent", agentId: coderAgentId, companyId: "company", source: "agent_jwt" } as const;

      function freshIssue(): MonitorIssue {
        return {
          status: "in_progress",
          assigneeAgentId: coderAgentId,
          assigneeUserId: null,
          executionPolicy: null,
          executionState: null,
          monitorAttemptCount: 0,
          monitorNextCheckAt: null,
          monitorLastTriggeredAt: null,
          monitorNotes: null,
          monitorScheduledBy: null,
        };
      }

      function set(issue: MonitorIssue, monitor: Record<string, unknown>, at = now): MonitorIssue {
        const patch = prepareIssueMonitorUpdate(
          issue as never,
          { kind: null, serviceName: null, externalRef: null, timeoutAt: null, maxAttempts: null, recoveryPolicy: null, notes: "Watch for the reply", ...monitor } as never,
          actor,
          at,
        );
        return { ...issue, ...patch };
      }

      function wake(issue: MonitorIssue): MonitorIssue {
        return {
          ...issue,
          ...buildIssueMonitorTriggeredPatch({
            issue: issue as never,
            policy: normalizeIssueExecutionPolicy(issue.executionPolicy),
            triggeredAt: new Date(String((normalizeIssueExecutionPolicy(issue.executionPolicy)?.monitor)?.nextCheckAt)),
          }),
        };
      }

      function weekly(week: number) {
        return new Date(now.getTime() + week * 7 * 24 * 60 * 60 * 1000).toISOString();
      }

      it("adds 8 checks or 6 weeks and the reply names it", () => {
        const issue = set(freshIssue(), { nextCheckAt: weekly(1) });
        const policy = normalizeIssueExecutionPolicy(issue.executionPolicy);

        expect(policy?.monitor).toMatchObject({
          maxAttempts: DEFAULT_MONITOR_MAX_ATTEMPTS,
          timeoutAt: sixWeeksOn,
          defaultBound: true,
        });
        expect(DEFAULT_MONITOR_MAX_ATTEMPTS).toBe(8);
        const reply = summarizeIssueMonitor(issue as never, policy);
        expect(reply).toMatchObject({ maxAttempts: 8, timeoutAt: sixWeeksOn, defaultBound: true });
        expect(reply.boundNotice).toContain("default bound: 8 checks or until " + sixWeeksOn);
        expect(reply.boundNotice).toContain("your manager");
      });

      it("keeps the first deadline when the same wait is re-armed", () => {
        let issue = set(freshIssue(), { nextCheckAt: weekly(1) });
        issue = set(wake(issue), { nextCheckAt: weekly(2) }, new Date(weekly(1)));

        expect(normalizeIssueExecutionPolicy(issue.executionPolicy)?.monitor).toMatchObject({
          timeoutAt: sixWeeksOn,
          defaultBound: true,
        });
        expect(issue.monitorAttemptCount).toBe(1);
      });

      it("accepts the re-arm that reaches the bound, so the due check can hand off", () => {
        let issue = set(freshIssue(), { nextCheckAt: weekly(1) });
        for (let week = 1; week <= 8; week += 1) {
          issue = set(wake(issue), { nextCheckAt: weekly(week + 1) }, new Date(weekly(week)));
        }
        expect(issue.monitorAttemptCount).toBe(8);
        expect(issue.monitorNextCheckAt).toEqual(new Date(weekly(9)));
      });

      it("refuses an unbounded re-arm once the wait was cleared at its default bound", () => {
        let issue = set(freshIssue(), { nextCheckAt: weekly(1) });
        for (let week = 1; week <= 8; week += 1) {
          issue = set(wake(issue), { nextCheckAt: weekly(week + 1) }, new Date(weekly(week)));
        }
        issue = {
          ...issue,
          ...buildIssueMonitorClearedPatch({
            issue: issue as never,
            policy: normalizeIssueExecutionPolicy(issue.executionPolicy),
            clearReason: "max_attempts_exhausted",
          }),
        };

        expect(() => set(issue, { nextCheckAt: weekly(10) }, new Date(weekly(9)))).toThrow(
          "this wait reached the default bound (8 checks or 6 weeks) and was handed to the manager",
        );
        // An explicit bound is the way to keep waiting.
        expect(() => set(issue, { nextCheckAt: weekly(10), maxAttempts: 12 }, new Date(weekly(9)))).not.toThrow();
      });

      it("leaves an explicitly bounded monitor unchanged", () => {
        const issue = set(freshIssue(), { nextCheckAt: weekly(1), maxAttempts: 3 });
        const policy = normalizeIssueExecutionPolicy(issue.executionPolicy);

        expect(policy?.monitor).toMatchObject({ maxAttempts: 3, timeoutAt: null });
        expect(policy?.monitor).not.toHaveProperty("defaultBound");
        expect(summarizeIssueMonitor(issue as never, policy)).toMatchObject({ defaultBound: false, boundNotice: null });
      });

      it("gives a first check booked past 6 weeks its run", () => {
        const issue = set(freshIssue(), { nextCheckAt: weekly(10) });

        expect(normalizeIssueExecutionPolicy(issue.executionPolicy)?.monitor?.timeoutAt).toBe(weekly(10));
      });
    });
  });
});

describe("review rounds", () => {
  const policy = reviewOnlyPolicy();
  const reviewStageId = policy.stages[0].id;

  function reviewPendingIssue(overrides: Record<string, unknown> = {}, stateOverrides: Record<string, unknown> = {}) {
    return {
      status: "in_review",
      assigneeAgentId: qaAgentId,
      assigneeUserId: null,
      responsibleUserId: boardUserId,
      executionPolicy: policy,
      executionState: {
        status: "pending",
        currentStageId: reviewStageId,
        currentStageIndex: 0,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [],
        lastDecisionId: null,
        lastDecisionOutcome: null,
        ...stateOverrides,
      },
      ...overrides,
    };
  }

  it("counts agent-initiated changes-requested rounds on the hand-back", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: reviewPendingIssue(),
      policy,
      requestedStatus: "in_progress",
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
      commentBody: "Round one feedback",
    });

    expect(result.patch.status).toBe("in_progress");
    expect(result.patch.assigneeAgentId).toBe(coderAgentId);
    expect(result.patch.executionState).toMatchObject({
      status: "changes_requested",
      changesRequestedCount: 1,
    });
  });

  it("carries the round count through the executor's resubmission", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: {
        status: "in_progress",
        assigneeAgentId: coderAgentId,
        assigneeUserId: null,
        responsibleUserId: boardUserId,
        executionPolicy: policy,
        executionState: {
          status: "changes_requested",
          currentStageId: reviewStageId,
          currentStageIndex: 0,
          currentStageType: "review",
          currentParticipant: { type: "agent", agentId: qaAgentId },
          returnAssignee: { type: "agent", agentId: coderAgentId },
          completedStageIds: [],
          lastDecisionId: null,
          lastDecisionOutcome: "changes_requested",
          changesRequestedCount: 2,
        },
      },
      policy,
      requestedStatus: "done",
      requestedAssigneePatch: {},
      actor: { agentId: coderAgentId },
      commentBody: "Addressed round two",
    });

    expect(result.patch.status).toBe("in_review");
    expect(result.patch.executionState).toMatchObject({
      status: "pending",
      changesRequestedCount: 2,
    });
  });

  // GRE-2049: on GRE-2044 the third agent verdict parked the review on John,
  // who had nothing to decide, and the author could not pick up the fix.
  it.each([1, 2])(
    "returns an agent's changes-requested to the author on a repeat round (count %i)",
    (changesRequestedCount) => {
      const result = applyIssueExecutionPolicyTransition({
        issue: reviewPendingIssue({}, { changesRequestedCount }),
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: `Round ${changesRequestedCount + 1} feedback`,
      });

      expect(result.decision).toMatchObject({ outcome: "changes_requested" });
      expect(result.patch.status).toBe("in_progress");
      expect(result.patch.assigneeAgentId).toBe(coderAgentId);
      expect(result.patch.assigneeUserId).toBeNull();
      expect(result.patch.executionState).toMatchObject({
        status: "changes_requested",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        changesRequestedCount: changesRequestedCount + 1,
      });
    },
  );

  function changesRequestedIssue(changesRequestedCount: number, overrides: Record<string, unknown> = {}) {
    return {
      status: "in_progress",
      assigneeAgentId: coderAgentId,
      assigneeUserId: null,
      responsibleUserId: boardUserId,
      executionPolicy: policy,
      executionState: {
        status: "changes_requested",
        currentStageId: reviewStageId,
        currentStageIndex: 0,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [],
        lastDecisionId: null,
        lastDecisionOutcome: "changes_requested",
        changesRequestedCount,
      },
      ...overrides,
    };
  }

  // GRE-2161: on GRE-2118 three agent change requests (all merge conflicts)
  // made the author's resubmit hand Keystone's PR review to John, who was
  // not in the stage, does not merge PRs, and was the only one who could
  // move it.
  it.each(["in_review", "done"])(
    "sends the author's resubmission (%s) to the stage's reviewer after three rounds",
    (requestedStatus) => {
      const result = applyIssueExecutionPolicyTransition({
        issue: changesRequestedIssue(3),
        policy,
        requestedStatus,
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Fixed round three",
      });

      expect(result.decision).toBeUndefined();
      expect(result.patch.status).toBe("in_review");
      expect(result.patch.assigneeAgentId).toBe(qaAgentId);
      expect(result.patch.assigneeUserId).toBeNull();
      expect(result.patch.executionState).toMatchObject({
        status: "pending",
        currentStageId: reviewStageId,
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        changesRequestedCount: 3,
      });
    },
  );

  it("keeps sending resubmissions to the agent reviewer when the human is the author", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: {
        ...changesRequestedIssue(3, { assigneeAgentId: null, assigneeUserId: boardUserId }),
        executionState: {
          ...changesRequestedIssue(3).executionState,
          returnAssignee: { type: "user", userId: boardUserId },
        },
      },
      policy,
      requestedStatus: "in_review",
      requestedAssigneePatch: {},
      actor: { userId: boardUserId },
      commentBody: "Fixed it myself",
    });

    expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    expect(result.patch.executionState).toMatchObject({
      currentParticipant: { type: "agent", agentId: qaAgentId },
    });
  });

  it("keeps the review with the agent reviewer through the full changes-requested -> resubmit loop", () => {
    let issue: Record<string, unknown> = reviewPendingIssue();
    for (let round = 1; round <= 4; round += 1) {
      const verdict = applyIssueExecutionPolicyTransition({
        issue: issue as never,
        policy,
        requestedStatus: "in_progress",
        requestedAssigneePatch: {},
        actor: { agentId: qaAgentId },
        commentBody: `Round ${round} feedback`,
      });
      expect(verdict.decision).toMatchObject({ outcome: "changes_requested" });
      expect(verdict.patch.assigneeAgentId).toBe(coderAgentId);
      issue = { ...issue, ...verdict.patch };

      const resubmit = applyIssueExecutionPolicyTransition({
        issue: issue as never,
        policy,
        requestedStatus: "in_review",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: `Fixed round ${round}`,
      });
      expect(resubmit.patch.assigneeAgentId).toBe(qaAgentId);
      expect(resubmit.patch.assigneeUserId).toBeNull();
      expect(resubmit.patch.executionState).toMatchObject({
        status: "pending",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        changesRequestedCount: round,
      });
      issue = { ...issue, ...resubmit.patch };
    }

    const approved = applyIssueExecutionPolicyTransition({
      issue: issue as never,
      policy,
      requestedStatus: "done",
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
      commentBody: "Merged",
    });
    expect(approved.decision).toMatchObject({ outcome: "approved" });
  });

  it("keeps sending resubmissions to the agent reviewer when no responsible human exists", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: changesRequestedIssue(10, { responsibleUserId: null }),
      policy,
      requestedStatus: "in_review",
      requestedAssigneePatch: {},
      actor: { agentId: coderAgentId },
      commentBody: "Fixed round ten",
    });

    expect(result.patch.status).toBe("in_review");
    expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    expect(result.patch.executionState).toMatchObject({
      status: "pending",
      currentParticipant: { type: "agent", agentId: qaAgentId },
      changesRequestedCount: 10,
    });
  });

  it("ignores a stored maxReviewRounds", () => {
    const strictPolicy = normalizeIssueExecutionPolicy({
      stages: [{ type: "review", participants: [{ type: "agent", agentId: qaAgentId }] }],
      maxReviewRounds: 1,
    })!;
    const stageId = strictPolicy.stages[0].id;

    const resubmit = applyIssueExecutionPolicyTransition({
      issue: {
        status: "in_progress",
        assigneeAgentId: coderAgentId,
        assigneeUserId: null,
        responsibleUserId: boardUserId,
        executionPolicy: strictPolicy,
        executionState: {
          status: "changes_requested",
          currentStageId: stageId,
          currentStageIndex: 0,
          currentStageType: "review",
          currentParticipant: { type: "agent", agentId: qaAgentId },
          returnAssignee: { type: "agent", agentId: coderAgentId },
          completedStageIds: [],
          lastDecisionId: null,
          lastDecisionOutcome: "changes_requested",
          changesRequestedCount: 1,
        },
      },
      policy: strictPolicy,
      requestedStatus: "in_review",
      requestedAssigneePatch: {},
      actor: { agentId: coderAgentId },
      commentBody: "Fixed it",
    });

    expect(resubmit.patch.assigneeAgentId).toBe(qaAgentId);
    expect(resubmit.patch.executionState).toMatchObject({
      currentParticipant: { type: "agent", agentId: qaAgentId },
    });
  });

  it("resets the counter when a listed human reviewer requests changes", () => {
    const humanPolicy = makePolicy([
      { type: "review", participants: [{ type: "user", userId: boardUserId }] },
    ]);
    const result = applyIssueExecutionPolicyTransition({
      issue: reviewPendingIssue(
        { assigneeAgentId: null, assigneeUserId: boardUserId, executionPolicy: humanPolicy },
        {
          currentStageId: humanPolicy.stages[0].id,
          currentParticipant: { type: "user", userId: boardUserId },
          changesRequestedCount: 3,
        },
      ),
      policy: humanPolicy,
      requestedStatus: "in_progress",
      requestedAssigneePatch: {},
      actor: { userId: boardUserId },
      commentBody: "Human direction: do X instead",
    });

    expect(result.patch.status).toBe("in_progress");
    expect(result.patch.assigneeAgentId).toBe(coderAgentId);
    expect(result.patch.executionState).toMatchObject({
      status: "changes_requested",
      changesRequestedCount: 0,
    });
  });
});

// GRE-2164: once the round cap stopped handing the stage to a person
// (GRE-2161), nothing said when an author and an agent reviewer loop. The
// 3rd change request in a row raises one notice and moves nothing.
describe("review loop notice (GRE-2164)", () => {
  const policy = reviewOnlyPolicy();
  const reviewStageId = policy.stages[0].id;

  function reviewPendingIssue(changesRequestedCount = 0) {
    return {
      status: "in_review",
      assigneeAgentId: qaAgentId,
      assigneeUserId: null,
      responsibleUserId: boardUserId,
      executionPolicy: policy,
      executionState: {
        status: "pending",
        currentStageId: reviewStageId,
        currentStageIndex: 0,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [],
        lastDecisionId: null,
        lastDecisionOutcome: null,
        changesRequestedCount,
      },
    };
  }

  function requestChanges(issue: Record<string, unknown>, round: number) {
    return applyIssueExecutionPolicyTransition({
      issue: issue as never,
      policy,
      requestedStatus: "in_progress",
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
      commentBody: `Round ${round} feedback`,
    });
  }

  it("raises exactly one notice, at round 3, through a six-round loop", () => {
    let issue: Record<string, unknown> = reviewPendingIssue();
    const notices: Array<{ round: number; notice: unknown }> = [];
    for (let round = 1; round <= 6; round += 1) {
      const verdict = requestChanges(issue, round);
      if (verdict.reviewLoopNotice) notices.push({ round, notice: verdict.reviewLoopNotice });
      issue = { ...issue, ...verdict.patch };

      const resubmit = applyIssueExecutionPolicyTransition({
        issue: issue as never,
        policy,
        requestedStatus: "in_review",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: `Fixed round ${round}`,
      });
      expect(resubmit.reviewLoopNotice).toBeUndefined();
      expect(resubmit.patch.assigneeAgentId).toBe(qaAgentId);
      issue = { ...issue, ...resubmit.patch };
    }

    expect(notices).toEqual([{
      round: 3,
      notice: {
        stageId: reviewStageId,
        rounds: 3,
        reviewer: expect.objectContaining({ type: "agent", agentId: qaAgentId }),
        author: expect.objectContaining({ type: "agent", agentId: coderAgentId }),
      },
    }]);
  });

  it("moves nothing: the round-3 verdict routes like rounds 2 and 4", () => {
    const [second, third, fourth] = [1, 2, 3].map((count) => requestChanges(reviewPendingIssue(count), count + 1));

    expect(second.reviewLoopNotice).toBeUndefined();
    expect(third.reviewLoopNotice).toMatchObject({ rounds: 3 });
    expect(fourth.reviewLoopNotice).toBeUndefined();
    for (const verdict of [second, third, fourth]) {
      expect(verdict.patch.status).toBe("in_progress");
      expect(verdict.patch.assigneeAgentId).toBe(coderAgentId);
      expect(verdict.patch.assigneeUserId).toBeNull();
      expect(verdict.patch.executionState).toMatchObject({
        currentStageId: reviewStageId,
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
      });
    }
    const withoutCount = (verdict: typeof third) => {
      const { changesRequestedCount: _count, ...state } = verdict.patch.executionState as Record<string, unknown>;
      return { ...verdict.patch, executionState: state };
    };
    expect(withoutCount(third)).toEqual(withoutCount(second));
  });

  it("raises a new notice for a new loop after a human decision resets the count", () => {
    // A human decision sets the count back to 0; three more agent rounds are a new loop.
    let issue: Record<string, unknown> = reviewPendingIssue(0);
    const rounds: number[] = [];
    for (let round = 1; round <= 3; round += 1) {
      const verdict = requestChanges(issue, round);
      if (verdict.reviewLoopNotice) rounds.push(round);
      issue = { ...issue, ...verdict.patch, status: "in_review", assigneeAgentId: qaAgentId,
        executionState: { ...(verdict.patch.executionState as object), status: "pending" } };
    }
    expect(rounds).toEqual([3]);
  });

  it("raises no notice for a listed human reviewer's change request", () => {
    const humanPolicy = makePolicy([
      { type: "review", participants: [{ type: "user", userId: boardUserId }] },
    ]);
    const base = reviewPendingIssue(2);
    const result = applyIssueExecutionPolicyTransition({
      issue: {
        ...base,
        assigneeAgentId: null,
        assigneeUserId: boardUserId,
        executionPolicy: humanPolicy,
        executionState: {
          ...base.executionState,
          currentStageId: humanPolicy.stages[0].id,
          currentParticipant: { type: "user", userId: boardUserId },
        },
      },
      policy: humanPolicy,
      requestedStatus: "in_progress",
      requestedAssigneePatch: {},
      actor: { userId: boardUserId },
      commentBody: "Do it another way",
    });
    expect(result.decision).toMatchObject({ outcome: "changes_requested" });
    expect(result.reviewLoopNotice).toBeUndefined();
  });
});

// GRE-2161: a pending stage left on someone outside its participant list
// (the GRE-2118 data: Keystone's stage, held by John after the old round cap)
// must not need that person to free it.
describe("repairing a stage held by a non-participant (GRE-2161)", () => {
  const policy = reviewOnlyPolicy();
  const reviewStageId = policy.stages[0].id;
  const chiefOfStaffAgentId = ctoAgentId;

  function heldByJohn() {
    return {
      status: "in_review",
      assigneeAgentId: null,
      assigneeUserId: boardUserId,
      responsibleUserId: boardUserId,
      executionPolicy: policy,
      executionState: {
        status: "pending",
        currentStageId: reviewStageId,
        currentStageIndex: 0,
        currentStageType: "review",
        currentParticipant: { type: "user", userId: boardUserId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [],
        lastDecisionId: "a3fb9abb-5c1f-4522-9305-ed89186b41f4",
        lastDecisionOutcome: "changes_requested",
        changesRequestedCount: 3,
      },
    };
  }

  function expectBackWithReviewer(result: ReturnType<typeof applyIssueExecutionPolicyTransition>) {
    expect(result.decision).toBeUndefined();
    expect(result.workflowControlledAssignment).toBe(true);
    expect(result.patch.status).toBe("in_review");
    expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    expect(result.patch.assigneeUserId).toBeNull();
    expect(result.patch.executionState).toMatchObject({
      status: "pending",
      currentStageId: reviewStageId,
      currentParticipant: { type: "agent", agentId: qaAgentId },
      returnAssignee: { type: "agent", agentId: coderAgentId },
      changesRequestedCount: 3,
    });
  }

  it("lets the stage's listed reviewer take it back", () => {
    expectBackWithReviewer(applyIssueExecutionPolicyTransition({
      issue: heldByJohn(),
      policy,
      requestedStatus: "in_review",
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
    }));
  });

  it("lets the chief of staff hand it to the listed reviewer", () => {
    expectBackWithReviewer(applyIssueExecutionPolicyTransition({
      issue: heldByJohn(),
      policy,
      requestedAssigneePatch: { assigneeAgentId: qaAgentId },
      actor: { agentId: chiefOfStaffAgentId },
    }));
  });

  it("never lands on a non-participant, even one the caller names", () => {
    expectBackWithReviewer(applyIssueExecutionPolicyTransition({
      issue: heldByJohn(),
      policy,
      requestedAssigneePatch: { assigneeAgentId: chiefOfStaffAgentId },
      actor: { agentId: chiefOfStaffAgentId },
    }));
  });

  it("does not let a non-participant close the stage while repairing it", () => {
    expectBackWithReviewer(applyIssueExecutionPolicyTransition({
      issue: heldByJohn(),
      policy,
      requestedStatus: "done",
      requestedAssigneePatch: {},
      actor: { userId: boardUserId },
      commentBody: "Approved",
    }));
  });

  it("still lets an explicit review override decide it", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: heldByJohn(),
      policy,
      requestedStatus: "done",
      requestedAssigneePatch: {},
      actor: { userId: "owner-user" },
      commentBody: "Checked with Keystone",
      reviewOverride: true,
    });

    expect(result.decision).toMatchObject({ outcome: "approved" });
    expect(result.patch.executionState).toMatchObject({ status: "completed" });
  });
});

// GRE-1179: on GRE-1087 the reviewer said "ready, pending a recheck" by moving
// the issue to `blocked` on another issue. That was counted as a third
// changes-requested round, hit the cap, and parked the review on the human.
describe("reviewer blocks the stage on a dependency (GRE-1179)", () => {
  const policy = reviewOnlyPolicy();
  const reviewStageId = policy.stages[0].id;

  function changesRequestedIssue(changesRequestedCount: number) {
    return {
      status: "in_progress",
      assigneeAgentId: coderAgentId,
      assigneeUserId: null,
      responsibleUserId: boardUserId,
      executionPolicy: policy,
      executionState: {
        status: "changes_requested",
        currentStageId: reviewStageId,
        currentStageIndex: 0,
        currentStageType: "review",
        currentParticipant: { type: "agent", agentId: qaAgentId },
        returnAssignee: { type: "agent", agentId: coderAgentId },
        completedStageIds: [],
        lastDecisionId: null,
        lastDecisionOutcome: "changes_requested",
        changesRequestedCount,
      },
    };
  }

  function issueAfterPatch(issue: Record<string, unknown>, patch: Record<string, unknown>, requestedStatus?: string) {
    return {
      ...issue,
      ...(requestedStatus ? { status: requestedStatus } : {}),
      ...patch,
    };
  }

  it("resubmit after changes_requested goes back to the stage's reviewer", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: changesRequestedIssue(2),
      policy,
      requestedStatus: "in_review",
      requestedAssigneePatch: {},
      actor: { agentId: coderAgentId },
      commentBody: "Merged main, CI green",
    });

    expect(result.patch.status).toBe("in_review");
    expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    expect(result.patch.assigneeUserId).toBeNull();
    expect(result.patch.executionState).toMatchObject({
      status: "pending",
      currentParticipant: { type: "agent", agentId: qaAgentId },
      changesRequestedCount: 2,
    });
  });

  it("does not count a reviewer's blocked as a round or escalate at the cap", () => {
    const resubmit = applyIssueExecutionPolicyTransition({
      issue: changesRequestedIssue(2),
      policy,
      requestedStatus: "in_review",
      requestedAssigneePatch: {},
      actor: { agentId: coderAgentId },
      commentBody: "Merged main, CI green",
    });
    const pending = issueAfterPatch(changesRequestedIssue(2), resubmit.patch);

    const blocked = applyIssueExecutionPolicyTransition({
      issue: pending,
      policy,
      requestedStatus: "blocked",
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
      commentBody: "Ready to merge, pending the migration recheck",
    });

    expect(blocked.decision).toBeUndefined();
    expect(blocked.patch.status).toBeUndefined();
    expect(blocked.patch.assigneeUserId ?? null).toBeNull();
    expect(blocked.patch.executionState).toBeUndefined();
  });

  it("keeps the reviewer on a blocked stage and lets them approve once unblocked", () => {
    const blockedIssue = {
      ...changesRequestedIssue(2),
      status: "blocked",
      assigneeAgentId: qaAgentId,
      executionState: {
        ...changesRequestedIssue(2).executionState,
        status: "pending",
      },
    };

    // An unrelated update (a comment) must not pull the issue out of blocked.
    const comment = applyIssueExecutionPolicyTransition({
      issue: blockedIssue,
      policy,
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
      commentBody: "Still waiting on the recheck",
    });
    expect(comment.patch).toEqual({});

    // Someone else cannot use blocked to move the stage.
    expect(() =>
      applyIssueExecutionPolicyTransition({
        issue: { ...blockedIssue, status: "in_review" },
        policy,
        requestedStatus: "blocked",
        requestedAssigneePatch: {},
        actor: { agentId: coderAgentId },
        commentBody: "Blocking it myself",
      }),
    ).toThrow("Only the active reviewer or approver can advance the current execution stage");

    const approve = applyIssueExecutionPolicyTransition({
      issue: blockedIssue,
      policy,
      requestedStatus: "done",
      requestedAssigneePatch: {},
      actor: { agentId: qaAgentId },
      commentBody: "Recheck passed, merged",
    });
    expect(approve.decision).toMatchObject({ outcome: "approved" });
    expect(approve.patch.executionState).toMatchObject({ status: "completed" });
  });

  it("keeps the reviewer as assignee when they block and try to reassign", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue: {
        ...changesRequestedIssue(0),
        status: "in_review",
        assigneeAgentId: qaAgentId,
        executionState: { ...changesRequestedIssue(0).executionState, status: "pending" },
      },
      policy,
      requestedStatus: "blocked",
      requestedAssigneePatch: { assigneeAgentId: ctoAgentId },
      actor: { agentId: qaAgentId },
      commentBody: "Waiting on the recheck",
    });

    expect(result.decision).toBeUndefined();
    expect(result.patch.assigneeAgentId).toBe(qaAgentId);
    expect(result.patch.assigneeUserId).toBeNull();
  });
});

describe("a stage that waits on the legacy local-board user", () => {
  const policy = makePolicy([{ type: "review", participants: [{ type: "user", userId: "local-board" }] }]);
  const issue = {
    status: "in_review",
    assigneeAgentId: null,
    assigneeUserId: "local-board",
    executionPolicy: policy,
    executionState: {
      status: "pending" as const,
      currentStageId: policy.stages[0].id,
      currentStageIndex: 0,
      currentStageType: "review" as const,
      currentParticipant: { type: "user" as const, userId: "local-board", agentId: null },
      returnAssignee: { type: "agent" as const, agentId: coderAgentId, userId: null },
      completedStageIds: [],
      lastDecisionId: null,
      lastDecisionOutcome: null,
    },
  };

  it("records the approval when the caller vouches the user stands for local-board", () => {
    const result = applyIssueExecutionPolicyTransition({
      issue,
      policy,
      requestedStatus: "done",
      requestedAssigneePatch: {},
      actor: { userId: "john-real-login" },
      actorUserIdAliases: ["local-board"],
      commentBody: "Approved.",
    });
    expect(result.decision).toMatchObject({ outcome: "approved" });
    expect(result.patch.executionState).toMatchObject({ status: "completed" });
  });

  it("refuses the same user without the alias, and an alias for a different user", () => {
    for (const actorUserIdAliases of [undefined, ["someone-else"]]) {
      expect(() =>
        applyIssueExecutionPolicyTransition({
          issue,
          policy,
          requestedStatus: "done",
          requestedAssigneePatch: {},
          actor: { userId: "john-real-login" },
          actorUserIdAliases,
          commentBody: "Approved.",
        }),
      ).toThrow("Only the active reviewer or approver can advance the current execution stage");
    }
  });
});
