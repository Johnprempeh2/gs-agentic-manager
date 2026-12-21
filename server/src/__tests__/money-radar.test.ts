import { describe, expect, it } from "vitest";
import { crmTimelineEntries, organisationContacts, organisations, pipelineCaseEvents, pipelineCases, pipelineStages, pipelines } from "@greatstone/db";
import { classifyMoneyRadar, moneyRadarService, type MoneyRadarCase } from "../services/money-radar.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";
import { WEBSITE_ENQUIRIES_PIPELINE_KEY } from "../services/website/enquiries.js";

const NOW = new Date("2026-12-11T05:30:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function row(extra: Partial<MoneyRadarCase>): MoneyRadarCase {
  return {
    id: extra.id ?? "case",
    title: "Deal",
    pipelineKey: "sales",
    pipelineName: "Sales",
    stageName: "Proposal",
    stageKind: "working",
    stagePosition: 2,
    organisation: "Acme",
    caseKey: extra.id ?? "case",
    fields: {},
    ndaStatus: "accepted",
    ndaStatusChangedAt: null,
    engagementStatus: "not_sent",
    engagementSentAt: null,
    createdAt: daysAgo(60),
    lastActivityAt: daysAgo(1),
    ...extra,
  };
}

describe("money radar", () => {
  it("finds enquiries with no reply after a day, but not fresh or answered ones", () => {
    const enquiry = { pipelineKey: WEBSITE_ENQUIRIES_PIPELINE_KEY, stagePosition: 0 };
    const radar = classifyMoneyRadar([
      row({ ...enquiry, id: "cold", createdAt: daysAgo(2), lastActivityAt: daysAgo(2) }),
      row({ ...enquiry, id: "fresh", createdAt: new Date(NOW.getTime() - 3_600_000), lastActivityAt: new Date(NOW.getTime() - 3_600_000) }),
      row({ ...enquiry, id: "answered", createdAt: daysAgo(3), lastActivityAt: daysAgo(2) }),
    ], NOW);
    expect(radar.findings.map((f) => [f.caseId, f.kind])).toEqual([["cold", "enquiry_unanswered"]]);
    expect(radar.findings[0]!.why).toContain("2 days");
  });

  it("ranks by money at stake and totals it per currency", () => {
    const radar = classifyMoneyRadar([
      row({ id: "small", lastActivityAt: daysAgo(20), fields: { dealValue: 1000, dealCurrency: "GBP" } }),
      row({ id: "big", lastActivityAt: daysAgo(20), fields: { dealValue: "40,000", dealCurrency: "GBP", contactPerson: "Kwame" } }),
      row({ id: "warm", lastActivityAt: daysAgo(3), fields: { dealValue: 90000, dealCurrency: "GBP" } }),
    ], NOW);
    expect(radar.findings.map((f) => f.caseId)).toEqual(["big", "small"]);
    expect(radar.findings[0]).toMatchObject({ kind: "deal_gone_quiet", contact: "Kwame", value: 40000, quietDays: 20 });
    expect(radar.atStake).toEqual([{ currency: "GBP", value: 41000 }]);
    expect(radar.counts.deal_gone_quiet).toBe(2);
  });

  it("flags passed close dates and waiting packs, and skips won, lost and done work", () => {
    const radar = classifyMoneyRadar([
      row({ id: "slipped", fields: { expectedCloseDate: "2026-12-01" } }),
      row({ id: "pack", engagementStatus: "sent", engagementSentAt: daysAgo(9) }),
      row({ id: "nda", ndaStatus: "required", lastActivityAt: daysAgo(8) }),
      row({ id: "won", lastActivityAt: daysAgo(30), fields: { dealStatus: "Won" } }),
      row({ id: "done", lastActivityAt: daysAgo(30), stageKind: "done" }),
    ], NOW);
    const kinds = Object.fromEntries(radar.findings.map((f) => [f.caseId, f.kind]));
    expect(kinds).toEqual({ slipped: "close_date_passed", pack: "engagement_pack_waiting", nda: "nda_waiting" });
  });

  it("ignores the NDA default left by the Pipedrive import until a person sets it (GRE-8562)", () => {
    const imported = { ndaStatus: "required", fields: { pipedriveDealId: "4512", dealValue: 130000, dealCurrency: "GBP" } };
    const radar = classifyMoneyRadar([
      // Imported renewal, NDA untouched since the import: not an NDA wait.
      row({ ...imported, id: "renewal", caseKey: "pipedrive-4512", lastActivityAt: daysAgo(10) }),
      // Imported and quiet long enough: still shows, as a quiet deal.
      row({ ...imported, id: "cold-import", caseKey: "pipedrive-4513", lastActivityAt: daysAgo(20) }),
      // Imported, then a person set the NDA to required, and it is not signed.
      row({ ...imported, id: "person-set", caseKey: "pipedrive-4514", ndaStatusChangedAt: daysAgo(12), lastActivityAt: daysAgo(10) }),
      // A deal made in the app keeps the old rule.
      row({ id: "native", ndaStatus: "required", lastActivityAt: daysAgo(8) }),
    ], NOW);
    const kinds = Object.fromEntries(radar.findings.map((f) => [f.caseId, f.kind]));
    expect(kinds).toEqual({ "cold-import": "deal_gone_quiet", "person-set": "nda_waiting", native: "nda_waiting" });
    expect(radar.counts.nda_waiting).toBe(2);
  });

  it("does not call a deal quiet when it has a next step planned for today or later (GRE-8779)", () => {
    const imported = { caseKey: "pipedrive-4520", lastActivityAt: daysAgo(58) };
    const deal = { pipedriveDealId: "4520", dealValue: 130000, dealCurrency: "GBP" };
    const radar = classifyMoneyRadar([
      row({ ...imported, id: "future", fields: { ...deal, nextActivityDate: "2027-01-01" } }),
      row({ ...imported, id: "today", fields: { ...deal, nextActivityDate: "2026-12-11" } }),
      row({ ...imported, id: "past", fields: { ...deal, nextActivityDate: "2026-12-10" } }),
      row({ ...imported, id: "none", fields: deal }),
      row({ ...imported, id: "garbled", fields: { ...deal, nextActivityDate: "soon" } }),
      // A deal made in the app with no next step keeps the old rule.
      row({ id: "native", lastActivityAt: daysAgo(20) }),
    ], NOW);
    const kinds = Object.fromEntries(radar.findings.map((f) => [f.caseId, f.kind]));
    expect(kinds).toEqual({ past: "deal_gone_quiet", none: "deal_gone_quiet", garbled: "deal_gone_quiet", native: "deal_gone_quiet" });
  });

  it("skips imported cases with no real activity for over a year (GRE-8926)", () => {
    // Every imported case looks quiet since the import day, 54 days before NOW.
    const imported = (id: string, extra: Partial<MoneyRadarCase> = {}, fields: Record<string, unknown> = {}) =>
      row({ id, caseKey: `pipedrive-${id}`, lastActivityAt: daysAgo(54), ...extra, fields: { pipedriveDealId: id, ...fields } });
    const radar = classifyMoneyRadar([
      // A 2022 web form: created and last updated in Pipedrive years ago.
      imported("webform", {}, { addedOn: "2022-06-01", pipedriveUpdatedOn: "2023-01-10" }),
      // A lead past its close date whose last CRM activity is over a year old.
      row({
        id: "old-lead", caseKey: "pipedrive-lead-abc", lastActivityAt: daysAgo(54), crmLastActivityAt: new Date("2024-04-16T10:00:00Z"),
        fields: { pipedriveLeadId: "abc", addedOn: "2024-01-05", expectedCloseDate: "2024-04-02" },
      }),
      // Old Pipedrive dates, but a CRM activity 30 days ago: still live.
      imported("recent-crm", { crmLastActivityAt: daysAgo(30) }, { addedOn: "2022-06-01", pipedriveUpdatedOn: "2022-06-01" }),
      // Updated in Pipedrive 30 days before the import: still live, and its close date slipped.
      imported("recent-close", {}, { addedOn: "2023-01-01", pipedriveUpdatedOn: "2026-11-11", expectedCloseDate: "2026-11-30" }),
      // Imported with no real dates at all: keeps the current rules.
      imported("undated"),
      // A case made in the app with old-looking fields keeps the current rules.
      row({ id: "native", lastActivityAt: daysAgo(400), fields: { addedOn: "2022-06-01" } }),
    ], NOW);
    const kinds = Object.fromEntries(radar.findings.map((f) => [f.caseId, f.kind]));
    expect(kinds).toEqual({
      "recent-crm": "deal_gone_quiet",
      "recent-close": "close_date_passed",
      undated: "deal_gone_quiet",
      native: "deal_gone_quiet",
    });
  });

  it("counts unqualified £0 Admin-owned web-form leads instead of calling them quiet deals (GRE-9211)", () => {
    const webLead = (id: string, fields: Record<string, unknown> = {}, extra: Partial<MoneyRadarCase> = {}) =>
      row({
        id, caseKey: `pipedrive-${id}`, pipelineName: "Auto Generated Leads", stageName: "(4d) Web leads to qualify", lastActivityAt: daysAgo(54),
        ...extra,
        fields: { pipedriveDealId: id, dealValue: 0, dealOwner: "Admin", ...fields },
      });
    const radar = classifyMoneyRadar([
      webLead("trial"),
      webLead("no-owner", { dealOwner: null, dealValue: null }),
      // Matched on the Pipedrive stage alone, in another pipeline.
      webLead("pd-stage", { pipedriveStage: "Web leads to qualify" }, { pipelineName: "Sales", stageName: "Open" }),
      webLead("owned", { dealOwner: "Kwame Mensah" }),
      webLead("valued", { dealValue: 2500, dealCurrency: "GBP" }),
      // A case made in the app keeps the current rules.
      row({ id: "native", pipelineName: "Auto Generated Leads", stageName: "(4d) Web leads to qualify", lastActivityAt: daysAgo(20), fields: { dealOwner: "Admin" } }),
    ], NOW);
    const kinds = Object.fromEntries(radar.findings.map((f) => [f.caseId, f.kind]));
    expect(kinds).toEqual({ owned: "deal_gone_quiet", valued: "deal_gone_quiet", native: "deal_gone_quiet" });
    expect(radar.counts.lead_unqualified).toBe(3);
    expect(radar.counts.deal_gone_quiet).toBe(3);
  });

  it("counts an imported case's quiet days from its last real activity, not the import day (GRE-9211)", () => {
    const radar = classifyMoneyRadar([
      row({ id: "imported", caseKey: "pipedrive-77", lastActivityAt: daysAgo(54), fields: { pipedriveDealId: "77", addedOn: "2026-05-01", pipedriveUpdatedOn: "2026-08-16" } }),
      // A case made in the app keeps its own last activity.
      row({ id: "native", lastActivityAt: daysAgo(20), fields: { pipedriveUpdatedOn: "2026-08-16" } }),
    ], NOW);
    // 2026-08-16 (end of day) to 2026-12-11 05:30 is 116 whole days, not the 54 since the import.
    expect(radar.findings.find((f) => f.caseId === "imported")).toMatchObject({ kind: "deal_gone_quiet", quietDays: 116 });
    expect(radar.findings.find((f) => f.caseId === "native")).toMatchObject({ kind: "deal_gone_quiet", quietDays: 20 });
  });

  it("drops web-form test entries marked TEST PLEASE IGNORE (GRE-9324)", () => {
    const radar = classifyMoneyRadar([
      row({ id: "title", title: "Contact Form - ICANDY TEST PLEASE IGNORE", stageName: "Stand by", lastActivityAt: daysAgo(243) }),
      row({ id: "contact", title: "Contact Form - Website", lastActivityAt: daysAgo(30), fields: { contactName: "Test please ignore" } }),
      row({ id: "real", title: "Contact Form - Acme", lastActivityAt: daysAgo(30) }),
    ], NOW);
    expect(radar.findings.map((f) => f.caseId)).toEqual(["real"]);
  });
});

