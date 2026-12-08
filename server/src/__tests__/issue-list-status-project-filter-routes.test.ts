import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { activityLog, companies, companyMemberships, createDb, issues, principalPermissionGrants, projects } from "@greatstone/db";
import { ISSUE_STATUSES } from "@greatstone/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { __clearIssueListResponseCacheForTests, issueRoutes } from "../routes/issues.js";
import { ensureHumanRoleDefaultGrants } from "../services/principal-access-compatibility.js";
import { uniqueIssuePrefix } from "./helpers/issue-prefix.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres issue list filter route tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// GRE-7543: `status=open` used to return [] with no error, so an agent read
// "no open tasks" when the filter was wrong; `projectId=none` was a 422.
describeEmbeddedPostgres("issue list routes status and projectId filters", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-issue-list-filters-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    __clearIssueListResponseCacheForTests();
    await db.delete(issues);
    await db.delete(projects);
    await db.delete(activityLog);
    await db.delete(principalPermissionGrants);
    await db.delete(companyMemberships);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function createApp(companyId: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        type: "board",
        userId: "cloud-user-1",
        companyIds: [companyId],
        memberships: [{ companyId, membershipRole: "owner", status: "active", principalId: "cloud-user-1" }],
        source: "cloud_tenant",
        isInstanceAdmin: false,
      };
      next();
    });
    app.use("/api", issueRoutes(db, {} as any, {}));
    app.use(errorHandler);
    return app;
  }

  async function seedCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "GS Agentic Manager",
      issuePrefix: uniqueIssuePrefix("P"),
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: "cloud-user-1",
      status: "active",
      membershipRole: "owner",
      updatedAt: new Date(),
    });
    await ensureHumanRoleDefaultGrants(db, {
      companyId,
      principalId: "cloud-user-1",
      membershipRole: "owner",
      grantedByUserId: null,
    });
    const [project] = await db.insert(projects).values({ companyId, name: "Platform" }).returning();
    const ids = { todo: randomUUID(), blocked: randomUUID(), done: randomUUID(), inProject: randomUUID() };
    await db.insert(issues).values([
      { id: ids.todo, companyId, title: "Todo", status: "todo", priority: "medium" },
      { id: ids.blocked, companyId, title: "Blocked", status: "blocked", priority: "medium" },
      { id: ids.done, companyId, title: "Done", status: "done", priority: "medium" },
      { id: ids.inProject, companyId, title: "In project", status: "todo", priority: "medium", projectId: project!.id },
    ]);
    return { companyId, projectId: project!.id, ids };
  }

  const listIds = (body: Array<{ id: string }>) => body.map((issue) => issue.id).sort();

  it("rejects an unknown status with 422 naming it and the valid statuses", async () => {
    const { companyId } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({ status: "todo,open" });

    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error).toContain('"open"');
    for (const status of ISSUE_STATUSES) expect(res.body.error).toContain(status);
    expect(res.body.details).toEqual({ validStatuses: [...ISSUE_STATUSES] });
  });

  it("rejects an unknown status on the blocked count route too", async () => {
    const { companyId } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues/count`)
      .query({ attention: "blocked", status: "open" });

    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error).toContain('"open"');
  });

  it("still filters by a valid status list", async () => {
    const { companyId, ids } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({ status: "todo,blocked" });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(listIds(res.body)).toEqual([ids.todo, ids.blocked, ids.inProject].sort());
  });

  it("returns only tasks with no project for projectId=none", async () => {
    const { companyId, ids } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({ projectId: "none" });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(listIds(res.body)).toEqual([ids.todo, ids.blocked, ids.done].sort());
  });

  it("still filters by a project UUID", async () => {
    const { companyId, projectId, ids } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({ projectId });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(listIds(res.body)).toEqual([ids.inProject]);
  });

  it("still rejects any other projectId string", async () => {
    const { companyId } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({ projectId: "nothing" });

    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(res.body.error).toBe("projectId must be a UUID");
  });
});
