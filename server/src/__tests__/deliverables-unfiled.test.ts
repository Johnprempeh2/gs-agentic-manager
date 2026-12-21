import { Readable } from "node:stream";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  companies,
  createDb,
  issues,
  issueWorkProducts,
  projects,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { deliverableRoutes } from "../routes/deliverables.js";
import type { StorageService } from "../storage/types.js";

// The phone's "Not in a project" chip and per-project chip counts:
// projectId=none, facets.projects[].count and facets.unfiledCount.

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

const companyId = "11111111-1111-4111-8111-111111111111";
const otherCompanyId = "22222222-2222-4222-8222-222222222222";
const portalProjectId = "55555555-5555-4555-8555-555555555555";
const websiteProjectId = "77777777-7777-4777-8777-777777777777";
const otherProjectId = "88888888-8888-4888-8888-888888888888";
const portalIssueId = "66666666-6666-4666-8666-666666666661";
const websiteIssueId = "66666666-6666-4666-8666-666666666662";
const looseIssueId = "66666666-6666-4666-8666-666666666663";
const otherFiledIssueId = "66666666-6666-4666-8666-666666666664";
const otherLooseIssueId = "66666666-6666-4666-8666-666666666665";

const storage = {
  provider: "local_disk",
  putFile: vi.fn(),
  getObject: vi.fn(async () => ({ stream: Readable.from(Buffer.from("")), contentType: "text/html", contentLength: 0 })),
  headObject: vi.fn(),
  deleteObject: vi.fn(),
} as unknown as StorageService;

type Facets = { projects: Array<{ id: string; name: string; count: number }>; unfiledCount: number };

describeEmbeddedPostgres("deliverables not in a project, and per-project counts", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-deliverables-unfiled-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(issueWorkProducts);
    await db.delete(issues);
    await db.delete(projects);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function boardFor(id: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = {
        type: "board",
        userId: "user-1",
        source: "session",
        isInstanceAdmin: false,
        companyIds: [id],
        memberships: [{ companyId: id, membershipRole: "owner", status: "active" }],
      } as Express.Request["actor"];
      next();
    });
    app.use("/api", deliverableRoutes(db, storage, { screenshot: vi.fn(async () => null) }));
    app.use(errorHandler);
    return app;
  }

  async function release(company: string, issueId: string, title: string, kind: string) {
    const slug = title.toLowerCase().replace(/\W+/g, "-");
    const res = await request(boardFor(company)).post(`/api/issues/${issueId}/deliverables`).send({
      url: `https://example.com/${slug}`, title, kind, confidentiality: "internal",
    });
    expect(res.status).toBe(201);
    return res.body as { id: string };
  }

  async function seed() {
    await db.insert(companies).values([
      { id: companyId, name: "Greatstone", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false },
      { id: otherCompanyId, name: "Other Co", issuePrefix: "OTH", requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(projects).values([
      { id: portalProjectId, companyId, name: "Discovery portal", status: "in_progress" },
      { id: websiteProjectId, companyId, name: "Company website", status: "in_progress" },
      { id: otherProjectId, companyId: otherCompanyId, name: "Other project", status: "in_progress" },
    ]);
    const task = (id: string, company: string, projectId: string | null, identifier: string) =>
      ({ id, companyId: company, projectId, identifier, title: identifier, status: "in_progress", priority: "medium" });
    await db.insert(issues).values([
      task(portalIssueId, companyId, portalProjectId, "GRE-1"),
      task(websiteIssueId, companyId, websiteProjectId, "GRE-2"),
      task(looseIssueId, companyId, null, "GRE-3"),
      task(otherFiledIssueId, otherCompanyId, otherProjectId, "OTH-1"),
      task(otherLooseIssueId, otherCompanyId, null, "OTH-2"),
    ]);
    await release(companyId, portalIssueId, "Portal mockup", "mockup");
    await release(companyId, portalIssueId, "Portal report", "report");
    await release(companyId, websiteIssueId, "Website mockup", "mockup");
    const looseMockup = await release(companyId, looseIssueId, "Loose mockup", "mockup");
    const looseReport = await release(companyId, looseIssueId, "Loose report", "report");
    // Another company's deliverables, filed and unfiled, must never count here.
    await release(otherCompanyId, otherFiledIssueId, "Other mockup", "mockup");
    await release(otherCompanyId, otherLooseIssueId, "Other loose mockup", "mockup");
    await release(otherCompanyId, otherLooseIssueId, "Other loose report", "report");
    return { looseMockup, looseReport };
  }

  const list = async (company: string, query: string) =>
    request(boardFor(company)).get(`/api/companies/${company}/deliverables${query}`);

  it("projectId=none lists only deliverables in no project", async () => {
    const { looseMockup, looseReport } = await seed();
    const res = await list(companyId, "?projectId=none");
    expect(res.status).toBe(200);
    expect(res.body.deliverables.map((item: { id: string }) => item.id).sort()).toEqual([looseMockup.id, looseReport.id].sort());
    expect(res.body.deliverables.every((item: { project: unknown }) => item.project === null)).toBe(true);
    expect(res.body.total).toBe(2);
  });

  it("counts per project and unfiled, under the other filters but not the project one", async () => {
    await seed();
    const all = (await list(companyId, "")).body.facets as Facets;
    expect(all.projects).toEqual([
      { id: websiteProjectId, name: "Company website", count: 1 },
      { id: portalProjectId, name: "Discovery portal", count: 2 },
    ]);
    expect(all.unfiledCount).toBe(2);

    // Kind narrows the counts; the project filter itself does not.
    const mockups = await list(companyId, `?kind=mockup&projectId=${portalProjectId}`);
    expect(mockups.body.total).toBe(1);
    const facets = mockups.body.facets as Facets;
    expect(facets.projects).toEqual([
      { id: websiteProjectId, name: "Company website", count: 1 },
      { id: portalProjectId, name: "Discovery portal", count: 1 },
    ]);
    expect(facets.unfiledCount).toBe(1);

    // A search narrows them too.
    const reports = (await list(companyId, "?q=report&projectId=none")).body.facets as Facets;
    expect(reports.projects.find((project) => project.id === portalProjectId)?.count).toBe(1);
    expect(reports.projects.find((project) => project.id === websiteProjectId)?.count).toBe(0);
    expect(reports.unfiledCount).toBe(1);
  });

  it("keeps lists and counts inside the company", async () => {
    await seed();
    const other = await list(otherCompanyId, "?projectId=none");
    expect(other.body.deliverables.map((item: { title: string }) => item.title).sort()).toEqual(["Other loose mockup", "Other loose report"]);
    expect(other.body.facets.projects).toEqual([{ id: otherProjectId, name: "Other project", count: 1 }]);
    expect(other.body.facets.unfiledCount).toBe(2);

    // A project from another company matches nothing here.
    const foreign = await list(companyId, `?projectId=${otherProjectId}`);
    expect(foreign.status).toBe(200);
    expect(foreign.body.deliverables).toEqual([]);

    // And a member of one company cannot read the other's list.
    const refused = await request(boardFor(companyId)).get(`/api/companies/${otherCompanyId}/deliverables?projectId=none`);
    expect(refused.status).toBe(403);
  });

  it("still refuses a projectId that is neither a guid nor none", async () => {
    await seed();
    for (const bad of ["nope", "None", "null", "123"]) {
      const res = await list(companyId, `?projectId=${bad}`);
      expect(res.status).toBe(400);
    }
  });
});
