import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, companies, companyMemberships, createDb, goals, issues, projectGoals, projects } from "@greatstone/db";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { authorizationService, type AuthorizationActor } from "../services/authorization.js";
import { issueService } from "../services/issues.js";
import { memberTeamService } from "../services/member-teams.js";
import { filterActivityForProjectViewer, hiddenGoalIdsFor, projectAccessService } from "../services/project-access.js";
import { dashboardService } from "../services/dashboard.js";
import { projectAccessRequestHelper } from "../middleware/project-access.js";
import { getAccessibleResource, projectViewerUserId } from "../routes/authz.js";
import { errorHandler } from "../middleware/index.js";

// Restricted projects (John, 2 Jan 2027): leadership controls who sees what.
// Owners and admins see every project; anyone else sees a restricted project
// only when they, or a team they are in, are on its list. Agents acting for a
// person see what that person sees.

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;

beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("gsam-project-access-db-");
  db = createDb(database.connectionString);
}, 90_000);

afterAll(async () => {
  await database?.cleanup();
});

async function fixture() {
  const companyId = randomUUID();
  const owner = `owner-${companyId}`;
  const admin = `admin-${companyId}`;
  const ben = `ben-${companyId}`;
  const cara = `cara-${companyId}`;
  const dan = `dan-${companyId}`;
  await db.insert(companies).values({ id: companyId, name: "Access test", issuePrefix: `A${companyId.slice(0, 7)}` });
  await db.insert(companyMemberships).values([
    { companyId, principalType: "user", principalId: owner, membershipRole: "owner", status: "active" },
    { companyId, principalType: "user", principalId: admin, membershipRole: "admin", status: "active" },
    { companyId, principalType: "user", principalId: ben, membershipRole: "operator", status: "active" },
    { companyId, principalType: "user", principalId: cara, membershipRole: "operator", status: "active" },
    { companyId, principalType: "user", principalId: dan, membershipRole: "viewer", status: "active" },
  ]);
  const openProjectId = randomUUID();
  const secretProjectId = randomUUID();
  await db.insert(projects).values([
    { id: openProjectId, companyId, name: "Open work" },
    { id: secretProjectId, companyId, name: "Secret acquisition" },
  ]);
  const openIssueId = randomUUID();
  const secretIssueId = randomUUID();
  await db.insert(issues).values([
    { id: openIssueId, companyId, projectId: openProjectId, title: "Open task" },
    { id: secretIssueId, companyId, projectId: secretProjectId, title: "Secret task" },
  ]);
  const agentId = randomUUID();
  await db.insert(agents).values({ id: agentId, companyId, name: "Everest", role: "ceo", adapterType: "process", adapterConfig: {} });
  return { companyId, owner, admin, ben, cara, dan, openProjectId, secretProjectId, openIssueId, secretIssueId, agentId };
}

function board(companyId: string, userId: string, role: string): AuthorizationActor {
  return {
    type: "board",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole: role, status: "active" }],
    source: "session",
  };
}

async function canRead(actor: AuthorizationActor, companyId: string, projectId: string, issueId: string) {
  const authz = authorizationService(db);
  const project = await authz.decide({ actor, action: "project:read", resource: { type: "project", companyId, projectId } });
  const issue = await authz.decide({ actor, action: "issue:read", resource: { type: "issue", companyId, issueId, projectId } });
  return { project: project.allowed, issue: issue.allowed, reason: project.reason };
}

