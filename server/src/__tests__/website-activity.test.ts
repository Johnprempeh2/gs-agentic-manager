import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, companies, companyMemberships, createDb, principalPermissionGrants, websiteActivityCursors, websiteActivityEvents, websiteSite } from "@greatstone/db";
import type { WebsiteActivityBatch, WebsiteActivityEvent } from "@greatstone/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { websiteActivityService } from "../services/website/activity.js";
import { websiteDataBridgeRoutes } from "../routes/website-data-bridge.js";
import { errorHandler } from "../middleware/error-handler.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { setWebsiteViewSwitch } from "./helpers/website-view-switch.js";

const embedded = await getEmbeddedPostgresTestSupport();
const describeDb = embedded.supported ? describe.sequential : describe.skip;

describeDb("website activity pull", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("website-activity-");
    db = createDb(tempDb.connectionString);
  });
  afterAll(async () => { await tempDb?.cleanup(); });

  async function site() {
    const [company] = await db.insert(companies).values({ name: "Test", issuePrefix: `T${randomUUID().slice(0, 6).toUpperCase()}` }).returning();
    const [row] = await db.insert(websiteSite).values({ companyId: company!.id, name: "Test", domain: "example.test", netlifySiteId: randomUUID() }).returning();
    return row!;
  }
  const organisationId = randomUUID();
  function event(sequence: number, id = randomUUID()): WebsiteActivityEvent {
    return { sequence: String(sequence), id, organisationId, kind: "interview.started", subjectId: `interview:${sequence}`,
      label: "Interview started", occurredAt: "2026-10-25T12:00:00.000Z" };
  }
  function batch(items: WebsiteActivityEvent[], cursor: string): WebsiteActivityBatch {
    return { items, nextCursor: items.at(-1)?.sequence ?? cursor };
  }

  it("commits ordered pages and resumes after the durable cursor", async () => {
    const row = await site();
    const calls: string[] = [];
    const service = websiteActivityService(db, { read: async (_site, cursor) => {
      calls.push(cursor);
      return cursor === "0" ? batch([event(1), event(2)], cursor)
        : cursor === "2" ? batch([event(3)], cursor) : batch([], cursor);
    } });
    expect(await service.pullSite(row)).toBe(2);
    expect(await service.pullSite(row)).toBe(1);
    expect(await service.pullSite(row)).toBe(0);
    expect(calls).toEqual(["0", "2", "3"]);
    const events = await db.select().from(websiteActivityEvents).where(eq(websiteActivityEvents.siteId, row.id)).orderBy(asc(websiteActivityEvents.sequence));
    expect(events.map((item) => Number(item.sequence))).toEqual([1, 2, 3]);
    expect((await service.list(row.companyId, organisationId)).items.map((item) => item.sequence)).toEqual(["3", "2", "1"]);
  });

  it("rejects a source gap without advancing the cursor, then replays the filled page", async () => {
    const row = await site();
    let gap = true;
    const service = websiteActivityService(db, { read: async (_site, cursor) => cursor === "0"
      ? batch(gap ? [event(1), event(3)] : [event(1), event(2), event(3)], cursor)
      : batch([], cursor) });
    await expect(service.pullSite(row)).rejects.toThrow(/skips a source sequence/);
    expect(await db.select().from(websiteActivityEvents).where(eq(websiteActivityEvents.siteId, row.id))).toHaveLength(0);
    const [cursorBeforeReplay] = await db.select().from(websiteActivityCursors).where(eq(websiteActivityCursors.siteId, row.id));
    expect(cursorBeforeReplay!.sequence).toBe(0n);
    gap = false;
    expect(await service.pullSite(row)).toBe(3);
    const [cursorAfterReplay] = await db.select().from(websiteActivityCursors).where(eq(websiteActivityCursors.siteId, row.id));
    expect(cursorAfterReplay!.sequence).toBe(3n);
  });

  it("rejects a skipped cursor and leaves the page replayable", async () => {
    const row = await site();
    const service = websiteActivityService(db, { read: async () => ({ items: [event(1)], nextCursor: "2" }) });
    await expect(service.pullSite(row)).rejects.toThrow(/cursor/);
    expect(await db.select().from(websiteActivityEvents).where(eq(websiteActivityEvents.siteId, row.id))).toHaveLength(0);
    const [cursor] = await db.select().from(websiteActivityCursors).where(eq(websiteActivityCursors.siteId, row.id));
    expect(cursor!.sequence).toBe(0n);
  });

  it("refuses an unordered page without saving a partial stream", async () => {
    const row = await site();
    const service = websiteActivityService(db, { read: async () => batch([event(1), event(1)], "0") });
    await expect(service.pullSite(row)).rejects.toThrow(/unordered/);
    expect(await db.select().from(websiteActivityEvents).where(eq(websiteActivityEvents.siteId, row.id))).toHaveLength(0);
  });

  it("rolls back duplicate source IDs and keeps the prior cursor", async () => {
    const row = await site();
    const id = randomUUID();
    let page = 0;
    const service = websiteActivityService(db, { read: async (_site, cursor) => {
      page += 1;
      return page === 1 ? batch([event(1, id)], cursor) : batch([event(2, id)], cursor);
    } });
    expect(await service.pullSite(row)).toBe(1);
    await expect(service.pullSite(row)).rejects.toThrow();
    const [cursor] = await db.select().from(websiteActivityCursors).where(and(
      eq(websiteActivityCursors.companyId, row.companyId), eq(websiteActivityCursors.siteId, row.id),
    ));
    expect(cursor!.sequence).toBe(1n);
    expect(await db.select().from(websiteActivityEvents).where(eq(websiteActivityEvents.siteId, row.id))).toHaveLength(1);
  });

  it("pages by source sequence when event timestamps differ", async () => {
    const row = await site();
    const events = Array.from({ length: 101 }, (_, index) => ({ ...event(index + 1),
      occurredAt: index % 2 === 0 ? "2026-10-25T12:00:00.000Z" : "2026-10-24T12:00:00.000Z" }));
    const service = websiteActivityService(db, { read: async (_site, cursor) => cursor === "0"
      ? batch(events.slice(0, 100), cursor) : batch(events.slice(100), cursor) });
    expect(await service.pullSite(row)).toBe(101);
    const first = await service.list(row.companyId, organisationId);
    expect(first.items).toHaveLength(100);
    expect(first.nextCursor).not.toBeNull();
    const [sequence, siteId] = JSON.parse(Buffer.from(first.nextCursor!, "base64url").toString("utf8")) as [string, string];
    const second = await service.list(row.companyId, organisationId, { siteId, sequence: BigInt(sequence) });
    expect([...first.items, ...second.items].map((item) => item.sequence))
      .toEqual(Array.from({ length: 101 }, (_, index) => String(101 - index)));
    expect(second.items.map((item) => item.sequence)).toEqual(["1"]);
    expect(second.nextCursor).toBeNull();
  });

  it("requires website:view and returns events only from sites in the caller's scope", async () => {
    await instanceSettingsService(db).updateExperimental({ enableWebsiteView: true });
    const first = await site();
    const [second] = await db.insert(websiteSite).values({ companyId: first.companyId, name: "Other", domain: "other.test", netlifySiteId: randomUUID() }).returning();
    const [agent] = await db.insert(agents).values({ companyId: first.companyId, name: "Viewer", role: "engineer", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    await db.insert(companyMemberships).values({ companyId: first.companyId, principalType: "agent", principalId: agent!.id, status: "active", membershipRole: "member" });
    const actor = { type: "agent" as const, agentId: agent!.id, companyId: first.companyId, source: "agent_key" as const };
    const app = express();
    app.use((req, _res, next) => { req.actor = actor; next(); });
    app.use("/api", websiteDataBridgeRoutes(db));
    app.use(errorHandler);
    const path = `/api/companies/${first.companyId}/website/activity/${organisationId}`;
    const firstEvent = event(1);
    const secondEvent = event(2);
    await db.insert(websiteActivityEvents).values([
      { companyId: first.companyId, siteId: first.id, sequence: 1n, id: firstEvent.id, organisationId, kind: firstEvent.kind, subjectId: firstEvent.subjectId, label: firstEvent.label, occurredAt: new Date(firstEvent.occurredAt) },
      { companyId: first.companyId, siteId: second!.id, sequence: 2n, id: secondEvent.id, organisationId, kind: secondEvent.kind, subjectId: secondEvent.subjectId, label: secondEvent.label, occurredAt: new Date(secondEvent.occurredAt) },
    ]);
    await request(app).get(path).expect(403);
    await db.insert(principalPermissionGrants).values({ companyId: first.companyId, principalType: "agent", principalId: agent!.id, permissionKey: "website:view", scope: { siteIds: [first.id] } });
    const allowed = await request(app).get(path).expect(200);
    expect(allowed.body.items.map((item: { siteId: string }) => item.siteId)).toEqual([first.id]);
    const afterSecond = Buffer.from(JSON.stringify(["2", first.id])).toString("base64url");
    const paged = await request(app).get(path).query({ cursor: afterSecond }).expect(200);
    expect(paged.body.items.map((item: { sequence: string }) => item.sequence)).toEqual(["1"]);
    // GRE-7702: a stored "off" is ignored; a client install without the signed key turns it off.
    setWebsiteViewSwitch(false);
    try {
      const disabled = await request(app).get(path).expect(403);
      expect(disabled.body.details?.code ?? disabled.body.code).toBe("not_entitled");
    } finally {
      setWebsiteViewSwitch(true);
    }
  });
});
