import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { activityLog, agentDecisions, agents } from "@greatstone/db";
import { errorHandler } from "../middleware/index.js";
import { agentDecisionRoutes } from "../routes/agent-decisions.js";
import { agentDecisionService, nextReviewAfter, reviewPrompt, summariseDecisions } from "../services/agent-decisions.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

const DAY = 86_400_000;
type Row = typeof agentDecisions.$inferSelect;
const row = (over: Partial<Row>): Row => ({
  id: crypto.randomUUID(), companyId: "c", agentId: "a", userId: "u", title: "t", reasoning: "r", expected: null,
  confidence: null, category: null, approvalId: null, issueId: null, decidedAt: new Date("2026-09-01T00:00:00Z"),
  reviewStage: 1, nextReviewAt: null, lastAskedAt: null, outcome: null, outcomeNote: null, reviewedAt: null,
  createdAt: new Date(), updatedAt: new Date(), ...over,
});

describe("decision journal, pure parts", () => {
  it("asks at 30 and 90 days, then stops", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    expect(nextReviewAfter(at, 0)!.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(nextReviewAfter(at, 1)!.toISOString()).toBe("2027-03-01T00:00:00.000Z");
    expect(nextReviewAfter(at, 2)).toBeNull();
  });

  it("writes a short check-in with the reason and an easy way to answer", () => {
    const text = reviewPrompt({ title: "Price the AI audit at £4,500", reasoning: "Two clients paid £4k without blinking", expected: "Close 3 audits by January", decidedAt: new Date("2026-11-01T00:00:00Z") }, new Date("2026-12-01T00:00:00Z"));
    expect(text).toBe([
      "A month ago you decided: Price the AI audit at £4,500.",
      "Your reason: Two clients paid £4k without blinking",
      "You expected: Close 3 audits by January",
      "How did it turn out? Reply good, mixed or bad, with a line on why. I'll learn from it.",
    ].join("\n"));
  });

  it("turns answers into judgement: calibration, categories and lessons", () => {
    const rows = [
      row({ confidence: 90, category: "pricing", outcome: "good" }),
      row({ confidence: 80, category: "pricing", outcome: "good" }),
      row({ confidence: 85, category: "pricing", outcome: "good" }),
      row({ confidence: 40, category: "hiring", outcome: "bad", outcomeNote: "Hired too fast", decidedAt: new Date("2026-10-01T00:00:00Z") }),
      row({ confidence: 50, category: "hiring", outcome: "mixed", outcomeNote: "Fine, slow start" }),
      row({ outcome: null }),
    ];
    const lessons = summariseDecisions(rows);
    expect(lessons).toMatchObject({ logged: 6, reviewed: 5, good: 3, mixed: 1, bad: 1, sure: { reviewed: 3, good: 3 }, unsure: { reviewed: 2, good: 0 } });
    expect(lessons.byCategory).toEqual([
      { category: "pricing", reviewed: 3, good: 3, bad: 0 },
      { category: "hiring", reviewed: 2, good: 0, bad: 1 },
    ]);
    expect(lessons.lessons.map((entry) => entry.note)).toEqual(["Hired too fast", "Fine, slow start"]);
    expect(lessons.advice).toEqual([
      "3 of 5 reviewed decisions went well.",
      "Their confident calls hold up (3 of 3): when they are sure, move fast and do not over-check.",
      "pricing decisions have all gone well (3): pre-decide small pricing calls their way and tell them after.",
      "hiring decisions often go badly (1 of 2): slow down there and bring the red team.",
    ]);
    expect(summariseDecisions([row({ outcome: "good" })]).advice[0]).toContain("Too few decisions");
  });
});

