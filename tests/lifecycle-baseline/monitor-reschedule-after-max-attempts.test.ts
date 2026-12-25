import { describe, expect, it } from "vitest";
import {
  applyIssueExecutionPolicyTransition,
  buildInitialIssueMonitorFields,
  buildIssueMonitorTriggeredPatch,
  normalizeIssueExecutionPolicy,
} from "../../server/src/services/issue-execution-policy.js";

// GRE-7294 (row 277, found on GRE-3468): maxAttempts counts monitor wakes over
// the task's life. Once it was used up, the assignee's reschedule got 422
// "Monitor bounds are already exhausted" with no fix named, so the run ended
// and the task stayed in_progress with no wake.
const assignee = "00000000-0000-4000-8000-000000000001";

type Issue = Parameters<typeof applyIssueExecutionPolicyTransition>[0]["issue"];

function monitorPolicy(monitor: Record<string, unknown>) {
  return normalizeIssueExecutionPolicy({
    stages: [],
    monitor: { scheduledBy: "assignee", notes: "check the deploy", ...monitor },
  })!;
}

/** Book a monitor with maxAttempts 1, then let it wake the task once. */
function wokenOnce(): Issue {
  const booked = monitorPolicy({ nextCheckAt: "2099-12-13T09:00:00.000Z", maxAttempts: 1 });
  const issue = {
    status: "in_progress",
    assigneeAgentId: assignee,
    assigneeUserId: null,
    executionPolicy: booked,
    executionState: null,
    monitorAttemptCount: 0,
    monitorNextCheckAt: null,
    monitorLastTriggeredAt: null,
    monitorNotes: null,
    monitorScheduledBy: null,
    ...buildInitialIssueMonitorFields({ policy: booked, status: "in_progress", assigneeAgentId: assignee }),
  } as Issue;
  return {
    ...issue,
    ...buildIssueMonitorTriggeredPatch({ issue, policy: booked, triggeredAt: new Date("2099-12-13T09:00:00.000Z") }),
  } as Issue;
}

function reschedule(issue: Issue, monitor: Record<string, unknown>) {
  return applyIssueExecutionPolicyTransition({
    issue,
    policy: monitorPolicy({ nextCheckAt: "2099-12-27T09:00:00.000Z", ...monitor }),
    previousPolicy: normalizeIssueExecutionPolicy(issue.executionPolicy ?? null),
    requestedAssigneePatch: {},
    actor: { agentId: assignee },
    monitorExplicitlyUpdated: true,
  });
}

describe("monitor reschedule after maxAttempts is used up (GRE-7294)", () => {
  it("refuses the same cap with a 422 that names the fix", () => {
    const issue = wokenOnce();
    expect(issue.monitorAttemptCount).toBe(1);

    let error: unknown;
    try {
      reschedule(issue, { maxAttempts: 1 });
    } catch (err) {
      error = err;
    }
    expect(error).toMatchObject({ status: 422, details: { clearReason: "max_attempts_exhausted" } });
    const message = (error as Error).message;
    expect(message).toContain("Monitor bounds are already exhausted");
    expect(message).toContain("maxAttempts higher than 1");
    // GRE-9910: leaving maxAttempts out no longer means no cap.
    expect(message).not.toContain("no cap");
  });

  it("accepts a higher cap and schedules the next check", () => {
    const { patch } = reschedule(wokenOnce(), { maxAttempts: 3 });
    expect(patch.monitorNextCheckAt).toEqual(new Date("2099-12-27T09:00:00.000Z"));
    expect((patch.executionState as { monitor: unknown }).monitor).toMatchObject({
      status: "scheduled",
      nextCheckAt: "2099-12-27T09:00:00.000Z",
      attemptCount: 1,
      maxAttempts: 3,
    });
  });

  it("gives a reschedule with no cap the default bound (GRE-9910)", () => {
    const { patch } = reschedule(wokenOnce(), {});
    expect(patch.monitorNextCheckAt).toEqual(new Date("2099-12-27T09:00:00.000Z"));
    expect((patch.executionState as { monitor: unknown }).monitor).toMatchObject({
      status: "scheduled",
      attemptCount: 1,
      maxAttempts: 8,
      defaultBound: true,
    });
  });
});
