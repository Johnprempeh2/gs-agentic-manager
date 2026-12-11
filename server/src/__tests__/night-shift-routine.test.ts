import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { activityLog, agents, routineTriggers, routines } from "@greatstone/db";
import {
  NIGHT_SHIFT_ROUTINE_ORIGIN_KIND,
  NIGHT_SHIFT_ROUTINE_TEMPLATE,
  ensureNightShiftRoutine,
  ensureNightShiftRoutines,
} from "../services/night-shift-routine.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

describe("Night shift routine template", () => {
  it("runs before people wake and prepares drafts rather than reports", () => {
    expect(NIGHT_SHIFT_ROUTINE_TEMPLATE.cronExpression).toBe("30 5 * * *");
    expect(NIGHT_SHIFT_ROUTINE_TEMPLATE.timezone).toBe("Europe/London");
    const text = NIGHT_SHIFT_ROUTINE_TEMPLATE.description;
    expect(text).toContain("GET /api/agents/me/money-radar");
    expect(text).toContain("request_board_approval");
    expect(text).toContain("While you slept");
    expect(text).toContain("approvalId");
    expect(text).toContain("Send nothing to a person with nothing new");
  });
});

describeEmbeddedPostgres("Night shift routine", () => {
  const ctx = useEmbeddedPostgres("gsam-night-shift-routine-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(routineTriggers);
      await db.delete(routines);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  async function addAgent(companyId: string, name: string, extra: { role?: string; reportsTo?: string } = {}) {
    const [agent] = await ctx.db
      .insert(agents)
      .values({ companyId, name, role: extra.role ?? "general", reportsTo: extra.reportsTo ?? null, status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} })
      .returning();
    return agent!;
  }

  it("gives the lead one routine, once, and never brings back an archived one", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Night");
    const everest = await addAgent(companyId, "Everest", { role: "ceo" });
    await addAgent(companyId, "Sales", { reportsTo: everest.id });

    const first = await ensureNightShiftRoutine(ctx.db, companyId);
    expect(first.status).toBe("created");
    expect(await ensureNightShiftRoutine(ctx.db, companyId)).toEqual({ status: "exists", routineId: (first as { routineId: string }).routineId });

    const rows = await ctx.db.select().from(routines).where(eq(routines.companyId, companyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.assigneeAgentId).toBe(everest.id);
    expect(rows[0]!.originKind).toBe(NIGHT_SHIFT_ROUTINE_ORIGIN_KIND);
    expect(rows[0]!.description).toContain(`/api/companies/${companyId}/approvals`);
    const triggers = await ctx.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, rows[0]!.id));
    expect(triggers.map((t) => [t.cronExpression, t.timezone, t.enabled])).toEqual([["30 5 * * *", "Europe/London", true]]);

    await ctx.db.update(routines).set({ status: "archived" }).where(eq(routines.id, rows[0]!.id));
    const { companyId: empty } = await seedCompanyWithBoardAccess(ctx.db, "Empty");
    expect(await ensureNightShiftRoutines(ctx.db)).toBe(0);
    expect(await ensureNightShiftRoutine(ctx.db, empty)).toEqual({ status: "skipped", reason: "no_lead_agent" });
  });
});
