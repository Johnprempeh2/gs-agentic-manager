import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, companies, companyMemberships, createDb, heartbeatRuns, issues, projects, routines } from "@greatstone/db";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/index.js";
import { projectAccessRequestHelper } from "../middleware/project-access.js";
import { issueRoutes } from "../routes/issues.js";
import { routineRoutes } from "../routes/routines.js";
import { agentRunProjectViewer, projectAccessService } from "../services/project-access.js";
import { uniqueIssuePrefix } from "./helpers/issue-prefix.js";

// Restricted projects (2 Jan 2027): an agent must not let itself into a
// restricted project by moving or creating work there (Keystone, #1896).

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;

beforeAll(async () => {
  database = await startEmbeddedPostgresTestDatabase("gsam-restricted-moves-db-");
  db = createDb(database.connectionString);
}, 90_000);

afterAll(async () => {
  await database?.cleanup();
});

async function fixture() {
  const companyId = randomUUID();
  const owner = `owner-${companyId}`;
  const cara = `cara-${companyId}`;
  await db.insert(companies).values({ id: companyId, name: "Moves test", issuePrefix: uniqueIssuePrefix() });
  await db.insert(companyMemberships).values([
    { companyId, principalType: "user", principalId: owner, membershipRole: "owner", status: "active" },
    { companyId, principalType: "user", principalId: cara, membershipRole: "operator", status: "active" },
  ]);
  const openProjectId = randomUUID();
  const secretProjectId = randomUUID();
  await db.insert(projects).values([
    { id: openProjectId, companyId, name: "Open work" },
    { id: secretProjectId, companyId, name: "Secret acquisition" },
  ]);
  const agentId = randomUUID();
  const otherAgentId = randomUUID();
  await db.insert(agents).values([
    { id: agentId, companyId, name: "Everest", role: "engineer", adapterType: "process", adapterConfig: {} },
    { id: otherAgentId, companyId, name: "Lintel", role: "engineer", adapterType: "process", adapterConfig: {} },
  ]);
  const ownTaskId = randomUUID();
  const secretTaskId = randomUUID();
  await db.insert(issues).values([
    { id: ownTaskId, companyId, projectId: openProjectId, title: "Own task", status: "todo", assigneeAgentId: agentId },
    { id: secretTaskId, companyId, projectId: secretProjectId, title: "Secret task", status: "todo" },
  ]);
  await projectAccessService(db).set(companyId, secretProjectId, { mode: "restricted", userIds: [cara], teamIds: [] }, owner);
  // A routine run acting for the owner, not on the restricted project.
  const runId = randomUUID();
  await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", contextSnapshot: {} });
  const agentActor = {
    type: "agent", source: "agent_key", companyId, agentId, runId,
    onBehalfOfUserId: owner, onBehalfOfMemberships: [{ companyId, membershipRole: "owner", status: "active" }],
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = agentActor;
    next();
  });
  app.use(projectAccessRequestHelper(db));
  app.use("/api", issueRoutes(db, {} as any));
  app.use("/api", routineRoutes(db));
  app.use(errorHandler);
  return { companyId, owner, openProjectId, secretProjectId, agentId, otherAgentId, ownTaskId, secretTaskId, app };
}

