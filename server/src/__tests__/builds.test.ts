import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  activityLog,
  agents,
  companies,
  createDb,
  issueBuilds,
  issues,
  issueWorkProducts,
  organisations,
  pipelineCaseProjectLinks,
  pipelineCases,
  pipelines,
  pipelineStages,
  projects,
} from "@greatstone/db";
import type { Build } from "@greatstone/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { deliverableRoutes } from "../routes/deliverables.js";
import { buildScreenshotDue, buildService, BUILD_SCREENSHOT_RETRY_MS } from "../services/builds.js";
import type { StorageService } from "../storage/types.js";

// Builds (John, 30 Nov): a project or client holds builds, and a build holds
// tasks (its subtasks). A person marks a task as a build; a task with a
// prototype deliverable is one already; migration 0433 marks the existing ones.

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

const companyId = "11111111-1111-4111-8111-111111111111";
const agentId = "33333333-3333-4333-8333-333333333333";
const projectA = "55555555-5555-4555-8555-555555555555";
const projectB = "56555555-5555-4555-8555-555555555555";
const buildIssue = "66666666-6666-4666-8666-666666666666";
const childOpen = "66666666-6666-4666-8666-666666666667";
const childDone = "66666666-6666-4666-8666-666666666668";
const otherIssue = "67666666-6666-4666-8666-666666666666";
const orgA = "77777777-7777-4777-8777-777777777777";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.resolve(__dirname, "../../../packages/db/src/migrations/0433_issue_builds.sql");

