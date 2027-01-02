import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { funnelClientAddress, memoryPublicBucket, memoryPublicGate } from "../middleware/memory-public-gate.js";
import { memoryKeyExpired } from "../middleware/memory-only-key-guard.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";

function app() {
  const server = express();
  server.use(memoryPublicGate({
    signIn: createInviteRateLimiter({ maxRequests: 2 }),
    tools: createInviteRateLimiter({ maxRequests: 3 }),
  }));
  server.use((_req, res) => res.json({ ok: true }));
  server.use(errorHandler);
  return server;
}

const funnel = (ip: string) => ({ "Tailscale-Funnel-Request": "?1", "X-Forwarded-For": ip });

describe("public memory address (1 Jan 2027)", () => {
  it("knows the memory sign-in and tools paths and nothing else", () => {
    expect(memoryPublicBucket("/oauth/memory/token")).toBe("sign_in");
    expect(memoryPublicBucket("/.well-known/oauth-protected-resource/api/mcp/memory-tools")).toBe("sign_in");
    expect(memoryPublicBucket("/api/mcp/memory-tools")).toBe("tools");
    expect(memoryPublicBucket("/api/companies/x/issues")).toBeNull();
    expect(memoryPublicBucket("/api/mcp/memory-tools/../issues")).toBeNull();
    expect(memoryPublicBucket("/oauth/memory%2ftoken")).toBeNull();
  });

  it("budgets each outside address on sign-in and leaves tailnet traffic alone", async () => {
    const server = app();
    for (let i = 0; i < 2; i += 1) expect((await request(server).post("/oauth/memory/token").set(funnel("203.0.113.1"))).status).toBe(200);
    const over = await request(server).post("/oauth/memory/token").set(funnel("203.0.113.1"));
    expect(over.status).toBe(429);
    expect(over.headers["retry-after"]).toBeDefined();
    // Another address has its own budget; the tools budget is separate.
    expect((await request(server).post("/oauth/memory/token").set(funnel("203.0.113.2"))).status).toBe(200);
    expect((await request(server).post("/api/mcp/memory-tools").set(funnel("203.0.113.1"))).status).toBe(200);
    // No Funnel header: never counted.
    for (let i = 0; i < 5; i += 1) expect((await request(server).post("/oauth/memory/token")).status).toBe(200);
  });

  it("counts by the address tailscaled appended, not one the client made up", () => {
    const req = { headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.7" }, socket: { remoteAddress: "127.0.0.1" } };
    expect(funnelClientAddress(req)).toBe("203.0.113.7");
    expect(funnelClientAddress({ headers: {}, socket: { remoteAddress: "127.0.0.1" } })).toBe("127.0.0.1");
  });

  it("treats a past or unreadable end date as expired", () => {
    expect(memoryKeyExpired(null)).toBe(false);
    expect(memoryKeyExpired({ expiresAt: undefined })).toBe(false);
    expect(memoryKeyExpired({ expiresAt: "2027-01-01T00:00:00.000Z" }, Date.parse("2027-01-02T00:00:00Z"))).toBe(true);
    expect(memoryKeyExpired({ expiresAt: "2027-01-03T00:00:00.000Z" }, Date.parse("2027-01-02T00:00:00Z"))).toBe(false);
    expect(memoryKeyExpired({ expiresAt: "soon" })).toBe(true);
  });
});
