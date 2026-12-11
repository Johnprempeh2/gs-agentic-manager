import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  activityLog,
  agents,
  authUsers,
  companyMemberships,
  issueComments,
  issueParticipants,
  issueReadStates,
  issues,
  routineRevisions,
  routineTriggers,
  routines,
} from "@greatstone/db";
import { STANDING_ORDER_ORIGIN_KIND, type CreateStandingOrder } from "@greatstone/shared";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { standingOrderRoutes } from "../routes/standing-orders.js";
import { agentMessageService } from "../services/agent-messages.js";
import { standingOrderDescription, standingOrderService } from "../services/standing-orders.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

const order = (userId: string, extra: Partial<CreateStandingOrder> = {}): CreateStandingOrder => ({
  userId,
  title: "Friday leads summary",
  instructions: "List the new leads from this week with source and next step.",
  kind: "report",
  cron: "0 17 * * 5",
  timezone: "Europe/London",
  scheduleLabel: "Fridays at 5pm",
  ...extra,
});

describe("standingOrderDescription", () => {
  it("tells a watch to stay quiet when nothing is worth saying", () => {
    const text = standingOrderDescription(order("u1", { kind: "watch" }), "John");
    expect(text).toContain("only when the condition is met");
    expect(text).toContain("Kind: watch");
    expect(text).toContain("Schedule: Fridays at 5pm");
    expect(text).not.toMatch(/[–—]/);
  });
});

describeEmbeddedPostgres("standing orders", () => {
  const ctx = useEmbeddedPostgres("gsam-standing-orders-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(routineTriggers);
      await db.delete(routineRevisions);
      await db.delete(routines);
      await db.delete(issueReadStates);
      await db.delete(issueParticipants);
      await db.delete(issueComments);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  const service = () => standingOrderService(ctx.db, {
    messages: agentMessageService(ctx.db, {
      push: { sendToUser: async () => ({ targets: 1, delivered: 1 }) },
      chats: { notifyPeople: async () => 1 },
    }),
  });

  async function seed() {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Orders");
    const john = `user-john-${randomUUID().slice(0, 6)}`;
    await ctx.db.insert(authUsers).values({ id: john, name: "John", email: `${john}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    await ctx.db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: john, status: "active", membershipRole: "operator", updatedAt: new Date() });
    const [everest] = await ctx.db.insert(agents).values({ companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const [junior] = await ctx.db.insert(agents).values({ companyId, name: "Junior", role: "general", reportsTo: null, status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    await ctx.db.update(agents).set({ reportsTo: everest!.id }).where(eq(agents.id, junior!.id));
    return { companyId, john, everest: everest!, junior: junior! };
  }

  function agentApp(companyId: string, agentId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId, companyId, source: "agent_key" };
      next();
    });
    app.use("/api", standingOrderRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);
    return app;
  }

  it("sets up a scheduled routine for the person, confirms in chat, lists it and stops it", async () => {
    const { companyId, john, everest } = await seed();
    const app = agentApp(companyId, everest.id);
    const res = await request(app).post("/api/agents/me/standing-orders").send(order(john));
    expect(res.status).toBe(201);
    const routineId = res.body.standingOrder.routineId as string;
    const [routine] = await ctx.db.select().from(routines).where(eq(routines.id, routineId));
    expect(routine!.originKind).toBe(STANDING_ORDER_ORIGIN_KIND);
    expect(routine!.originId).toBe(john);
    expect(routine!.responsibleUserId).toBe(john);
    expect(routine!.assigneeAgentId).toBe(everest.id);
    expect(routine!.description).toContain(`standing-${routineId}-`);
    const triggers = await ctx.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, routineId));
    expect(triggers.map((t) => [t.cronExpression, t.timezone, t.label])).toEqual([["0 17 * * 5", "Europe/London", "Fridays at 5pm"]]);
    expect(res.body.standingOrder.nextRunAt).toBeTruthy();
    expect(res.body.standingOrder.scheduleLabel).toBe("Fridays at 5pm");
    const comments = await ctx.db.select().from(issueComments).where(eq(issueComments.issueId, res.body.chatIssueId));
    expect(comments[0]!.body).toContain("Fridays at 5pm");

    const dup = await request(app).post("/api/agents/me/standing-orders").send(order(john, { title: "friday LEADS summary" }));
    expect(dup.status).toBe(409);

    const listed = await request(app).get(`/api/agents/me/standing-orders?userId=${john}`);
    expect(listed.body.map((o: { title: string }) => o.title)).toEqual(["Friday leads summary"]);

    const stopped = await request(app).delete(`/api/agents/me/standing-orders/${routineId}`);
    expect(stopped.status).toBe(200);
    const [after] = await ctx.db.select().from(routines).where(eq(routines.id, routineId));
    expect(after!.status).toBe("archived");
    expect((await request(app).get("/api/agents/me/standing-orders")).body).toEqual([]);
    expect(await ctx.db.select().from(activityLog).where(eq(activityLog.action, "standing_order.stopped"))).toHaveLength(1);
  });

  it("refuses a bad cron, an agent below the executives, and stopping another agent's order", async () => {
    const { companyId, john, everest, junior } = await seed();
    const bad = await request(agentApp(companyId, everest.id)).post("/api/agents/me/standing-orders").send(order(john, { cron: "every friday x" }));
    expect(bad.status).toBe(422);
    const below = await request(agentApp(companyId, junior.id)).post("/api/agents/me/standing-orders").send(order(john));
    expect(below.status).toBe(403);
    expect(await ctx.db.select().from(routines)).toHaveLength(0);
    const made = await service().create(companyId, everest.id, order(john));
    const other = await request(agentApp(companyId, junior.id)).delete(`/api/agents/me/standing-orders/${made.standingOrder.routineId}`);
    expect(other.status).toBe(404);
  });
});
