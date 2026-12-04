import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  agentRuntimeState,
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
import { runningProcesses } from "../adapters/index.ts";

// GRE-7018 (register row 171): a "child closed" or "blockers resolved" wake
// must not start a run when the agent already covered the close with a later
// run or comment on the parent, and must still start one when it did not.

const adapterResult = {
  exitCode: 0,
  signal: null,
  timedOut: false,
  errorMessage: null,
  summary: "Parent wake coverage test run.",
  provider: "test",
  model: "test-model",
};

const mockAdapterExecute = vi.hoisted(() => vi.fn(async () => ({ ...adapterResult })));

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

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres parent wake coverage tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

async function waitForCondition(fn: () => Promise<boolean>, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return fn();
}

type ParentWakeReason = "issue_children_completed" | "issue_blockers_resolved";

describeEmbeddedPostgres("parent wake coverage (GRE-7018)", () => {
  let db!: ReturnType<typeof createDb>;
  let heartbeat!: ReturnType<typeof heartbeatService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-heartbeat-parent-wake-coverage-");
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
  });

  afterEach(async () => {
    let idlePolls = 0;
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const runs = await db.select({ status: heartbeatRuns.status }).from(heartbeatRuns);
      if (!runs.some((run) => run.status === "queued" || run.status === "running")) {
        idlePolls += 1;
        if (idlePolls >= 3) break;
      } else {
        idlePolls = 0;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const runIds = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).then((rows) => rows.map((row) => row.id));
    await Promise.all(runIds.map((runId) => heartbeat.waitForRunExecutionDrain(runId)));
    mockAdapterExecute.mockReset();
    mockAdapterExecute.mockImplementation(async () => ({ ...adapterResult }));
    runningProcesses.clear();
    await db.delete(activityLog);
    await db.delete(issueComments);
    await db.delete(issues);
    await db.delete(heartbeatRunEvents);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(agentRuntimeState);
    await db.delete(agents);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedParentAndChild() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const parentId = randomUUID();
    const childId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "GS Agentic Manager",
      issuePrefix: `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Reviewer",
      role: "engineer",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1 } },
      permissions: {},
    });
    await db.insert(issues).values([
      {
        id: parentId,
        companyId,
        title: "Parent review",
        status: "in_progress",
        priority: "medium",
        assigneeAgentId: agentId,
        responsibleUserId: "responsible-user",
      },
      {
        id: childId,
        companyId,
        parentId,
        title: "Child draft",
        status: "in_review",
        priority: "medium",
        responsibleUserId: "responsible-user",
      },
    ]);
    return { companyId, agentId, parentId, childId };
  }

  async function closeChild(childId: string) {
    const completedAt = new Date();
    await db.update(issues).set({ status: "done", completedAt, updatedAt: completedAt }).where(eq(issues.id, childId));
    return completedAt;
  }

  async function wakeParent(input: {
    companyId: string;
    agentId: string;
    parentId: string;
    childId: string;
    reason: ParentWakeReason;
  }) {
    const idempotencyKey = `${input.reason}:${input.parentId}:${input.childId}`;
    let systemCommentId: string | null = null;
    if (input.reason === "issue_blockers_resolved") {
      // The real route posts a system note with this wake; it is not new input.
      systemCommentId = await db.insert(issueComments).values({
        companyId: input.companyId,
        issueId: input.parentId,
        authorType: "system",
        body: "The blocker is done and no open blockers are left.",
      }).returning({ id: issueComments.id }).then((rows) => rows[0]!.id);
    }
    const closeContext = input.reason === "issue_children_completed"
      ? { completedChildIssueId: input.childId, childIssueIds: [input.childId] }
      : { resolvedBlockerIssueId: input.childId, blockerIssueIds: [input.childId] };
    const run = await heartbeat.wakeup(input.agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: input.reason,
      idempotencyKey,
      payload: {
        issueId: input.parentId,
        ...closeContext,
        ...(systemCommentId ? { commentId: systemCommentId } : {}),
      },
      contextSnapshot: {
        issueId: input.parentId,
        taskId: input.parentId,
        wakeReason: input.reason,
        ...closeContext,
        ...(systemCommentId ? { commentId: systemCommentId, wakeCommentId: systemCommentId } : {}),
      },
    });
    return { run, idempotencyKey };
  }

  async function parentWakeRuns(agentId: string, reason: ParentWakeReason) {
    return db
      .select({ id: heartbeatRuns.id, status: heartbeatRuns.status })
      .from(heartbeatRuns)
      .where(and(
        eq(heartbeatRuns.agentId, agentId),
        sql`${heartbeatRuns.contextSnapshot}->>'wakeReason' = ${reason}`,
      ));
  }

  async function wakeRequestStatus(idempotencyKey: string) {
    return db
      .select({ status: agentWakeupRequests.status })
      .from(agentWakeupRequests)
      .where(eq(agentWakeupRequests.idempotencyKey, idempotencyKey))
      .then((rows) => rows.map((row) => row.status));
  }

  async function skipLines(parentId: string) {
    return db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.action, "issue.parent_wake_skipped"), eq(activityLog.entityId, parentId)));
  }

  // Only "blockers resolved" parks behind a live run; a "child closed" wake
  // is merged into the live run (see the coalesced test below).
  async function runParentWithBlockerClosingMidRun(input: { commentAfterClose: boolean }) {
    const reason = "issue_blockers_resolved" as const;
    const seeded = await seedParentAndChild();
    let finishLiveRun!: () => void;
    const liveRunFinished = new Promise<void>((resolve) => {
      finishLiveRun = resolve;
    });
    let liveRunEntered = false;
    mockAdapterExecute.mockImplementationOnce(async () => {
      liveRunEntered = true;
      await liveRunFinished;
      return { ...adapterResult };
    });

    try {
      const liveRun = await heartbeat.wakeup(seeded.agentId, {
        source: "on_demand",
        triggerDetail: "system",
        reason: "issue_commented",
        payload: { issueId: seeded.parentId },
        contextSnapshot: { issueId: seeded.parentId, wakeReason: "issue_commented" },
      });
      expect(liveRun).not.toBeNull();
      expect(await waitForCondition(async () => liveRunEntered, 30_000)).toBe(true);

      // The child closes while the parent's run is still live.
      await closeChild(seeded.childId);
      const wake = await wakeParent({ ...seeded, reason });
      expect(await wakeRequestStatus(wake.idempotencyKey)).toEqual(["deferred_issue_execution"]);

      if (input.commentAfterClose) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        await db.insert(issueComments).values({
          companyId: seeded.companyId,
          issueId: seeded.parentId,
          authorAgentId: seeded.agentId,
          authorType: "agent",
          createdByRunId: liveRun!.id,
          body: "Reviewed the child's result; it passes.",
        });
      }

      finishLiveRun();
      expect(await waitForCondition(async () => {
        const statuses = await wakeRequestStatus(wake.idempotencyKey);
        return statuses.length === 1 && statuses[0] !== "deferred_issue_execution";
      }, 15_000)).toBe(true);
      return { ...seeded, ...wake };
    } finally {
      finishLiveRun();
    }
  }

  it("skips a parked blockers-resolved wake when the live run commented on the parent after the close", async () => {
    const reason = "issue_blockers_resolved";
    const result = await runParentWithBlockerClosingMidRun({ commentAfterClose: true });

    expect(await wakeRequestStatus(result.idempotencyKey)).toEqual(["skipped"]);
    expect(await parentWakeRuns(result.agentId, reason)).toEqual([]);
    const lines = await skipLines(result.parentId);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.details).toEqual(expect.objectContaining({
      wakeReason: reason,
      closedIssueIds: [result.childId],
      coveredByCommentId: expect.any(String),
    }));
  }, 40_000);

  it("still runs a parked blockers-resolved wake when nothing on the parent came after the close", async () => {
    const result = await runParentWithBlockerClosingMidRun({ commentAfterClose: false });

    expect(await wakeRequestStatus(result.idempotencyKey)).not.toEqual(["skipped"]);
    expect(await waitForCondition(async () => {
      const runs = await parentWakeRuns(result.agentId, "issue_blockers_resolved");
      return runs.length === 1 && runs[0]!.status === "succeeded";
    }, 30_000)).toBe(true);
    expect(await skipLines(result.parentId)).toEqual([]);
  }, 40_000);

  it("merges a child-closed wake into the parent's live run instead of starting another", async () => {
    const seeded = await seedParentAndChild();
    let finishLiveRun!: () => void;
    const liveRunFinished = new Promise<void>((resolve) => {
      finishLiveRun = resolve;
    });
    let liveRunEntered = false;
    mockAdapterExecute.mockImplementationOnce(async () => {
      liveRunEntered = true;
      await liveRunFinished;
      return { ...adapterResult };
    });
    let liveRunId: string | null = null;
    try {
      const liveRun = await heartbeat.wakeup(seeded.agentId, {
        source: "on_demand",
        triggerDetail: "system",
        reason: "issue_commented",
        payload: { issueId: seeded.parentId },
        contextSnapshot: { issueId: seeded.parentId, wakeReason: "issue_commented" },
      });
      liveRunId = liveRun!.id;
      expect(await waitForCondition(async () => liveRunEntered, 30_000)).toBe(true);
      await closeChild(seeded.childId);
      const wake = await wakeParent({ ...seeded, reason: "issue_children_completed" });
      expect(await wakeRequestStatus(wake.idempotencyKey)).toEqual(["coalesced"]);
    } finally {
      finishLiveRun();
    }
    // The merge rewrites the live run's own wake reason; no second run exists.
    expect((await parentWakeRuns(seeded.agentId, "issue_children_completed")).map((run) => run.id))
      .toEqual([liveRunId]);
  }, 40_000);

  it("creates no run for a child-closed wake when a run on the parent started after the close", async () => {
    const seeded = await seedParentAndChild();
    const closedAt = await closeChild(seeded.childId);
    const laterRunId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: laterRunId,
      companyId: seeded.companyId,
      agentId: seeded.agentId,
      status: "succeeded",
      invocationSource: "on_demand",
      startedAt: new Date(closedAt.getTime() + 1_000),
      finishedAt: new Date(closedAt.getTime() + 2_000),
      contextSnapshot: { issueId: seeded.parentId, wakeReason: "issue_commented" },
    });

    const wake = await wakeParent({ ...seeded, reason: "issue_children_completed" });

    expect(wake.run).toBeNull();
    expect(await wakeRequestStatus(wake.idempotencyKey)).toEqual(["skipped"]);
    expect(await parentWakeRuns(seeded.agentId, "issue_children_completed")).toEqual([]);
    expect(mockAdapterExecute).not.toHaveBeenCalled();
    const lines = await skipLines(seeded.parentId);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.details).toEqual(expect.objectContaining({ coveredByRunId: laterRunId }));
  });

  it("still wakes the assignee when its only parent comment came before the close", async () => {
    const seeded = await seedParentAndChild();
    await db.insert(issueComments).values({
      companyId: seeded.companyId,
      issueId: seeded.parentId,
      authorAgentId: seeded.agentId,
      authorType: "agent",
      body: "Sent the draft back for fixes.",
      createdAt: new Date(Date.now() - 60_000),
    });
    await closeChild(seeded.childId);

    const wake = await wakeParent({ ...seeded, reason: "issue_children_completed" });

    expect(wake.run).not.toBeNull();
    expect(await waitForCondition(async () => {
      const runs = await parentWakeRuns(seeded.agentId, "issue_children_completed");
      return runs.length === 1 && runs[0]!.status === "succeeded";
    }, 30_000)).toBe(true);
    expect(mockAdapterExecute).toHaveBeenCalledTimes(1);
    expect(await skipLines(seeded.parentId)).toEqual([]);
  }, 40_000);
});