describeEmbeddedPostgres("builds", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-builds-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(issueBuilds);
    await db.delete(issueWorkProducts);
    await db.delete(pipelineCaseProjectLinks);
    await db.delete(pipelineCases);
    await db.delete(pipelineStages);
    await db.delete(pipelines);
    await db.execute(sql`update issues set parent_id = null`);
    await db.delete(issues);
    await db.delete(projects);
    await db.delete(organisations);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seed() {
    await db.insert(companies).values({ id: companyId, name: "Greatstone", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({ id: agentId, companyId, name: "Lintel", role: "engineer" });
    await db.insert(organisations).values({ id: orgA, companyId, name: "Northwind Test", status: "client" });
    await db.insert(projects).values([
      { id: projectA, companyId, name: "Northwind", status: "in_progress" },
      { id: projectB, companyId, name: "Website", status: "in_progress" },
    ]);
    await db.insert(issues).values([
      { id: buildIssue, companyId, projectId: projectA, identifier: "GRE-1", title: "Northwind prototype: Survey features", status: "done", priority: "medium", assigneeAgentId: agentId },
      { id: otherIssue, companyId, projectId: projectB, identifier: "GRE-2", title: "Fix the footer", status: "todo", priority: "medium" },
    ]);
    await db.insert(issues).values([
      { id: childOpen, companyId, projectId: projectA, parentId: buildIssue, identifier: "GRE-3", title: "Add piping", status: "todo", priority: "medium" },
      { id: childDone, companyId, projectId: projectA, parentId: buildIssue, identifier: "GRE-4", title: "Add logic", status: "done", priority: "medium" },
    ]);
    const [pipeline] = await db.insert(pipelines).values({ companyId, key: "clients", name: "Clients" }).returning();
    const [stage] = await db.insert(pipelineStages).values({ pipelineId: pipeline!.id, key: "active", name: "Active", kind: "working", position: 0 }).returning();
    const [clientCase] = await db.insert(pipelineCases).values({ companyId, pipelineId: pipeline!.id, stageId: stage!.id, caseKey: "a", title: "Northwind engagement", organisationId: orgA }).returning();
    await db.insert(pipelineCaseProjectLinks).values({ companyId, caseId: clientCase!.id, projectId: projectA });
  }

  function appAs(actor: Express.Request["actor"]) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor;
      next();
    });
    app.use("/api", deliverableRoutes(db, {} as StorageService, { screenshot: async () => null }));
    app.use(errorHandler);
    return app;
  }
  const board = () => appAs({
    type: "board", userId: "user-1", source: "local_implicit", isInstanceAdmin: true, companyIds: [companyId],
    memberships: [{ companyId, membershipRole: "owner", status: "active" }],
  } as Express.Request["actor"]);

  async function list(query: string): Promise<Build[]> {
    const res = await request(board()).get(`/api/companies/${companyId}/builds?${query}`);
    expect(res.status).toBe(200);
    return res.body.builds;
  }

  it("lists a marked task on its project and client, with its subtasks counted and its live link", async () => {
    await seed();
    expect(await list(`projectId=${projectA}`)).toEqual([]);

    await db.insert(issueWorkProducts).values([
      { companyId, issueId: buildIssue, type: "preview_url", provider: "netlify", title: "Preview", url: "https://northwind-preview.example.invalid", status: "active" },
      { companyId, issueId: buildIssue, type: "artifact", provider: "paperclip", title: "notes.pdf", status: "active",
        metadata: { attachmentId: "99999999-0000-4000-8000-000000000001", contentType: "application/pdf" }, createdAt: new Date("2026-11-20T10:00:00Z") },
      { companyId, issueId: buildIssue, type: "artifact", provider: "paperclip", title: "builder-1440.png", status: "active",
        metadata: { attachmentId: "99999999-0000-4000-8000-000000000002", contentType: "image/png" }, createdAt: new Date("2026-11-19T10:00:00Z") },
    ]);
    const marked = await request(board()).put(`/api/companies/${companyId}/builds/${buildIssue}`).send({ build: true });
    expect(marked.body).toEqual({ build: true, changed: true });

    const [build] = await list(`projectId=${projectA}`);
    expect(build).toMatchObject({
      issue: { id: buildIssue, identifier: "GRE-1", status: "done" },
      project: { id: projectA, name: "Northwind" },
      url: "https://northwind-preview.example.invalid",
      urlLabel: "Live link",
      source: "marked",
      owner: { type: "agent", name: "Lintel" },
      tasks: { total: 2, open: 1 },
      workProductCount: 3,
      previewImagePath: "/api/attachments/99999999-0000-4000-8000-000000000002/content",
    });
    expect((await list(`organisationId=${orgA}`)).map((item) => item.issue.id)).toEqual([buildIssue]);
    expect(await list(`projectId=${projectB}`)).toEqual([]);

    const activity = await db.select().from(activityLog);
    expect(activity.map((row) => row.action)).toEqual(["issue.build_marked"]);
  });

  it("counts a task with a prototype deliverable as a build until a person takes it off", async () => {
    await seed();
    await db.insert(issueWorkProducts).values({
      companyId, issueId: otherIssue, type: "deliverable", provider: "paperclip", externalId: "site", title: "Footer prototype",
      url: "https://footer.example.invalid", status: "active", metadata: { kind: "prototype" },
    });
    expect((await list(`projectId=${projectB}`)).map((item) => [item.issue.id, item.source])).toEqual([[otherIssue, "prototype"]]);

    const removed = await request(board()).put(`/api/companies/${companyId}/builds/${otherIssue}`).send({ build: false });
    expect(removed.body).toEqual({ build: false, changed: true });
    expect(await list(`projectId=${projectB}`)).toEqual([]);

    const again = await request(board()).put(`/api/companies/${companyId}/builds/${otherIssue}`).send({ build: false });
    expect(again.body.changed).toBe(false);
  });

  it("takes each build's screenshot itself and retakes it after a redeploy, skipping tasks that are not builds", async () => {
    await seed();
    const [preview] = await db.insert(issueWorkProducts).values([
      { companyId, issueId: buildIssue, type: "preview_url", provider: "netlify", title: "Preview", url: "https://northwind-preview.example.invalid", status: "active", updatedAt: new Date("2026-12-02T11:00:00Z") },
      { companyId, issueId: otherIssue, type: "preview_url", provider: "netlify", title: "Footer fix", url: "https://footer-fix.example.invalid", status: "active" },
    ]).returning();
    await db.update(issues).set({ updatedAt: new Date("2026-12-02T11:00:00Z") });
    await db.insert(issueBuilds).values({ companyId, issueId: buildIssue, state: "build", source: "person" });
    const svc = buildService(db);
    const captured: string[] = [];
    const saved: { workProductId: string; capturedAt: string }[] = [];
    let clock = new Date("2026-12-02T12:00:00Z");
    const deps = () => ({
      now: clock,
      capture: async (url: string) => { captured.push(url); return Buffer.from("jpeg"); },
      save: async (_companyId: string, workProductId: string) => {
        saved.push({ workProductId, capturedAt: clock.toISOString() });
        await db.update(issueWorkProducts)
          .set({ metadata: { screenshot: { attachmentId: "99999999-0000-4000-8000-000000000003", capturedAt: clock.toISOString() } } })
          .where(sql`${issueWorkProducts.id} = ${workProductId}`);
      },
    });

    expect(await svc.refreshDueScreenshots(deps())).toEqual({ captured: 1, failed: 0 });
    expect(captured).toEqual(["https://northwind-preview.example.invalid"]);
    expect(saved.map((row) => row.workProductId)).toEqual([preview!.id]);

    // Fresh: nothing to do on the next tick.
    clock = new Date("2026-12-02T12:01:00Z");
    expect(await svc.refreshDueScreenshots(deps())).toEqual({ captured: 0, failed: 0 });

    // A redeploy to a new address is retaken straight away.
    await db.update(issueWorkProducts).set({ url: "https://northwind-v2.example.invalid", updatedAt: new Date("2026-12-02T12:05:00Z") })
      .where(sql`${issueWorkProducts.id} = ${preview!.id}`);
    clock = new Date("2026-12-02T12:06:00Z");
    expect(await svc.refreshDueScreenshots(deps())).toEqual({ captured: 1, failed: 0 });
    expect(captured.at(-1)).toBe("https://northwind-v2.example.invalid");

    const [build] = await list(`projectId=${projectA}`);
    expect(build!.previewImagePath).toBe("/api/attachments/99999999-0000-4000-8000-000000000003/content");
  });

  it("decides when a build's screenshot is due", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
    const base = { now, capturedAt: hoursAgo(1), linkUpdatedAt: hoursAgo(2), lastWorkAt: hoursAgo(3), lastAttemptAt: null };
    expect(buildScreenshotDue({ ...base, capturedAt: null })).toBe("missing");
    expect(buildScreenshotDue(base)).toBeNull();
    expect(buildScreenshotDue({ ...base, linkUpdatedAt: hoursAgo(0.5) })).toBe("link_changed");
    // New work waits until the screenshot is 6 hours old.
    expect(buildScreenshotDue({ ...base, lastWorkAt: hoursAgo(0.5) })).toBeNull();
    expect(buildScreenshotDue({ ...base, capturedAt: hoursAgo(7), linkUpdatedAt: hoursAgo(8), lastWorkAt: hoursAgo(0.5) })).toBe("new_work");
    expect(buildScreenshotDue({ ...base, capturedAt: hoursAgo(24 * 8), linkUpdatedAt: hoursAgo(24 * 9), lastWorkAt: hoursAgo(24 * 9) })).toBe("stale");
    // A failed capture waits before the next try, unless the link changes.
    const failed = { ...base, capturedAt: null, lastAttemptAt: hoursAgo(1) };
    expect(buildScreenshotDue(failed)).toBeNull();
    expect(buildScreenshotDue({ ...failed, lastAttemptAt: new Date(now.getTime() - BUILD_SCREENSHOT_RETRY_MS - 1) })).toBe("missing");
    expect(buildScreenshotDue({ ...failed, linkUpdatedAt: hoursAgo(0.5) })).toBe("missing");
  });

  it("refuses a task from another company", async () => {
    await seed();
    const res = await request(board()).put(`/api/companies/${companyId}/builds/99999999-9999-4999-8999-999999999999`).send({ build: true });
    expect(res.status).toBe(404);
  });

  it("migration 0433 marks existing prototypes, demos and client portals, and skips the rest", async () => {
    await seed();
    const extra = (id: string, title: string, status = "done") =>
      ({ id, companyId, projectId: projectA, identifier: `GRE-${id.slice(-2)}`, title, status, priority: "medium" });
    await db.insert(issues).values([
      extra("88888888-8888-4888-8888-888888888801", "Northwind CICE demo: report and dashboard"),
      extra("88888888-8888-4888-8888-888888888802", "Demo video: record and edit the film"),
      extra("88888888-8888-4888-8888-888888888803", "Verify deployed layout against demo"),
      extra("88888888-8888-4888-8888-888888888804", "Build: hero prototype", "cancelled"),
      extra("88888888-8888-4888-8888-888888888805", "Deep Dive Project Portal"),
      extra("88888888-8888-4888-8888-888888888806", "Prototype with nothing saved yet"),
    ]);
    const withWork = [buildIssue, "88888888-8888-4888-8888-888888888801", "88888888-8888-4888-8888-888888888802",
      "88888888-8888-4888-8888-888888888803", "88888888-8888-4888-8888-888888888804"];
    await db.insert(issueWorkProducts).values([
      ...withWork.map((issueId) => ({ companyId, issueId, type: "artifact", provider: "paperclip", title: "file.png", status: "active" })),
      { companyId, issueId: "88888888-8888-4888-8888-888888888805", type: "preview_url", provider: "netlify", title: "Portal", url: "https://portal.example.invalid", status: "active" },
    ]);

    const backfill = fs.readFileSync(MIGRATION, "utf8").split("--> statement-breakpoint").at(-1)!;
    await db.execute(sql.raw(backfill));

    const marked = await db.select({ issueId: issueBuilds.issueId, source: issueBuilds.source }).from(issueBuilds);
    expect(marked.map((row) => row.issueId).sort()).toEqual([
      buildIssue,
      "88888888-8888-4888-8888-888888888801",
      "88888888-8888-4888-8888-888888888805",
    ].sort());
    expect(new Set(marked.map((row) => row.source))).toEqual(new Set(["backfill"]));
  });
});
