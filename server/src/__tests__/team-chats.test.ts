import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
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
import { resolveAgentAppearance, TEAM_CHAT_ORIGIN_KIND, teamChatReplyBody, withAgentPhoto, type TeamChatSummary } from "@greatstone/shared";
import { beforeEach, expect, it, vi } from "vitest";

// Wakes are recorded instead of run: the comment route queues them after it answers.
const wakes = vi.hoisted(() => [] as Array<{ agentId: string; reason?: string }>);
vi.mock("../services/heartbeat.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => {
      const real = actual.heartbeatService(...args);
      return new Proxy(real, {
        get(target, prop, receiver) {
          if (prop === "wakeup") {
            return async (agentId: string, wakeup?: { reason?: string }) => {
              wakes.push({ agentId, reason: wakeup?.reason });
              return null;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    },
  };
});

const { errorHandler } = await import("../middleware/index.js");
const { issueRoutes } = await import("../routes/issues.js");
const { teamChatRoutes } = await import("../routes/team-chats.js");
const { buildPaperclipTaskMarkdown } = await import("../services/heartbeat.js");
const { instanceSettingsService } = await import("../services/instance-settings.js");
const { issueService } = await import("../services/issues.js");
const { TEAM_CHAT_DIRECTIVE, TEAM_CHAT_LISTEN_DIRECTIVE, teamChatService } = await import("../services/team-chats.js");
const {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} = await import("./helpers/route-test-harness.js");
type BoardActor = import("./helpers/route-test-harness.js").BoardActor;

const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

describeEmbeddedPostgres("team chats", () => {
  const ctx = useEmbeddedPostgres("gsam-team-chats-", {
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
    wakes.length = 0;
    await instanceSettingsService(ctx.db).updateExperimental({ enableTeamChat: true });
  });

  async function ensureUser(userId: string) {
    await ctx.db
      .insert(authUsers)
      .values({ id: userId, name: userId, email: `${userId}@test.local`, createdAt: new Date(), updatedAt: new Date() })
      .onConflictDoNothing();
  }

  async function addPerson(companyId: string, name: string, role = "operator") {
    const userId = `user-${name}-${randomUUID().slice(0, 6)}`;
    await ensureUser(userId);
    await ctx.db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: userId, status: "active", membershipRole: role, updatedAt: new Date(),
    });
    const actor: BoardActor = {
      type: "board", source: "session", userId, companyIds: [companyId],
      memberships: [{ companyId, membershipRole: role, status: "active" }], isInstanceAdmin: false,
    };
    return { userId, actor };
  }

  // Agents made in the same millisecond tie for "oldest", so each one is a second newer than the last.
  let agentClock = Date.now() - 3_600_000;
  async function addAgent(companyId: string, name: string, status = "idle") {
    agentClock += 1000;
    const [agent] = await ctx.db
      .insert(agents)
      .values({ companyId, name, role: "general", status, adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {}, createdAt: new Date(agentClock) })
      .returning();
    return agent!;
  }

  const app = (actor: BoardActor) => routeApp(ctx.db, actor, teamChatRoutes as never, issueRoutes);

  function agentApp(companyId: string, agentId: string, runId: string, viewerUserId: string) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = {
        type: "agent", agentId, companyId, runId, source: "agent_jwt",
        onBehalfOfUserId: viewerUserId,
        onBehalfOfMemberships: [{ companyId, membershipRole: "operator", status: "active" }],
      };
      next();
    });
    server.use("/api", issueRoutes(ctx.db, {} as never));
    server.use(errorHandler);
    return server;
  }

  async function runFor(companyId: string, agentId: string, issueId: string) {
    const [run] = await ctx.db
      .insert(heartbeatRuns)
      .values({ companyId, agentId, status: "running", contextSnapshot: { issueId } })
      .returning();
    return run!;
  }

  /** An owner, Alice and Carol in a group with agents A and B; Bob and agent C are outside it. */
  async function seed() {
    const { companyId, actor: owner, userId: ownerId } = await seedCompanyWithBoardAccess(ctx.db, "TeamChat");
    await ensureUser(ownerId);
    const alice = await addPerson(companyId, "alice");
    const carol = await addPerson(companyId, "carol");
    const bob = await addPerson(companyId, "bob");
    const a = await addAgent(companyId, "Atlas");
    const b = await addAgent(companyId, "Beacon");
    const c = await addAgent(companyId, "Comet");
    const created = await request(app(alice.actor))
      .post(`/api/companies/${companyId}/team-chats`)
      .send({ title: "Launch", userIds: [carol.userId], agentIds: [a.id, b.id] });
    expect(created.status).toBe(201);
    const chat = created.body as TeamChatSummary;
    return { companyId, owner, alice, carol, bob, a, b, c, chat };
  }

  const say = (actor: BoardActor, chatId: string, body: string) =>
    request(app(actor)).post(`/api/issues/${chatId}/comments`).send({ body });
  const mention = (agent: { id: string; name: string }) => `[@${agent.name}](agent://${agent.id})`;

  it("lets members in and keeps everyone else out", async () => {
    const { companyId, owner, alice, carol, bob, chat } = await seed();
    expect(chat.kind).toBe("group");
    expect(chat.members.map((m) => m.type).sort()).toEqual(["agent", "agent", "user", "user"]);

    expect((await request(app(carol.actor)).get(`/api/issues/${chat.id}`)).status).toBe(200);
    expect((await say(carol.actor, chat.id, "hi all")).status).toBe(201);

    expect((await request(app(bob.actor)).get(`/api/issues/${chat.id}`)).status).toBe(404);
    expect((await request(app(bob.actor)).get(`/api/issues/${chat.id}/comments`)).status).toBe(404);
    expect((await say(bob.actor, chat.id, "let me in")).status).toBe(404);
    expect((await request(app(bob.actor)).get(`/api/team-chats/${chat.id}`)).status).toBe(404);
    expect((await request(app(bob.actor)).get(`/api/companies/${companyId}/team-chats`)).body).toEqual([]);

    // Owners can open it to moderate.
    expect((await request(app(owner)).get(`/api/issues/${chat.id}/comments`)).status).toBe(200);

    // A chat takes messages only.
    expect((await request(app(alice.actor)).patch(`/api/issues/${chat.id}`).send({ status: "done" })).status).toBe(422);

    // Members must belong to the company; agents must be live.
    const stranger = await request(app(alice.actor))
      .post(`/api/companies/${companyId}/team-chats`)
      .send({ title: "Nope", userIds: ["user-not-here"] });
    expect(stranger.status).toBe(422);
    const gone = await addAgent(companyId, "Retired", "terminated");
    const retired = await request(app(alice.actor))
      .post(`/api/companies/${companyId}/team-chats`)
      .send({ title: "Nope", agentIds: [gone.id] });
    expect(retired.status).toBe(422);
  });

  it("tells the chat and the person when someone is added or removed", async () => {
    const { companyId, alice, carol, bob, c, chat } = await seed();
    const sendToUser = vi.fn(async () => ({ targets: 1, delivered: 1 }));
    const chats = teamChatService(ctx.db, { push: { sendToUser } });
    const notices = async () =>
      (await ctx.db.select({ body: issueComments.body, authorType: issueComments.authorType }).from(issueComments).where(eq(issueComments.issueId, chat.id)))
        .filter((row) => row.authorType === "system")
        .map((row) => row.body);
    // Creating the group announced who is in it; Alice did it, so it is not unread for her.
    expect((await notices()).some((body) => body.startsWith(`${alice.userId} started this group with`))).toBe(true);
    const mine = await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`);
    expect(mine.body.find((row: TeamChatSummary) => row.id === chat.id).unreadCount).toBe(0);

    const issue = (await chats.getChat(chat.id))!;
    await chats.addMembers(issue, alice.userId, { userIds: [bob.userId, carol.userId], agentIds: [c.id] });
    // Carol was already in it: only the new people are announced and alerted.
    expect(await notices()).toContain(`${alice.userId} added ${bob.userId} and Comet`);
    expect(sendToUser.mock.calls.map((call) => call[1])).toEqual([bob.userId]);
    expect(sendToUser).toHaveBeenCalledWith(companyId, bob.userId, expect.objectContaining({
      title: `${alice.userId} added you to Launch`,
      url: expect.stringMatching(new RegExp(`/messages/${chat.id}$`)),
    }));

    const removed = await request(app(alice.actor)).delete(`/api/team-chats/${chat.id}/members/user/${bob.userId}`);
    expect(removed.status).toBe(200);
    expect(await notices()).toContain(`${alice.userId} removed ${bob.userId}`);
  });

  it("reuses the one direct message between two people", async () => {
    const { companyId, alice, carol } = await seed();
    const first = await request(app(alice.actor)).post(`/api/companies/${companyId}/team-chats/direct`).send({ userId: carol.userId });
    expect(first.status).toBe(201);
    expect(first.body.kind).toBe("direct");
    const again = await request(app(alice.actor)).post(`/api/companies/${companyId}/team-chats/direct`).send({ userId: carol.userId });
    const reverse = await request(app(carol.actor)).post(`/api/companies/${companyId}/team-chats/direct`).send({ userId: alice.userId });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(reverse.body.id).toBe(first.body.id);
    const add = await request(app(alice.actor)).post(`/api/team-chats/${first.body.id}/members`).send({ userIds: [] });
    expect(add.status).toBe(422);
  });

  it("wakes nobody without a mention, and only the mentioned member agent with one", async () => {
    const { alice, a, b, c, chat } = await seed();
    expect((await say(alice.actor, chat.id, "morning, no asks")).status).toBe(201);
    await settle();
    expect(wakes).toEqual([]);

    expect((await say(alice.actor, chat.id, `${mention(a)} can you check the launch date?`)).status).toBe(201);
    await vi.waitFor(() => expect(wakes).toEqual([{ agentId: a.id, reason: "issue_comment_mentioned" }]));
    await settle();
    expect(wakes.some((wake) => wake.agentId === b.id)).toBe(false);

    // A mention of an agent outside the chat wakes nobody and leaves a note.
    wakes.length = 0;
    expect((await say(alice.actor, chat.id, `${mention(c)} are you there?`)).status).toBe(201);
    // The route posts the note and its activity row after it answers, and
    // wakes nobody, so that row is the last write. Wait for it so a slow run
    // neither misses the note nor races the reset (GRE-10513, as GRE-9133).
    const note = await vi.waitFor(async () => {
      const notes = await ctx.db.select().from(issueComments).where(and(eq(issueComments.issueId, chat.id), eq(issueComments.authorType, "system")));
      const found = notes.find((n) => n.body.includes("Comet is not in this chat"));
      expect(found).toBeDefined();
      return found!;
    });
    await vi.waitFor(async () => {
      const logged = await ctx.db.select({ details: activityLog.details }).from(activityLog).where(eq(activityLog.entityId, chat.id));
      expect(logged.some((row) => (row.details as { commentId?: string } | null)?.commentId === note.id)).toBe(true);
    });
    await settle();
    expect(wakes).toEqual([]);
  });

  it("wakes a member agent a person names in plain words, never from an agent's words", async () => {
    const { companyId, alice, a, b, chat } = await seed();
    expect((await say(alice.actor, chat.id, "Beacon, can you check the venue?")).status).toBe(201);
    await vi.waitFor(() => expect(wakes).toEqual([{ agentId: b.id, reason: "issue_comment_mentioned" }]));

    wakes.length = 0;
    expect((await say(alice.actor, chat.id, "Comet would know, or the beaconing team")).status).toBe(201);
    await settle();
    expect(wakes).toEqual([]);

    const runA = await runFor(companyId, a.id, chat.id);
    const fromA = (body: string) => request(agentApp(companyId, a.id, runA.id, alice.userId)).post(`/api/issues/${chat.id}/comments`).send({ body });
    expect((await fromA("Beacon might know")).status).toBe(201);
    await settle();
    expect(wakes).toEqual([]);
  });

  it("wakes the agent whose message a person replies to, and nobody for a reply to a person", async () => {
    const { companyId, alice, carol, a, chat } = await seed();
    const runA = await runFor(companyId, a.id, chat.id);
    const fromA = (body: string) => request(agentApp(companyId, a.id, runA.id, alice.userId)).post(`/api/issues/${chat.id}/comments`).send({ body });
    const atlasSaid = await fromA("Venue options are in the doc");
    expect(atlasSaid.status).toBe(201);
    await settle();
    wakes.length = 0;

    const reply = teamChatReplyBody({ commentId: atlasSaid.body.id, name: "Atlas", body: "Venue options are in the doc" }, "Book the second one");
    expect((await say(alice.actor, chat.id, reply)).status).toBe(201);
    await vi.waitFor(() => expect(wakes).toEqual([{ agentId: a.id, reason: "issue_comment_mentioned" }]));

    wakes.length = 0;
    const carolSaid = await say(carol.actor, chat.id, "Who has the keys?");
    expect((await say(alice.actor, chat.id, teamChatReplyBody({ commentId: carolSaid.body.id, name: "Carol", body: "Who has the keys?" }, "Me"))).status).toBe(201);
    await settle();
    expect(wakes).toEqual([]);
  });

  it("lets the lead agent listen in a group and join in once people go quiet", async () => {
    process.env.GSAM_TEAM_CHAT_LISTEN_DELAY_MS = "150";
    try {
      const { alice, a, b, chat } = await seed();
      // Atlas is the lead (the oldest agent at the top of the chart), so it listens; Beacon does not.
      expect(chat.members.find((m) => m.id === a.id)?.listening).toBe(true);
      expect(chat.members.find((m) => m.id === b.id)?.listening).toBe(false);

      expect((await say(alice.actor, chat.id, "should we move the launch to Friday?")).status).toBe(201);
      await vi.waitFor(() => expect(wakes).toEqual([{ agentId: a.id, reason: "issue_comment_mentioned" }]), { timeout: 3000 });

      // One look per cooldown, however much people keep talking.
      wakes.length = 0;
      expect((await say(alice.actor, chat.id, "or Monday")).status).toBe(201);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(wakes).toEqual([]);

      const off = await request(app(alice.actor)).put(`/api/team-chats/${chat.id}/agents/${a.id}/listening`).send({ listening: false });
      expect(off.status).toBe(200);
      expect((off.body as TeamChatSummary).members.find((m) => m.id === a.id)?.listening).toBe(false);
      const notes = await ctx.db.select().from(issueComments).where(and(eq(issueComments.issueId, chat.id), eq(issueComments.authorType, "system")));
      expect(notes.map((n) => n.body).join("\n")).toContain("asked Atlas to reply only when mentioned");

      const markdown = buildPaperclipTaskMarkdown({
        issue: { id: chat.id, identifier: chat.identifier, title: chat.title },
        teamChatContext: "Members: ...",
        teamChatListen: true,
      });
      expect(markdown).toContain(TEAM_CHAT_LISTEN_DIRECTIVE);
      expect(markdown).not.toContain(TEAM_CHAT_DIRECTIVE);
    } finally {
      delete process.env.GSAM_TEAM_CHAT_LISTEN_DELAY_MS;
    }
  });

  it("does not look in while the message woke an agent, or when an agent spoke last", async () => {
    process.env.GSAM_TEAM_CHAT_LISTEN_DELAY_MS = "150";
    try {
      const { alice, a, b, chat } = await seed();
      expect((await say(alice.actor, chat.id, `${mention(b)} what's the venue?`)).status).toBe(201);
      await vi.waitFor(() => expect(wakes.map((w) => w.agentId)).toEqual([b.id]));
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(wakes.map((w) => w.agentId)).toEqual([b.id]);
      expect(wakes.some((w) => w.agentId === a.id)).toBe(false);
    } finally {
      delete process.env.GSAM_TEAM_CHAT_LISTEN_DELAY_MS;
    }
  });

  it("stops agent-to-agent mentions after three hops until a person speaks", async () => {
    const { companyId, alice, a, b, chat } = await seed();
    const runA = await runFor(companyId, a.id, chat.id);
    const runB = await runFor(companyId, b.id, chat.id);
    const fromA = (body: string) => request(agentApp(companyId, a.id, runA.id, alice.userId)).post(`/api/issues/${chat.id}/comments`).send({ body });
    const fromB = (body: string) => request(agentApp(companyId, b.id, runB.id, alice.userId)).post(`/api/issues/${chat.id}/comments`).send({ body });

    expect((await say(alice.actor, chat.id, `${mention(a)} plan the launch with the others`)).status).toBe(201);
    await vi.waitFor(() => expect(wakes.map((w) => w.agentId)).toEqual([a.id]));

    for (const [post, target, hop] of [[fromA, b, 1], [fromB, a, 2], [fromA, b, 3]] as const) {
      wakes.length = 0;
      const res = await post(`${mention(target)} hop ${hop}`);
      expect(res.status).toBe(201);
      await vi.waitFor(() => expect(wakes.map((w) => w.agentId)).toEqual([target.id]));
    }

    wakes.length = 0;
    expect((await fromB(`${mention(a)} hop 4`)).status).toBe(201);
    // The route posts the note and its activity row after it answers, and
    // wakes nobody, so that row is the last write. Wait for it so a slow run
    // neither misses the note nor races the reset (GRE-9133).
    const note = await vi.waitFor(async () => {
      const notes = await ctx.db.select().from(issueComments).where(and(eq(issueComments.issueId, chat.id), eq(issueComments.authorType, "system")));
      const found = notes.find((n) => n.body.includes("3 times in a row"));
      expect(found).toBeDefined();
      return found!;
    });
    await vi.waitFor(async () => {
      const logged = await ctx.db.select({ details: activityLog.details }).from(activityLog).where(eq(activityLog.entityId, chat.id));
      expect(logged.some((row) => (row.details as { commentId?: string } | null)?.commentId === note.id)).toBe(true);
    });
    await settle();
    expect(wakes).toEqual([]);

    // A person speaking resets the count.
    expect((await say(alice.actor, chat.id, `${mention(a)} carry on`)).status).toBe(201);
    await vi.waitFor(() => expect(wakes.map((w) => w.agentId)).toEqual([a.id]));
    wakes.length = 0;
    expect((await fromA(`${mention(b)} one more`)).status).toBe(201);
    await vi.waitFor(() => expect(wakes.map((w) => w.agentId)).toEqual([b.id]));
  });

  it("turns a suggested tasks card in a group into top-level tasks that link back to the chat", async () => {
    const { companyId, alice, a, b, chat } = await seed();
    const runA = await runFor(companyId, a.id, chat.id);
    const card = await request(agentApp(companyId, a.id, runA.id, alice.userId))
      .post(`/api/issues/${chat.id}/interactions`)
      .send({
        kind: "suggest_tasks",
        continuationPolicy: "none",
        title: "Make these tasks?",
        payload: {
          version: 1,
          tasks: [
            { clientKey: "venue", title: "Book the launch venue", description: "Alice, by Friday", assigneeAgentId: b.id },
            { clientKey: "deck", title: "Draft the launch deck", assigneeUserId: alice.userId },
          ],
        },
      });
    expect(card.status).toBe(201);

    const listed = await request(app(alice.actor)).get(`/api/issues/${chat.id}/interactions`);
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);

    const accepted = await request(app(alice.actor))
      .post(`/api/issues/${chat.id}/interactions/${card.body.id}/accept`)
      .send({ selectedClientKeys: ["venue", "deck"] });
    expect(accepted.status).toBe(200);
    const created = accepted.body.result.createdTasks as Array<{ issueId: string; parentIssueId: string | null }>;
    expect(created).toHaveLength(2);
    expect(created.every((task) => task.parentIssueId === null)).toBe(true);

    const rows = await ctx.db.select().from(issues).where(eq(issues.companyId, companyId));
    const venue = rows.find((row) => row.title === "Book the launch venue")!;
    expect(venue.parentId).toBeNull();
    expect(venue.assigneeAgentId).toBe(b.id);
    expect(venue.description).toContain("Alice, by Friday");
    expect(venue.description).toContain(`/messages/${chat.id}`);
    expect(rows.find((row) => row.title === "Draft the launch deck")?.assigneeUserId).toBe(alice.userId);

    // The chat's open items list what it agreed, with owners.
    await ctx.db.update(issues).set({ status: "done" }).where(eq(issues.id, venue.id));
    await request(app(alice.actor)).post(`/api/team-chats/${chat.id}/polls`).send({ question: "Launch day?", options: ["Fri", "Mon"] });
    const open = await request(app(alice.actor)).get(`/api/team-chats/${chat.id}/open-items`);
    expect(open.status).toBe(200);
    expect(open.body).toMatchObject({
      tasks: [{ title: "Draft the launch deck", status: "todo", assigneeName: alice.userId }],
      doneTasks: 1,
      openPolls: [{ question: "Launch day?", voted: 0, people: 2 }],
      pendingCards: 0,
      decisions: [],
    });
    await say(alice.actor, chat.id, "**Decided:** we launch on Friday in Leeds");
    const withDecision = await request(app(alice.actor)).get(`/api/team-chats/${chat.id}/open-items`);
    expect(withDecision.body.decisions).toEqual([expect.objectContaining({ text: "we launch on Friday in Leeds", by: alice.userId })]);

    // People outside the chat still cannot see or touch its cards.
    const { bob } = await (async () => ({ bob: await addPerson(companyId, "bob2") }))();
    expect((await request(app(bob.actor)).get(`/api/issues/${chat.id}/interactions`)).status).toBe(404);
  });

  it("runs a poll: people vote, agents start polls and see the tally, and the chat hears the result", async () => {
    const { companyId, alice, carol, bob, a, chat } = await seed();
    const created = await request(app(alice.actor))
      .post(`/api/team-chats/${chat.id}/polls`)
      .send({ question: "Launch day?", options: ["Friday", "Monday"] });
    expect(created.status).toBe(201);
    expect(created.body.body).toContain("Launch day?");
    const pollId = created.body.id as string;

    // Only people vote; an option must exist; a single-choice poll takes one.
    expect((await request(app(alice.actor)).put(`/api/team-chats/${chat.id}/polls/${pollId}/vote`).send({ optionIds: ["o9"] })).status).toBe(422);
    expect((await request(app(alice.actor)).put(`/api/team-chats/${chat.id}/polls/${pollId}/vote`).send({ optionIds: ["o1", "o2"] })).status).toBe(422);
    expect((await request(app(bob.actor)).put(`/api/team-chats/${chat.id}/polls/${pollId}/vote`).send({ optionIds: ["o1"] })).status).toBe(404);

    const voted = await request(app(alice.actor)).put(`/api/team-chats/${chat.id}/polls/${pollId}/vote`).send({ optionIds: ["o1"] });
    expect(voted.status).toBe(200);
    expect(voted.body[0]).toMatchObject({ question: "Launch day?", mine: ["o1"], voted: 1, people: 2, completedAt: null });

    // An agent member sees the tally, in the API and in its transcript, and can start its own poll.
    const runA = await runFor(companyId, a.id, chat.id);
    const agentReq = () => {
      const server = express();
      server.use(express.json());
      server.use((req, _res, next) => {
        (req as any).actor = { type: "agent", agentId: a.id, companyId, runId: runA.id, source: "agent_jwt" };
        next();
      });
      server.use("/api", teamChatRoutes(ctx.db));
      server.use(errorHandler);
      return request(server);
    };
    const seen = await agentReq().get(`/api/team-chats/${chat.id}/polls`);
    expect(seen.status).toBe(200);
    expect(seen.body[0].options[0].voters.map((v: { id: string }) => v.id)).toEqual([alice.userId]);
    expect((await agentReq().post(`/api/team-chats/${chat.id}/polls`).send({ question: "Venue?", options: ["Soho", "Shoreditch"] })).status).toBe(201);
    expect(await teamChatService(ctx.db).transcript(chat.id)).toContain(`Friday [o1]: ${alice.userId}`);

    // The last person votes: one notice with the result.
    await request(app(carol.actor)).put(`/api/team-chats/${chat.id}/polls/${pollId}/vote`).send({ optionIds: ["o1"] });
    await request(app(carol.actor)).put(`/api/team-chats/${chat.id}/polls/${pollId}/vote`).send({ optionIds: ["o1"] });
    const notes = await ctx.db.select().from(issueComments).where(and(eq(issueComments.issueId, chat.id), eq(issueComments.authorType, "system")));
    expect(notes.filter((n) => n.body.includes("Everyone voted on")).map((n) => n.body)).toEqual(['Everyone voted on "Launch day?": Friday wins (Friday 2, Monday 0)']);
  });

  it("lets people and member agents react to messages, and shows reactions to agents", async () => {
    const { companyId, alice, carol, bob, a, chat } = await seed();
    const posted = await say(carol.actor, chat.id, "thanks all, great work");
    const messageId = posted.body.id as string;
    const react = (actor: BoardActor, emoji: string, on?: boolean) =>
      request(app(actor)).put(`/api/team-chats/${chat.id}/messages/${messageId}/reactions`).send({ emoji, ...(on === undefined ? {} : { on }) });
    expect((await react(alice.actor, "👍")).status).toBe(200);
    expect((await react(alice.actor, "🍕")).status).toBe(400);
    expect((await react(bob.actor, "👍")).status).toBe(404);

    const runA = await runFor(companyId, a.id, chat.id);
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId: a.id, companyId, runId: runA.id, source: "agent_jwt" };
      next();
    });
    server.use("/api", teamChatRoutes(ctx.db));
    server.use(errorHandler);
    const fromAgent = await request(server).put(`/api/team-chats/${chat.id}/messages/${messageId}/reactions`).send({ emoji: "👍" });
    expect(fromAgent.status).toBe(200);
    expect(fromAgent.body).toEqual([{
      commentId: messageId,
      reactions: [{ emoji: "👍", by: [expect.objectContaining({ id: alice.userId }), expect.objectContaining({ id: a.id, name: "Atlas" })], mine: true }],
    }]);
    expect(await teamChatService(ctx.db).transcript(chat.id)).toContain(`(message ${messageId}, reactions: 👍 ${alice.userId}, Atlas)`);

    // A second tap takes it back.
    const off = await react(alice.actor, "👍");
    expect(off.body[0].reactions[0].by.map((who: { id: string }) => who.id)).toEqual([a.id]);
  });

  it("lets people and member agents pin messages to the top of the chat, five at most", async () => {
    const { companyId, alice, bob, a, chat } = await seed();
    const ids: string[] = [];
    for (const text of ["Venue: 12 Dock Street", "Deck link https://example.test/deck", "Budget is 40k", "Deadline Friday", "Dress code smart", "Parking at the back"]) {
      ids.push((await say(alice.actor, chat.id, text)).body.id as string);
    }
    const pin = (actor: BoardActor, id: string, pinned: boolean) =>
      request(app(actor)).put(`/api/team-chats/${chat.id}/messages/${id}/pin`).send({ pinned });
    expect((await pin(bob.actor, ids[0], true)).status).toBe(404);
    expect((await request(app(alice.actor)).put(`/api/team-chats/${chat.id}/messages/${ids[0]}/pin`).send({})).status).toBe(400);
    const first = await pin(alice.actor, ids[0], true);
    expect(first.status).toBe(200);
    expect(first.body.pinned).toEqual([expect.objectContaining({ commentId: ids[0], text: "Venue: 12 Dock Street" })]);
    expect(first.body.pinned[0].pinnedBy).toBe(first.body.pinned[0].author);
    const transcript = await teamChatService(ctx.db).transcript(chat.id);
    expect(transcript).toContain(`(message ${ids[0]}, pinned)`);
    expect(transcript).toContain(`${first.body.pinned[0].pinnedBy} pinned a message: "Venue: 12 Dock Street"`);

    // A member agent pins too; the sixth pin takes the oldest off.
    const runA = await runFor(companyId, a.id, chat.id);
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId: a.id, companyId, runId: runA.id, source: "agent_jwt" };
      next();
    });
    server.use("/api", teamChatRoutes(ctx.db));
    server.use(errorHandler);
    for (const id of ids.slice(1)) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect((await request(server).put(`/api/team-chats/${chat.id}/messages/${id}/pin`).send({ pinned: true })).status).toBe(200);
    }
    const items = (await request(app(alice.actor)).get(`/api/team-chats/${chat.id}/open-items`)).body;
    expect(items.pinned.map((p: { commentId: string }) => p.commentId)).toEqual(ids.slice(1).reverse());
    expect(items.pinned[0].pinnedBy).toBe("Atlas");

    const off = await pin(alice.actor, ids[5], false);
    expect(off.body.pinned.map((p: { commentId: string }) => p.commentId)).toEqual(ids.slice(1, 5).reverse());
  });

  it("keeps team chats out of task lists and inbox counts, and counts unread per chat", async () => {
    const { companyId, alice, carol, chat } = await seed();
    await say(carol.actor, chat.id, "news for Alice");
    const svc = issueService(ctx.db);
    const listed = await request(app(alice.actor)).get(`/api/companies/${companyId}/issues`);
    expect(listed.status).toBe(200);
    expect(listed.body.map((issue: { id: string }) => issue.id)).not.toContain(chat.id);
    const touched = await svc.list(companyId, { touchedByUserId: carol.userId });
    expect(touched.map((issue) => issue.id)).not.toContain(chat.id);
    expect(await svc.countUnreadTouchedByUser(companyId, carol.userId)).toBe(0);
    const [row] = await ctx.db.select({ originKind: issues.originKind, assignee: issues.assigneeAgentId }).from(issues).where(eq(issues.id, chat.id));
    expect(row).toEqual({ originKind: TEAM_CHAT_ORIGIN_KIND, assignee: null });

    const mine = await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`);
    expect(mine.body.find((c: TeamChatSummary) => c.id === chat.id).unreadCount).toBe(1);
    await request(app(alice.actor)).post(`/api/issues/${chat.id}/read`).send({});
    const after = await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`);
    expect(after.body.find((c: TeamChatSummary) => c.id === chat.id).unreadCount).toBe(0);

    // What is for Alice: an @mention of her, and a reply to her own message. A reply to Carol is not.
    const aliceSaid = await say(alice.actor, chat.id, "Who owns the venue?");
    const carolSaid = await say(carol.actor, chat.id, "I can ask around");
    await request(app(alice.actor)).post(`/api/issues/${chat.id}/read`).send({});
    await say(carol.actor, chat.id, `[@Alice](user://${alice.userId}) can you check the date?`);
    await say(carol.actor, chat.id, teamChatReplyBody({ commentId: aliceSaid.body.id, name: "Alice", body: "Who owns the venue?" }, "Me"));
    await say(carol.actor, chat.id, teamChatReplyBody({ commentId: carolSaid.body.id, name: "Carol", body: "I can ask around" }, "Nobody knew"));
    const forMe = (await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`)).body.find((c: TeamChatSummary) => c.id === chat.id);
    expect(forMe).toMatchObject({ unreadCount: 3, unreadForMe: 2 });
  });

  it("lists the reader's agent chats and team chats with a one-line preview of the newest message", async () => {
    const { companyId, alice, carol, a, chat } = await seed();
    await say(carol.actor, chat.id, "**Draft** is [ready](https://example.test) for review");
    const team = await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`);
    const row = team.body.find((c: TeamChatSummary) => c.id === chat.id);
    expect(row).toMatchObject({ lastMessagePreview: "Draft is ready for review", lastMessageFromMe: false });

    const opened = await request(app(alice.actor)).post(`/api/companies/${companyId}/chats/${a.id}`).send({});
    expect(opened.status).toBe(200);
    const svc = issueService(ctx.db);
    await svc.addComment(opened.body.id, "Morning, what is first?", { userId: alice.userId });
    await svc.addComment(opened.body.id, "The launch plan.", { agentId: a.id });
    await svc.addComment(opened.body.id, "Then the budget.", { agentId: a.id });
    // Carol's own chat with the same agent is hers, never in Alice's list.
    await request(app(carol.actor)).post(`/api/companies/${companyId}/chats/${a.id}`).send({});

    const listed = await request(app(alice.actor)).get(`/api/companies/${companyId}/chats`);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([expect.objectContaining({
      agentId: a.id, issueId: opened.body.id, lastMessagePreview: "Then the budget.", lastMessageFromMe: false, unreadCount: 2,
    })]);
    await request(app(alice.actor)).post(`/api/issues/${opened.body.id}/read`).send({});
    const read = await request(app(alice.actor)).get(`/api/companies/${companyId}/chats`);
    expect(read.body[0].unreadCount).toBe(0);
  });

  it("names the agent who wrote a chat message, for the iPhone", async () => {
    const { companyId, alice, a, chat } = await seed();
    const sendToUser = vi.fn(async () => ({ targets: 1, delivered: 1 }));
    const chats = teamChatService(ctx.db, { push: { sendToUser } });
    const issue = (await ctx.db.select().from(issues).where(eq(issues.id, chat.id)))[0]!;
    await chats.notifyPeople(issue, { body: `hi [@alice](user://${alice.userId})` }, { type: "agent", id: a.id });
    expect(sendToUser).toHaveBeenCalledWith(companyId, alice.userId, expect.objectContaining({
      tag: `chat:${chat.id}`,
      sender: { name: "Atlas", agentId: a.id, avatarUrl: expect.stringMatching(/^\/api\/agent-avatars\/.+size=96&scale=2$/), group: issue.title },
    }));
    // An agent with a photo: the gem stays, for an app that knows only gems.
    const photo = randomUUID();
    await ctx.db.update(agents).set({ appearance: withAgentPhoto(resolveAgentAppearance(null, a.id), photo) }).where(eq(agents.id, a.id));
    await chats.notifyPeople(issue, { body: `hi [@alice](user://${alice.userId})` }, { type: "agent", id: a.id });
    expect(sendToUser).toHaveBeenLastCalledWith(companyId, alice.userId, expect.objectContaining({
      sender: expect.objectContaining({ avatarUrl: expect.stringContaining("/api/agent-avatars/"), photoUrl: `/api/assets/${photo}/content` }),
    }));
  });

  it("names the colleague who wrote, with a picture only from this server", async () => {
    const { companyId, alice, carol } = await seed();
    const sendToUser = vi.fn(async () => ({ targets: 1, delivered: 1 }));
    let clock = 1_000_000;
    const chats = teamChatService(ctx.db, { push: { sendToUser }, now: () => (clock += 3 * 60_000) });
    const dm = await chats.ensureDirect(companyId, alice.userId, carol.userId);
    const issue = (await ctx.db.select().from(issues).where(eq(issues.id, dm.chat.id)))[0]!;
    for (const [image, photo] of [["/api/assets/a1/content", { photoUrl: "/api/assets/a1/content" }], ["https://elsewhere.example/me.png", {}], [null, {}]] as const) {
      await ctx.db.update(authUsers).set({ image }).where(eq(authUsers.id, alice.userId));
      await chats.notifyPeople(issue, { body: "lunch?" }, { type: "user", id: alice.userId });
      expect(sendToUser).toHaveBeenLastCalledWith(companyId, carol.userId, expect.objectContaining({
        sender: { name: expect.any(String), userId: alice.userId, ...photo },
      }));
    }
  });

  it("pushes DMs and @mentions to the person, at most once per chat per window", async () => {
    const { companyId, alice, carol, bob } = await seed();
    const sendToUser = vi.fn(async () => ({ targets: 1, delivered: 1 }));
    let clock = 1_000_000;
    const chats = teamChatService(ctx.db, { push: { sendToUser }, now: () => clock });
    const dm = await chats.ensureDirect(companyId, alice.userId, carol.userId);
    const dmIssue = (await ctx.db.select().from(issues).where(eq(issues.id, dm.chat.id)))[0]!;

    await chats.notifyPeople(dmIssue, { body: "lunch?" }, { type: "user", id: alice.userId });
    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect(sendToUser).toHaveBeenCalledWith(companyId, carol.userId, expect.objectContaining({ body: "lunch?", tag: `chat:${dm.chat.id}` }));

    await chats.notifyPeople(dmIssue, { body: "still there?" }, { type: "user", id: alice.userId });
    expect(sendToUser).toHaveBeenCalledTimes(1);
    clock += 3 * 60_000;
    await chats.notifyPeople(dmIssue, { body: "ok later" }, { type: "user", id: alice.userId });
    expect(sendToUser).toHaveBeenCalledTimes(2);

    // An @mention on an ordinary task pushes and puts the task in the inbox.
    const svc = issueService(ctx.db);
    const task = await svc.create(companyId, { title: "Ordinary task", status: "todo", createdByUserId: alice.userId });
    const body = `[@bob](user://${bob.userId}) please review`;
    await svc.addComment(task.id, body, { userId: alice.userId });
    await chats.notifyPeople(task, { body }, { type: "user", id: alice.userId });
    expect(sendToUser).toHaveBeenLastCalledWith(companyId, bob.userId, expect.objectContaining({ title: expect.stringContaining("mentioned you") }));
    const inbox = await svc.list(companyId, { touchedByUserId: bob.userId });
    expect(inbox.map((issue) => issue.id)).toContain(task.id);
  });

  it("pushes every group message to the other people, minus the author and those who muted it, unless mentioned", async () => {
    const { companyId, alice, carol, chat } = await seed();
    const sendToUser = vi.fn(async () => ({ targets: 1, delivered: 1 }));
    let clock = 1_000_000;
    const chats = teamChatService(ctx.db, { push: { sendToUser }, now: () => clock });
    const issue = (await ctx.db.select().from(issues).where(eq(issues.id, chat.id)))[0]!;

    await chats.notifyPeople(issue, { id: "c-1", body: "standup in 5" }, { type: "user", id: alice.userId });
    expect(sendToUser.mock.calls.map((call) => call[1])).toEqual([carol.userId]);
    expect(sendToUser).toHaveBeenLastCalledWith(companyId, carol.userId, expect.objectContaining({
      title: `${alice.userId} in Launch`,
      url: expect.stringMatching(new RegExp(`/messages/${chat.id}#comment-c-1$`)),
    }));

    // Carol mutes the chat through the route: plain messages stop, mentions still reach her.
    const muted = await request(app(carol.actor)).put(`/api/team-chats/${chat.id}/mute`).send({ muted: true });
    expect(muted.status).toBe(200);
    expect((muted.body as TeamChatSummary).muted).toBe(true);
    expect(((await request(app(alice.actor)).get(`/api/team-chats/${chat.id}`)).body as TeamChatSummary).muted).toBe(false);
    sendToUser.mockClear();
    clock += 3 * 60_000;
    await chats.notifyPeople(issue, { body: "anyone?" }, { type: "user", id: alice.userId });
    expect(sendToUser).not.toHaveBeenCalled();
    await chats.notifyPeople(issue, { body: `[@carol](user://${carol.userId}) you?` }, { type: "user", id: alice.userId });
    expect(sendToUser).toHaveBeenCalledWith(companyId, carol.userId, expect.objectContaining({ title: `${alice.userId} mentioned you in Launch` }));

    // Unmuting brings plain messages back; muting is for members only.
    await request(app(carol.actor)).put(`/api/team-chats/${chat.id}/mute`).send({ muted: false });
    sendToUser.mockClear();
    clock += 3 * 60_000;
    await chats.notifyPeople(issue, { body: "back on" }, { type: "user", id: alice.userId });
    expect(sendToUser).toHaveBeenCalledTimes(1);
    expect((await request(app(alice.actor)).put(`/api/team-chats/${chat.id}/mute`).send({ muted: "yes" })).status).toBe(400);
  });

  it("flags team chat messages in the activity feed without their words", async () => {
    const { alice, chat } = await seed();
    await say(alice.actor, chat.id, "secret plans");
    const [row] = await ctx.db.select().from(activityLog).where(and(eq(activityLog.entityId, chat.id), eq(activityLog.action, "issue.comment_added")));
    expect(row?.details).toMatchObject({ teamChat: true });
    expect(JSON.stringify(row?.details)).not.toContain("secret plans");
  });

  it("gives a woken agent the directive and the recent thread", async () => {
    const { alice, a, chat } = await seed();
    await say(alice.actor, chat.id, `${mention(a)} what is the launch date?`);
    // The route wakes A after it answers, as the last step of its background
    // work. Wait for it so the reset never races that work (GRE-7937).
    await vi.waitFor(() => expect(wakes).toEqual([{ agentId: a.id, reason: "issue_comment_mentioned" }]));
    const transcript = await teamChatService(ctx.db).transcript(chat.id);
    expect(transcript).toContain("what is the launch date?");
    expect(transcript).toContain(`agent://${a.id}`);
    // Who has read what, so an agent can catch someone up on what they missed.
    expect(transcript).toMatch(/alice-\w+ \(person, last read the chat \d{4}-/);
    expect(transcript).toMatch(/carol-\w+ \(person, has not opened the chat yet\)/);
    const markdown = buildPaperclipTaskMarkdown({
      issue: { id: chat.id, identifier: chat.identifier, title: chat.title },
      teamChatContext: transcript,
    });
    expect(markdown).toContain(TEAM_CHAT_DIRECTIVE);
    expect(markdown).toContain("what is the launch date?");
    // Reminders asked for in the chat go out later, in the chat.
    expect(TEAM_CHAT_DIRECTIVE).toContain('"chatId": this chat\'s id, "sendAt"');
  });

  it("migration: the participants table refuses an unknown member type", async () => {
    const { companyId, chat } = await seed();
    await expect(
      ctx.db.insert(issueParticipants).values({ companyId, issueId: chat.id, principalType: "robot" as never, principalId: "x" }),
    ).rejects.toThrow();
  });

  // GRE-7704: Team Chat graduated, so a stored off is ignored. A managed
  // config pin (a client edition) is what still turns it off.
  it("answers 403 not_entitled with the switch off", async () => {
    const { companyId, alice } = await seed();
    process.env.GSAM_MANAGED_CONFIG = JSON.stringify({
      v: 1,
      mode: "cloud",
      catalogVersion: "test",
      features: { enableTeamChat: false },
      plugins: { autoInstall: [] },
    });
    try {
      const res = await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`);
      expect(res.status).toBe(403);
    } finally {
      delete process.env.GSAM_MANAGED_CONFIG;
    }
  });

  it("stays open when an old stored value turned the switch off (GRE-7704)", async () => {
    const { companyId, alice } = await seed();
    await instanceSettingsService(ctx.db).updateExperimental({ enableTeamChat: false });
    const res = await request(app(alice.actor)).get(`/api/companies/${companyId}/team-chats`);
    expect(res.status).toBe(200);
  });
});
