import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  issueComments,
  issueFollows,
  issueRecentViews,
  issueRelations,
  issueThreadInteractions,
  issues,
  projects,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { issueFollowRoutes } from "../routes/issue-follows.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres project focus tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("project focus view", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-project-focus-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await db.delete(issueFollows);
    await db.delete(issueRecentViews);
    await db.delete(issueThreadInteractions);
    await db.delete(issueComments);
    await db.delete(issueRelations);
    await db.delete(issues);
    await db.delete(projects);
    await db.delete(agents);
    await db.delete(authUsers);
    await db.delete(companyMemberships);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  function appFor(userId: string, companyIds: string[]) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        type: "board",
        source: "session",
        userId,
        companyIds,
        memberships: companyIds.map((companyId) => ({ companyId, status: "active", membershipRole: "owner" })),
        isInstanceAdmin: false,
      };
      next();
    });
    app.use("/api", issueFollowRoutes(db));
    app.use(errorHandler);
    return app;
  }

  async function setup() {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "GRE", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(companyMemberships).values(
      ["ben", "naa"].map((principalId) => ({
        companyId, principalType: "user", principalId, status: "active", membershipRole: "member",
      })),
    );
    const now = new Date();
    await db.insert(authUsers).values([
      { id: "ben", name: "Ben", email: "ben@example.com", createdAt: now, updatedAt: now },
      { id: "naa", name: "Naa", email: "naa@example.com", createdAt: now, updatedAt: now },
    ]);
    const projectId = randomUUID();
    const otherProjectId = randomUUID();
    await db.insert(projects).values([
      { id: projectId, companyId, name: "Launch" },
      { id: otherProjectId, companyId, name: "Other" },
    ]);
    const agentId = randomUUID();
    await db.insert(agents).values({ id: agentId, companyId, name: "Mica" });
    return { companyId, projectId, otherProjectId, agentId };
  }

  async function task(companyId: string, values: Partial<typeof issues.$inferInsert> = {}) {
    const id = randomUUID();
    await db.insert(issues).values({ id, companyId, title: values.title ?? `Task ${id.slice(0, 4)}`, status: "todo", ...values });
    return id;
  }

  it("lists the viewer's recent chats in the project, newest first, with the next step and last message", async () => {
    const { companyId, projectId, otherProjectId, agentId } = await setup();
    const opened = await task(companyId, { projectId, title: "Write the brief", status: "in_progress", assigneeAgentId: agentId });
    const wrote = await task(companyId, { projectId, title: "Pick the logo", status: "todo", assigneeUserId: "naa" });
    const started = await task(companyId, { projectId, title: "Plan the launch", createdByUserId: "ben", createdAt: new Date("2026-12-01T09:00:00Z") });
    const elsewhere = await task(companyId, { projectId: otherProjectId, title: "Other project work" });
    const naasOnly = await task(companyId, { projectId, title: "Naa's own task" });

    await db.insert(issueRecentViews).values([
      { companyId, userId: "ben", issueId: opened, viewedAt: new Date("2026-12-10T09:00:00Z") },
      { companyId, userId: "ben", issueId: elsewhere, viewedAt: new Date("2026-12-12T09:00:00Z") },
      { companyId, userId: "naa", issueId: naasOnly, viewedAt: new Date("2026-12-12T09:00:00Z") },
    ]);
    await db.insert(issueComments).values([
      { companyId, issueId: wrote, authorUserId: "ben", body: "Can we try a green one?", createdAt: new Date("2026-12-11T09:00:00Z") },
      { companyId, issueId: opened, authorAgentId: agentId, body: "Draft two is up for you", createdAt: new Date("2026-12-09T09:00:00Z") },
    ]);

    const res = await request(appFor("ben", [companyId])).get(`/api/companies/${companyId}/projects/${projectId}/focus`).expect(200);
    expect(res.body.recent.map((item: { issue: { title: string } }) => item.issue.title)).toEqual([
      "Pick the logo",
      "Write the brief",
      "Plan the launch",
    ]);
    const [logo, brief, plan] = res.body.recent;
    expect(logo.nextStep).toEqual({ kind: "person", text: "With Naa", onYou: false });
    expect(logo.lastMessage).toMatchObject({ author: "You", excerpt: "Can we try a green one?" });
    expect(brief.nextStep).toEqual({ kind: "agent_working", text: "Mica is working on it", onYou: false });
    expect(brief.lastMessage).toMatchObject({ author: "Mica", excerpt: "Draft two is up for you" });
    expect(plan.nextStep.kind).toBe("unassigned");
    expect(plan.lastMessage).toBeNull();
  });

  it("shows pins in this project and the open work waiting on the viewer", async () => {
    const { companyId, projectId, otherProjectId, agentId } = await setup();
    const pinned = await task(companyId, { projectId, title: "Website", status: "in_progress", assigneeAgentId: agentId });
    const pinnedElsewhere = await task(companyId, { projectId: otherProjectId, title: "Elsewhere" });
    const mine = await task(companyId, { projectId, title: "Sign the contract", assigneeUserId: "ben" });
    const review = await task(companyId, { projectId, title: "Check the copy", status: "in_review", createdByUserId: "ben", assigneeAgentId: agentId });
    const blocker = await task(companyId, { projectId, title: "Approve the budget", identifier: "GRE-7" });
    const waiting = await task(companyId, { projectId, title: "Book the venue", assigneeUserId: "ben" });
    await db.insert(issueRelations).values({ companyId, issueId: blocker, relatedIssueId: waiting, type: "blocks" });
    await task(companyId, { projectId, title: "Done already", status: "done", assigneeUserId: "ben" });
    await db.insert(issueFollows).values([
      { companyId, userId: "ben", issueId: pinned },
      { companyId, userId: "ben", issueId: pinnedElsewhere },
    ]);

    const res = await request(appFor("ben", [companyId])).get(`/api/companies/${companyId}/projects/${projectId}/focus`).expect(200);
    expect(res.body.pinned.map((item: { issue: { id: string } }) => item.issue.id)).toEqual([pinned]);
    expect(res.body.pinned[0].pinned).toBe(true);
    const needs = Object.fromEntries(
      res.body.needsYou.map((item: { issue: { title: string }; nextStep: unknown }) => [item.issue.title, item.nextStep]),
    );
    expect(Object.keys(needs).sort()).toEqual(["Book the venue", "Check the copy", "Sign the contract"]);
    expect(needs["Sign the contract"]).toEqual({ kind: "your_move", text: "Your move: it is assigned to you", onYou: true });
    expect(needs["Check the copy"]).toEqual({ kind: "review", text: "Ready for you to check", onYou: true });
    expect(needs["Book the venue"]).toEqual({ kind: "blocked", text: "Waiting on GRE-7: Approve the budget", onYou: false });
    expect(mine && review).toBeTruthy();
  });

  it("keeps the view personal and inside the company", async () => {
    const { companyId, projectId } = await setup();
    const id = await task(companyId, { projectId, title: "Ben's work" });
    await db.insert(issueRecentViews).values({ companyId, userId: "ben", issueId: id });

    const naa = await request(appFor("naa", [companyId])).get(`/api/companies/${companyId}/projects/${projectId}/focus`).expect(200);
    expect(naa.body).toEqual({ projectId, recent: [], pinned: [], needsYou: [] });

    await request(appFor("ben", [companyId])).get(`/api/companies/${companyId}/projects/${randomUUID()}/focus`).expect(404);
    await request(appFor("ben", [])).get(`/api/companies/${companyId}/projects/${projectId}/focus`).expect(403);
  });
});
