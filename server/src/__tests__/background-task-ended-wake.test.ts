import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentRuntimeState,
  agentWakeupRequests,
  agents,
  companies,
  companyMemberships,
  companySkills,
  createDb,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issueRecoveryActions,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { drainHeartbeatRunsToQuiescence } from "./helpers/drain-heartbeat-runs.js";

// GRE-8955 (register row 414 B). On 7 Dec, 5 of 7 disposition-repair wakes
// came from ACPX runs that ended their turn to "wait" for a background job
// (runs 9cc580b9, 360a92e5, f1e604da, 1b7c6803, f2347c7f). The turn end is the
// run end, so the job's notice never came and only a repair run brought the
// task back. A run that leaves a job open now wakes its agent once, by name.

type SourceAction = "none" | "in_review" | "done";
const script = vi.hoisted(() => ({ sourceAction: "none" as SourceAction, db: null as unknown }));

const OPEN_JOB_RESULT = {
  status: "completed",
  stopReason: "end_turn",
  unmanagedBackgroundTask: {
    kind: "turn_end_open_background_tasks",
    stopped: true,
    stopReason: "unmanaged_background_task_stopped",
    reason: "unmanaged background task stopped; no durable live path",
    tasks: [{ taskId: "bhapao4y0", kind: "shell", label: "gh run watch 47765276484 --exit-status" }],
  },
};

const mockAdapterExecute = vi.hoisted(() => vi.fn());

vi.mock("../adapters/index.ts", async () => {
  const actual = await vi.importActual<typeof import("../adapters/index.ts")>("../adapters/index.ts");
  return {
    ...actual,
    getServerAdapter: vi.fn(() => ({
      supportsLocalAgentJwt: false,
      execute: mockAdapterExecute,
    })),
  };
});

import { heartbeatService } from "../services/heartbeat.ts";
import { runningProcesses } from "../adapters/index.ts";

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

async function waitForRun(db: ReturnType<typeof createDb>, runId: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const run = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId)).then((rows) => rows[0] ?? null);
    if (run && run.status !== "queued" && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId)).then((rows) => rows[0] ?? null);
}

