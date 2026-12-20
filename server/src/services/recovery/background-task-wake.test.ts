import { describe, expect, it } from "vitest";
import {
  buildBackgroundTaskEndedNotice,
  buildBackgroundTaskLivenessReason,
  decideBackgroundTaskWake,
} from "./background-task-wake.js";

const tasks = [{ taskId: "bhapao4y0", kind: "shell" as const, label: "gh run watch 47765276484 --exit-status" }];
const run = { id: "run-1", companyId: "co-1", agentId: "agent-1", status: "succeeded", contextSnapshot: { wakeReason: "issue_assigned" } };
const issue = {
  id: "issue-1",
  companyId: "co-1",
  status: "in_progress",
  assigneeAgentId: "agent-1",
  assigneeUserId: null,
  monitorNextCheckAt: null,
};

describe("decideBackgroundTaskWake (GRE-8955)", () => {
  it("wakes once per source run, naming the job", () => {
    const decision = decideBackgroundTaskWake({ run, issue, tasks });
    expect(decision).toEqual({
      kind: "enqueue",
      idempotencyKey: "background_task_ended:issue-1:run-1",
      livenessReason: "Run ended with open background job bhapao4y0 (gh run watch 47765276484 --exit-status); assignee woken once",
      tasks,
    });
  });

  it.each([
    ["no open job", { tasks: [] }, "no_open_background_task"],
    ["failed run", { run: { ...run, status: "failed" } }, "run_not_successful"],
    ["no issue", { issue: null }, "no_issue"],
    ["task closed", { issue: { ...issue, status: "done" } }, "issue_closed"],
    ["task cancelled", { issue: { ...issue, status: "cancelled" } }, "issue_closed"],
    ["task reassigned", { issue: { ...issue, assigneeAgentId: "agent-2" } }, "owner_changed"],
    ["task given to a person", { issue: { ...issue, assigneeUserId: "user-1" } }, "owner_changed"],
    ["task sent to review", { issue: { ...issue, status: "in_review" } }, "recorded_disposition"],
    ["task blocked", { issue: { ...issue, status: "blocked" } }, "recorded_disposition"],
    ["monitor set", { issue: { ...issue, monitorNextCheckAt: new Date() } }, "monitor_owns_wait"],
    [
      "second open job in a row",
      { run: { ...run, contextSnapshot: { wakeReason: "background_task_ended" } } },
      "consecutive_background_wake",
    ],
  ])("skips when %s", (_label, override, reason) => {
    expect(decideBackgroundTaskWake({ run, issue, tasks, ...override })).toEqual({ kind: "skip", reason });
  });

  it("keeps the liveness reason short and counts extra jobs", () => {
    const long = [
      { taskId: "a1", kind: "shell" as const, label: "x".repeat(300) },
      { taskId: "m1", kind: "monitor" as const, label: null },
    ];
    const reason = buildBackgroundTaskLivenessReason(long);
    expect(reason).toMatch(/^Run ended with open background job a1 \(x+…/);
    expect(reason).toContain("and 1 more");
    expect(reason.length).toBeLessThan(200);
  });

  it("lists every job in the system notice", () => {
    const notice = buildBackgroundTaskEndedNotice({
      run: { id: "run-1", status: "succeeded", agentId: "agent-1" },
      tasks: [...tasks, { taskId: "m1", kind: "monitor", label: null }],
    });
    const rows = notice.metadata.sections[0]!.rows;
    expect(rows).toContainEqual({ type: "key_value", label: "Job", value: "job bhapao4y0 (gh run watch 47765276484 --exit-status)" });
    expect(rows).toContainEqual({ type: "key_value", label: "Monitor", value: "monitor m1" });
  });
});