describe("moving or creating work in a restricted project", () => {
  it("refuses an agent moving its own task into a restricted project, and keeps the project hidden", async () => {
    const f = await fixture();
    await request(f.app).get(`/api/issues/${f.secretTaskId}`).expect(404);
    const moved = await request(f.app).patch(`/api/issues/${f.ownTaskId}`).send({ projectId: f.secretProjectId });
    expect(moved.status, JSON.stringify(moved.body)).toBe(404);
    const [row] = await db.select({ projectId: issues.projectId }).from(issues).where((await import("drizzle-orm")).eq(issues.id, f.ownTaskId));
    expect(row?.projectId).toBe(f.openProjectId);
    await request(f.app).get(`/api/issues/${f.secretTaskId}`).expect(404);
    // Under a task in the restricted project counts as moving there too.
    await request(f.app).patch(`/api/issues/${f.ownTaskId}`).send({ parentId: f.secretTaskId }).expect(404);
  });

  it("refuses an agent creating a task there, with or without an assignee", async () => {
    const f = await fixture();
    const create = (body: Record<string, unknown>) => request(f.app).post(`/api/companies/${f.companyId}/issues`).send({ title: "Sneak in", ...body });
    await create({ projectId: f.secretProjectId }).expect(404);
    const underSecret = await create({ projectId: f.openProjectId, parentId: f.secretTaskId });
    expect([403, 404], JSON.stringify(underSecret.body)).toContain(underSecret.status);
    const open = await create({ projectId: f.openProjectId });
    expect(open.status, JSON.stringify(open.body)).toBe(201);
    const assigned = await create({ projectId: f.secretProjectId, assigneeAgentId: f.agentId });
    expect([403, 404]).toContain(assigned.status);
  });

  it("refuses routines in a restricted project and leaves them out of the list", async () => {
    const f = await fixture();
    await request(f.app).post(`/api/companies/${f.companyId}/routines`)
      .send({ projectId: f.secretProjectId, assigneeAgentId: f.agentId, title: "Sneak in", concurrencyPolicy: "always_enqueue" })
      .expect(404);
    const created = await request(f.app).post(`/api/companies/${f.companyId}/routines`)
      .send({ projectId: f.openProjectId, assigneeAgentId: f.agentId, title: "Open routine", concurrencyPolicy: "always_enqueue" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await request(f.app).patch(`/api/routines/${created.body.id}`).send({ projectId: f.secretProjectId }).expect(404);

    await db.insert(routines).values({ companyId: f.companyId, projectId: f.secretProjectId, title: "Secret routine", assigneeAgentId: f.otherAgentId });
    const listed = await request(f.app).get(`/api/companies/${f.companyId}/routines`).expect(200);
    const titles = (listed.body as Array<{ title: string }>).map((routine) => routine.title);
    expect(titles).toContain("Open routine");
    expect(titles).not.toContain("Secret routine");
  });

  it("gives an agent the agent rule when it names no run, or another agent's run", async () => {
    const f = await fixture();
    expect(await agentRunProjectViewer(db, { companyId: f.companyId, agentId: f.agentId })).toEqual({ userIds: [], agentId: f.agentId });
    const otherRunId = randomUUID();
    const chatId = randomUUID();
    await db.insert(issues).values({ id: chatId, companyId: f.companyId, title: "Owner chat" });
    await db.insert(heartbeatRuns).values({ id: otherRunId, companyId: f.companyId, agentId: f.otherAgentId, contextSnapshot: { issueId: chatId } });
    expect(await agentRunProjectViewer(db, { companyId: f.companyId, agentId: f.agentId, runId: otherRunId }))
      .toEqual({ userIds: [], agentId: f.agentId });
  });

  it("refuses every other way a routine could put a task in a restricted project", async () => {
    const f = await fixture();
    const post = (path: string, body: Record<string, unknown>) => request(f.app).post(path).send(body);
    const created = await post(`/api/companies/${f.companyId}/routines`, {
      projectId: f.openProjectId, assigneeAgentId: f.agentId, title: "Own routine", concurrencyPolicy: "always_enqueue",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const routineId = created.body.id as string;

    // 1. Running it with the restricted project as an override.
    await post(`/api/routines/${routineId}/run`, { projectId: f.secretProjectId }).expect(404);
    // 2. A new routine under a task in the restricted project, with no project.
    await post(`/api/companies/${f.companyId}/routines`, {
      parentIssueId: f.secretTaskId, assigneeAgentId: f.agentId, title: "Under secret", concurrencyPolicy: "always_enqueue",
    }).expect(404);
    // 3. Moving it under such a task.
    await request(f.app).patch(`/api/routines/${routineId}`).send({ parentIssueId: f.secretTaskId }).expect(404);
    // 4. Restoring a revision saved before its project was restricted.
    const laterId = randomUUID();
    await db.insert(projects).values({ id: laterId, companyId: f.companyId, name: "Later secret" });
    const early = await post(`/api/companies/${f.companyId}/routines`, {
      projectId: laterId, assigneeAgentId: f.agentId, title: "Early routine", concurrencyPolicy: "always_enqueue",
    });
    expect(early.status, JSON.stringify(early.body)).toBe(201);
    const earlyId = early.body.id as string;
    await request(f.app).patch(`/api/routines/${earlyId}`).send({ projectId: f.openProjectId }).expect(200);
    const revisions = await request(f.app).get(`/api/routines/${earlyId}/revisions`).expect(200);
    const first = (revisions.body as Array<{ id: string; revisionNumber: number }>).find((revision) => revision.revisionNumber === 1);
    expect(first).toBeTruthy();
    await projectAccessService(db).set(f.companyId, laterId, { mode: "restricted", userIds: [], teamIds: [] }, f.owner);
    await post(`/api/routines/${earlyId}/revisions/${first!.id}/restore`, {}).expect(404);
    const [row] = await db.select({ projectId: routines.projectId }).from(routines).where((await import("drizzle-orm")).eq(routines.id, earlyId));
    expect(row?.projectId).toBe(f.openProjectId);
  });

  it("refuses a child task put into a restricted project", async () => {
    const f = await fixture();
    const child = await request(f.app).post(`/api/issues/${f.ownTaskId}/children`).send({ title: "Child", projectId: f.secretProjectId });
    expect(child.status, JSON.stringify(child.body)).toBe(404);
  });
});
