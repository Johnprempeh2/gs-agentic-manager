import { describe, expect, it } from "vitest";
import {
  applyIssueExecutionPolicyTransition,
  buildIssueMonitorClearedPatch,
  buildIssueMonitorTriggeredPatch,
  normalizeIssueExecutionPolicy,
} from "../../server/src/services/issue-execution-policy.js";

// GRE-9910 (row 903, from GRE-9655): a monitor booked with no maxAttempts and
// no timeoutAt never stopped and never handed off. GRE-4806 ran 6 weekly
// "nothing arrived" checks with no end. The server now adds a default bound
// (8 checks or 6 weeks) that the assignee's weekly re-arm cannot push back,
// and the check past the bound goes to the manager (issue-monitor-scheduler).
const assignee = "00000000-0000-4000-8000-000000000001";
const start = new Date("2099-01-01T09:00:00.000Z");
const week = 7 * 24 * 60 * 60 * 1000;

type Issue = Parameters<typeof applyIssueExecutionPolicyTransition>[0]["issue"];

function at(weeks: number) {
  return new Date(start.getTime() + weeks * week);
}

function rearm(issue: Issue, weeks: number, monitor: Record<string, unknown> = {}): Issue {
  const policy = normalizeIssueExecutionPolicy({
    stages: [],
    monitor: { scheduledBy: "assignee", notes: "nothing arrived; check again", nextCheckAt: at(weeks + 1).toISOString(), ...monitor },
  })!;
  const { patch } = applyIssueExecutionPolicyTransition({
    issue,
    policy,
    previousPolicy: normalizeIssueExecutionPolicy(issue.executionPolicy ?? null),
    requestedAssigneePatch: {},
    actor: { agentId: assignee },
    monitorExplicitlyUpdated: true,
    now: at(weeks),
  });
  return { ...issue, executionPolicy: policy, ...patch } as Issue;
}

function wake(issue: Issue, weeks: number): Issue {
  return {
    ...issue,
    ...buildIssueMonitorTriggeredPatch({
      issue,
      policy: normalizeIssueExecutionPolicy(issue.executionPolicy ?? null),
      triggeredAt: at(weeks),
    }),
  } as Issue;
}

function fresh(): Issue {
  return {
    status: "in_progress",
    assigneeAgentId: assignee,
    assigneeUserId: null,
    executionPolicy: null,
    executionState: null,
    monitorAttemptCount: 0,
    monitorNextCheckAt: null,
    monitorLastTriggeredAt: null,
    monitorNotes: null,
    monitorScheduledBy: null,
  } as Issue;
}

function monitorOf(issue: Issue) {
  return normalizeIssueExecutionPolicy(issue.executionPolicy ?? null)?.monitor ?? null;
}

describe("a monitor booked with no bound (GRE-9910)", () => {
  it("gets 8 checks or 6 weeks, and weekly re-arms keep the first deadline", () => {
    let issue = rearm(fresh(), 0);
    const deadline = at(6).toISOString();
    expect(monitorOf(issue)).toMatchObject({ maxAttempts: 8, timeoutAt: deadline, defaultBound: true });

    for (let n = 1; n <= 5; n += 1) issue = rearm(wake(issue, n), n);
    expect(issue.monitorAttemptCount).toBe(5);
    expect(monitorOf(issue)).toMatchObject({ timeoutAt: deadline, defaultBound: true });
  });

  it("is spent once cleared at the bound: an unbounded re-arm is refused and names the fix", () => {
    let issue = rearm(fresh(), 0);
    for (let n = 1; n <= 8; n += 1) issue = rearm(wake(issue, n), n);
    issue = {
      ...issue,
      ...buildIssueMonitorClearedPatch({
        issue,
        policy: normalizeIssueExecutionPolicy(issue.executionPolicy ?? null),
        clearReason: "max_attempts_exhausted",
      }),
    } as Issue;

    expect(() => rearm(issue, 9)).toThrow("explicit maxAttempts or timeoutAt");
  });

  it("leaves an explicit bound as it was", () => {
    const issue = rearm(fresh(), 0, { maxAttempts: 2 });
    expect(monitorOf(issue)).toMatchObject({ maxAttempts: 2, timeoutAt: null });
    expect(monitorOf(issue)).not.toHaveProperty("defaultBound");
  });
});
