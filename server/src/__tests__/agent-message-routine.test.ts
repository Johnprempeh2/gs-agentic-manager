import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { activityLog, agents, routineTriggers, routines } from "@greatstone/db";
import {
  AGENT_MESSAGE_ROUTINE_ORIGIN_KIND,
  AGENT_MESSAGE_ROUTINE_PREVIOUS_DESCRIPTIONS,
  AGENT_MESSAGE_ROUTINE_TEMPLATE,
  ensureAgentMessageRoutine,
  ensureAgentMessageRoutines,
} from "../services/agent-message-routine.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

describe("Keep people posted routine template", () => {
  it("runs three times a day in London and asks for updates and one morning idea", () => {
    expect(AGENT_MESSAGE_ROUTINE_TEMPLATE.cronExpression).toBe("30 8,13,17 * * *");
    expect(AGENT_MESSAGE_ROUTINE_TEMPLATE.timezone).toBe("Europe/London");
    const text = AGENT_MESSAGE_ROUTINE_TEMPLATE.description;
    expect(text).toContain("POST /api/agents/me/messages");
    expect(text).toContain("send nothing to anyone who does not");
    expect(text).toContain("ONE idea per person");
    expect(text).toContain("Shall I set it up?");
    expect(text).toContain("POST /api/agents/me/missions");
    expect(text).toContain("GET /api/agents/me/missions");
  });
});

describeEmbeddedPostgres("Keep people posted routine", () => {
  const ctx = useEmbeddedPostgres("gsam-agent-message-routine-", {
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

  it("gives the lead one routine with a London schedule, once", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Posted");
    const everest = await addAgent(companyId, "Everest", { role: "ceo" });
    await addAgent(companyId, "Sales", { reportsTo: everest.id });

    const first = await ensureAgentMessageRoutine(ctx.db, companyId);
    expect(first.status).toBe("created");
    const second = await ensureAgentMessageRoutine(ctx.db, companyId);
    expect(second).toEqual({ status: "exists", routineId: (first as { routineId: string }).routineId });

    const rows = await ctx.db.select().from(routines).where(eq(routines.companyId, companyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.assigneeAgentId).toBe(everest.id);
    expect(rows[0]!.originKind).toBe(AGENT_MESSAGE_ROUTINE_ORIGIN_KIND);
    expect(rows[0]!.description).toContain(`/api/companies/${companyId}/goals`);
    const triggers = await ctx.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, rows[0]!.id));
    expect(triggers.map((t) => [t.cronExpression, t.timezone, t.enabled])).toEqual([["30 8,13,17 * * *", "Europe/London", true]]);
  });

  it("does not bring back an archived routine, and skips a company with no agents", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Archived");
    await addAgent(companyId, "Everest", { role: "ceo" });
    const { companyId: empty } = await seedCompanyWithBoardAccess(ctx.db, "Empty");
    const first = await ensureAgentMessageRoutine(ctx.db, companyId);
    await ctx.db.update(routines).set({ status: "archived" }).where(eq(routines.id, (first as { routineId: string }).routineId));

    expect(await ensureAgentMessageRoutines(ctx.db)).toBe(0);
    expect(await ensureAgentMessageRoutine(ctx.db, empty)).toEqual({ status: "skipped", reason: "no_lead_agent" });
    expect(await ctx.db.select().from(routines)).toHaveLength(1);
  });

  it("brings a routine on the older wording up to date, and leaves a hand-edited one alone", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Refresh");
    await addAgent(companyId, "Everest", { role: "ceo" });
    const first = await ensureAgentMessageRoutine(ctx.db, companyId);
    const routineId = (first as { routineId: string }).routineId;
    const older = AGENT_MESSAGE_ROUTINE_PREVIOUS_DESCRIPTIONS[0]!.replaceAll("{companyId}", companyId);
    await ctx.db.update(routines).set({ description: older }).where(eq(routines.id, routineId));
    expect(await ensureAgentMessageRoutine(ctx.db, companyId)).toEqual({ status: "updated", routineId });
    const [updated] = await ctx.db.select().from(routines).where(eq(routines.id, routineId));
    expect(updated!.description).toContain("POST /api/agents/me/missions");

    await ctx.db.update(routines).set({ description: "Only tell me about leads." }).where(eq(routines.id, routineId));
    expect(await ensureAgentMessageRoutine(ctx.db, companyId)).toEqual({ status: "exists", routineId });
    const [kept] = await ctx.db.select().from(routines).where(eq(routines.id, routineId));
    expect(kept!.description).toBe("Only tell me about leads.");
  });
});