describeEmbeddedPostgres("decision journal", () => {
  const ctx = useEmbeddedPostgres("gsam-agent-decisions-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(agentDecisions);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  let clock = new Date("2026-12-11T06:00:00Z");
  const sent: Array<{ userId: string; body: string; subjectKey: string }> = [];
  beforeEach(() => {
    clock = new Date("2026-12-11T06:00:00Z");
    sent.length = 0;
  });
  const service = () => agentDecisionService(ctx.db, {
    sendMessage: async (_companyId, _agentId, input) => { sent.push(input); },
    assertMayMessage: async () => undefined,
    now: () => clock,
  });
  const later = (days: number) => { clock = new Date(clock.getTime() + days * DAY); };

  async function seed() {
    const { companyId, userId } = await seedCompanyWithBoardAccess(ctx.db, "Decisions");
    const [everest] = await ctx.db.insert(agents).values({ companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    return { companyId, userId, everest: everest! };
  }

  function agentApp(companyId: string, agentId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId, companyId, source: "agent_key" };
      next();
    });
    app.use("/api", agentDecisionRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);
    return app;
  }

  it("logs a decision, asks at 30 days, records the answer, and asks again at 90 only if it was not clearly good", async () => {
    const { companyId, userId, everest } = await seed();
    const app = agentApp(companyId, everest.id);
    const logged = await request(app).post("/api/agents/me/decisions")
      .send({ userId, title: "Take the Acme retainer at £3k a month", reasoning: "Steady base while we build the product", confidence: 60, category: "Client" });
    expect(logged.status).toBe(201);
    expect(logged.body).toMatchObject({ category: "client", reviewStage: 0, nextReviewAt: "2027-01-10T06:00:00.000Z" });

    expect(await service().sweep()).toEqual({ asked: 0, failed: 0 });
    later(30);
    expect(await service().sweep()).toEqual({ asked: 1, failed: 0 });
    expect(await service().sweep()).toEqual({ asked: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ userId, subjectKey: `decision:${logged.body.id}` });
    expect(sent[0]!.body).toContain("A month ago you decided: Take the Acme retainer at £3k a month.");

    const awaiting = await request(app).get("/api/agents/me/decisions?awaiting=true");
    expect(awaiting.body.map((entry: { id: string }) => entry.id)).toEqual([logged.body.id]);

    later(1);
    const reviewed = await request(app).post(`/api/agents/me/decisions/${logged.body.id}/review`).send({ outcome: "mixed", note: "Cash is steady but it eats Fridays" });
    expect(reviewed.status).toBe(200);
    expect(reviewed.body).toMatchObject({ outcome: "mixed", reviewStage: 1, nextReviewAt: "2027-03-11T06:00:00.000Z" });
    expect((await request(app).get("/api/agents/me/decisions?awaiting=true")).body).toEqual([]);

    later(59);
    expect(await service().sweep()).toEqual({ asked: 1, failed: 0 });
    expect(sent[1]!.body).toContain("Three months ago you decided");
    later(365);
    expect(await service().sweep()).toEqual({ asked: 0, failed: 0 });

    const lessons = await request(app).get("/api/agents/me/decisions/lessons");
    expect(lessons.status).toBe(200);
    expect(lessons.body).toMatchObject({ logged: 1, reviewed: 1, mixed: 1 });
  });

  it("does not ask again at 90 days when it clearly went well", async () => {
    const { companyId, userId, everest } = await seed();
    const decisions = service();
    const decision = await decisions.log(companyId, everest.id, { userId, title: "Raise prices 10%", reasoning: "Demand is ahead of capacity" });
    later(30);
    await decisions.sweep();
    await decisions.review(companyId, everest.id, decision.id, { outcome: "good" });
    later(60);
    expect(await decisions.sweep()).toEqual({ asked: 0, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it("keeps each agent to its own journal", async () => {
    const { companyId, userId, everest } = await seed();
    const [other] = await ctx.db.insert(agents).values({ companyId, name: "Other", role: "general", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const decision = await service().log(companyId, everest.id, { userId, title: "x", reasoning: "y" });
    await expect(service().review(companyId, other!.id, decision.id, { outcome: "bad" })).rejects.toThrow(/No decision/);
  });
});
