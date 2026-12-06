import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { companies, createDb, executionWorkspaces, issueComments, issues, projects } from "@greatstone/db";
import {
  foreignWorkspaceWarningRequestId,
  warnIfRunWorkspaceOwnedByFinishedIssue,
} from "../services/foreign-workspace-warning.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

// Row 329 part A (GRE-7478): GRE-789 ran in GRE-757's workspace after GRE-757
// was done, so its PR shipped from GRE-757's branch with no warning.
const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("foreign execution workspace warning", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("paperclip-foreign-workspace-warning-");
    db = createDb(temporary.connectionString);
  });
  afterAll(async () => { await temporary?.cleanup(); });

  async function fixture(ownerStatus: string) {
    const companyId = randomUUID(), projectId = randomUUID(), ownerId = randomUUID(), followUpId = randomUUID(), workspaceId = randomUUID();
    const prefix = `F${companyId.slice(0, 6)}`;
    await db.insert(companies).values({ id: companyId, name: "Foreign workspace", issuePrefix: prefix });
    await db.insert(projects).values({ id: projectId, companyId, name: "Platform" });
    await db.insert(issues).values([
      { id: ownerId, companyId, projectId, title: "Owner", identifier: `${prefix}-757`, issueNumber: 757, status: ownerStatus },
      { id: followUpId, companyId, projectId, title: "Follow-up", identifier: `${prefix}-789`, issueNumber: 789, status: "in_progress" },
    ]);
    const branchName = `${prefix}-757-skill-import`;
    const [workspace] = await db.insert(executionWorkspaces).values({
      id: workspaceId, companyId, projectId, sourceIssueId: ownerId, mode: "isolated_workspace",
      strategyType: "git_worktree", name: branchName, branchName,
    }).returning();
    return { companyId, ownerId, followUpId, workspace, prefix, branchName };
  }

  const commentsOn = (issueId: string) =>
    db.select().from(issueComments).where(eq(issueComments.issueId, issueId));

  it("posts exactly one warning naming the done owner, across repeated runs", async () => {
    const f = await fixture("done");
    for (const runId of [randomUUID(), randomUUID()]) {
      await warnIfRunWorkspaceOwnedByFinishedIssue(db, {
        companyId: f.companyId, issueId: f.followUpId, runId, workspace: f.workspace,
      });
    }
    const comments = await commentsOn(f.followUpId);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.authorType).toBe("system");
    expect(comments[0]!.body).toContain(`${f.prefix}-757`);
    expect(comments[0]!.body).toContain(f.branchName);
    expect(comments[0]!.clientRequestId).toBe(foreignWorkspaceWarningRequestId(f.workspace.id));
  });

  it("warns for a cancelled owner too", async () => {
    const f = await fixture("cancelled");
    const result = await warnIfRunWorkspaceOwnedByFinishedIssue(db, {
      companyId: f.companyId, issueId: f.followUpId, runId: randomUUID(), workspace: f.workspace,
    });
    expect(result).toMatchObject({ ownerIdentifier: `${f.prefix}-757`, ownerStatus: "cancelled", posted: true });
  });

  it("posts nothing for a task in its own workspace", async () => {
    const f = await fixture("done");
    const result = await warnIfRunWorkspaceOwnedByFinishedIssue(db, {
      companyId: f.companyId, issueId: f.ownerId, runId: randomUUID(), workspace: f.workspace,
    });
    expect(result).toBeNull();
    expect(await commentsOn(f.ownerId)).toHaveLength(0);
  });

  it("posts nothing while the owning task is still open", async () => {
    const f = await fixture("in_progress");
    const result = await warnIfRunWorkspaceOwnedByFinishedIssue(db, {
      companyId: f.companyId, issueId: f.followUpId, runId: randomUUID(), workspace: f.workspace,
    });
    expect(result).toBeNull();
    expect(await commentsOn(f.followUpId)).toHaveLength(0);
  });

  it("ignores an owner from another company", async () => {
    const f = await fixture("done");
    const other = await fixture("done");
    const result = await warnIfRunWorkspaceOwnedByFinishedIssue(db, {
      companyId: other.companyId, issueId: other.followUpId, runId: randomUUID(), workspace: f.workspace,
    });
    expect(result).toBeNull();
    expect(await db.select().from(issueComments).where(and(
      eq(issueComments.issueId, other.followUpId),
      eq(issueComments.clientRequestId, foreignWorkspaceWarningRequestId(f.workspace.id)),
    ))).toHaveLength(0);
  });
});
