import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { activityLog, agentWatches, agents, issueComments, issues } from "@greatstone/db";
import { createAgentWatchSchema } from "@greatstone/shared";
import { errorHandler } from "../middleware/index.js";
import { agentWatchRoutes } from "../routes/agent-watches.js";
import { AGENT_WATCH_ISSUE_ORIGIN_KIND, agentWatchService, describeChange, newLines, pageCheck, pageText } from "../services/agent-watches.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

describe("watch checks", () => {
  it("reads the visible text of a page", () => {
    const html = "<html><head><style>p{}</style><script>var x=1</script></head><body><h1>BA081</h1><p>Status:&nbsp;<b>Delayed</b></p></body></html>";
    expect(pageText(html)).toBe("BA081\nStatus: Delayed");
  });

  it("with contains, only presence counts, and it quotes where the text is", () => {
    expect(pageCheck("Status: Delayed", "landed").fingerprint).toBe("absent");
    const landed = pageCheck("BA081\nStatus: Landed at 21:40", "landed");
    expect(landed.fingerprint).toBe("present");
    expect(String(landed.snapshot.excerpt)).toContain("Landed at 21:40");
  });

  it("says which lines are new", () => {
    expect(newLines("a line\nprice £10", "a line\nprice £12\nnew plan")).toEqual(["price £12", "new plan"]);
    const change = describeChange({ kind: "task", label: "x", target: {} }, { status: "in_progress", latestCommentId: null }, { identifier: "GRE-1", status: "done", latestCommentId: "c", latestCommentAuthor: "Mica", latestCommentBody: "Shipped" });
    expect(change.summary).toBe("GRE-1 changed.");
    expect(change.detail).toEqual(["Status: in_progress to done.", "New comment from Mica: Shipped"]);
  });

  it("validates the target for each kind", () => {
    expect(createAgentWatchSchema.safeParse({ label: "x", kind: "page", target: { url: "ftp://a.b" } }).success).toBe(false);
    expect(createAgentWatchSchema.safeParse({ label: "x", kind: "page", target: { url: "https://a.b" }, everyMinutes: 5 }).success).toBe(false);
    expect(createAgentWatchSchema.safeParse({ label: "x", kind: "task", target: { issueId: "nope" } }).success).toBe(false);
    expect(createAgentWatchSchema.safeParse({ label: "x", kind: "page", target: { url: "https://a.b" }, onChange: "message" }).success).toBe(false);
    expect(createAgentWatchSchema.parse({ label: "x", kind: "page", target: { url: "https://a.b", contains: "Landed" } })).toMatchObject({ onChange: "wake", everyMinutes: 30, once: false });
  });
});

