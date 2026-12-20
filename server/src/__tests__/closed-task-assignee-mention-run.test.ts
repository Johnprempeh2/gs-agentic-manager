import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agentRuntimeState,
  agents,
  agentWakeupRequests,
  companies,
  companySkills,
  createDb,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { heartbeatService } from "../services/heartbeat.ts";

// GRE-9260 (register row 401 B). A mention of the assignee on its done task
// used to queue and then cancel as `continuation_task_closed`, while a
// mention of any other agent ran. The assignee's mention now runs too, and
// the task stays closed unless the agent reopens it.

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("assignee mention on a closed task runs", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("closed-task-assignee-mention-run-");
    db = createDb(tempDb.connectionString);
  }, 60_000);

  afterEach(async () => {
    await heartbeatService(db).drainActiveRunExecutions();
    await db.delete(heartbeatRunEvents);
    await db.delete(activityLog);
    await db.delete(issueComments);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(issues);
    await db.delete(agentRuntimeState);
    await db.delete(agents);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => tempDb?.cleanup());

  async function seedDoneTask() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const issuePrefix = `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "GS Agentic Manager", issuePrefix,
      requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Beacon", role: "engineer", status: "idle",
      adapterType: "process",
      adapterConfig: { command: process.execPath, args: ["-e", "process.exit(0)"] },
      runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, wakeOnDemand: true } },
      permissions: {},
    });
    await db.insert(issues).values({
      id: issueId, companyId, title: "Beacon fix", status: "done", priority: "medium",
      responsibleUserId: "responsible-user", assigneeAgentId: agentId,
      issueNumber: 1, identifier: `${issuePrefix}-1`,
    });
    const comment = await db.insert(issueComments).values({
      companyId, issueId, authorUserId: "user-1", body: "@Beacon please confirm the fix.",
    }).returning().then((rows) => rows[0]!);
    return { agentId, issueId, commentId: comment.id };
  }

  async function wakeAndSettle(wakeReason: "issue_comment_mentioned" | "issue_commented") {
    const { agentId, issueId, commentId } = await seedDoneTask();
    const heartbeat = heartbeatService(db);
    const run = await heartbeat.wakeup(agentId, {
      source: "automation", triggerDetail: "system", reason: wakeReason,
      payload: { issueId, commentId },
      contextSnapshot: {
        issueId, taskId: issueId, commentId, wakeCommentId: commentId, wakeReason,
        source: wakeReason === "issue_comment_mentioned" ? "comment.mention" : "issue.comment",
      },
      requestedByActorType: "user", requestedByActorId: "user-1",
    });
    expect(run).not.toBeNull();
    await heartbeat.drainActiveRunExecutions();
    const [settled] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, run!.id));
    const [issue] = await db.select().from(issues).where(eq(issues.id, issueId));
    return { settled: settled!, issue: issue!, agentId };
  }

  it("starts a run for the assignee and leaves the task done", async () => {
    const { settled, issue, agentId } = await wakeAndSettle("issue_comment_mentioned");

    expect(settled).toMatchObject({ status: "succeeded", agentId });
    expect(settled.errorCode).not.toBe("continuation_task_closed");
    expect(issue).toMatchObject({ status: "done", assigneeAgentId: agentId });
  }, 60_000);

  it("still cancels a non-mention wake for the assignee as task closed", async () => {
    const { settled, issue } = await wakeAndSettle("issue_commented");

    expect(settled).toMatchObject({ status: "cancelled", errorCode: "continuation_task_closed" });
    expect(issue.status).toBe("done");
  }, 60_000);
});
