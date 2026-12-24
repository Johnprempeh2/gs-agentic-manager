import request from "supertest";
import { eq } from "drizzle-orm";
import {
  activityLog,
  agents,
  folders,
  goalCheckIns,
  goals,
  heartbeatRuns,
  issues,
  projects,
  projectWorkspaces,
} from "@greatstone/db";
import { LOW_TRUST_REVIEW_PRESET } from "@greatstone/shared";
import { expect, it } from "vitest";
import { folderRoutes } from "../routes/folders.js";
import { goalRoutes } from "../routes/goals.js";
import { projectRoutes } from "../routes/projects.js";
import { LOW_TRUST_CONTROL_PLANE_DENIED_CODE } from "../routes/agent-request-trust.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

// Upstream #27098 (GRE-9768): a low-trust run may work inside its boundary but
// must not create, change or delete company projects, goals or folders.
describeEmbeddedPostgres("low-trust agents cannot change projects, goals or folders", () => {
  const ctx = useEmbeddedPostgres("gsam-low-trust-control-plane-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(goalCheckIns);
      await db.delete(heartbeatRuns);
      await db.delete(issues);
      await db.update(goals).set({ parentId: null });
      await db.delete(goals);
      await db.delete(folders);
      await db.delete(projectWorkspaces);
      await db.delete(projects);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  async function seed() {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Low trust control plane");
    const [project] = await ctx.db
      .insert(projects)
      .values({ companyId, name: "Boundary project", status: "in_progress" })
      .returning();
    const lowTrustBoundary = {
      mode: LOW_TRUST_REVIEW_PRESET,
      companyId,
      projectIds: [project!.id],
    };
    const agentValues = (name: string, permissions: Record<string, unknown>) => ({
      companyId,
      name,
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions,
    });
    const [lowTrust, standard, misconfigured] = await ctx.db
      .insert(agents)
      .values([
        agentValues("Low trust", {
          trustPreset: LOW_TRUST_REVIEW_PRESET,
          authorizationPolicy: { trustBoundary: lowTrustBoundary },
        }),
        agentValues("Standard", {}),
        // A low-trust preset with no boundary resolves to "denied" and must fail closed.
        agentValues("Misconfigured", { trustPreset: LOW_TRUST_REVIEW_PRESET }),
      ])
      .returning();
    const [goal] = await ctx.db
      .insert(goals)
      .values({ companyId, title: "Company goal", level: "team", status: "active", ownerAgentId: lowTrust!.id })
      .returning();
    const [standardGoal] = await ctx.db
      .insert(goals)
      .values({ companyId, title: "Standard goal", level: "team", status: "active", ownerAgentId: standard!.id })
      .returning();
    const [folder] = await ctx.db
      .insert(folders)
      .values({ companyId, kind: "routine", name: "Ops", slug: "ops", path: "ops" })
      .returning();
    // A standard agent whose run carries a retained low-trust policy (dispatch boundary).
    const [lowTrustRun] = await ctx.db
      .insert(heartbeatRuns)
      .values({
        companyId,
        agentId: standard!.id,
        status: "running",
        contextSnapshot: {
          executionPolicy: {
            trustPreset: LOW_TRUST_REVIEW_PRESET,
            authorizationPolicy: { trustPreset: LOW_TRUST_REVIEW_PRESET, trustBoundary: lowTrustBoundary },
          },
        },
      })
      .returning();
    const agentActor = (agentId: string, runId: string | null = null) =>
      ({ type: "agent", agentId, companyId, runId, source: runId ? "agent_jwt" : "agent_key" }) as never;
    return {
      companyId,
      project: project!,
      goal: goal!,
      standardGoal: standardGoal!,
      folder: folder!,
      lowTrust: agentActor(lowTrust!.id),
      lowTrustRun: agentActor(standard!.id, lowTrustRun!.id),
      misconfigured: agentActor(misconfigured!.id),
      standard: agentActor(standard!.id),
    };
  }

  function expectLowTrustDenied(res: request.Response) {
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.details?.code).toBe(LOW_TRUST_CONTROL_PLANE_DENIED_CODE);
  }

  it("rejects a low-trust agent's project writes, even on a project inside its boundary", async () => {
    const f = await seed();
    const app = routeApp(ctx.db, f.lowTrust, projectRoutes);

    expectLowTrustDenied(await request(app).post(`/api/companies/${f.companyId}/projects`).send({ name: "Escape" }));
    expectLowTrustDenied(await request(app).patch(`/api/projects/${f.project.id}`).send({ name: "Renamed" }));
    expectLowTrustDenied(await request(app).post(`/api/projects/${f.project.id}/workspaces`).send({ name: "ws", cwd: "/tmp/x" }));
    expectLowTrustDenied(await request(app).delete(`/api/projects/${f.project.id}`));

    const rows = await ctx.db.select().from(projects).where(eq(projects.companyId, f.companyId));
    expect(rows.map((row) => row.name)).toEqual(["Boundary project"]);
    // A low-trust run can still read the project in its boundary.
    const read = await request(app).get(`/api/projects/${f.project.id}`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
  });

  it("rejects a low-trust agent's goal writes, including check-ins on a goal it owns", async () => {
    const f = await seed();
    const app = routeApp(ctx.db, f.lowTrust, goalRoutes);

    expectLowTrustDenied(await request(app).post(`/api/companies/${f.companyId}/goals`).send({ title: "Escape" }));
    expectLowTrustDenied(await request(app).patch(`/api/goals/${f.goal.id}`).send({ title: "Renamed" }));
    expectLowTrustDenied(await request(app).post(`/api/goals/${f.goal.id}/check-ins`).send({ progressPercent: 50, body: "x" }));
    expectLowTrustDenied(await request(app).delete(`/api/goals/${f.goal.id}`));

    const [goal] = await ctx.db.select().from(goals).where(eq(goals.id, f.goal.id));
    expect(goal!.title).toBe("Company goal");
    expect(await ctx.db.select().from(goalCheckIns)).toEqual([]);
  });

  it("rejects a low-trust agent's folder writes", async () => {
    const f = await seed();
    const app = routeApp(ctx.db, f.lowTrust, folderRoutes);
    const base = `/api/companies/${f.companyId}/folders`;

    expectLowTrustDenied(await request(app).post(base).send({ kind: "routine", name: "Escape" }));
    expectLowTrustDenied(await request(app).patch(`${base}/${f.folder.id}`).send({ name: "Renamed" }));
    expectLowTrustDenied(await request(app).post(`${base}/${f.folder.id}/move`).send({ parentId: null, position: 0 }));
    expectLowTrustDenied(await request(app).delete(`${base}/${f.folder.id}`));

    const rows = await ctx.db.select().from(folders).where(eq(folders.companyId, f.companyId));
    expect(rows.map((row) => row.name)).toEqual(["Ops"]);
  });

  it("uses the run's retained low-trust policy, not just the agent's own settings", async () => {
    const f = await seed();
    expectLowTrustDenied(
      await request(routeApp(ctx.db, f.lowTrustRun, projectRoutes)).patch(`/api/projects/${f.project.id}`).send({ name: "Renamed" }),
    );
    expectLowTrustDenied(
      await request(routeApp(ctx.db, f.lowTrustRun, goalRoutes)).patch(`/api/goals/${f.standardGoal.id}`).send({ title: "Renamed" }),
    );
  });

  it("fails closed when the agent's trust policy is broken", async () => {
    const f = await seed();
    expectLowTrustDenied(
      await request(routeApp(ctx.db, f.misconfigured, folderRoutes))
        .post(`/api/companies/${f.companyId}/folders`)
        .send({ kind: "routine", name: "Escape" }),
    );
  });

  it("leaves a standard agent's project, goal and folder writes working", async () => {
    const f = await seed();

    const project = await request(routeApp(ctx.db, f.standard, projectRoutes))
      .patch(`/api/projects/${f.project.id}`)
      .send({ name: "Renamed project" });
    expect(project.status, JSON.stringify(project.body)).toBe(200);
    expect(project.body.name).toBe("Renamed project");

    const goalsApp = routeApp(ctx.db, f.standard, goalRoutes);
    const created = await request(goalsApp).post(`/api/companies/${f.companyId}/goals`).send({ title: "New goal" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const updated = await request(goalsApp).patch(`/api/goals/${f.standardGoal.id}`).send({ title: "Renamed goal" });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    const checkIn = await request(goalsApp)
      .post(`/api/goals/${f.standardGoal.id}/check-ins`)
      .send({ progressPercent: 40, body: "on track" });
    expect(checkIn.status, JSON.stringify(checkIn.body)).toBe(201);

    const foldersApp = routeApp(ctx.db, f.standard, folderRoutes);
    const folder = await request(foldersApp)
      .post(`/api/companies/${f.companyId}/folders`)
      .send({ kind: "routine", name: "Standard folder" });
    expect(folder.status, JSON.stringify(folder.body)).toBe(201);
    const renamed = await request(foldersApp)
      .patch(`/api/companies/${f.companyId}/folders/${f.folder.id}`)
      .send({ name: "Renamed folder" });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
  });
});