describeEmbeddedPostgres("agent watches", () => {
  const ctx = useEmbeddedPostgres("gsam-agent-watches-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(agentWatches);
      await db.delete(issueComments);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  let clock = new Date("2026-12-11T06:00:00Z");
  let page = { status: 200, body: "<p>Status: Delayed</p>" };
  const wakes: string[] = [];
  const messages: Array<{ userId: string; body: string }> = [];
  beforeEach(() => {
    clock = new Date("2026-12-11T06:00:00Z");
    page = { status: 200, body: "<p>Status: Delayed</p>" };
    wakes.length = 0;
    messages.length = 0;
  });

  const service = () => agentWatchService(ctx.db, {
    fetchPage: async () => page,
    heartbeat: { wakeup: async (agentId) => { wakes.push(agentId); return null; } },
    sendMessage: async (_companyId, _agentId, input) => { messages.push({ userId: input.userId, body: input.body }); },
    assertMayMessage: async () => undefined,
    now: () => clock,
  });

  async function seed() {
    const { companyId, userId } = await seedCompanyWithBoardAccess(ctx.db, "Watches");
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
    app.use("/api", agentWatchRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);
    return app;
  }

  const later = (minutes: number) => { clock = new Date(clock.getTime() + minutes * 60_000); };

  it("checks a page cheaply, stays quiet while nothing changes, and wakes the agent once when it does", async () => {
    const { companyId, everest } = await seed();
    const res = await request(agentApp(companyId, everest.id)).post("/api/agents/me/watches")
      .send({ label: "BA081 lands", kind: "page", target: { url: "https://flights.example.com/BA081", contains: "Landed" }, once: true, everyMinutes: 10, instructions: "Text John his car is outside." });
    expect(res.status).toBe(201);

    expect(await service().sweep()).toEqual({ baseline: 1 });
    later(10);
    expect(await service().sweep()).toEqual({ unchanged: 1 });
    later(5);
    expect(await service().sweep()).toEqual({});
    later(5);
    page = { status: 200, body: "<p>Status: Landed 21:40</p>" };
    expect(await service().sweep()).toEqual({ fired: 1 });
    later(10);
    expect(await service().sweep()).toEqual({});

    const [task] = await ctx.db.select().from(issues).where(eq(issues.originKind, AGENT_WATCH_ISSUE_ORIGIN_KIND));
    expect(task!.assigneeAgentId).toBe(everest.id);
    expect(task!.title).toBe("Watch: BA081 lands");
    expect(task!.description).toContain('"Landed" now shows on the page.');
    expect(task!.description).toContain("Text John his car is outside.");
    expect(wakes).toEqual([everest.id]);
    const [row] = await ctx.db.select().from(agentWatches);
    expect(row!.status).toBe("done");
    expect(row!.fireCount).toBe(1);
  });

  it("sends the person a short note with no AI run when asked to, on a task comment", async () => {
    const { companyId, userId, everest } = await seed();
    const [task] = await ctx.db.insert(issues).values({ companyId, title: "Proposal for Acme", status: "in_progress" }).returning();
    const watches = service();
    await watches.create(companyId, everest.id, createAgentWatchSchema.parse({ label: "Ben replies on the Acme proposal", kind: "task", target: { issueId: task!.id }, onChange: "message", userId }));
    await watches.sweep();
    await ctx.db.insert(issueComments).values({ companyId, issueId: task!.id, authorAgentId: everest.id, body: "My own note" });
    later(30);
    expect(await watches.sweep()).toEqual({ unchanged: 1 });
    await ctx.db.insert(issueComments).values({ companyId, issueId: task!.id, authorUserId: "ben", body: "Looks good, send it" });
    later(30);
    expect(await watches.sweep()).toEqual({ fired: 1 });
    expect(messages).toHaveLength(1);
    expect(messages[0]!.userId).toBe(userId);
    expect(messages[0]!.body).toContain("Ben replies on the Acme proposal");
    expect(messages[0]!.body).toContain("Looks good, send it");
    expect(wakes).toEqual([]);
  });

  it("backs off a failing page and lists and cancels watches", async () => {
    const { companyId, everest } = await seed();
    const app = agentApp(companyId, everest.id);
    const created = await request(app).post("/api/agents/me/watches").send({ label: "Pricing page", kind: "page", target: { url: "https://rival.example.com/pricing" } });
    page = { status: 503, body: "" };
    expect(await service().sweep()).toEqual({ failed: 1 });
    const [row] = await ctx.db.select().from(agentWatches);
    expect(row!.lastError).toContain("503");
    expect(row!.nextCheckAt.getTime() - clock.getTime()).toBe(60 * 60_000);

    expect((await request(app).get("/api/agents/me/watches")).body).toHaveLength(1);
    expect((await request(app).delete(`/api/agents/me/watches/${created.body.id}`)).body.status).toBe("cancelled");
    expect((await request(app).get("/api/agents/me/watches")).body).toHaveLength(0);
    expect((await request(app).get("/api/agents/me/watches?all=true")).body).toHaveLength(1);
    const logged = await ctx.db.select().from(activityLog);
    expect(logged.map((r) => r.action).sort()).toEqual(["agent.watch_cancelled", "agent.watch_created"]);
  });
});
