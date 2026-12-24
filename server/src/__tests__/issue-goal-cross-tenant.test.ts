import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { activityLog, agents, goals, issues } from "@greatstone/db";
import { issueService } from "../services/issues.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

// Upstream #27042: an issue may name only a goal of its own company, and an
// ancestor never shows another company's goal.
describeEmbeddedPostgres("issues: goal company boundary (upstream #27042)", () => {
  const ctx = useEmbeddedPostgres("gsam-issue-goal-cross-tenant-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.update(issues).set({ parentId: null });
      await db.delete(issues);
      await db.update(goals).set({ parentId: null });
      await db.delete(goals);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  async function seed() {
    const own = await seedCompanyWithBoardAccess(ctx.db, "Own");
    const other = await seedCompanyWithBoardAccess(ctx.db, "Other");
    const [foreignGoal] = await ctx.db
      .insert(goals)
      .values({ companyId: other.companyId, title: "Secret plan", level: "task", status: "planned" })
      .returning();
    return { own, other, foreignGoal: foreignGoal! };
  }

  it("refuses to create or update an issue with another company's goal", async () => {
    const { own, foreignGoal } = await seed();
    const svc = issueService(ctx.db);
    await expect(
      svc.create(own.companyId, { title: "Leak", goalId: foreignGoal.id }),
    ).rejects.toMatchObject({ status: 422 });

    const issue = await svc.create(own.companyId, { title: "Plain" });
    await expect(svc.update(issue.id, { goalId: foreignGoal.id })).rejects.toMatchObject({ status: 422 });
    const [row] = await ctx.db.select().from(issues).where(eq(issues.id, issue.id));
    expect(row?.goalId).not.toBe(foreignGoal.id);
  });

  it("does not show another company's goal on a legacy ancestor row", async () => {
    const { own, foreignGoal } = await seed();
    const svc = issueService(ctx.db);
    const parent = await svc.create(own.companyId, { title: "Parent" });
    await ctx.db.update(issues).set({ goalId: foreignGoal.id }).where(eq(issues.id, parent.id));
    const child = await svc.create(own.companyId, { title: "Child", parentId: parent.id });

    const ancestors = await svc.getAncestors(child.id);
    expect(ancestors.map((a) => a.id)).toEqual([parent.id]);
    expect(ancestors[0]?.goal).toBeNull();
  });
});
