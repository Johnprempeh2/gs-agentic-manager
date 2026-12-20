import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { agents, createDb, companies, heartbeatRuns, issues, notificationPreferences } from "@greatstone/db";
import { startEmbeddedPostgresTestDatabase } from "@greatstone/db/test-embedded-postgres";
import type { NeedsMe } from "@greatstone/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { pushRoutes } from "../routes/push.js";
import { dailyBriefService, dailyBriefWindow } from "../services/daily-brief.js";

const emptyNeedsMe = (over: Partial<NeedsMe> = {}): NeedsMe => ({
  companyId: "c", generatedAt: "", count: 0, decisionCount: 0, assignedTaskCount: 0, decisions: [], assignedTasks: [], overdueWaits: [], ...over,
});

const decision = (n: number) => ({ id: `task:${n}`, kind: "review", title: `Card ${n}`, task: { id: `t${n}`, identifier: `GRE-${n}`, title: `Approve ${n}` } });

describe("daily brief window", () => {
  const now = new Date("2026-10-16T07:15:00Z");
  const empty = { lastAppOpenedAt: null, dailyBriefOn: null, dailyBriefSince: null, dailyBriefDismissedOn: null };

  it("counts from the last open on the first open of a day", () => {
    const last = new Date("2026-10-15T18:00:00Z");
    expect(dailyBriefWindow({ ...empty, lastAppOpenedAt: last, dailyBriefOn: "2026-10-15" }, "2026-10-16", now)).toEqual({ since: last, isNewDay: true });
  });

  it("keeps the same window on later opens that day", () => {
    const since = new Date("2026-10-15T18:00:00Z");
    const state = { ...empty, lastAppOpenedAt: new Date("2026-10-16T07:00:00Z"), dailyBriefOn: "2026-10-16", dailyBriefSince: since };
    expect(dailyBriefWindow(state, "2026-10-16", now)).toEqual({ since, isNewDay: false });
  });

  it("falls back to the last 24 hours on a first ever open", () => {
    expect(dailyBriefWindow(empty, "2026-10-16", now)).toEqual({ since: new Date("2026-10-15T07:15:00Z"), isNewDay: true });
  });
});