describe("relationship radar", () => {
  it("brings up clients nobody has touched in 45 days", () => {
    const radar = classifyMoneyRadar([], NOW, [
      { id: "o1", name: "Aura Bank", lastActivityAt: daysAgo(50) },
      { id: "o2", name: "Busy Ltd", lastActivityAt: daysAgo(10) },
    ]);
    expect(radar.findings).toHaveLength(1);
    expect(radar.findings[0]).toMatchObject({ kind: "client_gone_quiet", caseId: null, organisationId: "o1", quietDays: 50 });
    expect(radar.counts.client_gone_quiet).toBe(1);
  });

  it("skips imported clients with no person and no history, and dates the rest by their last real touch (GRE-9324)", () => {
    const imported = { imported: true, lastActivityAt: daysAgo(62) };
    const radar = classifyMoneyRadar([], NOW, [
      // Only a name from the import: nobody to write to and nothing to refer to.
      { ...imported, id: "empty", name: "Just Retirement", contactCount: 0, realLastActivityAt: null },
      // A real client with a contact and an old activity: still flagged, dated by that activity.
      { ...imported, id: "real", name: "Aura Bank", contactCount: 2, realLastActivityAt: daysAgo(200) },
      // History but no linked person: still flagged from the history, not the import.
      { ...imported, id: "history", name: "Corazon", contactCount: 0, realLastActivityAt: daysAgo(90) },
      // Recent real touch: not quiet even though the import looks old.
      { ...imported, id: "warm", name: "Busy Ltd", contactCount: 1, realLastActivityAt: daysAgo(5) },
    ]);
    expect(radar.findings.map((f) => [f.organisationId, f.quietDays])).toEqual([["real", 200], ["history", 90]]);
  });
});

