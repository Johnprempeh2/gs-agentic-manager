import { useState } from "react";
import { ChevronDown, ListTodo } from "lucide-react";
import type { TeamChatOpenItems as OpenItems } from "@greatstone/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<string, string> = {
  backlog: "Not started",
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  blocked: "Blocked",
};

function dueLabel(due: string | null, today = new Date()): { text: string; late: boolean } | null {
  if (!due) return null;
  const day = new Date(`${due}T00:00:00`);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diff = Math.round((day.getTime() - start.getTime()) / 86_400_000);
  if (diff < 0) return { text: diff === -1 ? "Due yesterday" : `${-diff} days late`, late: true };
  if (diff === 0) return { text: "Due today", late: true };
  if (diff === 1) return { text: "Due tomorrow", late: false };
  return { text: `Due ${day.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`, late: false };
}

/** One line under a group's members: what the group agreed and is still open. Tap to see it. */
export function TeamChatOpenItems({ items }: { items: OpenItems }) {
  const [open, setOpen] = useState(false);
  const parts = [
    items.tasks.length ? `${items.tasks.length} open task${items.tasks.length === 1 ? "" : "s"}` : null,
    items.openPolls.length ? `${items.openPolls.length} poll${items.openPolls.length === 1 ? "" : "s"} waiting` : null,
    items.pendingCards ? `${items.pendingCards} card${items.pendingCards === 1 ? "" : "s"} to answer` : null,
    items.decisions?.length ? `${items.decisions.length} decision${items.decisions.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  const late = items.tasks.some((task) => dueLabel(task.dueDate)?.late);
  return (
    <div className="text-xs" data-testid="team-chat-open-items">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1.5 rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ListTodo aria-hidden="true" className={cn("size-3.5", late && "text-status-warning-foreground")} />
        <span>{parts.join(" · ")}{items.doneTasks ? ` · ${items.doneTasks} done` : ""}</span>
        <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <ul className="mt-2 flex flex-col gap-1.5">
          {items.tasks.map((task) => {
            const due = dueLabel(task.dueDate);
            return (
              <li key={task.id} className="flex min-w-0 items-center gap-2">
                <Link to={`/issues/${task.identifier ?? task.id}`} className="min-w-0 flex-1 truncate font-medium text-foreground hover:underline">
                  {task.title}
                </Link>
                <span className="shrink-0 text-muted-foreground">{task.assigneeName ?? "Nobody yet"}</span>
                <span className={cn("shrink-0 rounded-full bg-muted px-1.5 py-0.5", task.status === "blocked" && "text-status-warning-foreground")}>
                  {STATUS_LABEL[task.status] ?? task.status}
                </span>
                {due ? <span className={cn("shrink-0", due.late ? "text-status-warning-foreground" : "text-muted-foreground")}>{due.text}</span> : null}
              </li>
            );
          })}
          {(items.decisions ?? []).map((decision) => (
            <li key={decision.commentId} className="flex min-w-0 items-center gap-2">
              <a href={`#comment-${decision.commentId}`} className="min-w-0 flex-1 truncate text-foreground hover:underline">
                Decided: {decision.text}
              </a>
              <span className="shrink-0 text-muted-foreground">{decision.by}</span>
            </li>
          ))}
          {items.openPolls.map((poll) => (
            <li key={poll.commentId} className="flex min-w-0 items-center gap-2">
              <a href={`#comment-${poll.commentId}`} className="min-w-0 flex-1 truncate text-foreground hover:underline">Poll: {poll.question}</a>
              <span className="shrink-0 text-muted-foreground">{poll.voted} of {poll.people} voted</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
