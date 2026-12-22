import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  companies,
  authUsers,
  companyMemberships,
  createDb,
  heartbeatRuns,
  instanceSettings,
  organisationContacts,
  organisations,
  principalPermissionGrants,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { errorHandler } from "../middleware/error-handler.js";
import { organisationRoutes } from "../routes/organisations.js";
import { instanceSettingsService } from "../services/instance-settings.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe.sequential : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres organisation route tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("organisation routes (GRE-1477)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-organisations-routes-");
    db = createDb(tempDb.connectionString);
  });

  beforeEach(async () => {
    await instanceSettingsService(db).updateExperimental({ enablePipelines: true });
  });

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(organisationContacts);
    await db.delete(organisations);
    await db.delete(principalPermissionGrants);
    await db.delete(companyMemberships);
    await db.delete(authUsers);
    await db.delete(heartbeatRuns);
    await db.delete(agents);
    await db.delete(companies);
    await db.delete(instanceSettings);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  const admin: Express.Request["actor"] = {
    type: "board",
    userId: "board-user",
    source: "local_implicit",
    isInstanceAdmin: true,
  };

  function app(actor: Express.Request["actor"] = admin) {
    const instance = express();
    instance.use(express.json());
    instance.use((req, _res, next) => {
      req.actor = actor;
      next();
    });
    instance.use("/api", organisationRoutes(db));
    instance.use(errorHandler);
    return instance;
  }

  async function seedCompany(name = "Greatstone") {
    const [company] = await db
      .insert(companies)
      .values({ name, issuePrefix: `O${randomUUID().replace(/-/g, "").slice(0, 5).toUpperCase()}` })
      .returning();
    return company!.id;
  }

  async function seedMember(companyId: string, role: "owner" | "operator" | "viewer") {
    const userId = `user-${randomUUID().slice(0, 8)}`;
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: userId,
      status: "active",
      membershipRole: role,
    });
    return {
      type: "board",
      userId,
      source: "session",
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole: role, status: "active" }],
      isInstanceAdmin: false,
    } as Express.Request["actor"];
  }

  async function seedAgent(companyId: string, grants: Array<{ key: string; scope: Record<string, unknown> | null }>) {
    const [agent] = await db
      .insert(agents)
      .values({ companyId, name: `Sales ${randomUUID().slice(0, 4)}`, role: "engineer", adapterType: "codex_local" })
      .returning();
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "agent",
      principalId: agent!.id,
      status: "active",
      membershipRole: "member",
    });
    for (const grant of grants) {
      await db.insert(principalPermissionGrants).values({
        companyId,
        principalType: "agent",
        principalId: agent!.id,
        permissionKey: grant.key,
        scope: grant.scope,
      });
    }
    const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId: agent!.id }).returning();
    return {
      type: "agent",
      agentId: agent!.id,
      companyId,
      runId: run!.id,
      source: "agent_key",
    } as Express.Request["actor"];
  }

  async function createOrganisation(companyId: string, body: Record<string, unknown>) {
    const res = await request(app()).post(`/api/companies/${companyId}/organisations`).send(body);
    expect(res.status).toBe(201);
    return res.body as { id: string };
  }

  it("creates, lists with key contacts, reads, updates and archives an organisation", async () => {
    const companyId = await seedCompany();
    const acme = await createOrganisation(companyId, {
      name: "Acme Mining",
      industry: "Mining",
      country: "Ghana",
      countryOwner: "Ama",
      status: "prospect",
      website: "",
    });
    await createOrganisation(companyId, { name: "Blue Bank", country: "Kenya", status: "client" });

    const key = await request(app())
      .post(`/api/companies/${companyId}/organisations/${acme.id}/contacts`)
      .send({ name: "Kofi Mensah", role: "CEO", email: "kofi@example.com", isKeyContact: true });
    expect(key.status).toBe(201);
    await request(app())
      .post(`/api/companies/${companyId}/organisations/${acme.id}/contacts`)
      .send({ name: "Esi Owusu", role: "Analyst" })
      .expect(201);

    const list = await request(app()).get(`/api/companies/${companyId}/organisations`);
    expect(list.status).toBe(200);
    expect(list.body.map((row: { name: string }) => row.name)).toEqual(["Acme Mining", "Blue Bank"]);
    expect(list.body[0]).toMatchObject({
      industry: "Mining",
      country: "Ghana",
      countryOwner: "Ama",
      status: "prospect",
      website: null,
      source: "manual",
      contactCount: 2,
      keyContacts: [{ name: "Kofi Mensah", role: "CEO", email: "kofi@example.com" }],
    });

    const detail = await request(app()).get(`/api/companies/${companyId}/organisations/${acme.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.contacts.map((contact: { name: string }) => contact.name)).toEqual(["Kofi Mensah", "Esi Owusu"]);

    const updated = await request(app())
      .patch(`/api/companies/${companyId}/organisations/${acme.id}`)
      .send({ status: "client", notes: "Signed in October" });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ status: "client", notes: "Signed in October", country: "Ghana" });

    const archived = await request(app()).post(`/api/companies/${companyId}/organisations/${acme.id}/archive`);
    expect(archived.status).toBe(200);
    expect(archived.body.archivedAt).toEqual(expect.any(String));

    const afterArchive = await request(app()).get(`/api/companies/${companyId}/organisations`);
    expect(afterArchive.body.map((row: { name: string }) => row.name)).toEqual(["Blue Bank"]);
    const withArchived = await request(app()).get(`/api/companies/${companyId}/organisations?includeArchived=true`);
    expect(withArchived.body).toHaveLength(2);

    const restored = await request(app())
      .patch(`/api/companies/${companyId}/organisations/${acme.id}`)
      .send({ archived: false });
    expect(restored.body.archivedAt).toBeNull();

    const actions = await db.select({ action: activityLog.action }).from(activityLog);
    expect(actions.map((row) => row.action)).toEqual(
      expect.arrayContaining(["organisation.created", "organisation.updated", "organisation.archived", "organisation.contact_created"]),
    );
  });

  it("links the country owner to an active member and keeps their name for search", async () => {
    const companyId = await seedCompany();
    const owner = await seedMember(companyId, "operator");
    const ownerId = (owner as { userId: string }).userId;
    const now = new Date();
    await db.insert(authUsers).values({ id: ownerId, name: "Ama Owusu", email: "ama@example.com", createdAt: now, updatedAt: now });
    const http = request(app());

    const created = await http
      .post(`/api/companies/${companyId}/organisations`)
      .send({ name: "Acme", countryOwner: "someone else", countryOwnerUserId: ownerId })
      .expect(201);
    expect(created.body).toMatchObject({ countryOwnerUserId: ownerId, countryOwner: "Ama Owusu" });
    const found = await http.get(`/api/companies/${companyId}/organisations`).query({ q: "Ama" }).expect(200);
    expect(JSON.stringify(found.body)).toContain("Acme");

    // Someone outside the company, or a suspended member, cannot own it.
    await http
      .patch(`/api/companies/${companyId}/organisations/${created.body.id}`)
      .send({ countryOwnerUserId: "not-a-member" })
      .expect(422);

    // Unlinking keeps a typed name.
    const unlinked = await http
      .patch(`/api/companies/${companyId}/organisations/${created.body.id}`)
      .send({ countryOwnerUserId: null, countryOwner: "Kofi (Pipedrive)" })
      .expect(200);
    expect(unlinked.body).toMatchObject({ countryOwnerUserId: null, countryOwner: "Kofi (Pipedrive)" });
  });

  it("searches by name, country and contact name, and filters by status", async () => {
    const companyId = await seedCompany();
    const acme = await createOrganisation(companyId, { name: "Acme Mining", country: "Ghana", status: "prospect" });
    await createOrganisation(companyId, { name: "Blue Bank", country: "Kenya", status: "client" });
    await request(app())
      .post(`/api/companies/${companyId}/organisations/${acme.id}/contacts`)
      .send({ name: "Kofi Mensah" })
      .expect(201);

    const names = async (query: string) =>
      (await request(app()).get(`/api/companies/${companyId}/organisations${query}`)).body.map(
        (row: { name: string }) => row.name,
      );
    expect(await names("?q=bank")).toEqual(["Blue Bank"]);
    expect(await names("?q=ghana")).toEqual(["Acme Mining"]);
    expect(await names("?q=kofi")).toEqual(["Acme Mining"]);
    expect(await names("?q=100%25")).toEqual([]);
    expect(await names("?status=client")).toEqual(["Blue Bank"]);
    expect(await names("?status=client&q=acme")).toEqual([]);

    const bad = await request(app()).get(`/api/companies/${companyId}/organisations?status=lead`);
    expect(bad.status).toBe(400);
  });

  it("keeps each company's organisations to itself", async () => {
    const companyA = await seedCompany("Company A");
    const companyB = await seedCompany("Company B");
    const acme = await createOrganisation(companyA, { name: "Acme Mining" });
    const memberOfB = await seedMember(companyB, "owner");

    // A member of B cannot list A's organisations.
    const list = await request(app(memberOfB)).get(`/api/companies/${companyA}/organisations`);
    expect(list.status).toBe(403);

    // Using B's company id with A's organisation id answers 404 for reads and writes.
    const read = await request(app(memberOfB)).get(`/api/companies/${companyB}/organisations/${acme.id}`);
    expect(read.status).toBe(404);
    const patch = await request(app(memberOfB))
      .patch(`/api/companies/${companyB}/organisations/${acme.id}`)
      .send({ name: "Hijacked" });
    expect(patch.status).toBe(404);
    const archive = await request(app(memberOfB)).post(`/api/companies/${companyB}/organisations/${acme.id}/archive`);
    expect(archive.status).toBe(404);
    const contact = await request(app(memberOfB))
      .post(`/api/companies/${companyB}/organisations/${acme.id}/contacts`)
      .send({ name: "Spy" });
    expect(contact.status).toBe(404);

    // An agent of B cannot reach company A at all.
    const agentOfB = await seedAgent(companyB, [{ key: "pipelines:cases", scope: null }]);
    const agentRead = await request(app(agentOfB)).get(`/api/companies/${companyA}/organisations/${acme.id}`);
    expect(agentRead.status).toBe(403);

    const [row] = await db.select().from(organisations);
    expect(row!.name).toBe("Acme Mining");
    expect(await db.select().from(organisationContacts)).toHaveLength(0);
  });

  it("lets viewers read but only Work-cases holders write", async () => {
    const companyId = await seedCompany();
    const acme = await createOrganisation(companyId, { name: "Acme Mining" });

    const viewer = await seedMember(companyId, "viewer");
    expect((await request(app(viewer)).get(`/api/companies/${companyId}/organisations`)).status).toBe(200);
    expect(
      (await request(app(viewer)).post(`/api/companies/${companyId}/organisations`).send({ name: "Nope" })).status,
    ).toBe(403);

    const operator = await seedMember(companyId, "operator");
    expect(
      (await request(app(operator)).post(`/api/companies/${companyId}/organisations`).send({ name: "Op Co" })).status,
    ).toBe(201);

    const plainAgent = await seedAgent(companyId, []);
    expect((await request(app(plainAgent)).get(`/api/companies/${companyId}/organisations`)).status).toBe(200);
    const denied = await request(app(plainAgent))
      .patch(`/api/companies/${companyId}/organisations/${acme.id}`)
      .send({ status: "client" });
    expect(denied.status).toBe(403);
    expect(denied.body.details).toMatchObject({ code: "crm_write_forbidden" });

    // Work cases on one pipeline only is not enough: organisations span all pipelines.
    const scopedAgent = await seedAgent(companyId, [{ key: "pipelines:cases", scope: { pipelineIds: [randomUUID()] } }]);
    expect(
      (await request(app(scopedAgent)).post(`/api/companies/${companyId}/organisations`).send({ name: "Scoped" })).status,
    ).toBe(403);

    const crmAgent = await seedAgent(companyId, [{ key: "pipelines:cases", scope: null }]);
    const created = await request(app(crmAgent)).post(`/api/companies/${companyId}/organisations`).send({ name: "Agent Co" });
    expect(created.status).toBe(201);
    const [row] = await db
      .select({ createdByAgentId: organisations.createdByAgentId })
      .from(organisations)
      .where(eq(organisations.id, created.body.id));
    expect(row!.createdByAgentId).toBe((crmAgent as { agentId: string }).agentId);
  });

  it("rejects invalid input", async () => {
    const companyId = await seedCompany();
    const base = `/api/companies/${companyId}/organisations`;
    expect((await request(app()).post(base).send({ name: "  " })).status).toBe(400);
    expect((await request(app()).post(base).send({ name: "X", status: "lead" })).status).toBe(400);
    expect((await request(app()).post(base).send({ name: "X", companyId: randomUUID() })).status).toBe(400);
    const acme = await createOrganisation(companyId, { name: "Acme" });
    expect(
      (await request(app()).post(`${base}/${acme.id}/contacts`).send({ name: "Kofi", email: "not-an-email" })).status,
    ).toBe(400);
    expect((await request(app()).patch(`${base}/${acme.id}`).send({ archived: true })).status).toBe(400);
    expect((await request(app()).get(`${base}/not-a-uuid`)).status).toBe(404);
  });

  it("refuses a second import row with the same source and external id", async () => {
    const companyId = await seedCompany();
    await createOrganisation(companyId, { name: "Acme", source: "pipedrive", externalId: "42" });
    const dup = await request(app())
      .post(`/api/companies/${companyId}/organisations`)
      .send({ name: "Acme again", source: "pipedrive", externalId: "42" });
    expect(dup.status).toBe(409);
  });

  describe("paging, summary view and counts (GRE-9587)", () => {
    const SUMMARY_KEYS = [
      "accountOwnerAgentId",
      "accountOwnerUserId",
      "contactCount",
      "country",
      "domain",
      "id",
      "industry",
      "name",
      "status",
      "tags",
      "updatedAt",
      "website",
    ];

    async function seedList(companyId: string) {
      // Mixed case and repeated names, so the order needs lower(name) then id.
      const rows: Array<Record<string, unknown>> = [
        { name: "acme", status: "client", notes: "Long notes", description: "About acme", tags: ["gold"] },
        { name: "Acme", status: "client", domain: "acme.example" },
        { name: "Acme", status: "target" },
        { name: "Blue Bank", status: "prospect", country: "Kenya" },
        { name: "cedar", status: "target" },
        { name: "Delta", status: "former" },
        { name: "Echo", status: "client", industry: "Mining" },
      ];
      const ids: string[] = [];
      for (const row of rows) ids.push((await createOrganisation(companyId, row)).id);
      await request(app()).post(`/api/companies/${companyId}/organisations/${ids[0]}/contacts`).send({ name: "Kofi", isKeyContact: true }).expect(201);
      await request(app()).post(`/api/companies/${companyId}/organisations/${ids[0]}/contacts`).send({ name: "Esi" }).expect(201);
      const archived = await createOrganisation(companyId, { name: "Zulu", status: "client" });
      await request(app()).post(`/api/companies/${companyId}/organisations/${archived.id}/archive`).expect(200);
      return ids;
    }

    async function followPages(companyId: string, params: Record<string, string>) {
      const seen: Array<Record<string, unknown>> = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res = await request(app())
          .get(`/api/companies/${companyId}/organisations`)
          .query({ ...params, ...(cursor ? { cursor } : {}) });
        expect(res.status).toBe(200);
        expect(Object.keys(res.body).sort()).toEqual(["items", "nextCursor"]);
        seen.push(...res.body.items);
        cursor = res.body.nextCursor;
        pages += 1;
        expect(pages).toBeLessThan(20);
      } while (cursor);
      return { seen, pages };
    }

    it("keeps the answer with no new params the same full array", async () => {
      const companyId = await seedCompany();
      await seedList(companyId);
      const plain = await request(app()).get(`/api/companies/${companyId}/organisations`).expect(200);
      expect(Array.isArray(plain.body)).toBe(true);
      expect(plain.body).toHaveLength(7);
      const acme = plain.body.find((row: { notes: string | null }) => row.notes === "Long notes");
      expect(acme).toEqual(expect.objectContaining({
        crmFields: expect.any(Array),
        keyContacts: [expect.objectContaining({ name: "Kofi" })],
        pipelines: [],
        description: "About acme",
        contactCount: 2,
      }));
      // The full page with room for every row holds exactly the same rows.
      const page = await request(app()).get(`/api/companies/${companyId}/organisations`).query({ limit: 200 }).expect(200);
      expect(page.body.nextCursor).toBeNull();
      expect(page.body.items).toEqual(plain.body);
    });

    it("follows nextCursor through every row once, in list order", async () => {
      const companyId = await seedCompany();
      await seedList(companyId);
      const all = await request(app()).get(`/api/companies/${companyId}/organisations`).expect(200);
      const expected = all.body.map((row: { id: string }) => row.id);

      for (const view of ["full", "summary"]) {
        const { seen, pages } = await followPages(companyId, { limit: "3", view });
        expect(pages).toBe(3);
        const ids = seen.map((row) => row.id);
        expect(ids).toEqual(expected);
        expect(new Set(ids).size).toBe(ids.length);
      }

      // A page size that divides the rows exactly still ends with null, not an empty page.
      const { seen, pages } = await followPages(companyId, { limit: "7" });
      expect(seen).toHaveLength(7);
      expect(pages).toBe(1);
    });

    it("answers only the list fields in the summary view, with the filters still working", async () => {
      const companyId = await seedCompany();
      await seedList(companyId);
      const res = await request(app())
        .get(`/api/companies/${companyId}/organisations`)
        .query({ view: "summary", status: "client", limit: 50 })
        .expect(200);
      expect(res.body.nextCursor).toBeNull();
      // The two "acme" rows tie on lower(name), so their order is by id.
      expect(res.body.items.map((row: { name: string }) => row.name.toLowerCase())).toEqual(["acme", "acme", "echo"]);
      for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS);
      expect(res.body.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "acme", contactCount: 2, tags: ["gold"], status: "client" }),
        expect.objectContaining({ name: "Acme", contactCount: 0, domain: "acme.example" }),
      ]));

      const search = await request(app())
        .get(`/api/companies/${companyId}/organisations`)
        .query({ view: "summary", q: "kofi", limit: 10 })
        .expect(200);
      expect(search.body.items.map((row: { name: string }) => row.name)).toEqual(["acme"]);

      const withArchived = await request(app())
        .get(`/api/companies/${companyId}/organisations`)
        .query({ view: "summary", status: "client", includeArchived: "true", limit: 10 })
        .expect(200);
      expect(withArchived.body.items.map((row: { name: string }) => row.name.toLowerCase())).toEqual(["acme", "acme", "echo", "zulu"]);

      // Summary without limit is the slim array.
      const slim = await request(app()).get(`/api/companies/${companyId}/organisations`).query({ view: "summary" }).expect(200);
      expect(slim.body).toHaveLength(7);
      expect(Object.keys(slim.body[0]).sort()).toEqual(SUMMARY_KEYS);
    });

    it("counts organisations in all and by status, with the other filters", async () => {
      const companyId = await seedCompany();
      await seedList(companyId);
      const other = await seedCompany("Other");
      await createOrganisation(other, { name: "Not ours", status: "client" });

      const counts = await request(app()).get(`/api/companies/${companyId}/organisations/counts`).expect(200);
      expect(counts.body).toEqual({ all: 7, target: 2, prospect: 1, client: 3, former: 1 });

      const archived = await request(app())
        .get(`/api/companies/${companyId}/organisations/counts`)
        .query({ includeArchived: "true" })
        .expect(200);
      expect(archived.body).toEqual({ all: 8, target: 2, prospect: 1, client: 4, former: 1 });

      const search = await request(app()).get(`/api/companies/${companyId}/organisations/counts`).query({ q: "acme" }).expect(200);
      expect(search.body).toEqual({ all: 3, target: 1, prospect: 0, client: 2, former: 0 });

      // Status is what the chips split by, so it is not a counts filter.
      expect((await request(app()).get(`/api/companies/${companyId}/organisations/counts`).query({ status: "client" })).status).toBe(400);
    });

    it("rejects bad paging params", async () => {
      const companyId = await seedCompany();
      const base = `/api/companies/${companyId}/organisations`;
      expect((await request(app()).get(base).query({ limit: 0 })).status).toBe(400);
      expect((await request(app()).get(base).query({ limit: 201 })).status).toBe(400);
      expect((await request(app()).get(base).query({ view: "tiny" })).status).toBe(400);
      expect((await request(app()).get(base).query({ cursor: "abc" })).status).toBe(400);
      const bad = await request(app()).get(base).query({ limit: 10, cursor: "not-a-cursor" });
      expect(bad.status).toBe(400);
    });

    it("keeps pages and counts to the caller's company", async () => {
      const companyA = await seedCompany("Company A");
      const companyB = await seedCompany("Company B");
      await createOrganisation(companyA, { name: "Acme Mining", status: "client" });
      const memberOfB = await seedMember(companyB, "viewer");

      const page = await request(app(memberOfB))
        .get(`/api/companies/${companyA}/organisations`)
        .query({ view: "summary", limit: 50 });
      expect(page.status).toBe(403);
      expect((await request(app(memberOfB)).get(`/api/companies/${companyA}/organisations/counts`)).status).toBe(403);

      const own = await request(app(memberOfB)).get(`/api/companies/${companyB}/organisations`).query({ limit: 50 }).expect(200);
      expect(own.body).toEqual({ items: [], nextCursor: null });
      const ownCounts = await request(app(memberOfB)).get(`/api/companies/${companyB}/organisations/counts`).expect(200);
      expect(ownCounts.body).toEqual({ all: 0, target: 0, prospect: 0, client: 0, former: 0 });
    });
  });

  it("answers not entitled while pipelines are off", async () => {
    const companyId = await seedCompany();
    await instanceSettingsService(db).updateExperimental({ enablePipelines: false });
    const res = await request(app()).get(`/api/companies/${companyId}/organisations`);
    expect(res.status).toBe(403);
  });
});
