import {
  OPEN_BACKGROUND_TASK_EVIDENCE_KIND,
  UNMANAGED_BACKGROUND_TASK_LIVENESS_REASON,
  UNMANAGED_BACKGROUND_TASK_STOP_REASON,
  type OpenBackgroundTask,
  type OpenBackgroundTaskEvidence,
} from "../server-utils.js";

// Claude Code reports a background job only in the tool result text, e.g.
//   "Command running in background with ID: b8geaavr0. …"
//   "Command did not complete within its 600s timeout and was moved to the background (ID: bhapao4y0). …"
//   "Monitor started (task bnkxpnmpc, expires in 30m …"
// These are the three shapes seen in the 7 Dec repair-wake runs (GRE-7758).
const BACKGROUND_START_PATTERNS: Array<{ kind: OpenBackgroundTask["kind"]; pattern: RegExp }> = [
  { kind: "shell", pattern: /running in background with ID:\s*([A-Za-z0-9_-]+)/i },
  { kind: "shell", pattern: /moved to the background \(ID:\s*([A-Za-z0-9_-]+)\)/i },
  { kind: "monitor", pattern: /Monitor started \(task\s+([A-Za-z0-9_-]+)/i },
];

// A later tool result that names the job with a terminal word (TaskOutput
// status, KillShell/TaskStop receipts) means the agent saw it finish.
const BACKGROUND_END_PATTERN = /\b(completed|failed|killed|stopped|exited|exit[ _]code|cancelled|timed out)\b/i;

const MAX_LABEL_CHARS = 200;
const MAX_TRACKED_TASKS = 20;

export interface BackgroundTaskToolEvent {
  type: string;
  toolCallId?: string | null;
  title?: string | null;
  status?: string | null;
  text?: string | null;
  input?: unknown;
}

function compactLabel(value: string): string {
  const oneLine = value.replace(/\s+/g, " ").trim();
  return oneLine.length > MAX_LABEL_CHARS ? `${oneLine.slice(0, MAX_LABEL_CHARS - 1)}…` : oneLine;
}

function commandFromInput(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  for (const key of ["command", "description"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

export function parseBackgroundTaskStart(text: string): Pick<OpenBackgroundTask, "taskId" | "kind"> | null {
  for (const { kind, pattern } of BACKGROUND_START_PATTERNS) {
    const match = pattern.exec(text);
    if (match?.[1]) return { taskId: match[1], kind };
  }
  return null;
}

/**
 * Follows one ACPX turn's tool calls and reports the background jobs that were
 * started and not seen to finish before the turn ended.
 */
export function createBackgroundTaskTracker() {
  const labels = new Map<string, string>();
  const open = new Map<string, OpenBackgroundTask & { toolCallId: string }>();

  return {
    observe(event: BackgroundTaskToolEvent) {
      if (event.type !== "tool_call") return;
      const toolCallId = typeof event.toolCallId === "string" ? event.toolCallId : "";
      const command = commandFromInput(event.input);
      const title = typeof event.title === "string" ? event.title.trim() : "";
      if (toolCallId) {
        // Keep the most descriptive name for the call: the command when the
        // input carries one, otherwise the longest title (ACP retitles a
        // "Terminal" call with its invocation).
        const candidate = command ?? title;
        const previous = labels.get(toolCallId);
        if (candidate && candidate !== "tool call" && (command || !previous || candidate.length > previous.length)) {
          labels.set(toolCallId, candidate);
        }
      }
      if (event.status !== "completed") return;
      const text = typeof event.text === "string" ? event.text : "";
      if (!text) return;

      const started = parseBackgroundTaskStart(text);
      if (started) {
        if (!open.has(started.taskId) && open.size < MAX_TRACKED_TASKS) {
          const label = toolCallId ? labels.get(toolCallId) : undefined;
          open.set(started.taskId, {
            ...started,
            label: label ? compactLabel(label) : null,
            toolCallId,
          });
        }
        return;
      }
      if (!BACKGROUND_END_PATTERN.test(text)) return;
      for (const [taskId, task] of open) {
        if (task.toolCallId !== toolCallId && text.includes(taskId)) open.delete(taskId);
      }
    },
    openTasks(): OpenBackgroundTask[] {
      return [...open.values()].map(({ taskId, kind, label }) => ({ taskId, kind, label }));
    },
  };
}

export function buildOpenBackgroundTaskEvidence(
  tasks: OpenBackgroundTask[],
): OpenBackgroundTaskEvidence | null {
  if (tasks.length === 0) return null;
  return {
    kind: OPEN_BACKGROUND_TASK_EVIDENCE_KIND,
    stopped: true,
    stopReason: UNMANAGED_BACKGROUND_TASK_STOP_REASON,
    reason: UNMANAGED_BACKGROUND_TASK_LIVENESS_REASON,
    tasks,
  };
}
