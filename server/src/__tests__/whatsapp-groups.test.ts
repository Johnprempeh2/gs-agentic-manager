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
import { type TeamChatSummary } from "@greatstone/shared";
import { beforeEach, expect, it, vi } from "vitest";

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

const { actorMiddleware } = await import("../middleware/auth.js");
const { issueRoutes } = await import("../routes/issues.js");
const { teamChatRoutes } = await import("../routes/team-chats.js");
const { whatsappGroupRoutes, whatsappGroupWake } = await import("../routes/whatsapp-groups.js");
const { instanceSettingsService } = await import("../services/instance-settings.js");
const { teamChatService } = await import("../services/team-chats.js");
const { parseWhatsAppGroupsConfig, whatsappGroupService } = await import("../services/whatsapp-groups.js");
const {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} = await import("./helpers/route-test-harness.js");
type BoardActor = import("./helpers/route-test-harness.js").BoardActor;

const GROUP = "120363025555555555@g.us";
const INGRESS_KEY = "a".repeat(64);
const REPLY_KEY = "b".repeat(64);

describeEmbeddedPostgres("WhatsApp groups", () => {
  const ctx = useEmbeddedPostgres("gsam-whatsapp-groups-", {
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

  async function seed() {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "WhatsAppGroups");
    const userId = `user-john-${randomUUID().slice(0, 6)}`;
    await ctx.db.insert(authUsers).values({ id: userId, name: "John", email: `${userId}@test.local`, createdAt: new Date(), updatedAt: new Date() });
    await ctx.db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "owner", updatedAt: new Date() });
    const actor: BoardActor = {
      type: "board", source: "session", userId, companyIds: [companyId],
      memberships: [{ companyId, membershipRole: "owner", status: "active" }], isInstanceAdmin: false,
    };
    const [everest] = await ctx.db.insert(agents).values({ companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {}, createdAt: new Date(Date.now() - 60_000) }).returning();
    const [mica] = await ctx.db.insert(agents).values({ companyId, name: "Mica", role: "general", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const app = routeApp(ctx.db, actor, teamChatRoutes as never, issueRoutes);
    const created = await request(app).post(`/api/companies/${companyId}/team-chats`).send({ title: "Atlas suppliers", userIds: [], agentIds: [everest!.id, mica!.id] });
    expect(created.status).toBe(201);
    const chat = created.body as TeamChatSummary;
    const config = parseWhatsAppGroupsConfig({
      companyId, ownerUserId: userId, agentId: everest!.id, bot: "447700900111",
      ingressOrigin: "https://gsam.example-tail.ts.net/", relayOrigin: "https://relay.example-tail.ts.net/",
      ingressKey: INGRESS_KEY, replyKey: REPLY_KEY, groups: [{ jid: GROUP, chatId: chat.id }],
    })!;
    expect(config).not.toBeNull();
    return { companyId, userId, actor, app, everest: everest!, mica: mica!, chat, config };
  }

  function relay() {
    const sent: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
    let up = true;
    const send = (async (url: URL, init: RequestInit) => {
      sent.push({ url: String(url), auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
      return new Response(up ? "{}" : null, { status: up ? 200 : 503 });
    }) as unknown as typeof fetch;
    return { sent, send, down: () => { up = false; }, upAgain: () => { up = true; } };
  }

  it("brings a guest's message into the linked chat once, and lets the guest ask an agent by name", async () => {
    const { chat, config, mica, everest } = await seed();
    const groups = whatsappGroupService(ctx.db, config, { wake: whatsappGroupWake({ wakeup: async (agentId, input) => wakes.push({ agentId, reason: input.reason as string }) }), chats: teamChatService(ctx.db, { listenDelayMs: 60_000 }) });
    const server = express();
    server.set("trust proxy", true);
    server.use(express.json());
    // Same order as app.ts: the global actor check runs before the route (GRE-8480).
    server.use(actorMiddleware(ctx.db, { deploymentMode: "authenticated" }));
    server.use(whatsappGroupRoutes(groups, config));
    const post = (body: unknown, key = INGRESS_KEY, host = "gsam.example-tail.ts.net") =>
      request(server).post("/api/private-chat/whatsapp-groups/messages").set("Host", host).set("X-Forwarded-Proto", "https").set("Authorization", `Bearer ${key}`).send(body);
    const message = { id: "3EB0AAA111", bot: "447700900111", group: GROUP, from: "233201234567", name: "Kofi", text: "Mica, can you send the supplier list?" };

    expect((await post(message, "c".repeat(64))).status).toBe(401);
    expect((await post(message, INGRESS_KEY, "evil.example-tail.ts.net")).status).toBe(401);
    expect((await post({ ...message, group: "120363000000000000@g.us" })).status).toBe(403);
    expect((await post({ ...message, extra: 1 })).status).toBe(400);
    expect((await request(server).post("/api/private-chat/whatsapp-groups/messages/extra").set("Authorization", `Bearer ${INGRESS_KEY}`).send(message)).status).toBe(401);
    expect((await post(message)).status).toBe(204);
    expect((await post(message)).status).toBe(204);

    const transcript = await teamChatService(ctx.db).transcript(chat.id);
    expect(transcript.match(/Kofi \(WhatsApp guest, not in GSAM\)/g)).toHaveLength(1);
    expect(transcript).toContain("> Mica, can you send the supplier list?");
    expect(wakes.map((wake) => wake.agentId)).toEqual([mica.id]);
    expect(wakes.map((wake) => wake.agentId)).not.toContain(everest.id);
  });

  it("sends members' and agents' messages to the group, never a guest's own words back", async () => {
    const { app, chat, config, mica, everest, companyId } = await seed();
    const out = relay();
    const groups = whatsappGroupService(ctx.db, config, { wake: async () => null, send: out.send, chats: teamChatService(ctx.db, { listenDelayMs: 60_000 }) });
    await groups.receive({ id: "GUEST1", bot: "447700900111", group: GROUP, from: "233201234567", name: "Kofi", text: "Morning all" });
    expect((await request(app).post(`/api/issues/${chat.id}/comments`).send({ body: "**Morning** Kofi, see [the plan](https://example.test/plan)" })).status).toBe(201);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const at = new Date(Date.now() + 5);
    await ctx.db.insert(issueComments).values({ companyId, issueId: chat.id, authorType: "agent", authorAgentId: everest.id, body: "I'll chase the supplier today.", createdAt: at });
    await ctx.db.insert(issueComments).values({ companyId, issueId: chat.id, authorType: "agent", authorAgentId: mica.id, body: "Cover slide is ready.", createdAt: new Date(at.getTime() + 5) });

    expect(await groups.sweep()).toBe(3);
    expect(out.sent.map((call) => call.body.text)).toEqual([
      "*John*: *Morning* Kofi, see the plan (https://example.test/plan)",
      "I'll chase the supplier today.",
      "*Mica*: Cover slide is ready.",
    ]);
    expect(out.sent[0]).toMatchObject({ url: "https://relay.example-tail.ts.net/v1/whatsapp-groups/messages", auth: `Bearer ${REPLY_KEY}` });
    expect(out.sent[0]!.body).toMatchObject({ bot: "447700900111", group: GROUP });
    expect(await groups.sweep()).toBe(0);

    // A relay that is down keeps the message for the next sweep.
    out.down();
    await ctx.db.insert(issueComments).values({ companyId, issueId: chat.id, authorType: "agent", authorAgentId: everest.id, body: "Supplier confirmed.", createdAt: new Date(Date.now() + 50) });
    expect(await groups.sweep()).toBe(0);
    out.upAgain();
    expect(await groups.sweep()).toBe(1);
    expect(out.sent.at(-1)!.body.text).toBe("Supplier confirmed.");
  });

  it("refuses a config that links one group twice or reuses a key", () => {
    const base = {
      companyId: randomUUID(), ownerUserId: "u", agentId: randomUUID(), bot: "447700900111",
      ingressOrigin: "https://gsam.example-tail.ts.net/", relayOrigin: "https://relay.example-tail.ts.net/",
      ingressKey: INGRESS_KEY, replyKey: REPLY_KEY, groups: [{ jid: GROUP, chatId: randomUUID() }],
    };
    expect(parseWhatsAppGroupsConfig(base)).not.toBeNull();
    expect(parseWhatsAppGroupsConfig({ ...base, replyKey: INGRESS_KEY })).toBeNull();
    expect(parseWhatsAppGroupsConfig({ ...base, groups: [base.groups[0], { jid: GROUP, chatId: randomUUID() }] })).toBeNull();
    expect(parseWhatsAppGroupsConfig({ ...base, relayOrigin: "https://relay.example.com/" })).toBeNull();
    expect(parseWhatsAppGroupsConfig({ ...base, relayOrigin: "http://127.0.0.1:8791/", ingressOrigin: "http://127.0.0.1:3100/" })).not.toBeNull();
    expect(parseWhatsAppGroupsConfig({ ...base, relayOrigin: "http://192.168.1.5:8791/" })).toBeNull();
  });
});
