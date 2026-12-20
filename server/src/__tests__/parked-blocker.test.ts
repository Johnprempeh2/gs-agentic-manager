import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  agentWakeupRequests,
  companies,
  createDb,
  heartbeatRuns,
  issueComments,
  issueRelations,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { heartbeatService } from "../services/heartbeat.ts";
import { issueService } from "../services/issues.ts";
import {
  askDependentsOfParkedBlocker,
  ISSUE_BLOCKER_PARKED_WAKE_REASON,
  ISSUE_BLOCKER_UNPARKED_WAKE_REASON,
} from "../services/parked-blocker.ts";
import { issueTablingRoutes } from "../routes/issue-tabling.ts";
import { issueRoutes } from "../routes/issues.ts";

// GRE-8958: parking a task asks each task blocked on it, once, to find
// another way. A task with no other way is parked behind it, and comes back
// to blocked (with a wake) when the blocker leaves backlog.

const mockAdapterExecute = vi.hoisted(() =>
  vi.fn(async () => ({
    exitCode: 0,
    signal: null,
    timedOut: false,
    errorMessage: null,
    summary: "Parked blocker test run.",
    provider: "test",
    model: "test-model",
  })),
);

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
    `Skipping embedded Postgres parked blocker tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const BOARD_USER = "board-user";

describeEmbeddedPostgres("parked blocker (GRE-8958)", () => {
  let db!: ReturnType<typeof createDb>;
  let heartbeat!: ReturnType<typeof heartbeatService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-parked-blocker-");
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
  });

  afterEach(async () => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const active = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
        .where(sql`${heartbeatRuns.status} in ('queued', 'running')`);
      if (active.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    mockAdapterExecute.mockClear();
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function addAgent(companyId: string, name: string) {
    const id = randomUUID();
    await db.insert(agents).values({
      id,
      companyId,
      name,
      role: "engineer",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: { heartbeat: { enabled: true, wakeOnDemand: true, maxConcurrentRuns: 2 } },
      permissions: {},
    });
    return id;
  }

  async function addIssue(companyId: string, input: { title: string; status: string; assigneeAgentId?: string | null }) {
    const id = randomUUID();
    await db.insert(issues).values({
      id,
      companyId,
      title: input.title,
      status: input.status,
      priority: "medium",
      assigneeAgentId: input.assigneeAgentId ?? null,
      responsibleUserId: BOARD_USER,
    });
    return id;
  }

  async function block(companyId: string, blockerId: string, dependentId: string) {
    await db.insert(issueRelations).values({
      companyId,
      issueId: blockerId,
      relatedIssueId: dependentId,
      type: "blocks",
    });
  }

  /** A root task with two blocked dependents and one todo task beside it. */
  async function seed() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Greatstone",
      issuePrefix: `P${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: BOARD_USER,
    });
    const rootAgentId = await addAgent(companyId, "Root");
    const agentA = await addAgent(companyId, "Builder A");
    const agentB = await addAgent(companyId, "Builder B");
    const rootId = await addIssue(companyId, { title: "Root", status: "todo", assigneeAgentId: rootAgentId });
    const depA = await addIssue(companyId, { title: "Waits on root A", status: "blocked", assigneeAgentId: agentA });
    const depB = await addIssue(companyId, { title: "Waits on root B", status: "blocked", assigneeAgentId: agentB });
    const unrelated = await addIssue(companyId, { title: "Not blocked", status: "todo", assigneeAgentId: agentB });
    await block(companyId, rootId, depA);
    await block(companyId, rootId, depB);
    return { companyId, rootAgentId, agentA, agentB, rootId, depA, depB, unrelated };
  }

  function app(companyId: string, actor: Record<string, unknown> = {}) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = {
        type: "board",
        source: "local_implicit",
        userId: BOARD_USER,
        companyIds: [companyId],
        isInstanceAdmin: false,
        ...actor,
      };
      next();
    });
    server.use("/api", issueTablingRoutes(db));
    server.use("/api", issueRoutes(db, {} as never));
    server.use(errorHandler);
    return server;
  }

  function agentApp(companyId: string, agentId: string) {
    return app(companyId, { type: "agent", agentId, companyId, userId: undefined });
  }

  async function readIssue(issueId: string) {
    return db.select().from(issues).where(eq(issues.id, issueId)).then((rows) => rows[0]!);
  }

  async function wakesFor(agentId: string, reason: string) {
    return db.select().from(agentWakeupRequests)
      .where(and(eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.reason, reason)));
  }

  /** The PATCH route enqueues its wakes after it replies. */
  async function waitForWakes(agentId: string, reason: string, count: number) {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if ((await wakesFor(agentId, reason)).length >= count) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return wakesFor(agentId, reason);
  }

  it("parking a root wakes each blocked dependent's assignee once with the 'another way?' ask", async () => {
    const { companyId, agentA, agentB, rootId, depA, depB } = await seed();

    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "backlog" }).expect(200);

    const wakesA = await waitForWakes(agentA, ISSUE_BLOCKER_PARKED_WAKE_REASON, 1);
    const wakesB = await waitForWakes(agentB, ISSUE_BLOCKER_PARKED_WAKE_REASON, 1);
    expect(wakesA).toHaveLength(1);
    expect(wakesB).toHaveLength(1);
    // The open blocker does not swallow the wake: it is queued, not skipped.
    expect(wakesA[0]!.status).not.toBe("skipped");
    expect(wakesA[0]!.payload).toMatchObject({ issueId: depA, parkedBlockerIssueId: rootId });
    expect(wakesB[0]!.payload).toMatchObject({ issueId: depB, parkedBlockerIssueId: rootId });

    const note = await db.select().from(issueComments).where(eq(issueComments.issueId, depA));
    expect(note).toHaveLength(1);
    expect(note[0]!.body).toContain("Look for another way first");
  });

  it("no wake storm: the same park never wakes a dependent twice", async () => {
    const { companyId, agentA, agentB, rootId } = await seed();
    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "backlog" }).expect(200);
    await waitForWakes(agentA, ISSUE_BLOCKER_PARKED_WAKE_REASON, 1);
    await waitForWakes(agentB, ISSUE_BLOCKER_PARKED_WAKE_REASON, 1);

    const root = await readIssue(rootId);
    const again = await askDependentsOfParkedBlocker(db, { heartbeat }, {
      blocker: { id: root.id, companyId, identifier: root.identifier },
      parkedAt: root.tabledAt!,
      actor: { actorType: "system", actorId: "test" },
    });
    expect(again.woken).toEqual([]);
    // Saving the parked root again (no status change) is not a new park.
    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ title: "Root, renamed" }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await wakesFor(agentA, ISSUE_BLOCKER_PARKED_WAKE_REASON)).toHaveLength(1);
    expect(await wakesFor(agentB, ISSUE_BLOCKER_PARKED_WAKE_REASON)).toHaveLength(1);
  });

  it("'Not now' on a root asks its dependents too", async () => {
    const { companyId, agentA, rootId } = await seed();
    await request(app(companyId)).post(`/api/issues/${rootId}/table`).send({}).expect(200);
    expect(await wakesFor(agentA, ISSUE_BLOCKER_PARKED_WAKE_REASON)).toHaveLength(1);
  });

  it("a dependent its agent cannot unblock is parked; un-parking the root brings it back and wakes it", async () => {
    const { companyId, agentA, rootId, depA, depB } = await seed();
    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "backlog" }).expect(200);

    const res = await request(agentApp(companyId, agentA))
      .post(`/api/issues/${depA}/park-behind-blocker`)
      .send({ blockerIssueId: rootId, reason: "Needs the root's schema; no other way." });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: "backlog", tabledFromStatus: "blocked", tabledByUserId: null });
    const notes = await db.select().from(issueComments).where(eq(issueComments.issueId, depA));
    expect(notes.map((row) => row.body)).toContainEqual(expect.stringContaining("Parked behind"));
    // The other dependent stays blocked: only its own agent decides.
    expect((await readIssue(depB)).status).toBe("blocked");

    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "todo" }).expect(200);
    const back = await waitForWakes(agentA, ISSUE_BLOCKER_UNPARKED_WAKE_REASON, 1);
    expect(back).toHaveLength(1);
    expect(back[0]!.status).not.toBe("skipped");
    expect(await readIssue(depA)).toMatchObject({ status: "blocked", tabledAt: null, tabledFromStatus: null });
  });

  it("refuses to park when the blocker is not parked, is not a blocker, or the caller is not the assignee", async () => {
    const { companyId, agentA, agentB, rootId, depA, unrelated } = await seed();

    // Root still in todo.
    await request(agentApp(companyId, agentA)).post(`/api/issues/${depA}/park-behind-blocker`)
      .send({ blockerIssueId: rootId, reason: "x" }).expect(409);

    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "backlog" }).expect(200);
    // Not a blocker of this task.
    await request(agentApp(companyId, agentA)).post(`/api/issues/${depA}/park-behind-blocker`)
      .send({ blockerIssueId: unrelated, reason: "x" }).expect(422);
    // Another agent's task.
    await request(agentApp(companyId, agentB)).post(`/api/issues/${depA}/park-behind-blocker`)
      .send({ blockerIssueId: rootId, reason: "x" }).expect(403);
    expect((await readIssue(depA)).status).toBe("blocked");
  });

  it("a task still behind another parked blocker stays parked when one blocker comes back", async () => {
    const { companyId, agentA, rootId, depA } = await seed();
    const otherRoot = await addIssue(companyId, { title: "Other root", status: "todo" });
    await block(companyId, otherRoot, depA);
    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "backlog" }).expect(200);
    await request(app(companyId)).patch(`/api/issues/${otherRoot}`).send({ status: "backlog" }).expect(200);
    await request(agentApp(companyId, agentA)).post(`/api/issues/${depA}/park-behind-blocker`)
      .send({ blockerIssueId: rootId, reason: "Needs both." }).expect(200);

    await request(app(companyId)).patch(`/api/issues/${rootId}`).send({ status: "todo" }).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await readIssue(depA)).status).toBe("backlog");

    await request(app(companyId)).patch(`/api/issues/${otherRoot}`).send({ status: "todo" }).expect(200);
    await waitForWakes(agentA, ISSUE_BLOCKER_UNPARKED_WAKE_REASON, 1);
    expect((await readIssue(depA)).status).toBe("blocked");
  });
});
