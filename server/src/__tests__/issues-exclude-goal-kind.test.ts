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

  // GRE-8882: the comma list was used as one literal prefix and left out nothing.
  it("excludeOriginKindPrefix takes a comma list and leaves out every listed prefix", async () => {
    const { companyId, app, ids } = await seed();
    const [chat] = await ctx.db.insert(issues).values({
      companyId, title: "Chat task", status: "todo", originKind: "chat_channel",
    }).returning();
    const all = await request(app).get(`/api/companies/${companyId}/issues?projectId=none`).expect(200);
    expect(listIds(all.body)).toContain(chat!.id);
    const single = await request(app)
      .get(`/api/companies/${companyId}/issues?projectId=none&excludeOriginKindPrefix=chat_channel`)
      .expect(200);
    expect(listIds(single.body)).toEqual([ids.normal, ids.goalTask, ids.kpiAlert, ids.plainGoalTask, ids.otherOrigin].sort());
    const res = await request(app)
      .get(`/api/companies/${companyId}/issues?projectId=none&excludeOriginKindPrefix=strategy_board_,chat_channel`)
      .expect(200);
    expect(listIds(res.body)).toEqual([ids.normal, ids.goalTask, ids.plainGoalTask].sort());
  });

  it("rejects an empty item in the excludeOriginKindPrefix list", async () => {
    const { companyId, app } = await seed();
    for (const value of ["strategy_board_,", ",chat_channel", "a,,b", "a,%20"]) {
      const res = await request(app)
        .get(`/api/companies/${companyId}/issues?excludeOriginKindPrefix=${value}`)
        .expect(400);
      expect(res.body.error).toContain("excludeOriginKindPrefix");
    }
    await request(app)
      .get(`/api/companies/${companyId}/issues/count?attention=blocked&excludeOriginKindPrefix=a,,b`)
      .expect(400);
  });

  // GRE-8882: the list `goalKind` is the linked goal's kind (documented in the API reference).
  it("list goalKind is the linked goal's kind and the single-issue read omits it", async () => {
    const { companyId, app, ids } = await seed();
    const list = await request(app).get(`/api/companies/${companyId}/issues?projectId=none`).expect(200);
    const kinds = Object.fromEntries(
      (list.body as Array<{ id: string; goalKind: string | null }>).map((issue) => [issue.id, issue.goalKind]),
    );
    expect(kinds[ids.normal]).toBe("vision");
    expect(kinds[ids.goalTask]).toBe("objective");
    expect(kinds[ids.otherOrigin]).toBeNull();
    const one = await request(app).get(`/api/issues/${ids.normal}`).expect(200);
    expect(one.body.goalId).toBeTruthy();
    expect(one.body.goalKind).toBeUndefined();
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
      projectId: null, excludeGoalKinds: ["objective", "kpi"], excludeOriginKindPrefixes: ["strategy_board_"],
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
