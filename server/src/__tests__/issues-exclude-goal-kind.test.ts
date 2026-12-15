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
    const [goal] = await ctx.db.insert(goals).values({
      companyId, title: "Grow revenue", level: "company", status: "active", kind: "objective",
    }).returning();
    const [goalTask, kpiAlert, normal, defaultOrigin, otherOrigin] = await ctx.db.insert(issues).values([
      { companyId, title: "Goal task", status: "todo", goalId: goal!.id },
      {
        companyId, title: "KPI alert", status: "todo", goalId: goal!.id,
        originKind: "strategy_board_chair_alert",
      },
      { companyId, title: "Normal unfiled", status: "todo", originKind: "manual" },
      { companyId, title: "Default origin", status: "todo" },
      { companyId, title: "Board alert without goal", status: "todo", originKind: "strategy_board_chair_alert" },
    ]).returning();
    return {
      companyId,
      app: routeApp(ctx.db, actor, issueRoutes),
      ids: {
        goalTask: goalTask!.id, kpiAlert: kpiAlert!.id, normal: normal!.id,
        defaultOrigin: defaultOrigin!.id, otherOrigin: otherOrigin!.id,
      },
    };
  }

  const listIds = (body: Array<{ id: string }>) => body.map((issue) => issue.id).sort();

  it("excludeGoalKind=true leaves out goal and KPI alert tasks and keeps normal unfiled tasks", async () => {
    const { companyId, app, ids } = await seed();
    const res = await request(app)
      .get(`/api/companies/${companyId}/issues?projectId=none&excludeGoalKind=true`)
      .expect(200);
    expect(listIds(res.body)).toEqual([ids.normal, ids.defaultOrigin, ids.otherOrigin].sort());
  });

  it("excludeOriginKindPrefix leaves out matching origins and keeps default-origin tasks", async () => {
    const { companyId, app, ids } = await seed();
    const res = await request(app)
      .get(`/api/companies/${companyId}/issues?projectId=none&excludeOriginKindPrefix=strategy_board_`)
      .expect(200);
    expect(listIds(res.body)).toEqual([ids.goalTask, ids.normal, ids.defaultOrigin].sort());
  });

  it("returns every task when the new params are absent", async () => {
    const { companyId, app, ids } = await seed();
    const res = await request(app).get(`/api/companies/${companyId}/issues?projectId=none`).expect(200);
    expect(listIds(res.body)).toEqual(Object.values(ids).sort());
  });

  it("count applies both filters", async () => {
    const { companyId } = await seed();
    const svc = issueService(ctx.db);
    expect(await svc.count(companyId, { projectId: null, excludeGoalKind: true })).toBe(3);
    expect(await svc.count(companyId, {
      projectId: null, excludeGoalKind: true, excludeOriginKindPrefix: "strategy_board_",
    })).toBe(2);
  });

  it("lists both names in the 400 error's validQueryNames", async () => {
    const { companyId, app } = await seed();
    const res = await request(app).get(`/api/companies/${companyId}/issues?bogus=1`).expect(400);
    expect(res.body.validQueryNames).toEqual(
      expect.arrayContaining(["excludeGoalKind", "excludeOriginKindPrefix"]),
    );
  });
});