describe("restricted projects", () => {
  it("is open to everyone until leadership restricts it", async () => {
    const f = await fixture();
    expect((await canRead(board(f.companyId, f.ben, "operator"), f.companyId, f.secretProjectId, f.secretIssueId)).project).toBe(true);
    const access = await projectAccessService(db).get(f.companyId, f.secretProjectId, true);
    expect(access).toMatchObject({ mode: "everyone", entries: [] });
  });

  it("hides a restricted project and its tasks from people not on the list, never from owners and admins", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);

    const ben = await canRead(board(f.companyId, f.ben, "operator"), f.companyId, f.secretProjectId, f.secretIssueId);
    expect(ben).toMatchObject({ project: false, issue: false, reason: "deny_project_restricted" });
    expect((await canRead(board(f.companyId, f.dan, "viewer"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(false);
    expect((await canRead(board(f.companyId, f.cara, "operator"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
    expect((await canRead(board(f.companyId, f.owner, "owner"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
    expect((await canRead(board(f.companyId, f.admin, "admin"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
    // Other projects are untouched.
    expect((await canRead(board(f.companyId, f.ben, "operator"), f.companyId, f.openProjectId, f.openIssueId)).issue).toBe(true);
  });

  it("lets a whole team in, and drops someone who leaves the team", async () => {
    const f = await fixture();
    const teams = memberTeamService(db);
    const deal = await teams.create(f.companyId, { name: "Deal team", memberUserIds: [f.ben] }, f.owner);
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [], teamIds: [deal.id] }, f.owner);
    expect((await canRead(board(f.companyId, f.ben, "operator"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);

    await teams.update(f.companyId, deal.id, { memberUserIds: [f.cara] });
    expect((await canRead(board(f.companyId, f.ben, "operator"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(false);
    expect((await canRead(board(f.companyId, f.cara, "operator"), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
  });

  it("limits an agent acting for a person to what that person sees", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const forBen: AuthorizationActor = {
      type: "agent", agentId: f.agentId, companyId: f.companyId, source: "agent_jwt",
      onBehalfOfUserId: f.ben, onBehalfOfMemberships: [{ companyId: f.companyId, membershipRole: "operator", status: "active" }],
    };
    const forCara: AuthorizationActor = { ...forBen, onBehalfOfUserId: f.cara };
    expect((await canRead(forBen, f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(false);
    expect((await canRead(forCara, f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
  });

  it("drops restricted tasks from task lists and search for people not on the list", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const svc = issueService(db);
    const titles = async (viewer: string | null, q?: string) =>
      (await svc.list(f.companyId, { projectViewerUserId: viewer, q })).map((issue) => issue.title).sort();
    expect(await titles(f.ben)).toEqual(["Open task"]);
    expect(await titles(f.ben, "secret")).toEqual([]);
    expect(await titles(f.cara)).toEqual(["Open task", "Secret task"]);
    expect(await titles(null)).toEqual(["Open task", "Secret task"]);
  });

  it("drops activity about a restricted project or its tasks", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const rows = [
      { entityType: "project", entityId: f.secretProjectId },
      { entityType: "issue", entityId: f.secretIssueId },
      { entityType: "issue", entityId: f.openIssueId },
      { entityType: "agent", entityId: f.agentId },
    ];
    expect(await filterActivityForProjectViewer(db, f.companyId, f.ben, rows)).toEqual([rows[2], rows[3]]);
    expect(await filterActivityForProjectViewer(db, f.companyId, f.cara, rows)).toEqual(rows);
    expect(await filterActivityForProjectViewer(db, f.companyId, null, rows)).toEqual(rows);
  });

  it("hides goals that only belong to restricted projects, and leaves out their tasks from dashboard totals", async () => {
    const f = await fixture();
    const secretGoal = randomUUID();
    const sharedGoal = randomUUID();
    const companyGoal = randomUUID();
    await db.insert(goals).values([
      { id: secretGoal, companyId: f.companyId, title: "Close the acquisition" },
      { id: sharedGoal, companyId: f.companyId, title: "Grow revenue" },
      { id: companyGoal, companyId: f.companyId, title: "Be great" },
    ]);
    await db.insert(projectGoals).values([
      { companyId: f.companyId, projectId: f.secretProjectId, goalId: secretGoal },
      { companyId: f.companyId, projectId: f.secretProjectId, goalId: sharedGoal },
      { companyId: f.companyId, projectId: f.openProjectId, goalId: sharedGoal },
    ]);
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    expect([...await hiddenGoalIdsFor(db, f.companyId, f.ben)]).toEqual([secretGoal]);
    expect((await hiddenGoalIdsFor(db, f.companyId, f.cara)).size).toBe(0);
    expect((await hiddenGoalIdsFor(db, f.companyId, null)).size).toBe(0);

    const open = (summary: { tasks: Record<string, number> }) => summary.tasks.open;
    expect(open(await dashboardService(db).summary(f.companyId, { projectViewerUserId: f.ben }))).toBe(1);
    expect(open(await dashboardService(db).summary(f.companyId, { projectViewerUserId: null }))).toBe(2);
  });

  it("refuses unknown people and teams on the list", async () => {
    const f = await fixture();
    await expect(projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: ["stranger"], teamIds: [] }, f.owner))
      .rejects.toMatchObject({ status: 422 });
    await expect(projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [], teamIds: [randomUUID()] }, f.owner))
      .rejects.toMatchObject({ status: 422 });
  });

  it("answers a restricted task like a missing one through shared route lookups", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const app = express();
    app.use((req, _res, next) => {
      const who = req.header("x-user")!;
      const role = req.header("x-role")!;
      req.actor = { type: "board", userId: who, companyIds: [f.companyId], memberships: [{ companyId: f.companyId, membershipRole: role, status: "active" }], source: "session" };
      next();
    });
    app.use(projectAccessRequestHelper(db));
    app.get("/issues/:id", async (req, res) => {
      const [row] = await db.select().from(issues).where((await import("drizzle-orm")).eq(issues.id, req.params.id));
      const issue = await getAccessibleResource(req, res, row, "Issue not found");
      if (!issue) return;
      res.json({ title: issue.title, viewer: projectViewerUserId(req, f.companyId) });
    });
    app.use(errorHandler);

    await request(app).get(`/issues/${f.secretIssueId}`).set("x-user", f.ben).set("x-role", "operator").expect(404);
    await request(app).get(`/issues/${f.secretIssueId}`).set("x-user", f.cara).set("x-role", "operator").expect(200);
    const admin = await request(app).get(`/issues/${f.secretIssueId}`).set("x-user", f.admin).set("x-role", "admin").expect(200);
    expect(admin.body.viewer).toBeNull();
  });
});
