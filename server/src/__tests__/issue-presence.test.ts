import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import {
  activityLog,
  agents,
  agentWakeupRequests,
  authUsers,
  companyMemberships,
  heartbeatRuns,
  issueComments,
  issueParticipants,
  issueReadStates,
  issues,
} from "@greatstone/db";
import type { IssueReadReceipt, IssueTypingEntry, LiveEvent, TeamChatSummary } from "@greatstone/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Comment posts queue agent wakes; record them instead of running agents.
vi.mock("../services/heartbeat.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => {
      const real = actual.heartbeatService(...args);
      return new Proxy(real, {
        get(target, prop, receiver) {
          if (prop === "wakeup") return async () => null;
          return Reflect.get(target, prop, receiver);
        },
      });
    },
  };
});

const { errorHandler } = await import("../middleware/index.js");
const { issueRoutes } = await import("../routes/issues.js");
const { teamChatRoutes } = await import("../routes/team-chats.js");
const { instanceSettingsService } = await import("../services/instance-settings.js");
const { issuePresenceService, resetIssueTypingState, TYPING_TTL_MS } = await import("../services/issue-presence.js");
const { subscribeCompanyLiveEvents } = await import("../services/live-events.js");
const {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} = await import("./helpers/route-test-harness.js");
type BoardActor = import("./helpers/route-test-harness.js").BoardActor;

