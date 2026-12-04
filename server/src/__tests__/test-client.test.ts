import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  companies,
  createDb,
  crmTimelineEntries,
  organisationContacts,
  organisations,
  pipelineCaseEvents,
  pipelineCases,
  pipelineStages,
  pipelines,
} from "@greatstone/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "@greatstone/db/test-embedded-postgres";
import type { NeedsMe } from "@greatstone/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { pipelineRoutes } from "../routes/pipelines.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { morningSummaryService } from "../services/morning-summary.js";
import { quietClientsService } from "../services/quiet-clients.js";
import { GREATSTONE_TEST_CLIENT, resetTestClient, TestClientMarkerError } from "../services/test-client.js";
import { weeklyReportService } from "../services/weekly-report.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

const noNeeds = async (): Promise<NeedsMe> => ({
  companyId: "c", generatedAt: "", count: 0, decisionCount: 0, assignedTaskCount: 0, decisions: [], assignedTasks: [], overdueWaits: [],
} as unknown as NeedsMe);

describeEmbeddedPostgres("Greatstone Test Client (GRE-2646)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let home: string;
  const now = new Date("2026-12-03T09:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  beforeAll(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "gsam-test-client-"));
    vi.stubEnv("GSAM_HOME", home);
    database = await startEmbeddedPostgresTestDatabase("gsam-test-client-db-");
    db = createDb(database.connectionString);
  }, 90000);
  afterAll(async () => {
    await database?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  async function createCompany() {
    const [company] = await db
      .insert(companies)
      .values({ name: "Greatstone", issuePrefix: `T${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}` })
      .returning();
    return company!.id;
  }

  /** One real client and the test client, each with the same open, won and moved deals. */
  async function seedRealAndTest(companyId: string) {
    const [real] = await db.insert(organisations).values({ companyId, name: "Heron Ltd", status: "client" }).returning();
    const test = await resetTestClient(db, { companyId });
    const [pipeline] = await db
      .insert(pipelines)
      .values({ companyId, key: "deals", name: "Deals", requiresOrganisation: true })
      .returning();
    const [lead, won] = await db
      .insert(pipelineStages)
      .values([
        { pipelineId: pipeline!.id, key: "lead", name: "Lead", kind: "working", position: 0 },
        { pipelineId: pipeline!.id, key: "won", name: "Won", kind: "done", position: 1 },
      ])
      .returning();
    const deal = (organisationId: string, key: string) => [
      {
        companyId, pipelineId: pipeline!.id, stageId: lead!.id, organisationId, caseKey: `${key}-open`, title: `${key} open`, createdAt: daysAgo(2),
        fields: { dealStatus: "open", dealValue: 1000, dealCurrency: "GBP", nextActivityDate: "2026-12-01", expectedCloseDate: "2026-12-10" },
      },
      {
        companyId, pipelineId: pipeline!.id, stageId: won!.id, organisationId, caseKey: `${key}-won`, title: `${key} won`, createdAt: daysAgo(40),
        terminalKind: "done", terminalAt: daysAgo(0.5), fields: { dealValue: 500, dealCurrency: "GBP", wonOn: "2026-12-02" },
      },
    ];
    const cases = await db.insert(pipelineCases).values([...deal(real!.id, "real"), ...deal(test.organisationId, "test")]).returning();
    await db.insert(pipelineCaseEvents).values(
      cases.filter((row) => row.terminalKind === "done").map((row) => ({
        companyId, caseId: row.id, type: "transitioned", actorType: "user", fromStageId: lead!.id, toStageId: won!.id, createdAt: daysAgo(1),
      })),
    );
    await db.insert(crmTimelineEntries).values([
      { companyId, source: "pipedrive", externalId: `r-${randomUUID()}`, kind: "note", body: "Real note", occurredAt: daysAgo(1), organisationId: real!.id },
      { companyId, source: "pipedrive", externalId: `t-${randomUUID()}`, kind: "note", body: "Test note", occurredAt: daysAgo(1), organisationId: test.organisationId },
    ]);
    return { realId: real!.id, testId: test.organisationId, pipelineId: pipeline!.id };
  }

  it("mirrors the website test customer by id, with people linked by website user id and no email", async () => {
    const companyId = await createCompany();
    const result = await resetTestClient(db, { companyId });

    const [org] = await db.select().from(organisations).where(eq(organisations.id, result.organisationId));
    expect(org).toMatchObject({
      name: GREATSTONE_TEST_CLIENT.name,
      websiteOrganisationId: GREATSTONE_TEST_CLIENT.websiteOrganisationId,
      isTestClient: true,
      email: null,
    });
    const contacts = await db.select().from(organisationContacts).where(eq(organisationContacts.organisationId, org!.id));
    expect(contacts.map((contact) => contact.websiteUserId).sort()).toEqual(
      GREATSTONE_TEST_CLIENT.people.map((person) => person.websiteUserId).sort(),
    );
    expect(contacts.every((contact) => contact.email === null && contact.phone === null)).toBe(true);
  });

  it("resets only the test client: its cases and contacts go, a real client's stay", async () => {
    const companyId = await createCompany();
    const { realId, testId } = await seedRealAndTest(companyId);

    const dry = await resetTestClient(db, { companyId, dryRun: true });
    expect(dry).toMatchObject({ organisationId: testId, created: false, casesRemoved: 2, contactsRemoved: 6 });
    expect(await db.select().from(pipelineCases).where(eq(pipelineCases.organisationId, testId))).toHaveLength(2);

    const result = await resetTestClient(db, { companyId });
    expect(result).toMatchObject({ organisationId: testId, casesRemoved: 2, contactsRemoved: 6, contactsAdded: 6 });
    expect(await db.select().from(pipelineCases).where(eq(pipelineCases.organisationId, testId))).toHaveLength(0);
    expect(await db.select().from(pipelineCases).where(eq(pipelineCases.organisationId, realId))).toHaveLength(2);
    expect(await db.select().from(organisationContacts).where(eq(organisationContacts.organisationId, testId))).toHaveLength(6);
  });

  it("fails closed: refuses a website customer without the marker, or a real organisation holding the link", async () => {
    const companyId = await createCompany();
    const id = GREATSTONE_TEST_CLIENT.websiteOrganisationId;
    await expect(resetTestClient(db, { companyId, customer: { id } })).rejects.toThrow(TestClientMarkerError);
    await expect(resetTestClient(db, { companyId, customer: { id, is_test_client: "true" } })).rejects.toThrow(TestClientMarkerError);
    await expect(resetTestClient(db, { companyId, customer: { id: randomUUID(), is_test_client: true } })).rejects.toThrow(TestClientMarkerError);
    expect(await db.select().from(organisations).where(eq(organisations.companyId, companyId))).toHaveLength(0);

    await db.insert(organisations).values({ companyId, name: "Linked by hand", websiteOrganisationId: id });
    await expect(resetTestClient(db, { companyId, customer: { id, is_test_client: true } })).rejects.toThrow(/not marked as the test client/);
  });

  it("leaves the test client out of the weekly report and the morning summary", async () => {
    const companyId = await createCompany();
    await seedRealAndTest(companyId);

    const report = await weeklyReportService(db, { buildNeedsMe: noNeeds }).build(companyId, "john", now);
    expect(report.pipeline).toMatchObject({ added: 1, moved: 1, won: 1, lost: 0 });
    expect(report.pipeline.moves.map((move) => move.title)).toEqual(["real won"]);

    const summary = await morningSummaryService(db, { buildNeedsMe: noNeeds }).build(companyId, "john", now);
    expect(summary.deals).toMatchObject({ won: 1, lost: 0 });
    expect(summary.deals.items.map((deal) => deal.title)).toEqual(["real won"]);
    expect(summary.dealNextSteps.count).toBe(1);
  });

  it("leaves the test client out of the CRM pipeline reports", async () => {
    const companyId = await createCompany();
    await seedRealAndTest(companyId);
    const reports = quietClientsService(db);

    const pipeline = await reports.pipelineSummary(companyId, { limit: 10 });
    expect(pipeline.total).toBe(1);
    expect(pipeline.valueByCurrency).toEqual([{ currency: "GBP", value: 1000, count: 1 }]);

    const closing = await reports.closing(companyId, { days: 30, limit: 10, now });
    expect(closing.deals.map((deal) => deal.title)).toEqual(["real open"]);

    const wonLost = await reports.wonLost(companyId, { days: 30, limit: 10, now });
    expect(wonLost.won.count).toBe(1);
    expect(wonLost.won.deals.map((deal) => deal.title)).toEqual(["real won"]);

    const quiet = await reports.list(companyId, { days: 0, limit: 10, now });
    expect(quiet.clients.map((client) => client.title)).toEqual(["real open"]);

    const activity = await reports.recentActivity(companyId, { days: 7, limit: 10, now });
    expect(activity).toMatchObject({ total: 1, clientCount: 1 });
  });

  it("fails closed on totals: an organisation linked to the test customer counts as the test client even unmarked", async () => {
    const companyId = await createCompany();
    const { testId } = await seedRealAndTest(companyId);
    await db.update(organisations).set({ isTestClient: false }).where(eq(organisations.id, testId));

    const pipeline = await quietClientsService(db).pipelineSummary(companyId, { limit: 10 });
    expect(pipeline.total).toBe(1);
  });

  it("marks test client rows on the board's case list so the UI totals can skip them (GRE-7004)", async () => {
    await instanceSettingsService(db).updateExperimental({ enablePipelines: true });
    const companyId = await createCompany();
    const { testId, pipelineId } = await seedRealAndTest(companyId);
    const [unlinked] = await db.select().from(pipelineCases).where(eq(pipelineCases.caseKey, "real-open"));
    await db.insert(pipelineCases).values({
      companyId, pipelineId, stageId: unlinked!.stageId, caseKey: "no-org", title: "no org", fields: { dealValue: 10, dealCurrency: "GBP" },
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = { type: "board", userId: "board-user", source: "local_implicit", isInstanceAdmin: true };
      next();
    });
    app.use("/api", pipelineRoutes(db, { heartbeat: { wakeup: async () => null } }));
    app.use(errorHandler);

    const list = async () => {
      const res = await request(app).get(`/api/pipelines/${pipelineId}/cases`);
      expect(res.status).toBe(200);
      return Object.fromEntries((res.body as Array<{ case: { title: string }; isTestClient: boolean }>).map((row) => [row.case.title, row.isTestClient]));
    };
    expect(await list()).toEqual({ "real open": false, "real won": false, "test open": true, "test won": true, "no org": false });

    // Fail closed: still the test client when linked to the website customer but unmarked.
    await db.update(organisations).set({ isTestClient: false }).where(eq(organisations.id, testId));
    expect((await list())["test open"]).toBe(true);
  });
});
