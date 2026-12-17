import type { OpenBackgroundTask } from "@greatstone/adapter-utils/server-utils";
import type { IssueCommentMetadata, IssueCommentPresentation } from "@greatstone/shared";
import { keyValueRow, runLinkRow, systemNoticePresentation } from "./notice-format.js";

// GRE-8955 (register row 414 B). In an ACPX run the end of the turn is the end
// of the run, and the run closes the agent process. A background job the agent
// left open stops with it, so its completion notice never arrives. Without this
// wake only a disposition-repair run brought the task back, and that run did
// not know which job it was waiting on.
export const BACKGROUND_TASK_ENDED_WAKE_REASON = "background_task_ended";
export const BACKGROUND_TASK_ENDED_NOTICE_BODY =
  "The run ended with a background job still open. The job stopped with the run, so its completion notice cannot arrive. GS Agentic Manager woke the assignee once to check the job or run it again in the foreground (bounded).";

const MAX_LIVENESS_LABEL_CHARS = 120;

type RunInput = {
  id: string;
  companyId: string;
  agentId: string;
  status: string;
  contextSnapshot?: unknown;
};

type IssueInput = {
  id: string;
  companyId: string;
  status: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  monitorNextCheckAt?: Date | string | null;
};

export type BackgroundTaskWakeDecision =
  | { kind: "skip"; reason: string }
  | {
      kind: "enqueue";
      idempotencyKey: string;
      livenessReason: string;
      tasks: OpenBackgroundTask[];
    };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function buildBackgroundTaskWakeIdempotencyKey(issueId: string, sourceRunId: string) {
  return `${BACKGROUND_TASK_ENDED_WAKE_REASON}:${issueId}:${sourceRunId}`;
}

export function describeBackgroundTask(task: OpenBackgroundTask) {
  const kind = task.kind === "monitor" ? "monitor" : "job";
  return task.label ? `${kind} ${task.taskId} (${task.label})` : `${kind} ${task.taskId}`;
}

export function buildBackgroundTaskLivenessReason(tasks: OpenBackgroundTask[]) {
  const first = tasks[0];
  if (!first) return "Run ended with an open background job";
  let named = describeBackgroundTask(first);
  if (named.length > MAX_LIVENESS_LABEL_CHARS) named = `${named.slice(0, MAX_LIVENESS_LABEL_CHARS - 1)}…`;
  const more = tasks.length > 1 ? ` and ${tasks.length - 1} more` : "";
  return `Run ended with open background ${named}${more}; assignee woken once`;
}

/**
 * Decide whether a finished run should wake its agent because it ended with a
 * background job still open. One wake per source run, never two in a row, and
 * none once the agent closed, handed off or re-dispositioned the issue.
 */
export function decideBackgroundTaskWake(input: {
  run: RunInput;
  issue: IssueInput | null;
  tasks: OpenBackgroundTask[];
}): BackgroundTaskWakeDecision {
  const { run, issue, tasks } = input;
  if (run.status !== "succeeded") return { kind: "skip", reason: "run_not_successful" };
  if (tasks.length === 0) return { kind: "skip", reason: "no_open_background_task" };
  if (!issue || issue.companyId !== run.companyId) return { kind: "skip", reason: "no_issue" };
  if (issue.status === "done" || issue.status === "cancelled") return { kind: "skip", reason: "issue_closed" };
  if (issue.assigneeAgentId !== run.agentId || issue.assigneeUserId) return { kind: "skip", reason: "owner_changed" };
  // blocked / in_review / backlog: the agent recorded its own next step.
  if (issue.status !== "todo" && issue.status !== "in_progress") return { kind: "skip", reason: "recorded_disposition" };
  if (issue.monitorNextCheckAt) return { kind: "skip", reason: "monitor_owns_wait" };
  // Bounded: a run started by this wake that again leaves a job open falls
  // through to the normal disposition repair instead of waking itself again.
  if (record(run.contextSnapshot).wakeReason === BACKGROUND_TASK_ENDED_WAKE_REASON) {
    return { kind: "skip", reason: "consecutive_background_wake" };
  }
  return {
    kind: "enqueue",
    idempotencyKey: buildBackgroundTaskWakeIdempotencyKey(issue.id, run.id),
    livenessReason: buildBackgroundTaskLivenessReason(tasks),
    tasks,
  };
}

export function buildBackgroundTaskEndedNotice(input: {
  run: { id: string; status: string; agentId: string };
  tasks: OpenBackgroundTask[];
}): { body: string; presentation: IssueCommentPresentation; metadata: IssueCommentMetadata } {
  return {
    body: BACKGROUND_TASK_ENDED_NOTICE_BODY,
    presentation: systemNoticePresentation({ tone: "info", title: "Background job ended with the run" }),
    metadata: {
      version: 1,
      sourceRunId: input.run.id,
      sections: [
        {
          title: "Background jobs",
          rows: [
            runLinkRow("Run", input.run),
            ...input.tasks.map((task) =>
              keyValueRow(task.kind === "monitor" ? "Monitor" : "Job", describeBackgroundTask(task)),
            ),
            keyValueRow("Next step", "Check the job's result or run it again in the foreground, then record a disposition."),
          ],
        },
      ],
    },
  };
}