describeEmbeddedPostgres("background job left open at run end (GRE-8955)", () => {
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let db!: ReturnType<typeof createDb>;
  let heartbeat!: ReturnType<typeof heartbeatService>;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("gsam-background-task-wake-");
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
    mockAdapterExecute.mockImplementation(async (ctx: { runId: string; agent: { id: string; companyId: string }; context?: Record<string, unknown> }) => {
      const context = ctx?.context ?? {};
      const issueId = typeof context.issueId === "string" ? context.issueId : null;
      if (issueId) {
        // Agents comment on the task each run; without one the comment policy
        // queues its own follow-up wake.
        await db.insert(issueComments).values({
          companyId: ctx.agent.companyId,
          issueId,
          authorAgentId: ctx.agent.id,
          createdByRunId: ctx.runId,
          body: "Progress update from the test agent.",
        });
      }
      const base = {
        exitCode: 0,
        signal: null,
        timedOut: false,
        errorMessage: null,
        provider: "test",
        model: "test-model",
      };
      if (context.wakeReason === "issue_assigned" && issueId) {
        // The source run: the agent starts a job in the background and ends its turn.
        if (script.sourceAction !== "none") {
          await db.update(issues).set({ status: script.sourceAction }).where(eq(issues.id, issueId));
        }
        return { ...base, summary: "Waiting for the CI watch to finish.", resultJson: OPEN_JOB_RESULT };
      }
      // Any follow-up run finishes the task.
      if (issueId) await db.update(issues).set({ status: "done" }).where(eq(issues.id, issueId));
      return { ...base, summary: "Checked the job and finished.", resultJson: { status: "completed" } };
    });
  });

  afterEach(async () => {
    script.sourceAction = "none";
    mockAdapterExecute.mockClear();
    runningProcesses.clear();
    await drainHeartbeatRunsToQuiescence(db, heartbeat);
    await db.delete(issueComments);
    await db.delete(activityLog);
    await db.delete(issueRecoveryActions);
    await db.delete(heartbeatRunEvents);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(agentRuntimeState);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companyMemberships);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  }, 60_000);

  async function runSourceTurn() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const ownerUserId = `owner-${randomUUID()}`;
    await db.insert(companies).values({
      id: companyId,
      name: "Background Co",
      issuePrefix: `B${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      defaultResponsibleUserId: ownerUserId,
    });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: ownerUserId,
      membershipRole: "owner",
      status: "active",
    });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Flint",
      role: "engineer",
      status: "active",
      adapterType: "claude_local",
      adapterConfig: {},
      runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1 } },
      permissions: {},
    });
    await db.insert(issues).values({
      id: issueId,
      companyId,
      title: "Watch CI for the release check",
      status: "in_progress",
      assigneeAgentId: agentId,
      responsibleUserId: ownerUserId,
    });
    const source = await heartbeat.wakeup(agentId, {
      source: "assignment",
      triggerDetail: "system",
      reason: "issue_assigned",
      payload: { issueId },
      requestedByActorType: "system",
      requestedByActorId: "test",
      contextSnapshot: { issueId, taskId: issueId, wakeReason: "issue_assigned" },
    });
    expect(source).not.toBeNull();
    const finished = await waitForRun(db, source!.id);
    expect(finished?.status).toBe("succeeded");
    await drainHeartbeatRunsToQuiescence(db, heartbeat);
    const runs = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.companyId, companyId));
    const wakes = await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId));
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
    return { companyId, agentId, issueId, sourceRunId: source!.id, runs, wakes, comments };
  }

  it("records the open job and wakes the agent once, with no repair wake", { timeout: 60_000 }, async () => {
    const { issueId, sourceRunId, runs, wakes, comments } = await runSourceTurn();

    const sourceRun = runs.find((run) => run.id === sourceRunId)!;
    expect(sourceRun.resultJson).toMatchObject({ unmanagedBackgroundTask: { tasks: [{ taskId: "bhapao4y0" }] } });
    // Liveness names the job on the run the task shows in its run ledger.
    expect(sourceRun.livenessReason).toContain("bhapao4y0");
    expect(sourceRun.livenessReason).toContain("gh run watch");

    const notice = comments.find((comment) => comment.createdByRunId === sourceRunId && comment.authorType === "system");
    expect(notice?.body).toContain("background job");
    expect(JSON.stringify(notice?.metadata)).toContain("bhapao4y0");

    const backgroundWakes = wakes.filter((wake) => wake.idempotencyKey?.startsWith("background_task_ended:"));
    expect(backgroundWakes).toHaveLength(1);
    expect(backgroundWakes[0]!.idempotencyKey).toBe(`background_task_ended:${issueId}:${sourceRunId}`);
    expect(wakes.some((wake) => wake.idempotencyKey?.startsWith("issue_disposition_repair:"))).toBe(false);

    const followUps = runs.filter((run) => run.id !== sourceRunId);
    expect(followUps).toHaveLength(1);
    expect(followUps[0]!.contextSnapshot).toMatchObject({
      wakeReason: "background_task_ended",
      backgroundTaskSourceRunId: sourceRunId,
      backgroundTasks: [{ taskId: "bhapao4y0" }],
    });
    expect(runs.some((run) => (run.contextSnapshot as Record<string, unknown> | null)?.wakeReason === "issue_disposition_repair")).toBe(false);

    const [issue] = await db.select().from(issues).where(eq(issues.id, issueId));
    expect(issue?.status).toBe("done");
  });

  it("does not wake when the agent moved the task to review before ending", { timeout: 60_000 }, async () => {
    script.sourceAction = "in_review";
    const { wakes, comments, sourceRunId } = await runSourceTurn();
    expect(wakes.filter((wake) => wake.idempotencyKey?.startsWith("background_task_ended:"))).toHaveLength(0);
    expect(comments.filter((comment) => comment.createdByRunId === sourceRunId && comment.authorType === "system"
      && comment.body.includes("background job"))).toHaveLength(0);
  });

  it("does not wake when the agent closed the task before ending", { timeout: 60_000 }, async () => {
    script.sourceAction = "done";
    const { companyId, wakes, runs, sourceRunId } = await runSourceTurn();
    expect(wakes.filter((wake) => wake.idempotencyKey?.startsWith("background_task_ended:"))).toHaveLength(0);
    expect(runs.filter((run) => run.id !== sourceRunId)).toHaveLength(0);
    const skipped = await db.select().from(heartbeatRunEvents).where(and(
      eq(heartbeatRunEvents.companyId, companyId),
      eq(heartbeatRunEvents.runId, sourceRunId),
      eq(heartbeatRunEvents.message, "Background job wake skipped"),
    ));
    expect(skipped[0]?.payload).toMatchObject({ reason: "issue_closed" });
  });
});