describeEmbeddedPostgres("chat presence: typing and Seen", () => {
  const ctx = useEmbeddedPostgres("gsam-issue-presence-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(issueReadStates);
      await db.delete(issueParticipants);
      await db.delete(issueComments);
      await db.delete(agentWakeupRequests);
      await db.delete(issues);
      await db.delete(heartbeatRuns);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  beforeEach(async () => {
    resetIssueTypingState();
    await instanceSettingsService(ctx.db).updateExperimental({ enableTeamChat: true });
  });
  afterEach(() => resetIssueTypingState());

  async function addPerson(companyId: string, name: string) {
    const userId = `user-${name}-${randomUUID().slice(0, 6)}`;
    await ctx.db
      .insert(authUsers)
      .values({ id: userId, name, email: `${userId}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    await ctx.db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "operator", updatedAt: new Date(),
    });
    const actor: BoardActor = {
      type: "board", source: "session", userId, companyIds: [companyId],
      memberships: [{ companyId, membershipRole: "operator", status: "active" }], isInstanceAdmin: false,
    };
    return { userId, actor };
  }

  async function addAgent(companyId: string, name: string) {
    const [agent] = await ctx.db
      .insert(agents)
      .values({ companyId, name, role: "general", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} })
      .returning();
    return agent!;
  }

  async function addRun(companyId: string, agentId: string, issueId: string, status: string, startedAt: Date) {
    const [run] = await ctx.db
      .insert(heartbeatRuns)
      .values({ companyId, agentId, status, startedAt, contextSnapshot: { issueId } })
      .returning();
    return run!;
  }

  const app = (actor: BoardActor) => routeApp(ctx.db, actor, teamChatRoutes as never, issueRoutes);

  function agentApp(companyId: string, agentId: string) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId, companyId, runId: randomUUID(), source: "agent_jwt" };
      next();
    });
    server.use("/api", issueRoutes(ctx.db, {} as never));
    server.use(errorHandler);
    return server;
  }

  /** Alice and Carol chat with agents Atlas and Beacon; Bob and the owner are not members. */
  async function seed() {
    const { companyId, actor: owner } = await seedCompanyWithBoardAccess(ctx.db, "Presence");
    const alice = await addPerson(companyId, "Alice");
    const carol = await addPerson(companyId, "Carol");
    const bob = await addPerson(companyId, "Bob");
    const atlas = await addAgent(companyId, "Atlas");
    const beacon = await addAgent(companyId, "Beacon");
    const created = await request(app(alice.actor))
      .post(`/api/companies/${companyId}/team-chats`)
      .send({ title: "Launch", userIds: [carol.userId], agentIds: [atlas.id, beacon.id] });
    expect(created.status).toBe(201);
    return { companyId, owner, alice, carol, bob, atlas, beacon, chat: created.body as TeamChatSummary };
  }

  const getTyping = async (actor: BoardActor, chatId: string) => {
    const res = await request(app(actor)).get(`/api/issues/${chatId}/typing`);
    expect(res.status).toBe(200);
    return res.body.typing as IssueTypingEntry[];
  };

  it("shows who is typing to everyone but the typist, and agents while their run is live", async () => {
    const { companyId, alice, carol, bob, atlas, beacon, chat } = await seed();
    const events: LiveEvent[] = [];
    const stop = subscribeCompanyLiveEvents(companyId, (event) => events.push(event));

    expect((await request(app(alice.actor)).post(`/api/issues/${chat.id}/typing`).send({ typing: true })).status).toBe(204);
    // A refresh while still typing sends no second live event.
    await request(app(alice.actor)).post(`/api/issues/${chat.id}/typing`).send({ typing: true });
    await addRun(companyId, atlas.id, chat.id, "running", new Date());
    await addRun(companyId, beacon.id, chat.id, "succeeded", new Date());

    const seenByCarol = await getTyping(carol.actor, chat.id);
    expect(seenByCarol).toEqual([
      expect.objectContaining({ actorType: "user", userId: alice.userId, agentId: null, name: "Alice", expiresAt: expect.any(String) }),
      { actorType: "agent", userId: null, agentId: atlas.id, name: "Atlas", expiresAt: null },
    ]);
    expect((await getTyping(alice.actor, chat.id)).map((entry) => entry.name)).toEqual(["Atlas"]);

    // An agent never sees itself typing.
    const asAtlas = await request(agentApp(companyId, atlas.id)).get(`/api/issues/${chat.id}/typing`);
    expect(asAtlas.body.typing.map((entry: IssueTypingEntry) => entry.name)).toEqual(["Alice"]);

    expect((await request(app(alice.actor)).post(`/api/issues/${chat.id}/typing`).send({ typing: false })).status).toBe(204);
    expect((await getTyping(carol.actor, chat.id)).map((entry) => entry.name)).toEqual(["Atlas"]);

    const typingEvents = events.filter((event) => event.type === "issue.typing").map((event) => event.payload);
    expect(typingEvents).toEqual([
      expect.objectContaining({ issueId: chat.id, typing: true, userId: alice.userId, name: "Alice" }),
      expect.objectContaining({ issueId: chat.id, typing: false, userId: alice.userId, expiresAt: null }),
    ]);
    stop();

    // Outsiders cannot see or send typing in a team chat; agents cannot send it.
    expect((await request(app(bob.actor)).get(`/api/issues/${chat.id}/typing`)).status).toBe(404);
    expect((await request(app(bob.actor)).post(`/api/issues/${chat.id}/typing`).send({ typing: true })).status).toBe(404);
    expect((await request(agentApp(companyId, atlas.id)).post(`/api/issues/${chat.id}/typing`).send({ typing: true })).status).toBe(403);
    expect((await request(app(alice.actor)).post(`/api/issues/${chat.id}/typing`).send({ typing: "yes" })).status).toBe(400);
  });

  it("lets a person's typing lapse 6 seconds after the last ping", async () => {
    const { companyId, alice, chat } = await seed();
    let clock = Date.now();
    const presence = issuePresenceService(ctx.db, { now: () => clock });
    const issue = { id: chat.id, companyId, originKind: "team_chat" };
    await presence.setTyping(issue, alice.userId, true);
    clock += TYPING_TTL_MS - 1;
    expect(await presence.listTyping(issue, {})).toHaveLength(1);
    clock += 1;
    expect(await presence.listTyping(issue, {})).toEqual([]);
  });

  it("reports how far each member has read, for people and agents", async () => {
    const { companyId, owner, alice, carol, bob, atlas, beacon, chat } = await seed();
    const say = async (body: string) => {
      const res = await request(app(alice.actor)).post(`/api/issues/${chat.id}/comments`).send({ body });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    const first = await say("first");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const atlasStart = new Date();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await say("second");

    const events: LiveEvent[] = [];
    const stop = subscribeCompanyLiveEvents(companyId, (event) => events.push(event));
    expect((await request(app(carol.actor)).post(`/api/issues/${chat.id}/read`)).status).toBe(200);
    stop();
    expect(events.find((event) => event.type === "issue.read")?.payload).toEqual(
      expect.objectContaining({ issueId: chat.id, actorType: "user", userId: carol.userId, agentId: null }),
    );

    // The owner can open the chat to moderate, but is not a member and is never listed.
    await request(app(owner)).post(`/api/issues/${chat.id}/read`);
    // Atlas's latest run started between the two messages; an older run does not count.
    await addRun(companyId, atlas.id, chat.id, "succeeded", new Date(atlasStart.getTime() - 60_000));
    await addRun(companyId, atlas.id, chat.id, "succeeded", atlasStart);

    const res = await request(app(alice.actor)).get(`/api/issues/${chat.id}/read-receipts`);
    expect(res.status).toBe(200);
    const receipts = res.body.receipts as IssueReadReceipt[];
    expect(receipts).toHaveLength(2);
    expect(receipts).toContainEqual(expect.objectContaining({
      actorType: "user", userId: carol.userId, agentId: null, name: "Carol", lastReadCommentId: second,
    }));
    expect(receipts).toContainEqual({
      actorType: "agent", userId: null, agentId: atlas.id, name: "Atlas",
      lastReadAt: atlasStart.toISOString(), lastReadCommentId: first,
    });
    expect(receipts.some((receipt) => receipt.agentId === beacon.id)).toBe(false);

    // Carol does not see her own receipt; Alice has read up to her own post.
    const forCarol = await request(app(carol.actor)).get(`/api/issues/${chat.id}/read-receipts`);
    expect(forCarol.body.receipts.map((receipt: IssueReadReceipt) => receipt.name).sort()).toEqual(["Alice", "Atlas"]);

    expect((await request(app(bob.actor)).get(`/api/issues/${chat.id}/read-receipts`)).status).toBe(404);
  });
});
