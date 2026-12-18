import request from "supertest";
import { randomUUID } from "node:crypto";
import {
  activityLog,
  agentMemberships,
  agents,
  authUsers,
  companies,
  companyMemberships,
  issueParticipants,
  issues,
  userSidebarPreferences,
} from "@greatstone/db";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

const { chatPinRoutes } = await import("../routes/chat-pins.js");
const { teamChatService } = await import("../services/team-chats.js");
const {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} = await import("./helpers/route-test-harness.js");
type BoardActor = import("./helpers/route-test-harness.js").BoardActor;

describeEmbeddedPostgres("chat pins (GRE-9170)", () => {
  const ctx = useEmbeddedPostgres("gsam-chat-pins-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(userSidebarPreferences);
      await db.delete(agentMemberships);
      await db.delete(issueParticipants);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  const app = (actor: BoardActor) => routeApp(ctx.db, actor, chatPinRoutes as never);

  async function addPerson(companyId: string, name: string) {
    const userId = `user-${name}-${randomUUID().slice(0, 6)}`;
    await ctx.db
      .insert(authUsers)
      .values({ id: userId, name, email: `${userId}@test.local`, createdAt: new Date(), updatedAt: new Date() })
      .onConflictDoNothing();
    await ctx.db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "operator", updatedAt: new Date(),
    });
    const actor: BoardActor = {
      type: "board", source: "session", userId, companyIds: [companyId],
      memberships: [{ companyId, membershipRole: "operator", status: "active" }], isInstanceAdmin: false,
    };
    return { userId, actor };
  }

  async function addAgent(companyId: string, name: string, role = "general") {
    const [agent] = await ctx.db
      .insert(agents)
      .values({ companyId, name, role, status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} })
      .returning();
    return agent!;
  }

  /** A company with a lead (Everest), another agent (Mica), the owner and a second person. */
  async function seed() {
    const owner = await seedCompanyWithBoardAccess(ctx.db, "Pins");
    const everest = await addAgent(owner.companyId, "Everest", "ceo");
    const mica = await addAgent(owner.companyId, "Mica");
    const alice = await addPerson(owner.companyId, "alice");
    return { ...owner, everest, mica, alice };
  }

  const pins = (actor: BoardActor, companyId: string) =>
    request(app(actor)).get(`/api/companies/${companyId}/chat-pins/me`);
  const setPin = (actor: BoardActor, companyId: string, key: string, pinned: boolean) =>
    request(app(actor)).put(`/api/companies/${companyId}/chat-pins/me`).send({ key, pinned });

  it("pins the default chat agent for a new user with no action", async () => {
    const { companyId, actor, everest } = await seed();
    const res = await pins(actor, companyId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pinnedKeys: [`agent:${everest.id}`], defaultKey: `agent:${everest.id}` });
  });

  it("follows the company's chosen default chat agent", async () => {
    const { companyId, actor, mica } = await seed();
    await ctx.db.update(companies).set({ defaultChatAgentId: mica.id }).where(eq(companies.id, companyId));
    const res = await pins(actor, companyId);
    expect(res.body.pinnedKeys).toEqual([`agent:${mica.id}`]);
  });

  it("unpins the default agent and pins it back", async () => {
    const { companyId, actor, everest } = await seed();
    const off = await setPin(actor, companyId, `agent:${everest.id}`, false);
    expect(off.status).toBe(200);
    expect(off.body.pinnedKeys).toEqual([]);
    expect((await pins(actor, companyId)).body.pinnedKeys).toEqual([]);

    const on = await setPin(actor, companyId, `agent:${everest.id}`, true);
    expect(on.body.pinnedKeys).toEqual([`agent:${everest.id}`]);
  });

  it("pins and unpins other agents and team chats, in the order pinned", async () => {
    const { companyId, actor, userId, everest, mica, alice } = await seed();
    const chat = await teamChatService(ctx.db).createGroup(companyId, userId, { title: "Launch", userIds: [alice.userId], agentIds: [] });

    await setPin(actor, companyId, `chat:${chat.id}`, true);
    const both = await setPin(actor, companyId, `agent:${mica.id}`, true);
    expect(both.body.pinnedKeys).toEqual([`agent:${everest.id}`, `agent:${mica.id}`, `chat:${chat.id}`]);

    const unpinned = await setPin(actor, companyId, `chat:${chat.id}`, false);
    expect(unpinned.body.pinnedKeys).toEqual([`agent:${everest.id}`, `agent:${mica.id}`]);
    // Saved on the server: a second device reads the same pins.
    expect((await pins(actor, companyId)).body.pinnedKeys).toEqual([`agent:${everest.id}`, `agent:${mica.id}`]);
  });

  it("keeps pins per user", async () => {
    const { companyId, actor, userId, everest, mica, alice } = await seed();
    const chat = await teamChatService(ctx.db).createGroup(companyId, userId, { title: "Launch", userIds: [alice.userId], agentIds: [] });
    await setPin(actor, companyId, `agent:${everest.id}`, false);
    await setPin(actor, companyId, `agent:${mica.id}`, true);
    await setPin(actor, companyId, `chat:${chat.id}`, true);

    // Alice still has only the default pin.
    expect((await pins(alice.actor, companyId)).body.pinnedKeys).toEqual([`agent:${everest.id}`]);
  });

  it("refuses chats the reader is not in and agents from another company", async () => {
    const { companyId, actor, userId, alice } = await seed();
    const other = await seedCompanyWithBoardAccess(ctx.db, "Other");
    const outsider = await addAgent(other.companyId, "Outsider", "ceo");
    const bob = await addPerson(companyId, "bob");
    const chat = await teamChatService(ctx.db).createGroup(companyId, userId, { title: "Private", userIds: [alice.userId], agentIds: [] });

    expect((await setPin(bob.actor, companyId, `chat:${chat.id}`, true)).status).toBe(404);
    expect((await setPin(actor, companyId, `agent:${outsider.id}`, true)).status).toBe(404);
    expect((await setPin(actor, companyId, "agent:not-a-uuid", true)).status).toBe(400);
  });

  it("shows only the company's own pins when one person is in two companies", async () => {
    const { companyId, actor, userId, alice, everest } = await seed();
    const chat = await teamChatService(ctx.db).createGroup(companyId, userId, { title: "Launch", userIds: [alice.userId], agentIds: [] });
    await setPin(actor, companyId, `chat:${chat.id}`, true);

    const second = await seedCompanyWithBoardAccess(ctx.db, "Second");
    await ctx.db.insert(companyMemberships).values({
      companyId: second.companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "owner", updatedAt: new Date(),
    });
    const lead = await addAgent(second.companyId, "Lead", "ceo");
    const both: BoardActor = {
      ...actor,
      companyIds: [companyId, second.companyId],
      memberships: [...actor.memberships, { companyId: second.companyId, membershipRole: "owner", status: "active" }],
    };
    expect((await pins(both, second.companyId)).body.pinnedKeys).toEqual([`agent:${lead.id}`]);
    expect((await pins(both, companyId)).body.pinnedKeys).toEqual([`agent:${everest.id}`, `chat:${chat.id}`]);
  });

  it("is for signed-in people only, in their own companies", async () => {
    const { companyId } = await seed();
    const other = await seedCompanyWithBoardAccess(ctx.db, "Other");
    expect((await pins(other.actor, companyId)).status).toBe(403);
  });
});
