import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  companies,
  companyMemberships,
  createDb,
  inboxDismissals,
  issueComments,
  issueRelations,
  issueThreadInteractions,
  issues,
} from "@greatstone/db";
import type { NeedsMe } from "@greatstone/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const { errorHandler } = await import("../middleware/index.js");
const { decisionsFeedRoutes } = await import("../routes/decisions-feed.js");
const { needsMeService } = await import("../services/needs-me.js");
const { publishLiveEvent } = await import("../services/live-events.js");

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres needs-me tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const USER_ID = "board-user";
const OTHER_USER_ID = "other-user";

describeEmbeddedPostgres("one needs-me list for the board user (GRE-355)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-needs-me-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await db.delete(issueRelations);
    await db.delete(issueComments);
    await db.delete(issueThreadInteractions);
    await db.delete(inboxDismissals);
    await db.delete(activityLog);
    await db.delete(issues);
    await db.delete(companyMemberships);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  let issueNumber = 0;
  let companyNumber = 0;

  async function seedCompany() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    companyNumber += 1;
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: `GR${companyNumber}`, requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Worker",
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    await db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner",
    });
    return { companyId, agentId };
  }

  async function task(companyId: string, values: Partial<typeof issues.$inferInsert> = {}) {
    const id = randomUUID();
    issueNumber += 1;
    await db.insert(issues).values({
      id,
      companyId,
      identifier: `GRE-${issueNumber}`,
      issueNumber,
      title: `Task ${issueNumber}`,
      status: "todo",
      priority: "medium",
      ...values,
    });
    return id;
  }

  async function question(companyId: string, issueId: string, agentId: string, values: Partial<typeof issueThreadInteractions.$inferInsert> = {}) {
    const id = randomUUID();
    await db.insert(issueThreadInteractions).values({
      id,
      companyId,
      issueId,
      kind: "ask_user_questions",
      status: "pending",
      title: "Which month?",
      createdByAgentId: agentId,
      payload: { version: 1, questions: [{ id: "month", prompt: "Which month?", selectionMode: "single", options: [{ id: "sep", label: "September" }] }] },
      ...values,
    });
    return id;
  }

  function app(companyId: string, actor?: Record<string, unknown>) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor ?? {
        type: "board",
        source: "session",
        userId: USER_ID,
        companyIds: [companyId],
        memberships: [{ companyId, status: "active", membershipRole: "owner" }],
        isInstanceAdmin: false,
      };
      next();
    });
    testApp.use("/api", decisionsFeedRoutes(db));
    testApp.use(errorHandler);
    return testApp;
  }

  async function needsMe(companyId: string): Promise<NeedsMe> {
    const res = await request(app(companyId)).get(`/api/companies/${companyId}/needs-me`).expect(200);
    return res.body as NeedsMe;
  }

  function taskIds(body: NeedsMe) {
    return body.assignedTasks.map((t) => t.id).sort();
  }

  it("includes tasks assigned to the user in every open status", async () => {
    const { companyId } = await seedCompany();
    const open = [];
    for (const status of ["backlog", "todo", "in_progress", "blocked"]) {
      open.push(await task(companyId, { status, assigneeUserId: USER_ID }));
    }

    const body = await needsMe(companyId);

    expect(taskIds(body)).toEqual([...open].sort());
    expect(body.assignedTaskCount).toBe(4);
    expect(body.count).toBe(body.decisionCount + body.assignedTaskCount);
  });

  it("excludes assigned tasks that are done or cancelled", async () => {
    const { companyId } = await seedCompany();
    await task(companyId, { status: "done", assigneeUserId: USER_ID });
    await task(companyId, { status: "cancelled", assigneeUserId: USER_ID });

    const body = await needsMe(companyId);

    expect(body.assignedTasks).toEqual([]);
    expect(body.count).toBe(0);
  });

  it("excludes tasks the user only created or commented on", async () => {
    const { companyId, agentId } = await seedCompany();
    await task(companyId, { createdByUserId: USER_ID, assigneeAgentId: agentId });
    const commented = await task(companyId, { assigneeAgentId: agentId });
    await db.insert(issueComments).values({
      companyId, issueId: commented, authorUserId: USER_ID, authorType: "user", body: "Looks good.",
    });

    const body = await needsMe(companyId);

    expect(body.assignedTasks).toEqual([]);
    expect(body.count).toBe(0);
  });

  it("excludes tasks assigned to another user, hidden tasks, and other companies", async () => {
    const { companyId } = await seedCompany();
    const other = await seedCompany();
    await task(companyId, { assigneeUserId: OTHER_USER_ID });
    await task(companyId, { assigneeUserId: USER_ID, hiddenAt: new Date() });
    await task(other.companyId, { assigneeUserId: USER_ID });

    const body = await needsMe(companyId);

    expect(body.assignedTasks).toEqual([]);
    expect(body.count).toBe(0);
  });

  it("includes open questions waiting on the user and drops answered ones", async () => {
    const { companyId, agentId } = await seedCompany();
    const asked = await task(companyId, { status: "blocked", assigneeAgentId: agentId });
    const answered = await task(companyId, { status: "in_progress", assigneeAgentId: agentId });
    await question(companyId, asked, agentId);
    await question(companyId, answered, agentId, { status: "answered", resolvedByUserId: USER_ID, resolvedAt: new Date() });

    const body = await needsMe(companyId);

    expect(body.decisions.map((card) => card.task?.id)).toEqual([asked]);
    expect(body.decisionCount).toBe(1);
    expect(body.count).toBe(1);
  });

  it("excludes questions addressed to another user", async () => {
    const { companyId, agentId } = await seedCompany();
    const issueId = await task(companyId, { status: "blocked", assigneeAgentId: agentId });
    await question(companyId, issueId, agentId, { addresseeUserId: OTHER_USER_ID });

    const body = await needsMe(companyId);

    expect(body.decisions).toEqual([]);
    expect(body.count).toBe(0);
  });

  it("counts an assigned task with an open question once, as the decision", async () => {
    const { companyId, agentId } = await seedCompany();
    const both = await task(companyId, { status: "blocked", assigneeUserId: USER_ID });
    const plain = await task(companyId, { status: "todo", assigneeUserId: USER_ID });
    await question(companyId, both, agentId);

    const body = await needsMe(companyId);

    expect(body.decisions.map((card) => card.task?.id)).toEqual([both]);
    expect(taskIds(body)).toEqual([plain]);
    expect(body).toMatchObject({ count: 2, decisionCount: 1, assignedTaskCount: 1 });
  });

  it("puts an assigned task in Decisions only when the user is its blocker", async () => {
    const { companyId } = await seedCompany();
    const blocker = await task(companyId, { assigneeUserId: USER_ID });
    const waiting = await task(companyId, { status: "blocked" });
    const staleBlocker = await task(companyId, { assigneeUserId: USER_ID });
    const finished = await task(companyId, { status: "done" });
    const today = new Date().toISOString().slice(0, 10);
    const due = await task(companyId, { assigneeUserId: USER_ID, dueDate: today });
    const later = await task(companyId, { assigneeUserId: USER_ID, dueDate: "2099-01-01" });
    const chore = await task(companyId, { assigneeUserId: USER_ID, status: "backlog" });
    await db.insert(issueRelations).values([
      { companyId, issueId: blocker, relatedIssueId: waiting, type: "blocks" },
      // Blocking only finished work does not make the user a blocker.
      { companyId, issueId: staleBlocker, relatedIssueId: finished, type: "blocks" },
    ]);

    const body = await needsMe(companyId);

    expect(body.blockingTasks?.map((t) => [t.id, t.blocksCount, t.dueDate]).sort()).toEqual(
      [[blocker, 1, null], [due, 0, today]].sort(),
    );
    expect(body.decisionCount).toBe(2);
    expect(body.assignedTaskCount).toBe(3);
    expect(taskIds(body)).toEqual([blocker, staleBlocker, due, later, chore].sort());
    expect(body.count).toBe(body.decisionCount + body.assignedTaskCount);
  });

  it("leaves release tasks out: releases run from Claude", async () => {
    const { companyId, agentId } = await seedCompany();
    const check = await task(companyId, {
      status: "blocked",
      assigneeAgentId: agentId,
      title: "Release candidate rc-2026-10-15.3: check in preview (GRE-1565)",
    });
    await question(companyId, check, agentId);
    await task(companyId, { status: "todo", assigneeUserId: USER_ID, title: "John: release rc-2026-10-15.3 to live (by hand)" });
    const plain = await task(companyId, { status: "todo", assigneeUserId: USER_ID });

    const body = await needsMe(companyId);

    expect(body.decisions).toEqual([]);
    expect(taskIds(body)).toEqual([plain]);
    expect(body).toMatchObject({ count: 1, decisionCount: 0, assignedTaskCount: 1 });
  });

  it("lists an agent's question that expired unanswered on an open task, once per task", async () => {
    const { companyId, agentId } = await seedCompany();
    const expiredOnOpen = await task(companyId, { status: "in_progress", assigneeAgentId: agentId });
    const reAsked = await task(companyId, { status: "in_progress", assigneeAgentId: agentId });
    const closed = await task(companyId, { status: "done", assigneeAgentId: agentId });
    const old = await task(companyId, { status: "todo", assigneeAgentId: agentId });
    const otherUser = await task(companyId, { status: "todo", assigneeAgentId: agentId });
    const answeredInComment = await task(companyId, { status: "blocked", assigneeAgentId: agentId });
    await question(companyId, answeredInComment, agentId, {
      status: "expired",
      result: { version: 1, answers: [], expirationReason: "superseded_by_comment", commentId: randomUUID() },
    });
    await question(companyId, expiredOnOpen, agentId, { status: "expired", title: "Older question" });
    await question(companyId, expiredOnOpen, agentId, { status: "expired", title: "Which month?" });
    await question(companyId, reAsked, agentId, { status: "expired" });
    await question(companyId, reAsked, agentId, { status: "pending", title: "Asked again" });
    await question(companyId, closed, agentId, { status: "expired" });
    await question(companyId, old, agentId, {
      status: "expired",
      updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    });
    await question(companyId, otherUser, agentId, { status: "expired", addresseeUserId: OTHER_USER_ID });

    const body = await needsMe(companyId);

    expect(body.expiredCards?.map((card) => card.id)).toEqual([expiredOnOpen]);
    expect(body.expiredCards?.[0]).toMatchObject({ identifier: expect.any(String), question: expect.any(String) });
    // The re-asked task shows as a decision instead.
    expect(body.decisions.map((card) => card.task?.id)).toEqual([reAsked]);
    expect(body.count).toBe(2);
  });

  it("drops an expired question once it was re-asked and answered, or the user cleared it", async () => {
    const { companyId, agentId } = await seedCompany();
    const reAskedAndAccepted = await task(companyId, { status: "backlog" });
    const cleared = await task(companyId, { status: "todo", assigneeAgentId: agentId });
    const stillMissed = await task(companyId, { status: "todo", assigneeAgentId: agentId });
    await question(companyId, reAskedAndAccepted, agentId, {
      kind: "request_confirmation",
      status: "expired",
      payload: { version: 1, prompt: "Apply this change?" },
      result: { version: 1, outcome: "superseded_by_newer_request" },
      createdAt: new Date(Date.now() - 60_000),
    });
    await question(companyId, reAskedAndAccepted, agentId, {
      kind: "request_confirmation",
      status: "accepted",
      payload: { version: 1, prompt: "Apply this change?" },
    });
    const clearedId = await question(companyId, cleared, agentId, { status: "expired" });
    await db.insert(inboxDismissals).values({ companyId, userId: USER_ID, itemKey: `interaction:${clearedId}`, kind: "dismiss" });
    await question(companyId, stillMissed, agentId, { status: "expired" });

    const body = await needsMe(companyId);

    expect(body.expiredCards?.map((card) => card.id)).toEqual([stillMissed]);
  });

  describe("one build per viewer at a time (GRE-8198)", () => {
    it("shares a running build between the page's two requests", async () => {
      const { companyId } = await seedCompany();
      const assignedId = await task(companyId, { assigneeUserId: USER_ID });
      // needs-me and sidebar-badges each hold their own service instance.
      const first = needsMeService(db).build(companyId, { userId: USER_ID });
      const second = needsMeService(db).build(companyId, { userId: USER_ID });

      expect(second).toBe(first);
      expect((await first).assignedTasks.map((t) => t.id)).toEqual([assignedId]);
    });

    it("starts a fresh build after a live event for the company", async () => {
      const { companyId } = await seedCompany();
      const before = await task(companyId, { assigneeUserId: USER_ID });
      const svc = needsMeService(db);
      const first = svc.build(companyId, { userId: USER_ID });
      const added = await task(companyId, { assigneeUserId: USER_ID });
      publishLiveEvent({ companyId, type: "activity.logged", payload: {} });
      const second = svc.build(companyId, { userId: USER_ID });

      expect(second).not.toBe(first);
      expect((await second).assignedTasks.map((t) => t.id).sort()).toEqual([before, added].sort());
      await first;
    });

    it("keeps sharing across another company's events, and keeps nothing once settled", async () => {
      const { companyId } = await seedCompany();
      const { companyId: otherCompanyId } = await seedCompany();
      const svc = needsMeService(db);
      const first = svc.build(companyId, { userId: USER_ID });
      publishLiveEvent({ companyId: otherCompanyId, type: "activity.logged", payload: {} });
      expect(svc.build(companyId, { userId: USER_ID })).toBe(first);
      expect((await first).assignedTasks).toEqual([]);

      // A write with no live event is still seen by the next read.
      const added = await task(companyId, { assigneeUserId: USER_ID });
      expect((await svc.build(companyId, { userId: USER_ID })).assignedTasks.map((t) => t.id)).toEqual([added]);
    });

    it("never shares between viewers, a member view, or a pinned clock", async () => {
      const { companyId } = await seedCompany();
      const svc = needsMeService(db);
      const mine = svc.build(companyId, { userId: USER_ID });
      const others = [
        svc.build(companyId, { userId: OTHER_USER_ID }),
        svc.build(companyId, { userId: USER_ID, asMember: true }),
        svc.build(companyId, { userId: USER_ID, now: new Date() }),
        needsMeService(db, { now: () => Date.now() }).build(companyId, { userId: USER_ID }),
      ];
      for (const other of others) expect(other).not.toBe(mine);
      await Promise.all([mine, ...others]);
    });
  });

  it("refuses agents", async () => {
    const { companyId, agentId } = await seedCompany();
    await request(app(companyId, { type: "agent", agentId, companyId, source: "agent_key" }))
      .get(`/api/companies/${companyId}/needs-me`)
      .expect(403);
  });
});
