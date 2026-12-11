import { describe, expect, it } from "vitest";
import { agents, costEvents, pipelineCases, pipelineStages, pipelines } from "@greatstone/db";
import { agentChartSchema } from "@greatstone/shared";
import { companyNumbersService, mainCurrency, monthWindow, monthlyAnswer } from "../services/company-numbers.js";
import { describeEmbeddedPostgres, resetCompanyIssueFixtures, seedCompanyWithBoardAccess, useEmbeddedPostgres } from "./helpers/route-test-harness.js";

const NOW = new Date("2026-12-11T06:00:00Z");

describe("company numbers, pure parts", () => {
  it("windows calendar months and labels the year only when it spans two", () => {
    expect(monthWindow(NOW, 3).map((m) => m.label)).toEqual(["Oct", "Nov", "Dec"]);
    expect(monthWindow(NOW, 12)[0]!.label).toBe("Jan");
    expect(monthWindow(new Date("2026-02-10T00:00:00Z"), 4).map((m) => m.label)).toEqual(["Nov 25", "Dec 25", "Jan 26", "Feb 26"]);
  });

  it("answers in a line comparing this month with last", () => {
    const window = monthWindow(NOW, 3);
    expect(monthlyAnswer(window, [3, 9, 4], (n) => `${n} new leads`)).toBe("4 new leads so far in December; 9 new leads in November. 16 new leads over 3 months.");
  });

  it("sums in the currency most deals use", () => {
    expect(mainCurrency([{ fields: { dealValue: 1, dealCurrency: "usd" } }, { fields: { dealValue: 2 } }, { fields: { dealValue: 3, dealCurrency: "GBP" } }])).toBe("GBP");
  });
});

describeEmbeddedPostgres("company numbers", () => {
  const ctx = useEmbeddedPostgres("gsam-company-numbers-", {
    resetEach: async (db) => {
      await db.delete(costEvents);
      await db.delete(pipelineCases);
      await db.delete(pipelineStages);
      await db.delete(pipelines);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  it("counts leads, sums wins and the open pipeline, and totals AI spend, each as a valid chart", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Numbers");
    const [pipeline] = await ctx.db.insert(pipelines).values({ companyId, key: "sales", name: "Sales" }).returning();
    const [lead, proposal, won] = await ctx.db.insert(pipelineStages).values([
      { pipelineId: pipeline!.id, key: "lead", name: "Lead", kind: "working", position: 0 },
      { pipelineId: pipeline!.id, key: "proposal", name: "Proposal", kind: "working", position: 1 },
      { pipelineId: pipeline!.id, key: "won", name: "Won", kind: "done", position: 2 },
    ]).returning();
    const at = (iso: string) => new Date(iso);
    await ctx.db.insert(pipelineCases).values([
      { companyId, pipelineId: pipeline!.id, stageId: lead!.id, caseKey: "a", title: "A", fields: { dealValue: 5000 }, createdAt: at("2026-11-03T10:00:00Z") },
      { companyId, pipelineId: pipeline!.id, stageId: proposal!.id, caseKey: "b", title: "B", fields: { dealValue: "12,000" }, createdAt: at("2026-12-02T10:00:00Z") },
      { companyId, pipelineId: pipeline!.id, stageId: won!.id, caseKey: "c", title: "C", fields: { dealValue: 8000 }, terminalKind: "done", terminalAt: at("2026-11-20T10:00:00Z"), createdAt: at("2026-10-01T10:00:00Z") },
      { companyId, pipelineId: pipeline!.id, stageId: won!.id, caseKey: "d", title: "D", fields: {}, terminalKind: "done", terminalAt: at("2026-12-05T10:00:00Z"), createdAt: at("2026-12-01T10:00:00Z") },
    ]);
    const [agent] = await ctx.db.insert(agents).values({ companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    await ctx.db.insert(costEvents).values([
      { companyId, agentId: agent!.id, provider: "anthropic", model: "x", costCents: 1250, occurredAt: at("2026-12-01T00:00:00Z") },
      { companyId, agentId: agent!.id, provider: "anthropic", model: "x", costCents: 250, occurredAt: at("2026-12-02T00:00:00Z") },
    ]);
    const numbers = companyNumbersService(ctx.db, { now: () => NOW });

    const leads = await numbers.get(companyId, "new_leads", { months: 3 });
    expect(leads.chart.series[0]!.values).toEqual([1, 1, 2]);
    expect(leads.answer).toBe("2 new leads so far in December; 1 new lead in November. 4 new leads over 3 months.");

    const wins = await numbers.get(companyId, "deals_won", { months: 3 });
    expect(wins.chart.series[0]!.values).toEqual([0, 8000, 0]);
    expect(wins.answer).toContain("£8,000 in November");
    expect(wins.answer).toContain("2 deals won.");
    expect(wins.notes[1]).toContain("1 won deal has no value");

    const open = await numbers.get(companyId, "pipeline_by_stage");
    expect(open.chart.labels).toEqual(["Lead", "Proposal"]);
    expect(open.chart.series[0]!.values).toEqual([5000, 12000]);
    expect(open.answer).toBe("£17,000 open across 2 deals; most of it at Proposal (£12,000).");

    const spend = await numbers.get(companyId, "ai_spend", { months: 2 });
    expect(spend.chart.series[0]!.values).toEqual([0, 15]);

    for (const result of [leads, wins, open, spend]) expect(agentChartSchema.safeParse(result.chart).success).toBe(true);
    await expect(numbers.get(companyId, "new_leads", { pipelineKey: "nope" })).rejects.toThrow(/No pipeline/);
  });
});
