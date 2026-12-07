import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentWakeupRequests,
  agents,
  companies,
  createDb,
  heartbeatRuns,
  issueComments,
  issueRecoveryActions,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import { heartbeatService } from "../services/heartbeat.js";
import { issueService } from "../services/issues.js";
import { getExecutionBlocker } from "../services/execution-blocker.js";

// GRE-7657 (register row 385), found on GRE-1673. A recovery hold left by
// Keystone's stopped run parked every later wake on the task, including all of
// Flint's review wakes after the task moved to Flint. The parked wakes made
// the review look "covered", wake diagnostics said only "deferred for
// issue_commented", and clearing the hold failed with
// recovery_safe_hand_back_owner_mismatch because Keystone was no longer the
// assignee, for the board's "Clear and wake" button too.

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("GRE-7657: a recovery hold after a reassignment", () => {
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let db!: ReturnType<typeof createDb>;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-gre-7657-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await db.delete(issueRecoveryActions);
    await db.delete(issueComments);
    await db.delete(activityLog);
    await db.delete(agentWakeupRequests);
    await db.delete(heartbeatRuns);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedGre1673Shape() {
    const companyId = randomUUID();
    const keystone = randomUUID();
    const flint = randomUUID();
    const issueId = randomUUID();
    const keystoneRunId = randomUUID();
    const stageId = randomUUID();
    const prefix = `HR${companyId.replaceAll("-", "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({ id: companyId, name: "Holds", issuePrefix: prefix });
    await db.insert(agents).values([
      { id: keystone, companyId, name: "Keystone", role: "engineer", status: "idle", adapterType: "codex_local",
        adapterConfig: {}, runtimeConfig: {}, permissions: {} },
      { id: flint, companyId, name: "Flint", role: "qa", status: "idle", adapterType: "codex_local",
        adapterConfig: {}, runtimeConfig: {}, permissions: {} },
    ]);
    const reviewer = { type: "agent" as const, agentId: flint, userId: null };
    // Agent A's work is now in review with agent B.
    await db.insert(issues).values({
      id: issueId, companyId, title: "PR #853: ready check", status: "in_review", priority: "medium",
      assigneeAgentId: flint, issueNumber: 1673, identifier: `${prefix}-1673`,
      executionPolicy: { mode: "normal", commentRequired: true,
        stages: [{ id: stageId, type: "review", approvalsNeeded: 1, participants: [{ id: randomUUID(), ...reviewer }] }] },
      executionState: { status: "pending", currentStageId: stageId, currentStageIndex: 0, currentStageType: "review",
        currentParticipant: reviewer, returnAssignee: { type: "agent", agentId: keystone, userId: null },
        completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null },
    });
    await db.insert(heartbeatRuns).values({
      id: keystoneRunId, companyId, agentId: keystone, invocationSource: "assignment", status: "failed",
      startedAt: new Date("2026-10-19T06:00:00.000Z"), contextSnapshot: { issueId },
    });
    // The hold was recorded for agent A's run, as on GRE-1673 (hold d417589e).
    const [hold] = await db.insert(issueRecoveryActions).values({
      companyId, sourceIssueId: issueId, kind: "active_run_watchdog", status: "resolved", outcome: "cancelled",
      ownerType: "board", returnOwnerAgentId: keystone, cause: "execution_finalization_deadline_exceeded",
      fingerprint: keystoneRunId, createdAt: new Date("2026-10-19T06:04:25.966Z"),
      nextAction: "Automatic recovery stopped. Recorded work is preserved; actions with unverified outcomes will not be repeated.",
      evidence: { runId: keystoneRunId, automaticRecovery: { replay: "blocked", actionOutcome: "unknown" } },
    }).returning();
    return { companyId, keystone, flint, issueId, keystoneRunId, hold: hold! };
  }

  function boardApp(wakeup: ReturnType<typeof vi.fn>) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "board", source: "local_implicit" };
      next();
    });
    app.use("/api", issueRoutes(db, {} as any, { recoveryActionEnqueueWakeup: wakeup as any }));
    app.use(errorHandler);
    return app;
  }

  async function parkReviewWake(f: Awaited<ReturnType<typeof seedGre1673Shape>>) {
    // A review comment wakes agent B; the hold parks it.
    const [comment] = await db.insert(issueComments).values({
      companyId: f.companyId, issueId: f.issueId, authorUserId: "board-user", body: "Please review the ready check.",
    }).returning();
    const heartbeat = heartbeatService(db, { runtimeEnv: { VITEST: "true" } });
    await heartbeat.wakeup(f.flint, {
      source: "automation", triggerDetail: "system", reason: "issue_commented",
      payload: { issueId: f.issueId, commentId: comment!.id },
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, commentId: comment!.id, wakeCommentId: comment!.id },
      requestedByActorType: "user", requestedByActorId: "board-user",
    });
    const [parked] = await db.select().from(agentWakeupRequests)
      .where(eq(agentWakeupRequests.agentId, f.flint));
    expect(parked).toMatchObject({ status: "deferred_issue_execution", reason: "issue_commented" });
    expect(parked!.payload).toMatchObject({ executionWait: { recoveryActionId: f.hold.id } });
  }

  it("names the hold in agent B's wake diagnostics", async () => {
    const f = await seedGre1673Shape();
    await parkReviewWake(f);
    const diagnostics = await request(boardApp(vi.fn())).get(`/api/issues/${f.issueId}/diagnostics/wakes`).expect(200);
    expect(diagnostics.body.recoveryHold).toMatchObject({
      recoveryActionId: f.hold.id,
      heldSince: "2026-10-19T06:04:25.966Z",
      cause: "execution_finalization_deadline_exceeded",
    });
    expect(diagnostics.body.diagnosis).toContain(`parked behind recovery hold ${f.hold.id}`);
    expect(diagnostics.body.diagnosis).toContain("held since 2026-10-19T06:04:25.966Z");
  });

  it("does not show the review as covered by agent B's parked wake", async () => {
    const f = await seedGre1673Shape();
    await parkReviewWake(f);
    // Agent B has no run on the task.
    const row = (await issueService(db).list(f.companyId, { status: "in_review" }))
      .find((issue) => issue.id === f.issueId);
    expect(row?.reviewAttention?.state).not.toBe("covered");
    expect(row?.reviewAttention?.paths ?? []).not.toContainEqual(expect.objectContaining({ kind: "queued_wake" }));
  });

  it("lets the board clear the hold, hands it to agent B and wakes B", async () => {
    const f = await seedGre1673Shape();
    await parkReviewWake(f);
    const wakes = vi.fn();
    const resolved = await request(boardApp(wakes)).post(`/api/issues/${f.issueId}/recovery-actions/resolve`).send({
      actionId: f.hold.id, outcome: "restored", sourceIssueStatus: "in_review",
      resolutionNote: "Cleared from the holds list.",
      executionReconciliation: { runId: f.keystoneRunId, providerStopped: true, actionOutcome: "completed",
        outcomeEvidence: "The ready check was posted to the pull request before the run stopped." },
    });
    expect(resolved.status).toBe(200);
    const [task] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(task).toMatchObject({ status: "in_review", assigneeAgentId: f.flint });
    expect(task!.executionState).toMatchObject({ status: "pending", currentParticipant: { agentId: f.flint } });
    const [recorded] = await db.select().from(issueRecoveryActions).where(and(
      eq(issueRecoveryActions.id, f.hold.id), eq(issueRecoveryActions.companyId, f.companyId),
    ));
    expect(recorded).toMatchObject({ status: "resolved", outcome: "restored", returnOwnerAgentId: f.flint });
    expect(recorded!.resolutionNote).toBe(
      "Cleared from the holds list. The hold was recorded for Keystone, but the task is now assigned to Flint, so it goes back to Flint.",
    );
    // Agent B does not retry agent A's run.
    expect(recorded!.evidence).toMatchObject({
      continuationDelivery: "reassigned",
      reassignedHandBack: { fromAgentId: f.keystone, toAgentId: f.flint },
    });
    expect(await getExecutionBlocker(db, f.companyId, f.issueId)).toBeNull();
    expect(wakes).toHaveBeenCalledTimes(1);
    expect(wakes).toHaveBeenCalledWith(f.flint, expect.objectContaining({
      reason: "issue_recovery_action_restored",
      payload: expect.objectContaining({ issueId: f.issueId, recoveryActionId: f.hold.id }),
    }));
  });

  it("keeps the hold for an agent that is neither the board nor the assignee's manager", async () => {
    const f = await seedGre1673Shape();
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: runId, companyId: f.companyId, agentId: f.keystone,
      invocationSource: "manual", status: "running", contextSnapshot: { issueId: randomUUID() } });
    const wakes = vi.fn();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "agent", source: "agent_jwt", companyId: f.companyId, agentId: f.keystone, runId };
      next();
    });
    app.use("/api", issueRoutes(db, {} as any, { recoveryActionEnqueueWakeup: wakes as any }));
    app.use(errorHandler);
    const res = await request(app).post(`/api/issues/${f.issueId}/recovery-actions/resolve`).send({
      actionId: f.hold.id, outcome: "restored", sourceIssueStatus: "in_review",
      executionReconciliation: { runId: f.keystoneRunId, providerStopped: true, actionOutcome: "completed",
        outcomeEvidence: "The ready check was posted to the pull request before the run stopped." },
    });
    expect(res.status).toBe(403);
    expect(await getExecutionBlocker(db, f.companyId, f.issueId)).toMatchObject({ recoveryActionId: f.hold.id });
    expect(wakes).not.toHaveBeenCalled();
  });
});
