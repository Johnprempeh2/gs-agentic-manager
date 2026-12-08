import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { activityLog, agents, companies, companyMemberships, createDb, issues, principalPermissionGrants } from "@greatstone/db";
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
    `Skipping embedded Postgres issue list query name route tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// GRE-7555: `assigneeId=` and `assignee=` were ignored, so an agent asking for
// its own todo tasks got the whole company's todo list with no error.
describeEmbeddedPostgres("issue list routes reject unknown query names", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-issue-list-query-names-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    __clearIssueListResponseCacheForTests();
    await db.delete(issues);
    await db.delete(agents);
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
    const [agent] = await db.insert(agents).values({
      companyId,
      name: "Mason",
      role: "worker",
      adapterType: "process",
      adapterConfig: {},
    }).returning();
    const ids = { mine: randomUUID(), unassigned: randomUUID(), done: randomUUID() };
    await db.insert(issues).values([
      { id: ids.mine, companyId, title: "Mine", status: "todo", priority: "medium", assigneeAgentId: agent!.id },
      { id: ids.unassigned, companyId, title: "Someone else's", status: "todo", priority: "medium" },
      { id: ids.done, companyId, title: "Done", status: "done", priority: "medium", assigneeAgentId: agent!.id },
    ]);
    return { companyId, agentId: agent!.id, ids };
  }

  const listIds = (body: Array<{ id: string }>) => body.map((issue) => issue.id).sort();

  for (const name of ["assigneeId", "assignee"]) {
    it(`rejects ${name}= with 400 naming it and the valid names`, async () => {
      const { companyId, agentId } = await seedCompany();
      const res = await request(createApp(companyId))
        .get(`/api/companies/${companyId}/issues`)
        .query({ status: "todo", [name]: agentId });

      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.error).toContain(`"${name}"`);
      expect(res.body.error).toContain("assigneeAgentId");
      expect(res.body.validQueryNames).toContain("assigneeAgentId");
      expect(res.body.validQueryNames).not.toContain(name);
    });
  }

  it("still returns the same rows for a valid assigneeAgentId request", async () => {
    const { companyId, agentId, ids } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({ status: "todo", assigneeAgentId: agentId });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(listIds(res.body)).toEqual([ids.mine]);
  });

  it("still accepts the query names the UI list sends", async () => {
    const { companyId, ids } = await seedCompany();
    const res = await request(createApp(companyId))
      .get(`/api/companies/${companyId}/issues`)
      .query({
        status: "todo",
        view: "compact",
        includeRoutineExecutions: "true",
        excludeParked: "true",
        limit: "50",
        offset: "0",
        sortField: "updated",
        sortDir: "desc",
      });

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(listIds(res.body)).toEqual([ids.mine, ids.unassigned].sort());
  });
});
