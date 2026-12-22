import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray, like, ne, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  agentWakeupRequests,
  companies,
  createDb,
  heartbeatRuns,
  issueRelations,
  issues,
  issueThreadInteractions,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";
import { heartbeatService } from "../services/heartbeat.js";
import { uniqueIssuePrefix } from "./helpers/issue-prefix.js";

// GRE-7401 (register row 217, found on GRE-7093): an agent that set its task
// `blocked` on a blocker that was already done got a fresh wake on every
// re-block, because the wake key carried the block time. GRE-6342 sat
// `in_progress` with no run while it waited on John's card; 150 such wakes
// since 27 Oct.

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres self-blocked wake tests on this host: ${
      embeddedPostgresSupport.reason ?? "unsupported environment"
    }`,
  );
}

type Db = ReturnType<typeof createDb>;

describeEmbeddedPostgres("GRE-7401: a self-blocked task is woken once per done blocker", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-self-blocked-wake-");
    db = createDb(tempDb.connectionString);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedFixture() {
    const nonce = randomUUID().slice(0, 8);
    const prefix = uniqueIssuePrefix("SB");
    const [company] = await db.insert(companies).values({
      name: `Self blocked ${nonce}`,
      issuePrefix: prefix,
      defaultResponsibleUserId: "board-user",
    }).returning();
    const newAgent = async (name: string) => {
      const [agent] = await db.insert(agents).values({
        companyId: company!.id,
        name: `${name} ${nonce}`,
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
        runtimeConfig: {},
        permissions: {},
      }).returning();
      return agent!;
    };
    const closer = await newAgent("Closer");
    const owner = await newAgent("Owner");
    let n = 0;
    const seedIssue = async (input: { title: string; status: string; assigneeAgentId: string }) => {
      n += 1;
      const [issue] = await db.insert(issues).values({
        companyId: company!.id,
        identifier: `${prefix}-${n}`,
        issueNumber: n,
        title: input.title,
        status: input.status,
        priority: "medium",
        assigneeAgentId: input.assigneeAgentId,
        responsibleUserId: "board-user",
        ...(input.status === "done" ? { completedAt: new Date() } : {}),
      }).returning();
      return issue!;
    };
    const block = (blockerId: string, blockedId: string) =>
      db.insert(issueRelations).values({
        companyId: company!.id,
        issueId: blockerId,
        relatedIssueId: blockedId,
        type: "blocks",
      });
    const runFor = async (agentId: string) => {
      const [run] = await db.insert(heartbeatRuns).values({
        companyId: company!.id,
        agentId,
        status: "running",
        contextSnapshot: {},
      }).returning();
      return run!;
    };
    const patchAs = (agentId: string, runId: string, issueId: string, body: Record<string, unknown>) => {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.actor = { type: "agent", agentId, companyId: company!.id, runId, source: "agent_key" };
        next();
      });
      app.use("/api", issueRoutes(db, {} as any));
      app.use(errorHandler);
      return request(app).patch(`/api/issues/${issueId}`).send(body);
    };
    // A pending card is what lets the agent set the task blocked while its
    // only blockers are done (GRE-6342 waits on John's card).
    const openCard = async (issueId: string) => {
      const [card] = await db.insert(issueThreadInteractions).values({
        companyId: company!.id,
        issueId,
        kind: "request_confirmation",
        status: "pending",
        continuationPolicy: "wake_assignee",
        createdByAgentId: owner.id,
        payload: { version: 1, prompt: "Ship it?" },
      }).returning();
      return card!;
    };
    return { company: company!, closer, owner, seedIssue, block, runFor, patchAs, openCard };
  }

  const statusOf = async (issueId: string) =>
    db.select({ status: issues.status }).from(issues).where(eq(issues.id, issueId)).then((rows) => rows[0]?.status);
  const blockerWakesFor = (agentId: string, issueId: string) =>
    db
      .select({ id: agentWakeupRequests.id, payload: agentWakeupRequests.payload })
      .from(agentWakeupRequests)
      .where(
        and(
          eq(agentWakeupRequests.agentId, agentId),
          // A wake deferred behind a live run keeps its key, not its reason.
          like(agentWakeupRequests.idempotencyKey, "issue_blockers_resolved:%"),
          sql`${agentWakeupRequests.payload} ->> 'issueId' = ${issueId}`,
        ),
      );
  // Wakes go out after the reply. Wait for them, then a little longer so a
  // duplicate would show up too.
  const settledBlockerWakesFor = async (agentId: string, issueId: string, expected: number) => {
    await vi.waitFor(async () => expect(await blockerWakesFor(agentId, issueId)).toHaveLength(expected), {
      timeout: 5000,
      interval: 50,
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return blockerWakesFor(agentId, issueId);
  };
  // The woken run (here `runId`) picks the task up: the wake is delivered.
  const deliverWakes = async (agentId: string, issueId: string, runId: string) => {
    // Let the real run the wake started finish first, so it cannot rewrite the
    // wake's status after this. The run is marked failed before its wake is, in
    // a second write (GRE-9599), so wait for the wake to leave queued/claimed
    // too, or that write lands after ours and the re-block earns a new wake.
    await vi.waitFor(async () => {
      const live = await db
        .select({ id: heartbeatRuns.id })
        .from(heartbeatRuns)
        .where(
          and(
            eq(heartbeatRuns.agentId, agentId),
            ne(heartbeatRuns.id, runId),
            inArray(heartbeatRuns.status, ["queued", "running"]),
          ),
        );
      expect(live).toHaveLength(0);
      const unsettled = await db
        .select({ id: agentWakeupRequests.id })
        .from(agentWakeupRequests)
        .where(
          and(
            eq(agentWakeupRequests.agentId, agentId),
            sql`${agentWakeupRequests.payload} ->> 'issueId' = ${issueId}`,
            inArray(agentWakeupRequests.status, ["queued", "claimed"]),
          ),
        );
      expect(unsettled).toHaveLength(0);
    }, { timeout: 10_000, interval: 50 });
    await db
      .update(agentWakeupRequests)
      .set({ status: "completed", finishedAt: new Date() })
      .where(
        and(
          eq(agentWakeupRequests.agentId, agentId),
          sql`${agentWakeupRequests.payload} ->> 'issueId' = ${issueId}`,
        ),
      );
    await db
      .update(issues)
      .set({ status: "in_progress", checkoutRunId: runId, executionRunId: runId })
      .where(eq(issues.id, issueId));
  };

  it("wakes once; the agent re-blocks on the same done blocker and the task stays blocked", async () => {
    const f = await seedFixture();
    const blocker = await f.seedIssue({ title: "Ship the card", status: "done", assigneeAgentId: f.closer.id });
    const task = await f.seedIssue({ title: "Wait on the card", status: "in_progress", assigneeAgentId: f.owner.id });
    const run = await f.runFor(f.owner.id);
    const card = await f.openCard(task.id);

    const first = await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked", blockedByIssueIds: [blocker.id] });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 1)).toHaveLength(1);

    await deliverWakes(f.owner.id, task.id, run.id);
    const second = await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked" });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 1)).toHaveLength(1);
    expect(await statusOf(task.id)).toBe("blocked");

    // The periodic backstop agrees once the card is gone: the task already had
    // its wake for this done blocker.
    await db.update(issueThreadInteractions).set({ status: "expired" }).where(eq(issueThreadInteractions.id, card.id));
    await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, run.id));
    await db.update(issues).set({ checkoutRunId: null, executionRunId: null }).where(eq(issues.id, task.id));
    const backstop = await heartbeatService(db).reconcileResolvedDependencyWakes({ companyId: f.company.id });
    expect(backstop).toMatchObject({ healed: 0, existingWakeSkipped: 1, deferredOrFailed: 0 });
    expect(await blockerWakesFor(f.owner.id, task.id)).toHaveLength(1);
    expect(await statusOf(task.id)).toBe("blocked");
  });

  it("a new blocker that later becomes done still wakes the task once", async () => {
    const f = await seedFixture();
    const first = await f.seedIssue({ title: "First blocker", status: "done", assigneeAgentId: f.closer.id });
    const task = await f.seedIssue({ title: "Dependent", status: "in_progress", assigneeAgentId: f.owner.id });
    const run = await f.runFor(f.owner.id);
    await f.openCard(task.id);

    await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked", blockedByIssueIds: [first.id] });
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 1)).toHaveLength(1);
    await deliverWakes(f.owner.id, task.id, run.id);

    // The agent re-blocks on a second, open blocker: no wake while it is open.
    const later = await f.seedIssue({ title: "Second blocker", status: "in_progress", assigneeAgentId: f.closer.id });
    const reblock = await f.patchAs(f.owner.id, run.id, task.id, {
      status: "blocked",
      blockedByIssueIds: [first.id, later.id],
    });
    expect(reblock.status, JSON.stringify(reblock.body)).toBe(200);
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 1)).toHaveLength(1);

    const closerRun = await f.runFor(f.closer.id);
    const close = await f.patchAs(f.closer.id, closerRun.id, later.id, { status: "done", comment: "Done." });
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    const wakes = await settledBlockerWakesFor(f.owner.id, task.id, 2);
    expect(wakes.map((wake) => wake.payload?.resolvedBlockerIssueId)).toContain(later.id);

    // Re-blocking after that wake does not wake it a third time.
    await deliverWakes(f.owner.id, task.id, run.id);
    await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked" });
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 2)).toHaveLength(2);
    expect(await statusOf(task.id)).toBe("blocked");
  });

  it("adding a blocker that is already done earns one more wake", async () => {
    const f = await seedFixture();
    const first = await f.seedIssue({ title: "First blocker", status: "done", assigneeAgentId: f.closer.id });
    const task = await f.seedIssue({ title: "Dependent", status: "in_progress", assigneeAgentId: f.owner.id });
    const run = await f.runFor(f.owner.id);
    await f.openCard(task.id);

    await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked", blockedByIssueIds: [first.id] });
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 1)).toHaveLength(1);
    await deliverWakes(f.owner.id, task.id, run.id);

    const other = await f.seedIssue({ title: "Other done blocker", status: "done", assigneeAgentId: f.closer.id });
    const added = await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked", blockedByIssueIds: [first.id, other.id] });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 2)).toHaveLength(2);

    await deliverWakes(f.owner.id, task.id, run.id);
    await f.patchAs(f.owner.id, run.id, task.id, { status: "blocked" });
    expect(await settledBlockerWakesFor(f.owner.id, task.id, 2)).toHaveLength(2);
    expect(await statusOf(task.id)).toBe("blocked");
  });
});
