import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { agents, companies, companyMemberships, createDb, executionWorkspaces, goals, heartbeatRuns, issueParticipants, issues, projectGoals, projects } from "@greatstone/db";
import { executionWorkspaceService } from "../services/execution-workspaces.js";
import { createLiveEventProjectFilter, liveEventViewer } from "../realtime/live-event-project-filter.js";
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
    // The agent is listed, so only the person it acts for decides (no run means the agent rule applies too).
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [], agentIds: [f.agentId] }, f.owner);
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
      (await svc.list(f.companyId, { projectViewer: viewer, q })).map((issue) => issue.title).sort();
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
    expect(open(await dashboardService(db).summary(f.companyId, { projectViewer: f.ben }))).toBe(1);
    expect(open(await dashboardService(db).summary(f.companyId, { projectViewer: null }))).toBe(2);
  });

  describe("agents acting for leadership", () => {
    // Agent runs usually act for the company's default person (an owner), so
    // where the run happens decides what it may see.
    async function agentSetup() {
      const f = await fixture();
      await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
      const runIn = async (issueId: string | null) => {
        const runId = randomUUID();
        await db.insert(heartbeatRuns).values({ id: runId, companyId: f.companyId, agentId: f.agentId, contextSnapshot: issueId ? { issueId } : {} });
        return runId;
      };
      const actor = (runId: string): AuthorizationActor => ({
        type: "agent", agentId: f.agentId, companyId: f.companyId, runId, source: "agent_jwt",
        onBehalfOfUserId: f.owner, onBehalfOfMemberships: [{ companyId: f.companyId, membershipRole: "owner", status: "active" }],
      });
      return { f, runIn, actor };
    }

    it("keeps a routine run out of a restricted project it does not work on", async () => {
      const { f, runIn, actor } = await agentSetup();
      const routine = await runIn(null);
      expect((await canRead(actor(routine), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(false);
      expect((await canRead(actor(routine), f.companyId, f.openProjectId, f.openIssueId)).issue).toBe(true);
    });

    it("lets an agent in when it leads the project, has a task there, or leadership lists it", async () => {
      const { f, runIn, actor } = await agentSetup();
      const routine = await runIn(null);
      await db.update(issues).set({ assigneeAgentId: f.agentId }).where((await import("drizzle-orm")).eq(issues.id, f.secretIssueId));
      expect((await canRead(actor(routine), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
      await db.update(issues).set({ assigneeAgentId: null }).where((await import("drizzle-orm")).eq(issues.id, f.secretIssueId));
      await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [], agentIds: [f.agentId] }, f.owner);
      expect((await canRead(actor(routine), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
      const access = await projectAccessService(db).get(f.companyId, f.secretProjectId, true);
      expect(access.entries.map((entry) => [entry.principalType, entry.name])).toEqual([["user", null], ["agent", "Everest"]]);
    });

    it("in a group chat sees only what every person there can see", async () => {
      const { f, runIn, actor } = await agentSetup();
      await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [], agentIds: [f.agentId] }, f.owner);
      const groupId = randomUUID();
      await db.insert(issues).values({ id: groupId, companyId: f.companyId, title: "Team chat", originKind: "team_chat" });
      await db.insert(issueParticipants).values([
        { companyId: f.companyId, issueId: groupId, principalType: "user", principalId: f.owner },
        { companyId: f.companyId, issueId: groupId, principalType: "user", principalId: f.ben },
        { companyId: f.companyId, issueId: groupId, principalType: "agent", principalId: f.agentId },
      ]);
      const inGroup = await runIn(groupId);
      expect((await canRead(actor(inGroup), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(false);
      // Once everyone in the chat may see it, so may the agent.
      await db.delete(issueParticipants).where((await import("drizzle-orm")).eq(issueParticipants.principalId, f.ben));
      await db.insert(issueParticipants).values({ companyId: f.companyId, issueId: groupId, principalType: "user", principalId: f.cara });
      expect((await canRead(actor(inGroup), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
    });

    it("in a person's own chat sees what that person sees", async () => {
      const { f, runIn, actor } = await agentSetup();
      const bensChat = randomUUID();
      const ownersChat = randomUUID();
      await db.insert(issues).values([
        { id: bensChat, companyId: f.companyId, title: "Ben and Everest", conversationAgentId: f.agentId, conversationUserId: f.ben, assigneeAgentId: f.agentId, conversationState: "active" },
        { id: ownersChat, companyId: f.companyId, title: "Owner and Everest", conversationAgentId: f.agentId, conversationUserId: f.owner, assigneeAgentId: f.agentId, conversationState: "active" },
      ]);
      expect((await canRead(actor(await runIn(bensChat)), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(false);
      expect((await canRead(actor(await runIn(ownersChat)), f.companyId, f.secretProjectId, f.secretIssueId)).issue).toBe(true);
    });

    it("filters lists for a routine run through the request helper", async () => {
      const { f, runIn } = await agentSetup();
      const routine = await runIn(null);
      const req = { actor: { type: "agent", agentId: f.agentId, companyId: f.companyId, runId: routine, source: "agent_jwt",
        onBehalfOfUserId: f.owner, onBehalfOfMemberships: [{ companyId: f.companyId, membershipRole: "owner", status: "active" }] } } as unknown as express.Request;
      projectAccessRequestHelper(db)(req, {} as express.Response, () => undefined);
      const viewer = await req.projectViewer!(f.companyId);
      expect(viewer).toEqual({ userIds: [], agentId: f.agentId });
      const titles = (await issueService(db).list(f.companyId, { projectViewer: viewer })).map((issue) => issue.title).sort();
      expect(titles).toEqual(["Open task"]);
    });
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

  it("drops restricted tasks from the blocked task list and its count", async () => {
    const f = await fixture();
    await db.insert(issues).values([
      { companyId: f.companyId, projectId: f.openProjectId, title: "Open blocked", status: "blocked" },
      { companyId: f.companyId, projectId: f.secretProjectId, title: "Secret blocked", status: "blocked" },
    ]);
    const svc = issueService(db);
    const blocked = async (viewer: string | null) =>
      (await svc.list(f.companyId, { attention: "blocked", projectViewer: viewer })).map((issue) => issue.title);
    const count = (viewer: string | null) => svc.count(f.companyId, { attention: "blocked", projectViewer: viewer });
    expect(await blocked(f.ben)).toContain("Secret blocked");
    const before = await count(f.ben);

    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    expect(await blocked(f.ben)).not.toContain("Secret blocked");
    expect(await blocked(f.ben)).toContain("Open blocked");
    expect(await count(f.ben)).toBe(before - 1);
    expect(await blocked(f.cara)).toContain("Secret blocked");
    expect(await count(null)).toBe(before);
  });

  it("drops work folders of a restricted project from workspace lists", async () => {
    const f = await fixture();
    await db.insert(executionWorkspaces).values([
      { companyId: f.companyId, projectId: f.openProjectId, mode: "isolated_workspace", strategyType: "git_worktree", name: "open-folder" },
      { companyId: f.companyId, projectId: f.secretProjectId, mode: "isolated_workspace", strategyType: "git_worktree", name: "secret-folder" },
    ]);
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const svc = executionWorkspaceService(db);
    const names = async (viewer: string | null) =>
      (await svc.listSummaries(f.companyId, { projectViewer: viewer })).map((row) => row.name).sort();
    expect(await names(f.ben)).toEqual(["open-folder"]);
    expect(await names(f.cara)).toEqual(["open-folder", "secret-folder"]);
    expect(await names(null)).toEqual(["open-folder", "secret-folder"]);
    const overview = await svc.listOverview(f.companyId, { limit: 50, offset: 0 } as never, f.ben);
    expect(overview.items).toHaveLength(1);
    expect(JSON.stringify(overview.items)).not.toContain("secret-folder");
    expect(overview.total).toBe(1);
  });

  it("keeps live events about a restricted project off the sockets of people not on it", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const viewer = (userId: string) => liveEventViewer(db, { companyId: f.companyId, actorType: "board", actorId: userId });
    expect(await viewer(f.owner)).toBeNull();
    expect(await viewer(f.admin)).toBeNull();
    expect(await viewer("board")).toBeNull();
    expect(await liveEventViewer(db, { companyId: f.companyId, actorType: "agent", actorId: f.agentId })).toEqual({ userIds: [], agentId: f.agentId });
    expect(await viewer(f.ben)).toBe(f.ben);

    const event = (payload: Record<string, unknown>) =>
      ({ id: 1, companyId: f.companyId, type: "activity.logged", createdAt: new Date().toISOString(), payload }) as never;
    const benSees = createLiveEventProjectFilter(db, f.companyId, f.ben);
    const caraSees = createLiveEventProjectFilter(db, f.companyId, f.cara);
    const comment = event({ entityType: "issue", entityId: f.secretIssueId, details: { issueTitle: "Secret task", bodySnippet: "price" } });
    expect(await benSees(comment)).toBe(false);
    expect(await caraSees(comment)).toBe(true);
    expect(await benSees(event({ entityType: "project", entityId: f.secretProjectId }))).toBe(false);
    expect(await benSees(event({ issueId: f.secretIssueId }))).toBe(false);
    expect(await benSees(event({ details: { projectId: f.secretProjectId } }))).toBe(false);
    expect(await benSees(event({ entityType: "issue", entityId: f.openIssueId }))).toBe(true);
    expect(await benSees(event({ agentId: f.agentId }))).toBe(true);
    const agentSees = createLiveEventProjectFilter(db, f.companyId, { userIds: [], agentId: f.agentId });
    expect(await agentSees(comment)).toBe(false);
    expect(await agentSees(event({ entityType: "issue", entityId: f.openIssueId }))).toBe(true);
  });

  it("stops live events for a task soon after it moves into a restricted project", async () => {
    const f = await fixture();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const event = { id: 1, companyId: f.companyId, type: "activity.logged", createdAt: new Date().toISOString(), payload: { entityType: "issue", entityId: f.openIssueId } } as never;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const benSees = createLiveEventProjectFilter(db, f.companyId, f.ben);
      expect(await benSees(event)).toBe(true);
      await db.update(issues).set({ projectId: f.secretProjectId }).where(eq(issues.id, f.openIssueId));
      vi.setSystemTime(Date.now() + 11_000);
      expect(await benSees(event)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides work folder events and activity for a restricted project", async () => {
    const f = await fixture();
    const [folder] = await db.insert(executionWorkspaces).values({
      companyId: f.companyId, projectId: f.secretProjectId, sourceIssueId: f.secretIssueId,
      mode: "isolated_workspace", strategyType: "git_worktree", name: "secret-task-branch",
    }).returning();
    await projectAccessService(db).set(f.companyId, f.secretProjectId, { mode: "restricted", userIds: [f.cara], teamIds: [] }, f.owner);
    const event = (payload: Record<string, unknown>) =>
      ({ id: 1, companyId: f.companyId, type: "activity.logged", createdAt: new Date().toISOString(), payload }) as never;
    const benSees = createLiveEventProjectFilter(db, f.companyId, f.ben);
    expect(await benSees(event({ entityType: "execution_workspace", entityId: folder!.id, details: { branchName: "secret-task" } }))).toBe(false);
    expect(await benSees(event({ details: { sourceIssueId: f.secretIssueId } }))).toBe(false);
    const rows = [{ entityType: "execution_workspace", entityId: folder!.id }, { entityType: "agent", entityId: f.agentId }];
    expect(await filterActivityForProjectViewer(db, f.companyId, f.ben, rows)).toEqual([rows[1]]);
    expect(await filterActivityForProjectViewer(db, f.companyId, f.cara, rows)).toEqual(rows);
  });
});
