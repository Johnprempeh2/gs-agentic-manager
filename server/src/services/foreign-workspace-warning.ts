import { and, eq } from "drizzle-orm";
import { issueComments, issues, type Db } from "@greatstone/db";
import { issueService } from "./issues.js";

// A task can be bound to the execution workspace of another task: an
// unassigned or self-assigned task made during a run inherits the run issue's
// workspace, and a child inherits its parent's. When the owning task is
// already finished, the follow-up's branch, PR and merge commit carry the old
// task's name (GRE-789 shipped from GRE-757's branch). Row 329 part A only
// warns; it does not change which workspace the run uses.
const FINISHED_OWNER_STATUSES = new Set(["done", "cancelled"]);

export function foreignWorkspaceWarningRequestId(workspaceId: string) {
  return `foreign-workspace-warning:${workspaceId}`;
}

export type ForeignWorkspaceOwner = {
  ownerIssueId: string;
  ownerIdentifier: string | null;
  ownerStatus: string;
  workspaceId: string;
  branchName: string | null;
};

export function formatForeignWorkspaceWarningComment(input: ForeignWorkspaceOwner) {
  const owner = input.ownerIdentifier ?? input.ownerIssueId;
  const lines = [
    `This run uses the execution workspace of ${owner}, which is already ${input.ownerStatus}.`,
    "Commits, the branch name and any pull request from this workspace will carry that task's name, not this one.",
    "",
    `- Owning task: ${owner}`,
    `- Workspace: \`${input.workspaceId}\``,
  ];
  if (input.branchName) lines.push(`- Branch: \`${input.branchName}\``);
  lines.push("", "The run still uses this workspace. If this task needs its own branch, start a new branch and say so in the pull request.");
  return lines.join("\n");
}

/**
 * Posts one warning on `issueId` when its run workspace is owned by a different
 * task that is done or cancelled. Returns the owner when the workspace is
 * foreign (whether or not a comment was posted this time), else null. The
 * comment is keyed by workspace id, so a second run in the same workspace does
 * not post again.
 */
export async function warnIfRunWorkspaceOwnedByFinishedIssue(
  db: Db,
  input: {
    companyId: string;
    issueId: string;
    runId: string;
    workspace: { id: string; sourceIssueId: string | null; branchName: string | null };
  },
): Promise<(ForeignWorkspaceOwner & { posted: boolean }) | null> {
  const ownerIssueId = input.workspace.sourceIssueId;
  if (!ownerIssueId || ownerIssueId === input.issueId) return null;
  const owner = await db
    .select({ id: issues.id, identifier: issues.identifier, status: issues.status })
    .from(issues)
    .where(and(eq(issues.id, ownerIssueId), eq(issues.companyId, input.companyId)))
    .then((rows) => rows[0] ?? null);
  if (!owner || !FINISHED_OWNER_STATUSES.has(owner.status)) return null;
  const found: ForeignWorkspaceOwner = {
    ownerIssueId: owner.id,
    ownerIdentifier: owner.identifier,
    ownerStatus: owner.status,
    workspaceId: input.workspace.id,
    branchName: input.workspace.branchName,
  };
  const clientRequestId = foreignWorkspaceWarningRequestId(input.workspace.id);
  // Check and insert under the issue row lock, so two runs racing through
  // workspace setup cannot both post.
  const posted = await db.transaction(async (tx) => {
    await tx.select({ id: issues.id }).from(issues).where(eq(issues.id, input.issueId)).for("no key update");
    const existing = await tx
      .select({ id: issueComments.id })
      .from(issueComments)
      .where(and(eq(issueComments.issueId, input.issueId), eq(issueComments.clientRequestId, clientRequestId)))
      .limit(1);
    if (existing.length > 0) return false;
    await issueService(db).addComment(
      input.issueId,
      formatForeignWorkspaceWarningComment(found),
      { runId: input.runId },
      { authorType: "system", clientRequestId },
      tx,
    );
    return true;
  });
  return { ...found, posted };
}
