import { and, eq } from "drizzle-orm";
import { issueComments, issues, type Db } from "@greatstone/db";
import { issueService } from "./issues.js";

// A mention of the assignee on a closed task still queues a wake, but dispatch
// cancels it as `continuation_task_closed` (GRE-7721). Tell the commenter when
// they post, instead of leaving them to wait for a reply that never comes.

const CLOSED = new Set(["done", "cancelled"]);

export function closedTaskAssigneeMentionNotice(input: {
  status: string;
  assigneeAgentId: string | null;
  mentionedAgentIds: readonly string[];
  /** The assignee (or its run) wrote the comment; nobody is waiting on it. */
  commentFromAssignee: boolean;
}): string | null {
  if (!CLOSED.has(input.status) || !input.assigneeAgentId || input.commentFromAssignee) return null;
  if (!input.mentionedAgentIds.includes(input.assigneeAgentId)) return null;
  return `Task is ${input.status}: the assignee will not wake. Reopen with \`resume: true\` or file a task.`;
}

export function closedTaskMentionNoteRequestId(commentId: string) {
  return `closed-task-mention-notice:${commentId}`;
}

/** One system note per mention comment, so a replayed POST does not repeat it. */
export async function postClosedTaskMentionNote(
  db: Db,
  input: { issueId: string; commentId: string; notice: string },
): Promise<boolean> {
  const clientRequestId = closedTaskMentionNoteRequestId(input.commentId);
  return db.transaction(async (tx) => {
    await tx.select({ id: issues.id }).from(issues).where(eq(issues.id, input.issueId)).for("no key update");
    const existing = await tx
      .select({ id: issueComments.id })
      .from(issueComments)
      .where(and(eq(issueComments.issueId, input.issueId), eq(issueComments.clientRequestId, clientRequestId)))
      .limit(1);
    if (existing.length > 0) return false;
    await issueService(db).addComment(input.issueId, input.notice, {}, { authorType: "system", clientRequestId }, tx);
    return true;
  });
}
