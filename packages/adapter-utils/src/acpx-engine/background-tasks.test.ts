import { describe, expect, it } from "vitest";
import { readOpenBackgroundTasks } from "../server-utils.js";
import {
  buildOpenBackgroundTaskEvidence,
  createBackgroundTaskTracker,
  parseBackgroundTaskStart,
} from "./background-tasks.js";

// Tool result texts copied from the 7 Dec repair-wake runs (GRE-7758).
const MOVED_TO_BACKGROUND =
  "tool call (completed): ```console\nCommand did not complete within its 600s timeout and was moved to the background (ID: bhapao4y0). Output is being written to: /tmp/x/tasks/bhapao4y0.output. You will be notified when it completes. To check interim output,…";
const RUNNING_IN_BACKGROUND =
  "tool call (completed): ```console\nCommand running in background with ID: b8geaavr0. Output is being written to: /tmp/x/tasks/b8geaavr0.output. You will be notified when it completes. To check interim output, use Read on that file path.\n```";
const MONITOR_STARTED =
  "tool call (completed): Monitor started (task bnkxpnmpc, expires in 30m unless the source ends first; you get one notice at expiry — re-arm if you still need the watch). You will be notified on each event.";

describe("parseBackgroundTaskStart", () => {
  it("reads the three background-start shapes", () => {
    expect(parseBackgroundTaskStart(MOVED_TO_BACKGROUND)).toEqual({ taskId: "bhapao4y0", kind: "shell" });
    expect(parseBackgroundTaskStart(RUNNING_IN_BACKGROUND)).toEqual({ taskId: "b8geaavr0", kind: "shell" });
    expect(parseBackgroundTaskStart(MONITOR_STARTED)).toEqual({ taskId: "bnkxpnmpc", kind: "monitor" });
    expect(parseBackgroundTaskStart("tool call (completed): ok")).toBeNull();
  });
});

describe("createBackgroundTaskTracker", () => {
  it("reports a job still open at turn end, named by its command", () => {
    const tracker = createBackgroundTaskTracker();
    tracker.observe({ type: "tool_call", toolCallId: "t1", title: "Terminal", status: "pending", text: "Terminal" });
    tracker.observe({
      type: "tool_call",
      toolCallId: "t1",
      title: "gh run watch 47765276484 --exit-status 2>&1 | tail -60",
      text: "gh run watch",
    });
    tracker.observe({ type: "tool_call", toolCallId: "t1", title: "Terminal", status: "completed", text: MOVED_TO_BACKGROUND });

    const tasks = tracker.openTasks();
    expect(tasks).toEqual([
      { taskId: "bhapao4y0", kind: "shell", label: "gh run watch 47765276484 --exit-status 2>&1 | tail -60" },
    ]);
    const evidence = buildOpenBackgroundTaskEvidence(tasks);
    expect(evidence).toMatchObject({
      kind: "turn_end_open_background_tasks",
      stopped: true,
      stopReason: "unmanaged_background_task_stopped",
    });
    expect(readOpenBackgroundTasks({ unmanagedBackgroundTask: evidence })).toEqual(tasks);
  });

  it("prefers the command from the tool input", () => {
    const tracker = createBackgroundTaskTracker();
    tracker.observe({
      type: "tool_call",
      toolCallId: "t1",
      title: "Terminal",
      status: "completed",
      text: RUNNING_IN_BACKGROUND,
      input: { command: "pnpm dev:once --data-dir ./tmp/sandbox", run_in_background: true },
    });
    expect(tracker.openTasks()[0]?.label).toBe("pnpm dev:once --data-dir ./tmp/sandbox");
  });

  it("drops a job the agent saw finish in the same turn", () => {
    const tracker = createBackgroundTaskTracker();
    tracker.observe({ type: "tool_call", toolCallId: "t1", status: "completed", text: RUNNING_IN_BACKGROUND });
    tracker.observe({ type: "tool_call", toolCallId: "t2", status: "completed", text: MONITOR_STARTED });
    tracker.observe({
      type: "tool_call",
      toolCallId: "t3",
      title: "TaskOutput",
      status: "completed",
      text: "<task_id>b8geaavr0</task_id>\n<status>completed</status>\n<exit_code>0</exit_code>",
    });
    expect(tracker.openTasks().map((task) => task.taskId)).toEqual(["bnkxpnmpc"]);
    tracker.observe({ type: "tool_call", toolCallId: "t4", status: "completed", text: "Task bnkxpnmpc stopped" });
    expect(tracker.openTasks()).toEqual([]);
    expect(buildOpenBackgroundTaskEvidence(tracker.openTasks())).toBeNull();
  });

  it("ignores in-progress updates and unrelated tool results", () => {
    const tracker = createBackgroundTaskTracker();
    tracker.observe({ type: "tool_call", toolCallId: "t1", status: "in_progress", text: RUNNING_IN_BACKGROUND });
    tracker.observe({ type: "text_delta", text: RUNNING_IN_BACKGROUND });
    tracker.observe({ type: "tool_call", toolCallId: "t2", status: "completed", text: "Tests completed: 12 passed" });
    expect(tracker.openTasks()).toEqual([]);
  });
});

describe("readOpenBackgroundTasks", () => {
  it("ignores the claude-local terminal cleanup shape and junk", () => {
    expect(readOpenBackgroundTasks(null)).toEqual([]);
    expect(readOpenBackgroundTasks({ unmanagedBackgroundTask: { kind: "terminal_result_cleanup", stopped: true } })).toEqual([]);
    expect(
      readOpenBackgroundTasks({
        unmanagedBackgroundTask: { kind: "turn_end_open_background_tasks", tasks: [{ taskId: "" }, { taskId: "a1", kind: "x" }] },
      }),
    ).toEqual([{ taskId: "a1", kind: "shell", label: null }]);
  });
});
