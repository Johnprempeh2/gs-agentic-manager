import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  alertRules,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  issues,
  notificationPreferences,
  principalPermissionGrants,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/error-handler.js";
import { alertRuleRoutes } from "../routes/alert-rules.js";
import { addActivityListener, logActivity } from "../services/activity-log.js";
import { alertGroupForActivity, alertRuleService, groupedAlertText, startAlertRuleDispatch } from "../services/alert-rules.js";

describe("alert rule matching", () => {
  it("puts big actions in their group", () => {
    expect(alertGroupForActivity({ action: "approval.approved" })).toBe("answers");
    expect(alertGroupForActivity({ action: "issue.thread_interaction_answered" })).toBe("answers");
    expect(alertGroupForActivity({ action: "issue.updated", details: { status: "done", _previous: { status: "todo" } } })).toBe("tasks");
    expect(alertGroupForActivity({ action: "issue.updated", details: { assigneeUserId: "u2", _previous: { assigneeUserId: "u1" } } })).toBe("tasks");
    expect(alertGroupForActivity({ action: "issue.deleted" })).toBe("tasks");
    expect(alertGroupForActivity({ action: "website.commerce_refund_requested" })).toBe("money");
    expect(alertGroupForActivity({ action: "fleet.licence.created" })).toBe("money");
    expect(alertGroupForActivity({ action: "website.redirect_saved" })).toBe("website");
    expect(alertGroupForActivity({ action: "website.publish_started" })).toBe("website");
    expect(alertGroupForActivity({ action: "agent.terminated" })).toBe("agents_connections");
    expect(alertGroupForActivity({ action: "tool_connection.created" })).toBe("agents_connections");
    expect(alertGroupForActivity({ action: "email.queued" })).toBe("outside");
  });

  it("ignores small or unchanged actions", () => {
    expect(alertGroupForActivity({ action: "issue.comment_added" })).toBeNull();
    expect(alertGroupForActivity({ action: "issue.updated", details: { title: "New title" } })).toBeNull();
    expect(alertGroupForActivity({ action: "issue.updated", details: { status: "done", _previous: { status: "done" } } })).toBeNull();
    expect(alertGroupForActivity({ action: "project.updated", details: { changedKeys: ["name"] } })).toBeNull();
    expect(alertGroupForActivity({ action: "website.page_saved" })).toBeNull();
    expect(alertGroupForActivity({})).toBeNull();
  });

  it("writes one line for one action and a list for a burst", () => {
    const one = { action: "approval.approved", group: "answers", line: "approved GRE-1 \"Ship it\"", link: "https://x/GRE/issues/GRE-1", at: "14:02" };
    expect(groupedAlertText("Ben That", [one])).toBe("🔔 Ben That approved GRE-1 \"Ship it\" (14:02)\nhttps://x/GRE/issues/GRE-1");
    expect(groupedAlertText("Ben That", [one, { ...one, line: "deleted GRE-2", link: null, at: "14:03" }])).toBe(
      "🔔 Ben That did 2 things you asked to hear about:\n• approved GRE-1 \"Ship it\" (14:02) https://x/GRE/issues/GRE-1\n• deleted GRE-2 (14:03)",
    );
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe.sequential : describe.skip;

describeEmbeddedPostgres("alert rules", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const notify = vi.fn(async (_companyId: string, _userId: string, _body: string, _link: string | null) => {});
  let clock = new Date("2026-12-14T14:00:00Z");
  const timers: Array<{ ms: number; flush: () => void }> = [];
  const deps = {
    notify,
    now: () => clock,
    schedule: (ms: number, flush: () => void) => timers.push({ ms, flush }),
    publicBaseUrl: "https://gsam.example.com",
  };

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-alert-rules-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    notify.mockClear();
    timers.length = 0;
    clock = new Date("2026-12-14T14:00:00Z");
    await db.delete(activityLog);
    await db.delete(alertRules);
    await db.delete(principalPermissionGrants);
    await db.delete(issues);
    await db.delete(notificationPreferences);
    await db.delete(companyMemberships);
    await db.delete(authUsers);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function app(actor: Express.Request["actor"]) {
    const instance = express();
    instance.use(express.json());
    instance.use((req, _res, next) => {
      req.actor = actor;
      next();
    });
    instance.use("/api", alertRuleRoutes(db));
    instance.use(errorHandler);
    return instance;
  }

  async function seed() {
    const prefix = `A${randomUUID().replace(/-/g, "").slice(0, 5).toUpperCase()}`;
    const [company] = await db.insert(companies).values({ name: "Greatstone", issuePrefix: prefix }).returning();
    const companyId = company!.id;
    const ben = `ben-${randomUUID()}`;
    const john = `john-${randomUUID()}`;
    const at = new Date();
    await db.insert(authUsers).values([
      { id: ben, name: "Ben That", email: `${ben}@example.com`, createdAt: at, updatedAt: at },
      { id: john, name: "John", email: `${john}@example.com`, createdAt: at, updatedAt: at },
    ]);
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: ben, status: "active", membershipRole: "member" },
      { companyId, principalType: "user", principalId: john, status: "active", membershipRole: "owner" },
    ]);
    const board = {
      type: "board",
      userId: "local-board",
      source: "local_implicit",
      companyIds: [companyId],
      memberships: [],
      isInstanceAdmin: false,
    } as unknown as Express.Request["actor"];
    return { companyId, prefix, ben, john, board };
  }

  async function addRule(companyId: string, ben: string, john: string, actionGroups: string[] = ["answers", "tasks"]) {
    const [row] = await db
      .insert(alertRules)
      .values({ companyId, name: "Ben's big actions", watchedUserId: ben, notifyUserId: john, actionGroups })
      .returning();
    return row!;
  }

  function activity(companyId: string, actorId: string, action: string, extra: Record<string, unknown> = {}) {
    return {
      companyId,
      pluginEvent: null,
      payload: { actorType: "user", actorId, action, entityType: "issue", entityId: randomUUID(), details: {}, ...extra },
    };
  }

  it("lets a people manager add, change and remove a rule", async () => {
    const { companyId, ben, john, board } = await seed();
    const created = await request(app(board))
      .post(`/api/companies/${companyId}/alert-rules`)
      .send({ name: "Ben", watchedUserId: ben, notifyUserId: john, actionGroups: ["money", "answers"] })
      .expect(201);
    expect(created.body).toMatchObject({ watchedUserId: ben, notifyUserId: john, actionGroups: ["money", "answers"], throttleMinutes: 5, enabled: true });

    const off = await request(app(board)).patch(`/api/companies/${companyId}/alert-rules/${created.body.id}`).send({ enabled: false }).expect(200);
    expect(off.body.enabled).toBe(false);

    const list = await request(app(board)).get(`/api/companies/${companyId}/alert-rules`).expect(200);
    expect(list.body).toHaveLength(1);

    await request(app(board)).delete(`/api/companies/${companyId}/alert-rules/${created.body.id}`).expect(200);
    expect(await db.select().from(alertRules)).toHaveLength(0);
    const logged = (await db.select().from(activityLog)).map((row) => row.action);
    expect(logged).toEqual(expect.arrayContaining(["alert_rule.created", "alert_rule.updated", "alert_rule.deleted"]));
  });

  it("refuses agents, board users without the people permission, and people outside the company", async () => {
    const { companyId, ben, john, board } = await seed();
    const body = { name: "Ben", watchedUserId: ben, notifyUserId: john, actionGroups: ["answers"] };
    const agent = { type: "agent", agentId: randomUUID(), companyId, source: "agent_key" } as unknown as Express.Request["actor"];
    await request(app(agent)).post(`/api/companies/${companyId}/alert-rules`).send(body).expect(403);
    await request(app(agent)).get(`/api/companies/${companyId}/alert-rules`).expect(403);

    const member = {
      type: "board",
      userId: ben,
      source: "session",
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole: "member", status: "active" }],
      isInstanceAdmin: false,
    } as unknown as Express.Request["actor"];
    await request(app(member)).post(`/api/companies/${companyId}/alert-rules`).send(body).expect(403);

    // Owners hold users:manage_permissions through their role's default grants.
    await db.insert(principalPermissionGrants).values({ companyId, principalType: "user", principalId: john, permissionKey: "users:manage_permissions", scope: null });
    const owner = { ...member, userId: john, memberships: [{ companyId, membershipRole: "owner", status: "active" }] } as unknown as Express.Request["actor"];
    await request(app(owner)).get(`/api/companies/${companyId}/alert-rules`).expect(200);

    await request(app(board))
      .post(`/api/companies/${companyId}/alert-rules`)
      .send({ ...body, watchedUserId: "someone-elsewhere" })
      .expect(422);
    expect(await db.select().from(alertRules)).toHaveLength(0);
  });

  it("sends at once when the watched person does a matching action, and not for others", async () => {
    const { companyId, prefix, ben, john } = await seed();
    const rule = await addRule(companyId, ben, john);
    const [issue] = await db.insert(issues).values({ companyId, title: "Ship the pricing page", identifier: `${prefix}-7`, issueNumber: 7 }).returning();
    const service = alertRuleService(db, deps);

    await service.handleActivity(activity(companyId, ben, "approval.approved", { entityId: issue!.id }));
    expect(notify).toHaveBeenCalledTimes(1);
    const [, toUser, body, link] = notify.mock.calls[0]!;
    expect(toUser).toBe(john);
    expect(body).toBe(`🔔 Ben That approved ${prefix}-7 "Ship the pricing page" (14:00)\nhttps://gsam.example.com/${prefix}/issues/${prefix}-7`);
    expect(link).toBe(`https://gsam.example.com/${prefix}/issues/${prefix}-7`);

    const [saved] = await db.select().from(alertRules).where(eq(alertRules.id, rule.id));
    expect(saved).toMatchObject({ notifyCount: 1, lastError: null, pendingEvents: [] });
    expect((await db.select().from(activityLog)).map((row) => row.action)).toContain("alert_rule.notified");

    notify.mockClear();
    clock = new Date("2026-12-14T15:00:00Z");
    // Another person, a group the rule does not watch, an agent, a small action: nothing.
    await service.handleActivity(activity(companyId, john, "approval.approved"));
    await service.handleActivity(activity(companyId, ben, "website.redirect_saved"));
    await service.handleActivity({ ...activity(companyId, ben, "approval.approved"), payload: { ...activity(companyId, ben, "approval.approved").payload, actorType: "agent" } });
    await service.handleActivity(activity(companyId, ben, "issue.comment_added"));
    expect(notify).not.toHaveBeenCalled();
  });

  it("groups a burst into one message when the window ends", async () => {
    const { companyId, ben, john } = await seed();
    const rule = await addRule(companyId, ben, john);
    const service = alertRuleService(db, deps);

    await service.handleActivity(activity(companyId, ben, "approval.approved"));
    clock = new Date("2026-12-14T14:01:00Z");
    await service.handleActivity(activity(companyId, ben, "issue.deleted"));
    clock = new Date("2026-12-14T14:02:00Z");
    await service.handleActivity(activity(companyId, ben, "approval.rejected"));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBe(4 * 60_000);
    const [held] = await db.select().from(alertRules).where(eq(alertRules.id, rule.id));
    expect(held!.pendingEvents).toHaveLength(2);

    clock = new Date("2026-12-14T14:05:00Z");
    timers[0]!.flush();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
    expect(notify.mock.calls[1]![2]).toMatch(/^🔔 Ben That did 2 things you asked to hear about:\n• deleted \(14:01\)\n• rejected \(14:02\)$/);
    await vi.waitFor(async () => {
      const [sent] = await db.select().from(alertRules).where(eq(alertRules.id, rule.id));
      expect(sent).toMatchObject({ notifyCount: 2, pendingEvents: [] });
    });
  });

  it("is wired to the activity log: a person answering a card alerts at once without starting a run", async () => {
    const { companyId, ben, john } = await seed();
    await addRule(companyId, ben, john);
    const stop = startAlertRuleDispatch(db, addActivityListener, deps);
    try {
      await logActivity(db, {
        companyId,
        actorType: "user",
        actorId: ben,
        action: "issue.thread_interaction_answered",
        entityType: "issue",
        entityId: randomUUID(),
      });
      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
      expect(await db.select().from(heartbeatRuns)).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it("records a failed send and keeps going", async () => {
    const { companyId, ben, john } = await seed();
    const rule = await addRule(companyId, ben, john);
    notify.mockRejectedValueOnce(new Error("This person has closed their chat with you"));
    await alertRuleService(db, deps).handleActivity(activity(companyId, ben, "approval.approved"));
    const [saved] = await db.select().from(alertRules).where(eq(alertRules.id, rule.id));
    expect(saved!.lastError).toMatch(/closed their chat/);
    expect((await db.select().from(activityLog)).map((row) => row.action)).toContain("alert_rule.notify_failed");
  });
});
