import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  activityLog,
  agentScheduledMessages,
  agents,
  approvals,
  authUsers,
  companyMemberships,
  heartbeatRuns,
  issueComments,
  issueParticipants,
  issueReadStates,
  issues,
  principalPermissionGrants,
} from "@greatstone/db";
import { AGENT_MESSAGE_HOURLY_SAFETY_LIMIT, TEAM_CHAT_ORIGIN_KIND } from "@greatstone/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { agentMessageRoutes } from "../routes/agent-messages.js";
import { agentMessageService, resolveExecutives } from "../services/agent-messages.js";
import { issueService } from "../services/issues.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

const row = (id: string, extra: Partial<{ role: string; title: string | null; status: string; reportsTo: string | null; createdAt: Date }> = {}) => ({
  id, name: id, role: "general", status: "idle", reportsTo: null, createdAt: new Date("2026-01-01"), ...extra,
});

describe("resolveExecutives", () => {
  it("takes the ceo and its direct reports, not the agents below them", () => {
    const rows = [
      row("everest", { role: "ceo" }),
      row("sales", { reportsTo: "everest" }),
      row("rep", { reportsTo: "sales" }),
      row("gone", { reportsTo: "everest", status: "terminated" }),
    ];
    const { leadId, executiveIds } = resolveExecutives(rows);
    expect(leadId).toBe("everest");
    expect([...executiveIds].sort()).toEqual(["everest", "sales"]);
  });

  it("lets the C-suite and team leads message people, but not other direct reports of the lead", () => {
    const rows = [
      row("everest", { role: "ceo" }),
      row("mikey", { role: "general", title: "Chief Marketing Officer", reportsTo: "everest" }),
      row("ops", { title: "COO", reportsTo: "everest" }),
      row("finance", { role: "cfo", reportsTo: "everest" }),
      row("mica", { role: "designer", reportsTo: "everest" }),
      row("junior", { role: "designer", reportsTo: "mica" }),
      row("helper", { reportsTo: "everest" }),
      row("coach", { title: "Coach", reportsTo: "everest" }),
    ];
    expect([...resolveExecutives(rows).executiveIds].sort()).toEqual(["everest", "finance", "mica", "mikey", "ops"]);
  });

  it("without a ceo, leads from the root with the most reports", () => {
    const rows = [row("lonely"), row("top"), row("a", { reportsTo: "top" }), row("b", { reportsTo: "top" })];
    expect(resolveExecutives(rows).leadId).toBe("top");
  });
});

