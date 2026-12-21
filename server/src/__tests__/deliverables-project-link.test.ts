import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { activityLog, companies, createDb, issues, projects } from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { deliverableRoutes } from "../routes/deliverables.js";
import { issueRoutes } from "../routes/issues.js";
import { deliverableService } from "../services/deliverables.js";
import type { StorageService } from "../storage/types.js";

// Deliverables follow their project (John, 20 Dec): a task with no project
// takes its nearest ancestor's when a deliverable is registered, and a woken
// agent sees the project's newest deliverables in its heartbeat context.

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe.sequential : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres deliverable project tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const storage: StorageService = {
  provider: "local_disk",
  putFile: vi.fn(),
  getObject: vi.fn(),
  headObject: vi.fn(async () => ({ exists: false })),
  deleteObject: vi.fn(),
} as unknown as StorageService;

describeEmbeddedPostgres("deliverables follow their project", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-deliverables-project-");
    db = createDb(tempDb.connectionString);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function boardActor(companyId: string) {
    return {
      type: "board",
      userId: "user-1",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole: "owner", status: "active" }],
    };
  }

  function deliverablesApp(companyId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = boardActor(companyId) as typeof req.actor;
      next();
    });
    app.use("/api", deliverableRoutes(db, storage, { screenshot: async () => null }));
    app.use(errorHandler);
    return app;
  }

  function issuesApp(companyId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = boardActor(companyId) as typeof req.actor;
      next();
    });
    app.use("/api", issueRoutes(db, storage));
    app.use(errorHandler);
    return app;
  }

  async function seedCompany(prefix: string) {
    const companyId = randomUUID();
    const projectId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: `${prefix} Co`, issuePrefix: prefix, requireBoardApprovalForNewAgents: false });
    await db.insert(projects).values({ id: projectId, companyId, name: `${prefix} Website`, status: "in_progress" });
    return { companyId, projectId };
  }

  async function addIssue(companyId: string, identifier: string, fields: { projectId?: string | null; parentId?: string | null } = {}) {
    const id = randomUUID();
    await db.insert(issues).values({
      id,
      companyId,
      identifier,
      title: identifier,
      status: "in_progress",
      priority: "medium",
      projectId: fields.projectId ?? null,
      parentId: fields.parentId ?? null,
    });
    return id;
  }

  async function registerLink(companyId: string, issueId: string, title: string) {
    return request(deliverablesApp(companyId))
      .post(`/api/issues/${issueId}/deliverables`)
      .send({ url: `https://example.com/${encodeURIComponent(title)}`, title, kind: "report" });
  }

  it("files the task under its nearest ancestor's project and logs the change", async () => {
    const { companyId, projectId } = await seedCompany("GRA");
    const root = await addIssue(companyId, "GRA-1", { projectId });
    const middle = await addIssue(companyId, "GRA-2", { parentId: root });
    const leaf = await addIssue(companyId, "GRA-3", { parentId: middle });

    const res = await registerLink(companyId, leaf, "Home page");
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.project).toMatchObject({ id: projectId, name: "GRA Website" });

    const [row] = await db.select({ projectId: issues.projectId }).from(issues).where(eq(issues.id, leaf));
    expect(row?.projectId).toBe(projectId);
    // Only the task the deliverable is on moves; the middle task is left alone.
    const [mid] = await db.select({ projectId: issues.projectId }).from(issues).where(eq(issues.id, middle));
    expect(mid?.projectId).toBeNull();

    const updates = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.entityId, leaf), eq(activityLog.action, "issue.updated")));
    expect(updates).toHaveLength(1);
    expect(updates[0]?.details).toMatchObject({
      projectId,
      identifier: "GRA-3",
      source: "deliverable_project_inherited",
      changes: { projectId: { from: null, to: projectId } },
    });
  });

  it("leaves the task out of a project when no ancestor has one", async () => {
    const { companyId } = await seedCompany("GRB");
    const root = await addIssue(companyId, "GRB-1");
    const leaf = await addIssue(companyId, "GRB-2", { parentId: root });

    const res = await registerLink(companyId, leaf, "Loose brief");
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.project).toBeNull();
    const [row] = await db.select({ projectId: issues.projectId }).from(issues).where(eq(issues.id, leaf));
    expect(row?.projectId).toBeNull();
    const updates = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityId, leaf), eq(activityLog.action, "issue.updated")));
    expect(updates).toHaveLength(0);
  });

  it("stops at a parent cycle instead of looping", async () => {
    const { companyId } = await seedCompany("GRC");
    const a = await addIssue(companyId, "GRC-1");
    const b = await addIssue(companyId, "GRC-2", { parentId: a });
    await db.update(issues).set({ parentId: b }).where(eq(issues.id, a));
    const leaf = await addIssue(companyId, "GRC-3", { parentId: a });

    expect(await deliverableService(db).ancestorProjectId(companyId, a)).toBeNull();
    const res = await registerLink(companyId, leaf, "Cycle safe");
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.project).toBeNull();
  });

  it("never takes a project from another company's issue", async () => {
    const { companyId } = await seedCompany("GRD");
    const other = await seedCompany("OTD");
    const foreignParent = await addIssue(other.companyId, "OTD-1", { projectId: other.projectId });
    expect(await deliverableService(db).ancestorProjectId(companyId, foreignParent)).toBeNull();
  });

  it("lists the project's newest deliverables in the heartbeat context, only from the same company", async () => {
    const { companyId, projectId } = await seedCompany("GRE");
    const other = await seedCompany("OTE");
    const pageTask = await addIssue(companyId, "GRE-1", { projectId });
    const moduleTask = await addIssue(companyId, "GRE-2", { projectId });
    const loose = await addIssue(companyId, "GRE-3");
    // Another company's task pointing at this project's id must still not show.
    const foreign = await addIssue(other.companyId, "OTE-1", { projectId });

    expect((await registerLink(companyId, pageTask, "Home page")).status).toBe(201);
    expect((await registerLink(companyId, moduleTask, "Website module")).status).toBe(201);
    expect((await registerLink(other.companyId, foreign, "Foreign page")).status).toBe(201);

    const res = await request(issuesApp(companyId)).get(`/api/issues/${pageTask}/heartbeat-context`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const items = res.body.projectDeliverables as Array<Record<string, unknown>>;
    expect(items.map((item) => item.title).sort()).toEqual(["Home page", "Website module"]);
    const module = items.find((item) => item.title === "Website module");
    expect(module).toMatchObject({
      key: "website-module",
      kind: "report",
      version: 1,
      issueIdentifier: "GRE-2",
      contentPath: "https://example.com/Website%20module",
      detailPath: `/api/companies/${companyId}/deliverables/${module?.id}`,
    });
    expect(module).toHaveProperty("stage");

    const none = await request(issuesApp(companyId)).get(`/api/issues/${loose}/heartbeat-context`);
    expect(none.status, JSON.stringify(none.body)).toBe(200);
    expect(none.body.projectDeliverables).toEqual([]);
  });
});
