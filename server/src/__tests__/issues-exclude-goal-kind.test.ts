import request from "supertest";
import { expect, it } from "vitest";
import { goals, issues, type Db } from "@greatstone/db";
import { issueRoutes } from "../routes/issues.js";
import { issueService } from "../services/issues.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

// GRE-8747: callers listing unfiled tasks (`projectId=none`) got goal and KPI
// alert tasks back every time and had to drop them in their own code.
describeEmbeddedPostgres("issue list excludeGoalKind and excludeOriginKindPrefix", () => {
  const ctx = useEmbeddedPostgres("paperclip-exclude-goal-kind-", {
    resetEach: async (db: Db) => {
      await db.delete(issues);
      await db.delete(goals);
      await resetCompanyIssueFixtures(db);
    },
  });

  async function seed() {
    const { companyId, actor } = await seedCompanyWithBoardAccess(ctx.db, "Exclude goal kind");
    // The company default goal: unfiled tasks land on it, as in live.
    const [vision] = await ctx.db.insert(goals).values({
      companyId, title: "Vision", level: "company", status: "active", kind: "vision",
    }).returning();
    const [objective, kpi, plain] = await ctx.db.insert(goals).values([
      { companyId, title: "Grow revenue", level: "team", status: "active", kind: "objective", parentId: vision!.id },
      { companyId, title: "Revenue KPI", level: "team", status: "active", kind: "kpi", parentId: vision!.id },
      { companyId, title: "Plain goal", level: "team", status: "active", parentId: vision!.id },
    ]).returning();
    const svc = issueService(ctx.db);
    const normal = await svc.create(companyId, { title: "Normal unfiled", status: "todo" });
    expect(normal.goalId).toBe(vision!.id);
    const [goalTask, kpiAlert, plainGoalTask, otherOrigin] = await ctx.db.insert(issues).values([
      { companyId, title: "Goal task", status: "todo", goalId: objective!.id },
      {
        companyId, title: "KPI alert", status: "todo", goalId: kpi!.id,
        originKind: "strategy_board_chair_alert",
      },
      { companyId, title: "Plain goal task", status: "todo", goalId: plain!.id },
      { companyId, title: "Board alert without goal", status: "todo", originKind: "strategy_board_chair_alert" },
    ]).returning();
    return {
      companyId,
      app: routeApp(ctx.db, actor, issueRoutes),
      ids: {
        normal: normal.id, goalTask: goalTask!.id, kpiAlert: kpiAlert!.id,
        plainGoalTask: plainGoalTask!.id, otherOrigin: otherOrigin!.id,
      },
    };
  }

  const listIds = (body: Array<{ id: string }>) => body.map((issue) => issue.id).sort();

  it("excludeGoalKind=objective,kpi leaves out goal and KPI alert tasks and keeps tasks on the default vision goal", async () => {
    const { companyId, app, ids } = await seed();
    const res = await request(app)
      .get(`/api/companies/${companyId}/issues?projectId=none&excludeGoalKind=objective,kpi`)
      .expect(200);
    expect(listIds(res.body)).toEqual([ids.normal, ids.plainGoalTask, ids.otherOrigin].sort());
  });

  it("rejects an unknown goal kind, including the old `true` form", async () => {
    const { companyId, app } = await seed();
    for (const value of ["true", "kpi,bogus"]) {
      const res = await request(app)
        .get(`/api/companies/${companyId}/issues?excludeGoalKind=${value}`)
        .expect(400);
      expect(res.body.error).toContain("excludeGoalKind");
    }
  });

  it("excludeOriginKindPrefix leaves out matching origins and keeps default-origin tasks", async () => {
    const { companyId, app, ids } = await seed();
    const res = await request(app)
      .get(`/api/companies/${companyId}/issues?projectId=none&excludeOriginKindPrefix=strategy_board_`)
      .expect(200);
    expect(listIds(res.body)).toEqual([ids.normal, ids.goalTask, ids.plainGoalTask].sort());
  });

  it("returns every task when the new params are absent", async () => {
    const { companyId, app, ids } = await seed();
    const res = await request(app).get(`/api/companies/${companyId}/issues?projectId=none`).expect(200);
    expect(listIds(res.body)).toEqual(Object.values(ids).sort());
  });

  it("count applies both filters", async () => {
    const { companyId, app } = await seed();
    const svc = issueService(ctx.db);
    expect(await svc.count(companyId, { projectId: null, excludeGoalKinds: ["objective", "kpi"] })).toBe(3);
    expect(await svc.count(companyId, {
      projectId: null, excludeGoalKinds: ["objective", "kpi"], excludeOriginKindPrefix: "strategy_board_",
    })).toBe(2);
    // The count route only serves attention=blocked; it accepts and checks the param too.
    await request(app)
      .get(`/api/companies/${companyId}/issues/count?attention=blocked&excludeGoalKind=kpi`)
      .expect(200);
    await request(app)
      .get(`/api/companies/${companyId}/issues/count?attention=blocked&excludeGoalKind=true`)
      .expect(400);
  });

  it("lists both names in the 400 error's validQueryNames", async () => {
    const { companyId, app } = await seed();
    const res = await request(app).get(`/api/companies/${companyId}/issues?bogus=1`).expect(400);
    expect(res.body.validQueryNames).toEqual(
      expect.arrayContaining(["excludeGoalKind", "excludeOriginKindPrefix"]),
    );
  });
});