describeEmbeddedPostgres("agent messages", () => {
  const ctx = useEmbeddedPostgres("gsam-agent-messages-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(agentScheduledMessages);
      await db.delete(approvals);
      await db.delete(issueReadStates);
      await db.delete(issueParticipants);
      await db.delete(issueComments);
      await db.delete(issues);
      await db.delete(heartbeatRuns);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  const pushes: Array<{ userId: string; title: string; url: string; sender?: { name: string; agentId: string; avatarUrl?: string } }> = [];
  const groupAlerts: string[] = [];
  let clock = new Date();
  beforeEach(() => {
    pushes.length = 0;
    groupAlerts.length = 0;
    clock = new Date();
  });

  const service = () => agentMessageService(ctx.db, {
    push: { sendToUser: async (_companyId, userId, message) => { pushes.push({ userId, title: message.title, url: message.url, sender: message.sender }); return { targets: 1, delivered: 1 }; } },
    chats: { notifyPeople: async (issue) => { groupAlerts.push(issue.id); return 1; } },
    now: () => clock,
  });

  async function addPerson(companyId: string, name: string) {
    const userId = `user-${name}-${randomUUID().slice(0, 6)}`;
    await ctx.db.insert(authUsers).values({ id: userId, name, email: `${userId}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    await ctx.db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "operator", updatedAt: new Date() });
    return userId;
  }

  async function addAgent(companyId: string, name: string, extra: { role?: string; reportsTo?: string } = {}) {
    const [agent] = await ctx.db
      .insert(agents)
      .values({ companyId, name, role: extra.role ?? "general", reportsTo: extra.reportsTo ?? null, status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} })
      .returning();
    return agent!;
  }

  async function seed() {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "AgentMessages");
    const john = await addPerson(companyId, "John");
    const ben = await addPerson(companyId, "Ben");
    const everest = await addAgent(companyId, "Everest", { role: "ceo" });
    const sales = await addAgent(companyId, "Sales Lead", { reportsTo: everest.id });
    const rep = await addAgent(companyId, "Rep", { reportsTo: sales.id });
    return { companyId, john, ben, everest, sales, rep };
  }

  function agentApp(companyId: string, agentId: string, runId?: string) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = { type: "agent", agentId, companyId, runId, source: "agent_key" };
      next();
    });
    app.use("/api", agentMessageRoutes(ctx.db, { service: service() }));
    app.use(errorHandler);
    return app;
  }

  it("opens Everest's direct chat on the first message, marks it and pushes it", async () => {
    const { companyId, john, everest } = await seed();
    const res = await request(agentApp(companyId, everest.id))
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "The Aura quote needs your yes before 3pm.", priority: "urgent" });
    expect(res.status).toBe(201);
    expect(res.body.chat.kind).toBe("direct");
    const [chat] = await ctx.db.select().from(issues).where(eq(issues.id, res.body.issueId));
    expect(chat!.conversationAgentId).toBe(everest.id);
    expect(chat!.conversationUserId).toBe(john);
    // The title names whose chat it is (GRE-8949).
    expect(chat!.title).toBe("John's chat with Everest");
    const [comment] = await ctx.db.select().from(issueComments).where(eq(issueComments.id, res.body.commentId));
    expect(comment!.authorAgentId).toBe(everest.id);
    expect(comment!.metadata?.outreach).toEqual({ priority: "urgent", subjectKey: null });
    expect(pushes).toEqual([{
      userId: john,
      title: "Everest: urgent",
      url: expect.stringContaining(`/chats/everest#comment-${res.body.commentId}`),
      sender: { name: "Everest", agentId: everest.id, avatarUrl: expect.stringMatching(/^\/api\/agent-avatars\/.+size=96&scale=2$/) },
    }]);
    const logged = await ctx.db.select().from(activityLog).where(eq(activityLog.action, "agent.message_sent"));
    expect(logged).toHaveLength(1);
  });

  it("reuses the direct chat the person already has", async () => {
    const { companyId, john, sales } = await seed();
    const first = await service().send(companyId, sales.id, { userId: john, body: "One", priority: "normal" });
    const second = await service().send(companyId, sales.id, { userId: john, body: "Two", priority: "normal" });
    expect(second.issueId).toBe(first.issueId);
    expect(second.updated).toBe(false);
  });

  it("puts a pending approval on the message as a card, and refuses a decided or unknown one", async () => {
    const { companyId, john, everest } = await seed();
    const [pending] = await ctx.db.insert(approvals).values({ companyId, type: "hire_agent", payload: { name: "Sales assistant" } }).returning();
    const [done] = await ctx.db.insert(approvals).values({ companyId, type: "hire_agent", status: "approved", payload: {} }).returning();
    const app = agentApp(companyId, everest.id);
    const ok = await request(app).post("/api/agents/me/messages").send({ userId: john, body: "Hire a sales assistant?", approvalId: pending!.id });
    expect(ok.status).toBe(201);
    const [comment] = await ctx.db.select().from(issueComments).where(eq(issueComments.id, ok.body.commentId));
    expect(comment!.metadata?.outreach).toEqual({ priority: "normal", subjectKey: null, approvalId: pending!.id });
    // The chat reads comments through the issue service: the card marker must survive that read.
    const listed = await issueService(ctx.db).listComments(ok.body.issueId, {});
    expect(listed.find((c) => c.id === ok.body.commentId)?.metadata?.outreach?.approvalId).toBe(pending!.id);
    const decided = await request(app).post("/api/agents/me/messages").send({ userId: john, body: "Again", approvalId: done!.id });
    expect(decided.status).toBe(422);
    expect(decided.body.error).toContain("already approved");
    const unknown = await request(app).post("/api/agents/me/messages").send({ userId: john, body: "Again", approvalId: randomUUID() });
    expect(unknown.status).toBe(422);
  });

  it("lets Everest start a group with people, then lists it with its open polls", async () => {
    const { companyId, john, ben, everest, sales, rep } = await seed();
    const res = await request(agentApp(companyId, everest.id))
      .post("/api/agents/me/team-chats")
      .send({ title: "Atlas deck", userIds: [john, ben], agentIds: [sales.id], body: "John and Ben, the Atlas deck is due Friday. Ben owns pricing, John the story." });
    expect(res.status).toBe(201);
    const chatId = res.body.id as string;
    const members = await ctx.db.select().from(issueParticipants).where(eq(issueParticipants.issueId, chatId));
    expect(members.map((m) => `${m.principalType}:${m.principalId}`).sort()).toEqual([`agent:${everest.id}`, `agent:${sales.id}`, `user:${ben}`, `user:${john}`].sort());
    // Everest is the lead, so it listens in the group it started.
    expect(members.find((m) => m.principalId === everest.id)?.listeningAt).not.toBeNull();
    const thread = await ctx.db.select().from(issueComments).where(eq(issueComments.issueId, chatId));
    expect(thread.map((c) => c.body)).toEqual(expect.arrayContaining([
      "Everest started this group with John, Ben and Sales Lead",
      expect.stringContaining("Atlas deck is due Friday"),
    ]));
    expect(thread.find((c) => c.body.includes("due Friday"))?.authorAgentId).toBe(everest.id);

    const listed = await request(agentApp(companyId, everest.id)).get("/api/agents/me/team-chats");
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([expect.objectContaining({ id: chatId, title: "Atlas deck", listening: true, openPolls: 0 })]);

    // Agents below the executives cannot start groups, and nobody can add an outsider.
    expect((await request(agentApp(companyId, rep.id)).post("/api/agents/me/team-chats").send({ title: "x", userIds: [john] })).status).toBe(403);
    expect((await request(agentApp(companyId, everest.id)).post("/api/agents/me/team-chats").send({ title: "x", userIds: ["user-stranger"] })).status).toBe(403);
  });

  it("lets Everest's timer run message the person in its own chat after the chat's session moved on (GRE-8956)", async () => {
    const { companyId, john, everest, sales } = await seed();
    const opened = await service().send(companyId, everest.id, { userId: john, body: "Hello", priority: "normal" });
    // John typed /new twice: the chat's replies now belong to session 2.
    await ctx.db.update(issues).set({ conversationSessionGeneration: 2 }).where(eq(issues.id, opened.issueId));
    const [timerRun] = await ctx.db.insert(heartbeatRuns)
      .values({ companyId, agentId: everest.id, status: "running", contextSnapshot: { wakeReason: "timer" } })
      .returning();
    const res = await request(agentApp(companyId, everest.id, timerRun!.id))
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "The phone fix is live. Text me anything to test it." });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.issueId).toBe(opened.issueId);
    const [comment] = await ctx.db.select().from(issueComments).where(eq(issueComments.id, res.body.commentId));
    // No run binding, so the phone mirror sends it at once instead of waiting for the run.
    expect(comment).toMatchObject({ authorAgentId: everest.id, createdByRunId: null });
    const logged = await ctx.db.select().from(activityLog).where(eq(activityLog.action, "agent.message_sent"));
    expect(logged.at(-1)!.runId).toBe(timerRun!.id);
    // Another executive reaches John only in its own chat, never in Everest's.
    const other = await service().send(companyId, sales.id, { userId: john, body: "From sales", priority: "normal" });
    expect(other.issueId).not.toBe(opened.issueId);
  });

  it("refuses the next message once one agent has sent the hourly safety limit to one person", async () => {
    const { companyId, john, everest } = await seed();
    const first = await service().send(companyId, everest.id, { userId: john, body: "Message 1", priority: "normal" });
    await ctx.db.insert(issueComments).values(Array.from({ length: AGENT_MESSAGE_HOURLY_SAFETY_LIMIT - 1 }, (_, index) => ({
      companyId, issueId: first.issueId, authorAgentId: everest.id, authorType: "agent" as const,
      body: `Message ${index + 2}`, metadata: { version: 1 as const, sections: [], outreach: { priority: "normal" as const, subjectKey: null } },
    })));
    const res = await request(agentApp(companyId, everest.id))
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "One more" });
    expect(res.status).toBe(429);
    expect(res.body.error).toContain(`${AGENT_MESSAGE_HOURLY_SAFETY_LIMIT} messages`);
    clock = new Date(clock.getTime() + 61 * 60_000);
    const later = await service().send(companyId, everest.id, { userId: john, body: "One more", priority: "normal" });
    expect(later.issueId).toBe(first.issueId);
  });

  it("refuses agents below the executives and names who to report to", async () => {
    const { companyId, john, rep } = await seed();
    const res = await request(agentApp(companyId, rep.id))
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "Hello" });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("Only Everest, the C-suite and team leads message people directly.");
    expect(res.body.error).toContain("Report this to Sales Lead");
    expect(pushes).toEqual([]);
  });

  it("says a read-only 403 is an access rule, not a fault, and names the action (GRE-9396)", async () => {
    const { companyId, everest, rep } = await seed();
    const refused = await request(agentApp(companyId, rep.id)).get("/api/agents/me/money-radar");
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe("Only Everest, the C-suite and team leads may read the money radar. This is an access rule, not a fault.");
    expect((await request(agentApp(companyId, everest.id)).get("/api/agents/me/money-radar")).status).toBe(200);
  });

  it("updates the earlier message on the same subject within the hour, and sends anew after it", async () => {
    const { companyId, john, everest } = await seed();
    const first = await service().send(companyId, everest.id, { userId: john, body: "Draft 1 ready", priority: "normal", subjectKey: "GRE-1" });
    clock = new Date(clock.getTime() + 20 * 60_000);
    const again = await service().send(companyId, everest.id, { userId: john, body: "Draft 2 ready", priority: "normal", subjectKey: "GRE-1" });
    expect(again.updated).toBe(true);
    expect(again.commentId).toBe(first.commentId);
    const comments = await ctx.db.select().from(issueComments).where(eq(issueComments.issueId, first.issueId));
    expect(comments.map((c) => c.body)).toEqual(["Draft 2 ready"]);
    clock = new Date(clock.getTime() + 90 * 60_000);
    const later = await service().send(companyId, everest.id, { userId: john, body: "Draft 3 ready", priority: "normal", subjectKey: "GRE-1" });
    expect(later.updated).toBe(false);
  });

  it("posts in a named group chat only when both are members", async () => {
    const { companyId, john, ben, everest, sales } = await seed();
    const [group] = await ctx.db.insert(issues).values({
      companyId, title: "Website", originKind: TEAM_CHAT_ORIGIN_KIND, status: "todo", priority: "medium",
    }).returning();
    await ctx.db.insert(issueParticipants).values([
      { companyId, issueId: group!.id, principalType: "user", principalId: john },
      { companyId, issueId: group!.id, principalType: "agent", principalId: everest.id },
    ] as never);
    const chats = await service().listChats(companyId, everest.id, john);
    expect(chats.map((c) => [c.kind, c.title])).toEqual([["direct", "John's chat with Everest"], ["group", "Website"]]);

    const sent = await service().send(companyId, everest.id, { userId: john, body: "New copy is up", priority: "normal", chatId: group!.id });
    expect(sent.chat).toEqual({ kind: "group", title: "Website" });
    expect(groupAlerts).toEqual([group!.id]);
    expect(pushes).toEqual([]);

    // Ben is not in it, and Sales Lead is not a member.
    await expect(service().send(companyId, everest.id, { userId: ben, body: "x", priority: "normal", chatId: group!.id })).rejects.toThrow(/both you and this person/);
    await expect(service().send(companyId, sales.id, { userId: john, body: "x", priority: "normal", chatId: group!.id })).rejects.toThrow(/both you and this person/);
  });

  it("keeps a group reminder for later and posts it in the group when due", async () => {
    const { companyId, john, everest } = await seed();
    const [group] = await ctx.db.insert(issues).values({
      companyId, title: "Atlas deck", originKind: TEAM_CHAT_ORIGIN_KIND, status: "todo", priority: "medium",
    }).returning();
    await ctx.db.insert(issueParticipants).values([
      { companyId, issueId: group!.id, principalType: "user", principalId: john },
      { companyId, issueId: group!.id, principalType: "agent", principalId: everest.id },
    ] as never);
    const sendAt = new Date(clock.getTime() + 2 * 60 * 60_000).toISOString();
    const kept = await service().sendOrSchedule(companyId, everest.id, { userId: john, body: "Reminder for the group: deck to Atlas by 5pm", priority: "normal", chatId: group!.id, sendAt });
    expect(kept).toMatchObject({ scheduled: true, message: { chatId: group!.id } });
    clock = new Date(clock.getTime() + 2 * 60 * 60_000 + 1000);
    expect(await service().sendDueScheduled()).toBe(1);
    const thread = await ctx.db.select().from(issueComments).where(eq(issueComments.issueId, group!.id));
    expect(thread.map((c) => c.body)).toEqual(["Reminder for the group: deck to Atlas by 5pm"]);
    expect(groupAlerts).toEqual([group!.id]);
  });

  it("leaves out people whose owner limited them to other agents", async () => {
    const { companyId, john, ben, everest, sales } = await seed();
    await ctx.db.insert(principalPermissionGrants).values({
      companyId, principalType: "user", principalId: ben, permissionKey: "agents:allowlist", scope: { agentIds: [sales.id] },
    } as never);
    const people = await service().listPeople(companyId, everest.id);
    expect(people.map((p) => p.userId)).toContain(john);
    expect(people.map((p) => p.userId)).not.toContain(ben);
    await expect(service().send(companyId, everest.id, { userId: ben, body: "x", priority: "normal" })).rejects.toThrow(/No active person/);
    const ok = await service().send(companyId, sales.id, { userId: ben, body: "Hello Ben", priority: "fyi" });
    const [comment] = await ctx.db.select().from(issueComments).where(and(eq(issueComments.id, ok.commentId)));
    expect(comment!.metadata?.outreach?.priority).toBe("fyi");
  });

  it("keeps a reminder for later, lists and cancels it, and sends it when due", async () => {
    const { companyId, john, everest, rep } = await seed();
    const app = agentApp(companyId, everest.id);
    const fivePm = new Date(clock.getTime() + 3 * 60 * 60_000).toISOString();
    const res = await request(app)
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "Reminder: call Ben about the Northwind proposal.", sendAt: fivePm });
    expect(res.status).toBe(201);
    expect(res.body.scheduled).toBe(true);
    expect(res.body.message).toMatchObject({ userId: john, status: "pending", sendAt: fivePm });
    expect(await ctx.db.select().from(issueComments)).toHaveLength(0);
    expect(pushes).toHaveLength(0);

    const other = await request(app)
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "Check in on the deck", sendAt: new Date(clock.getTime() + 2 * 86_400_000).toISOString() });
    const listed = await request(app).get("/api/agents/me/messages/scheduled");
    expect(listed.body.map((row: { body: string }) => row.body)).toEqual(["Reminder: call Ben about the Northwind proposal.", "Check in on the deck"]);
    expect((await request(app).delete(`/api/agents/me/messages/scheduled/${other.body.message.id}`)).body.status).toBe("cancelled");
    expect((await request(app).delete(`/api/agents/me/messages/scheduled/${other.body.message.id}`)).status).toBe(404);

    // Not due yet: nothing goes out.
    expect(await service().sendDueScheduled()).toBe(0);
    clock = new Date(clock.getTime() + 3 * 60 * 60_000 + 1000);
    expect(await service().sendDueScheduled()).toBe(1);
    expect(await service().sendDueScheduled()).toBe(0);
    const [sent] = await ctx.db.select().from(agentScheduledMessages).where(eq(agentScheduledMessages.id, res.body.message.id));
    expect(sent).toMatchObject({ status: "sent", lastError: null });
    const [comment] = await ctx.db.select().from(issueComments).where(eq(issueComments.id, sent!.commentId!));
    expect(comment!.body).toBe("Reminder: call Ben about the Northwind proposal.");
    expect(pushes.map((push) => push.userId)).toEqual([john]);

    // A time within the minute sends at once; agents below the executives are refused.
    const now = await request(app).post("/api/agents/me/messages").send({ userId: john, body: "Now", sendAt: clock.toISOString() });
    expect(now.body.scheduled).toBeUndefined();
    expect(now.body.commentId).toBeTruthy();
    const refused = await request(agentApp(companyId, rep.id))
      .post("/api/agents/me/messages")
      .send({ userId: john, body: "Later", sendAt: new Date(clock.getTime() + 86_400_000).toISOString() });
    expect(refused.status).toBe(403);
  });

  it("sends text only, and says why, when a voice note cannot be made", async () => {
    const { companyId, john, everest } = await seed();
    const result = await agentMessageService(ctx.db, {
      push: { sendToUser: async () => ({ targets: 0, delivered: 0 }) },
      voiceNote: async () => { throw new Error("the voice service is not running"); },
    }).send(companyId, everest.id, { userId: john, body: "Morning John.", priority: "normal", voice: true });
    expect(result.voiceNote).toBe("not sent: the voice service is not running");
    const [comment] = await ctx.db.select().from(issueComments).where(eq(issueComments.id, result.commentId));
    expect(comment!.body).toBe("Morning John.");
  });

  it("marks a scheduled message failed when it can no longer be sent", async () => {
    const { companyId, john, everest } = await seed();
    const scheduled = await service().sendOrSchedule(companyId, everest.id, { userId: john, body: "Later", priority: "normal", sendAt: new Date(clock.getTime() + 3_600_000).toISOString() });
    if (!("scheduled" in scheduled)) throw new Error("expected a scheduled message");
    await ctx.db.update(companyMemberships).set({ status: "suspended" }).where(eq(companyMemberships.principalId, john));
    clock = new Date(clock.getTime() + 3_600_001);
    expect(await service().sendDueScheduled()).toBe(0);
    const [row] = await ctx.db.select().from(agentScheduledMessages).where(eq(agentScheduledMessages.id, scheduled.message.id));
    expect(row!.status).toBe("failed");
    expect(row!.lastError).toBeTruthy();
  });

  it("answers 401 to a person and 422 without userId on the chat list", async () => {
    const { companyId, everest } = await seed();
    expect((await request(agentApp(companyId, everest.id)).get("/api/agents/me/messages/chats")).status).toBe(422);
    const board = express();
    board.use(express.json());
    board.use((req, _res, next) => { (req as any).actor = { type: "board", userId: "u", companyIds: [companyId] }; next(); });
    board.use("/api", agentMessageRoutes(ctx.db, { service: service() }));
    board.use(errorHandler);
    expect((await request(board).get("/api/agents/me/messages/people")).status).toBe(401);
  });
});