describeEmbeddedPostgres("money radar scan", () => {
  const ctx = useEmbeddedPostgres("gsam-money-radar-", {
    resetEach: async (db) => {
      await db.delete(crmTimelineEntries);
      await db.delete(organisationContacts);
      await db.delete(pipelineCaseEvents);
      await db.delete(pipelineCases);
      await db.delete(pipelineStages);
      await db.delete(pipelines);
      await db.delete(organisations);
      await resetCompanyIssueFixtures(db);
    },
  });

  it("reads open cases with their latest event and skips done stages", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Radar");
    const [pipeline] = await ctx.db.insert(pipelines).values({ companyId, key: "sales", name: "Sales" }).returning();
    const [open, won] = await ctx.db.insert(pipelineStages).values([
      { pipelineId: pipeline!.id, key: "proposal", name: "Proposal", kind: "working", position: 1 },
      { pipelineId: pipeline!.id, key: "won", name: "Won", kind: "done", position: 2 },
    ]).returning();
    const old = new Date(Date.now() - 30 * 86_400_000);
    const [quiet, recent] = await ctx.db.insert(pipelineCases).values([
      { companyId, pipelineId: pipeline!.id, stageId: open!.id, caseKey: "q", title: "Quiet deal", fields: { dealValue: 5000, dealCurrency: "GBP" }, ndaStatus: "accepted", createdAt: old, updatedAt: old },
      { companyId, pipelineId: pipeline!.id, stageId: open!.id, caseKey: "r", title: "Recent event", fields: {}, ndaStatus: "accepted", createdAt: old, updatedAt: old },
      { companyId, pipelineId: pipeline!.id, stageId: won!.id, caseKey: "w", title: "Won deal", fields: {}, createdAt: old, updatedAt: old },
    ]).returning();
    await ctx.db.insert(pipelineCaseEvents).values({ companyId, caseId: recent!.id, type: "updated", actorType: "user", createdAt: new Date() });

    const [client] = await ctx.db.insert(organisations).values({ companyId, name: "Aura Bank", status: "client", updatedAt: new Date(Date.now() - 60 * 86_400_000) }).returning();
    await ctx.db.insert(organisations).values({ companyId, name: "Fresh Client", status: "client" });

    const radar = await moneyRadarService(ctx.db).scan(companyId);
    expect(radar.findings.filter((f) => f.caseId).map((f) => f.caseId)).toEqual([quiet!.id]);
    expect(radar.findings.filter((f) => !f.caseId).map((f) => f.organisationId)).toEqual([client!.id]);
    expect(radar.atStake).toEqual([{ currency: "GBP", value: 5000 }]);
  });

  it("dates an imported case by its CRM history, not the import day (GRE-8926)", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Radar");
    const [pipeline] = await ctx.db.insert(pipelines).values({ companyId, key: "leads", name: "Pipedrive leads" }).returning();
    const [stage] = await ctx.db.insert(pipelineStages).values({ pipelineId: pipeline!.id, key: "open", name: "Open", kind: "working", position: 1 }).returning();
    const imported = new Date(Date.now() - 59 * 86_400_000);
    const oldFields = { addedOn: "2022-06-01", pipedriveUpdatedOn: "2022-06-01" };
    const [dormant, live] = await ctx.db.insert(pipelineCases).values([
      { companyId, pipelineId: pipeline!.id, stageId: stage!.id, caseKey: "pipedrive-lead-a", title: "Old web form", fields: { pipedriveLeadId: "a", ...oldFields }, ndaStatus: "accepted", createdAt: imported, updatedAt: imported },
      { companyId, pipelineId: pipeline!.id, stageId: stage!.id, caseKey: "pipedrive-lead-b", title: "Still talking", fields: { pipedriveLeadId: "b", ...oldFields }, ndaStatus: "accepted", createdAt: imported, updatedAt: imported },
    ]).returning();
    await ctx.db.insert(crmTimelineEntries).values([
      { companyId, source: "pipedrive", externalId: "1", kind: "note", caseId: dormant!.id, occurredAt: new Date("2023-02-01T00:00:00Z") },
      { companyId, source: "pipedrive", externalId: "2", kind: "activity", caseId: live!.id, occurredAt: new Date(Date.now() - 30 * 86_400_000) },
    ]);

    const radar = await moneyRadarService(ctx.db).scan(companyId);
    expect(radar.findings.map((f) => [f.caseId, f.kind])).toEqual([[live!.id, "deal_gone_quiet"]]);
  });

  it("leaves out imported clients with no person and no history (GRE-9324)", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Radar");
    const imported = new Date(Date.now() - 62 * 86_400_000);
    const [empty, real] = await ctx.db.insert(organisations).values([
      { companyId, name: "Imported Shell", status: "client", source: "pipedrive", externalId: "1", updatedAt: imported },
      { companyId, name: "Imported Real", status: "client", source: "pipedrive", externalId: "2", updatedAt: imported },
    ]).returning();
    await ctx.db.insert(organisationContacts).values({ companyId, organisationId: real!.id, name: "Ama", source: "pipedrive", externalId: "p1" });
    await ctx.db.insert(crmTimelineEntries).values({ companyId, source: "pipedrive", externalId: "a1", kind: "activity", organisationId: real!.id, occurredAt: new Date(Date.now() - 200 * 86_400_000) });

    const radar = await moneyRadarService(ctx.db).scan(companyId);
    expect(radar.findings.map((f) => [f.organisationId, f.quietDays])).toEqual([[real!.id, 200]]);
    expect(radar.findings.some((f) => f.organisationId === empty!.id)).toBe(false);
  });

  it("does not count the import's own events on an imported won deal as a touch (GRE-9429)", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Radar");
    const imported = new Date(Date.now() - 63 * 86_400_000);
    const [pipeline] = await ctx.db.insert(pipelines).values({ companyId, key: "pipeline", name: "Pipeline" }).returning();
    const [won] = await ctx.db.insert(pipelineStages).values({ pipelineId: pipeline!.id, key: "won", name: "Won", kind: "done", position: 2 }).returning();
    const [shell, real, edited] = await ctx.db.insert(organisations).values([
      { companyId, name: "Just Retirement", status: "client", source: "pipedrive", externalId: "1", updatedAt: imported },
      { companyId, name: "Imported Real", status: "client", source: "pipedrive", externalId: "2", updatedAt: imported },
      { companyId, name: "Moved By Us", status: "client", source: "pipedrive", externalId: "3", updatedAt: imported },
    ]).returning();
    // 0 people, 0 activities, 1 imported won deal: the import wrote its events as the person who ran it.
    const deal = (key: string, organisationId: string) => ({
      companyId, pipelineId: pipeline!.id, stageId: won!.id, caseKey: key, title: `${key} deal`, organisationId,
      terminalKind: "done", fields: { pipedriveDealId: key, dealStatus: "Won" }, createdAt: imported, updatedAt: imported,
    });
    const [shellDeal, , editedDeal] = await ctx.db.insert(pipelineCases).values([
      deal("pipedrive-4250", shell!.id),
      deal("pipedrive-4251", real!.id),
      deal("pipedrive-4252", edited!.id),
    ]).returning();
    await ctx.db.insert(pipelineCaseEvents).values([
      { companyId, caseId: shellDeal!.id, type: "ingested", actorType: "user", actorUserId: "john", createdAt: imported },
      { companyId, caseId: shellDeal!.id, type: "transitioned", actorType: "user", actorUserId: "john", payload: { reason: "Moved in Pipedrive" }, createdAt: imported },
      // A person really acting on an imported deal still counts.
      { companyId, caseId: editedDeal!.id, type: "transitioned", actorType: "user", actorUserId: "john", payload: { reason: null }, createdAt: new Date(Date.now() - 50 * 86_400_000) },
    ]);
    await ctx.db.insert(organisationContacts).values({ companyId, organisationId: real!.id, name: "Ama", source: "pipedrive", externalId: "p1" });
    await ctx.db.insert(crmTimelineEntries).values({ companyId, source: "pipedrive", externalId: "a1", kind: "activity", organisationId: real!.id, occurredAt: new Date(Date.now() - 200 * 86_400_000) });

    const radar = await moneyRadarService(ctx.db).scan(companyId);
    expect(radar.findings.map((f) => [f.organisationId, f.quietDays])).toEqual([[real!.id, 200], [edited!.id, 50]]);
  });
});
