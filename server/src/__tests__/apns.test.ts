import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { apnsEndpoint, loadApnsConfig, apnsPayload, apnsProviderToken, apnsSender, parseApnsEndpoint, type ApnsConfig } from "../services/apns.js";
import { apnsDeviceSchema } from "../routes/push.js";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const config: ApnsConfig = { keyId: "KEY123", teamId: "TEAM123", topic: "com.greatstone.gsam", key: privateKey };
const token = "ab".repeat(32);
const message = { title: "A decision needs you", body: "Release to live", url: "/GRE/decisions", tag: "card-1", badge: 2, companyId: "c1" };

describe("apns", () => {
  it("round-trips endpoints and rejects anything else", () => {
    expect(parseApnsEndpoint(apnsEndpoint("sandbox", token.toUpperCase()))).toEqual({ environment: "sandbox", deviceToken: token });
    expect(parseApnsEndpoint("https://fcm.googleapis.com/x")).toBeNull();
    expect(parseApnsEndpoint("apns://production/../etc")).toBeNull();
  });

  it("signs a provider token Apple can verify", () => {
    const jwt = apnsProviderToken(config, 1_700_000_000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY123" });
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({ iss: "TEAM123", iat: 1_700_000_000 });
    expect(verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url"))).toBe(true);
  });

  it("puts the alert, badge and link in the payload", () => {
    expect(apnsPayload(message)).toEqual({
      aps: { alert: { title: message.title, body: message.body }, sound: "default", "thread-id": "card-1", "filter-criteria": "update", badge: 2 },
      url: "/GRE/decisions",
      companyId: "c1",
    });
  });

  it("says what each push is about, for the phone's Focus filter", () => {
    const kind = (changes: Partial<typeof message> & { cardId?: string }) => apnsPayload({ ...message, ...changes }).aps;
    expect(kind({ tag: "chat:i1" })).toMatchObject({ "filter-criteria": "message" });
    expect(kind({ tag: "task:b", cardId: "task:b" })).toMatchObject({ "filter-criteria": "decision" });
    expect(kind({ tag: "decisions" })).toMatchObject({ "filter-criteria": "decision" });
    expect(kind({ tag: "finished-tasks" })).toMatchObject({ "filter-criteria": "update" });
  });

  it("gives a chat message the reply category and its chat issue id", () => {
    const payload = apnsPayload({ title: "Ava", body: "Draft ready", url: "/GRE/chats/GRE-9#comment-1", tag: "chat:issue-9", companyId: "c1" });
    expect(payload.aps).toMatchObject({ category: "GSAM_AGENT_MESSAGE", "thread-id": "chat:issue-9" });
    expect(payload).toMatchObject({ issueId: "issue-9", companyId: "c1" });
    expect(payload).not.toHaveProperty("cardId");
  });

  it("makes a chat message mutable and names the agent who sent it", () => {
    const chat = { title: "Ava", body: "Draft ready", url: "/GRE/chats/ava", tag: "chat:issue-9", companyId: "c1" };
    const payload = apnsPayload({ ...chat, sender: { name: "Ava", agentId: "agent-1", avatarUrl: "/api/agent-avatars/gem-v1/x/y.png?size=96&scale=2" } });
    expect(payload.aps).toMatchObject({ "mutable-content": 1, category: "GSAM_AGENT_MESSAGE" });
    expect(payload).toMatchObject({ senderName: "Ava", senderAgentId: "agent-1", senderAvatarUrl: "/api/agent-avatars/gem-v1/x/y.png?size=96&scale=2" });
    // No avatar: name and id only.
    const bare = apnsPayload({ ...chat, sender: { name: "Ava", agentId: "agent-1" } });
    expect(bare).toMatchObject({ senderName: "Ava", senderAgentId: "agent-1" });
    expect(bare).not.toHaveProperty("senderAvatarUrl");
    // A colleague in a group: their own picture, and where it was written.
    const colleague = apnsPayload({ ...chat, sender: { name: "Carol", userId: "u1", photoUrl: "/api/assets/a1/content", group: "Launch" } });
    expect(colleague).toMatchObject({ senderName: "Carol", senderUserId: "u1", senderPhotoUrl: "/api/assets/a1/content", senderGroup: "Launch" });
    expect(colleague).not.toHaveProperty("senderAgentId");
    // With nobody named it is still mutable, with no sender fields.
    const person = apnsPayload(chat);
    expect(person.aps).toMatchObject({ "mutable-content": 1 });
    expect(person).not.toHaveProperty("senderName");
  });

  it("keeps other pushes immutable and without a sender", () => {
    const payload = apnsPayload({ ...message, tag: "task:b", cardId: "task:b", sender: { name: "Ava", agentId: "agent-1" } });
    expect(payload.aps).not.toHaveProperty("mutable-content");
    expect(payload).not.toHaveProperty("senderName");
    expect(apnsPayload(message).aps).not.toHaveProperty("mutable-content");
  });

  it("gives one decision card the decision category with its card and company ids", () => {
    const payload = apnsPayload({ ...message, tag: "task:b", cardId: "task:b" });
    expect(payload.aps).toMatchObject({ category: "GSAM_DECISION", "content-available": 1 });
    expect(payload).toMatchObject({ cardId: "task:b", companyId: "c1" });
    expect(payload).not.toHaveProperty("issueId");
    // No company, no action: the app could not find the card.
    expect(apnsPayload({ ...message, companyId: undefined, cardId: "task:b" }).aps).not.toHaveProperty("category");
    expect(apnsPayload({ ...message, companyId: undefined, cardId: "task:b" }).aps).not.toHaveProperty("content-available");
    expect(apnsPayload({ ...message, tag: "chat:i1" }).aps).not.toHaveProperty("content-available");
  });

  it("gives a stuck agent its own category with its id and name, so the phone can offer Try again", () => {
    const payload = apnsPayload({ title: "Ridge is stuck", body: "b", url: "/PSH/agents/a3", tag: "stuck-agent:a3", companyId: "c1", agent: { id: "a3", name: "Ridge" } });
    expect(payload).toMatchObject({ aps: { category: "GSAM_AGENT_STUCK" }, companyId: "c1", agentId: "a3", agentName: "Ridge" });
    expect(payload.aps).not.toHaveProperty("content-available");
    expect(payload.aps).not.toHaveProperty("mutable-content");
    // With a picture the app may change the alert before it is shown.
    expect(apnsPayload({ title: "t", body: "b", url: "/", tag: "stuck-agent:a3", agent: { id: "a3", name: "Ridge", pictureUrl: "/api/agent-avatars/x.png" } }))
      .toMatchObject({ aps: { "mutable-content": 1, category: "GSAM_AGENT_STUCK" }, agentPictureUrl: "/api/agent-avatars/x.png" });
    // A finished task shows its agent too, without the buttons.
    const finished = apnsPayload({ title: "t", body: "b", url: "/", tag: "finished:i1", agent: { id: "a3", name: "Ridge", pictureUrl: "/api/agent-avatars/x.png" } });
    expect(finished).toMatchObject({ aps: { "mutable-content": 1 }, agentId: "a3", agentPictureUrl: "/api/agent-avatars/x.png" });
    expect(finished.aps).not.toHaveProperty("category");
  });

  it("sends nothing until configured, and drops tokens Apple no longer knows", async () => {
    const calls: Array<{ env: string; headers: Record<string, string> }> = [];
    const unconfigured = apnsSender({ config: () => null, post: async () => { throw new Error("should not post"); } });
    expect(await unconfigured(apnsEndpoint("production", token), message)).toEqual({ ok: false, status: 0, gone: false });

    let reply = { status: 200 } as { status: number; reason?: string };
    const send = apnsSender({ config: () => config, post: async (env, _device, headers) => { calls.push({ env, headers }); return reply; } });
    expect(await send(apnsEndpoint("sandbox", token), message)).toEqual({ ok: true, status: 200 });
    expect(calls[0]).toMatchObject({ env: "sandbox", headers: { "apns-topic": "com.greatstone.gsam", "apns-push-type": "alert" } });
    reply = { status: 410, reason: "Unregistered" };
    expect(await send(apnsEndpoint("production", token), message)).toEqual({ ok: false, status: 410, gone: true });
    reply = { status: 429, reason: "TooManyRequests" };
    expect(await send(apnsEndpoint("production", token), message)).toEqual({ ok: false, status: 429, gone: false });
  });

  it("accepts only hex device tokens", () => {
    expect(apnsDeviceSchema.safeParse({ deviceToken: token }).data).toEqual({ deviceToken: token, environment: "production" });
    expect(apnsDeviceSchema.safeParse({ deviceToken: "not-hex/../" }).success).toBe(false);
  });

  it("wakes the app with a shown push, or silently at the priority Apple allows", async () => {
    const plan = { ...message, companyId: "c1", tag: "finished:i1" };
    expect(apnsPayload({ ...plan, wake: "also" }).aps).toMatchObject({ alert: { title: message.title }, "content-available": 1 });
    expect(apnsPayload({ ...plan, wake: "only" })).toEqual({ aps: { "content-available": 1 } });
    const headers: Record<string, string>[] = [];
    const send = apnsSender({ config: () => config, post: async (_env, _device, sent) => { headers.push(sent); return { status: 200 }; } });
    await send(apnsEndpoint("production", token), { ...plan, wake: "only" });
    await send(apnsEndpoint("production", token), { ...plan, wake: "also" });
    expect(headers.map((sent) => [sent["apns-push-type"], sent["apns-priority"]])).toEqual([["background", "5"], ["alert", "10"]]);
  });
});

describe("apnsConfigured", () => {
  it("is off until the key id, team and a readable key are set", async () => {
    const { apnsConfigured } = await import("../services/apns.js");
    expect(apnsConfigured({})).toBe(false);
    expect(apnsConfigured({ GSAM_APNS_KEY_ID: "K", GSAM_APNS_TEAM_ID: "T", GSAM_APNS_KEY_FILE: "/nonexistent/key.p8" })).toBe(false);
  });
});

describe("loadApnsConfig", () => {
  it("reads apns.json next to the key when the environment has no settings, and the environment wins", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "apns-"));
    writeFileSync(path.join(dir, "apns-key.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
    expect(loadApnsConfig({}, dir)).toBeNull();
    writeFileSync(path.join(dir, "apns.json"), JSON.stringify({ keyId: "FILEKEY", teamId: "FILETEAM" }));
    expect(loadApnsConfig({}, dir)).toMatchObject({ keyId: "FILEKEY", teamId: "FILETEAM", topic: "com.greatstone.gsam" });
    expect(loadApnsConfig({ GSAM_APNS_KEY_ID: "ENVKEY", GSAM_APNS_TEAM_ID: "ENVTEAM" }, dir)).toMatchObject({ keyId: "ENVKEY", teamId: "ENVTEAM" });
    writeFileSync(path.join(dir, "apns.json"), "not json");
    expect(loadApnsConfig({}, dir)).toBeNull();
  });
});