describe("daily brief service", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let home: string;
  const companyId = randomUUID();
  const emptyCompanyId = randomUUID();
  const lastOpen = new Date("2026-10-15T18:00:00Z");
  const now = new Date("2026-10-16T07:15:00Z"); // 08:15 in London
  const old = new Date("2026-10-14T12:00:00Z");
  const fresh = new Date("2026-10-16T06:00:00Z");

  beforeAll(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "gsam-daily-brief-tests-"));
    vi.stubEnv("GSAM_HOME", home);
    database = await startEmbeddedPostgresTestDatabase("gsam-daily-brief-db-");
    db = createDb(database.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "Brief tests", issuePrefix: "BRF" },
      { id: emptyCompanyId, name: "Quiet company", issuePrefix: "QUI" },
    ]);
    const [agent] = await db.insert(agents).values({ companyId, name: "Writer" }).returning();
    const [running] = await db.insert(heartbeatRuns).values({ companyId, agentId: agent!.id, status: "running" }).returning();
    await db.insert(issues).values([
      // Six finished since the last open, one before it.
      ...[1, 2, 3, 4, 5, 6].map((n) => ({
        companyId, title: `Finished ${n}`, status: "done", completedAt: new Date(Date.parse("2026-10-15T19:00:00Z") + n * 60_000),
      })),
      { companyId, title: "Finished before last open", status: "done", completedAt: new Date("2026-10-15T17:00:00Z") },
      // Stuck: blocked, and in progress with no change for a day.
      { companyId, title: "Blocked on a login", status: "blocked", updatedAt: fresh },
      { companyId, title: "Quiet for two days", status: "in_progress", updatedAt: old },
      // Not stuck: changed today, or an agent is working on it now.
      { companyId, title: "Moving today", status: "in_progress", updatedAt: fresh },
      { companyId, title: "Agent on it", status: "in_progress", updatedAt: old, executionRunId: running!.id },
    ]);
  }, 90000);
  afterAll(async () => { await database?.cleanup(); vi.unstubAllEnvs(); if (home) await rm(home, { recursive: true, force: true }); });
  beforeEach(async () => {
    await db.delete(notificationPreferences);
  });

  const service = (needs = emptyNeedsMe()) => dailyBriefService(db, { buildNeedsMe: async () => needs });
  const seedLastOpen = () => db.insert(notificationPreferences).values({ companyId, userId: "john", lastAppOpenedAt: lastOpen, dailyBriefOn: "2026-10-15" });

  it("shows what needs you: the count and the top 3", async () => {
    await seedLastOpen();
    const needs = emptyNeedsMe({ decisionCount: 4, decisions: [1, 2, 3, 4].map(decision) as unknown as NeedsMe["decisions"] });
    const brief = await service(needs).open(companyId, "john", now);
    expect(brief.brief?.needsYou.count).toBe(4);
    expect(brief.brief?.needsYou.items.map((item) => item.title)).toEqual(["Approve 1", "Approve 2", "Approve 3"]);
  });

  it("shows tasks finished since the last open: the count and the newest 5", async () => {
    await seedLastOpen();
    const brief = await service().open(companyId, "john", now);
    expect(brief.since).toBe(lastOpen.toISOString());
    expect(brief.brief?.finished.count).toBe(6);
    expect(brief.brief?.finished.items.map((item) => item.title)).toEqual(["Finished 6", "Finished 5", "Finished 4", "Finished 3", "Finished 2"]);
  });

  it("shows stuck tasks: blocked, or in progress with no change for 24 hours and no run on it", async () => {
    await seedLastOpen();
    const brief = await service().open(companyId, "john", now);
    expect(brief.brief?.stuck.count).toBe(2);
    expect(brief.brief?.stuck.items.map((item) => item.title)).toEqual(["Blocked on a login", "Quiet for two days"]);
  });

  it("is empty for a company with nothing to say, and never shows another company's work", async () => {
    const brief = await service().open(emptyCompanyId, "john", now);
    expect(brief.brief).toEqual({
      needsYou: { count: 0, items: [] },
      finished: { count: 0, items: [] },
      stuck: { count: 0, items: [] },
    });
  });

  it("stores the last open per person and keeps today's window when the app is reopened", async () => {
    await seedLastOpen();
    const first = await service().open(companyId, "john", now);
    const again = await service().open(companyId, "john", new Date("2026-10-16T09:00:00Z"));
    expect(again.since).toBe(first.since);
    expect(again.brief?.finished.count).toBe(6);
    // Another person has their own last open: a first ever open counts the last 24 hours.
    const ben = await service().open(companyId, "ben", now);
    expect(ben.since).toBe("2026-10-15T07:15:00.000Z");
    // Tomorrow counts from today's last open.
    const tomorrow = await service().open(companyId, "john", new Date("2026-10-17T07:00:00Z"));
    expect(tomorrow.localDate).toBe("2026-10-17");
    expect(tomorrow.since).toBe("2026-10-16T09:00:00.000Z");
    expect(tomorrow.brief?.finished.count).toBe(0);
  });

  it("stays hidden for the rest of the day once dismissed, and comes back the next day", async () => {
    await seedLastOpen();
    await service().open(companyId, "john", now);
    expect(await service().dismiss(companyId, "john", now)).toEqual({ dismissedOn: "2026-10-16" });
    expect((await service().open(companyId, "john", new Date("2026-10-16T20:00:00Z"))).brief).toBeNull();
    expect((await service().open(companyId, "john", new Date("2026-10-17T07:00:00Z"))).brief).not.toBeNull();
  });

  describe("routes", () => {
    type Actor = Express.Request["actor"];
    const john: Actor = { type: "board", userId: "john", source: "session", isInstanceAdmin: false, companyIds: [companyId] } as Actor;
    function app(actor: Actor) {
      const instance = express();
      instance.use(express.json());
      instance.use((req, _res, next) => {
        req.actor = actor;
        next();
      });
      instance.use("/api", pushRoutes(db));
      instance.use(errorHandler);
      return instance;
    }

    it("opens and dismisses the caller's own brief", async () => {
      const http = request(app(john));
      const opened = await http.post(`/api/companies/${companyId}/daily-brief/open`).expect(200);
      expect(opened.body.brief).toMatchObject({ needsYou: expect.any(Object), finished: expect.any(Object), stuck: expect.any(Object) });
      await http.post(`/api/companies/${companyId}/daily-brief/dismiss`).expect(200);
      expect((await http.post(`/api/companies/${companyId}/daily-brief/open`).expect(200)).body.brief).toBeNull();
    });

    it("refuses agents and people outside the company", async () => {
      const agent = { type: "agent", agentId: randomUUID(), companyId, source: "agent_key" } as Actor;
      await request(app(agent)).post(`/api/companies/${companyId}/daily-brief/open`).expect(403);
      await request(app(john)).post(`/api/companies/${emptyCompanyId}/daily-brief/open`).expect(403);
    });
  });
});
