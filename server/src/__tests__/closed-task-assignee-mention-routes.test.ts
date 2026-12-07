import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentWakeupRequests,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  issueComments,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { buildExecutionContinuation, StaleExecutionContinuationError } from "../services/execution-continuation.js";
import { postClosedTaskMentionNote } from "../services/closed-task-mention-notice.js";

// GRE-7721 (register row 401 A). Flint @-mentioned Beacon on Beacon's done
// task. The wake queued, dispatch cancelled it as an ownership change, and
// Flint was not told. The wake still queues (part B decides whether it runs);
// the cancel now says the task is closed, and the commenter gets a notice.

vi.hoisted(() => {
  process.env.GSAM_HOME = "/tmp/paperclip-test-home";
  process.env.GSAM_INSTANCE_ID = "vitest";
  process.env.GSAM_LOG_DIR = "/tmp/paperclip-test-home/logs";
  process.env.GSAM_IN_WORKTREE = "false";
});

const mockWakeup = vi.hoisted(() => vi.fn(async () => null));
vi.mock("../services/heartbeat.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => ({
      ...actual.heartbeatService(...args),
      wakeup: mockWakeup,
    }),
  };
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
type Db = ReturnType<typeof createDb>;

async function createApp(db: Db, actor: Express.Request["actor"]) {
  const { issueRoutes } = await import("../routes/issues.js");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor;
    next();
  });
  app.use("/api", issueRoutes(db, {} as never));
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.status ?? 500).json({ error: error.message ?? "Internal server error" });
  });
  return app;
}

describeEmbeddedPostgres("mention of the assignee on a closed task", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-closed-task-mention-");
    db = createDb(tempDb.connectionString);
    await import("../routes/issues.js");
  }, 60_000);

  afterEach(async () => {
    mockWakeup.mockClear();
    await db.delete(activityLog);
    await db.delete(agentWakeupRequests);
    await db.delete(issueComments);
    await db.delete(heartbeatRuns);
    await db.delete(issues);
    await db.delete(companyMemberships);
    await db.delete(agents);
    await db.delete(companies);
    await db.delete(authUsers);
  });

  afterAll(async () => tempDb?.cleanup());

  async function seed(status: "done" | "cancelled" | "in_progress") {
    const company = await db.insert(companies).values({
      name: "Mention Company",
      issuePrefix: `MN${randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase()}`,
    }).returning().then((rows) => rows[0]!);
    const [flint, beacon] = await db.insert(agents).values(["Flint", "Beacon"].map((name) => ({
      companyId: company.id,
      name,
      role: "engineer",
      status: "active" as const,
      adapterType: "process",
      adapterConfig: {},
      runtimeConfig: {},
    }))).returning();
    const responsibleUserId = `responsible-${randomUUID()}`;
    const now = new Date();
    await db.insert(authUsers).values({
      id: responsibleUserId, name: "Responsible User", email: `${responsibleUserId}@example.test`,
      emailVerified: true, createdAt: now, updatedAt: now,
    });
    await db.insert(companyMemberships).values({
      companyId: company.id, principalType: "user", principalId: responsibleUserId,
      status: "active", membershipRole: "member",
    });
    const [flintIssue, beaconIssue] = await db.insert(issues).values([
      { companyId: company.id, identifier: `${company.issuePrefix}-1`, title: "Flint check",
        status: "in_progress" as const, priority: "medium" as const, assigneeAgentId: flint.id },
      { companyId: company.id, identifier: `${company.issuePrefix}-2`, title: "Beacon fix",
        status, priority: "medium" as const, assigneeAgentId: beacon.id },
    ]).returning();
    const run = await db.insert(heartbeatRuns).values({
      companyId: company.id, agentId: flint.id, status: "running", responsibleUserId,
      contextSnapshot: { issueId: flintIssue.id },
    }).returning().then((rows) => rows[0]!);
    const actor: Express.Request["actor"] = {
      type: "agent", agentId: flint.id, companyId: company.id, runId: run.id,
      onBehalfOfUserId: responsibleUserId,
      onBehalfOfMemberships: [{ companyId: company.id, membershipRole: "member", status: "active" }],
      source: "agent_jwt",
    };
    return { company, flint, beacon, issue: beaconIssue, actor };
  }

  it.each(["done", "cancelled"] as const)("tells the commenter and cancels as task closed (%s)", async (status) => {
    const f = await seed(status);
    const body = `[@Beacon](agent://${f.beacon.id}) please confirm the fix.`;

    const res = await request(await createApp(db, f.actor))
      .post(`/api/issues/${f.issue.id}/comments`)
      .send({ body });

    const notice = `Task is ${status}: the assignee will not wake. Reopen with \`resume: true\` or file a task.`;
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ authorAgentId: f.flint.id, notice });
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, f.issue.id));
    expect(comments.filter((row) => row.authorType === "system").map((row) => row.body)).toEqual([notice]);
    const [after] = await db.select().from(issues).where(eq(issues.id, f.issue.id));
    expect(after).toMatchObject({ status, assigneeAgentId: f.beacon.id });

    // Part A does not change which wakes run: Beacon's mention wake still queues.
    await vi.waitFor(() => expect(mockWakeup).toHaveBeenCalledWith(f.beacon.id, expect.objectContaining({
      reason: "issue_comment_mentioned",
    })));
    const wake = (mockWakeup.mock.calls as unknown as [string, { contextSnapshot: Record<string, unknown> }][])
      .find(([agentId]) => agentId === f.beacon.id)![1];
    // At dispatch the same owner's wake is refused because the task is closed.
    const dispatch = buildExecutionContinuation({
      db, companyId: f.company.id, issueId: f.issue.id, agentId: f.beacon.id,
      context: wake.contextSnapshot, summary: null, exposeLowTrustRaw: false,
    });
    await expect(dispatch).rejects.toBeInstanceOf(StaleExecutionContinuationError);
    await expect(dispatch).rejects.toMatchObject({ code: "continuation_task_closed" });
  }, 60_000);

  it("posts one system note per mention comment, even when replayed", async () => {
    const f = await seed("done");
    const input = { issueId: f.issue.id, commentId: randomUUID(), notice: "Task is done: test" };
    expect(await postClosedTaskMentionNote(db, input)).toBe(true);
    expect(await postClosedTaskMentionNote(db, input)).toBe(false);
    const notes = await db.select().from(issueComments).where(and(
      eq(issueComments.issueId, f.issue.id), eq(issueComments.authorType, "system"),
    ));
    expect(notes).toHaveLength(1);
  }, 60_000);

  it.each([
    { scenario: "the assignee on an open task", status: "in_progress" as const, mentionAssignee: true },
    { scenario: "another agent on a done task", status: "done" as const, mentionAssignee: false },
  ])("adds no notice for a mention of $scenario", async ({ status, mentionAssignee }) => {
    const f = await seed(status);
    const other = await db.insert(agents).values({
      companyId: f.company.id, name: "Other", role: "engineer", status: "active",
      adapterType: "process", adapterConfig: {}, runtimeConfig: {},
    }).returning().then((rows) => rows[0]!);
    const target = mentionAssignee ? f.beacon.id : other.id;

    const res = await request(await createApp(db, f.actor))
      .post(`/api/issues/${f.issue.id}/comments`)
      .send({ body: `[@Agent](agent://${target}) please look.` });

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.notice).toBeUndefined();
    const notes = await db.select().from(issueComments).where(and(
      eq(issueComments.issueId, f.issue.id), eq(issueComments.authorType, "system"),
    ));
    expect(notes).toHaveLength(0);
  }, 60_000);
});
