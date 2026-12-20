import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../middleware/index.js";
import {
  apiDefaultSecurityHeaders,
  BASELINE_PERMISSIONS_POLICY,
  securityHeaders,
} from "../middleware/security-headers.js";
import { badRequest } from "../errors.js";

function createApp(publicBaseUrl?: string) {
  const app = express();
  app.use(securityHeaders({ publicBaseUrl }));
  app.get("/page", (_req, res) => {
    res.send("ok");
  });
  app.get("/attachment", (_req, res) => {
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    res.send("file");
  });
  return app;
}

describe("securityHeaders", () => {
  it("sets the baseline headers and stops other sites framing the board", async () => {
    const res = await request(createApp("https://c001.example.com")).get("/page");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'self'");
    expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(res.headers["strict-transport-security"]).toBe("max-age=15552000");
  });

  it("sends no HSTS when the public address is plain HTTP or unset", async () => {
    expect((await request(createApp("http://127.0.0.1:3100")).get("/page")).headers["strict-transport-security"]).toBeUndefined();
    expect((await request(createApp()).get("/page")).headers["strict-transport-security"]).toBeUndefined();
  });

  it("lets a route replace the policy with a stricter one", async () => {
    const res = await request(createApp()).get("/attachment");
    expect(res.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
  });
});

// Upstream paperclip #25881: Permissions-Policy and /api/* defaults.
function createApiApp() {
  const app = express();
  app.use(securityHeaders({}));
  app.use("/api", apiDefaultSecurityHeaders());
  app.get("/api/profile", (_req, res) => {
    res.json({ id: "user-1" });
  });
  app.get("/api/writehead-json", (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true }));
  });
  app.get("/api/error-400", () => {
    throw badRequest("Invalid request parameter");
  });
  app.get("/api/avatar.png", (_req, res) => {
    res
      .set("Cache-Control", "public, max-age=31536000, immutable")
      .type("image/png")
      .send(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });
  app.get("/api/asset", (_req, res) => {
    res
      .set("Cache-Control", "private, no-cache")
      .set("Content-Security-Policy", "sandbox; default-src 'none'")
      .type("application/octet-stream")
      .send(Buffer.from("bytes"));
  });
  app.get("/page", (_req, res) => {
    res.send("ok");
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });
  app.use(errorHandler);
  return app;
}

describe("securityHeaders Permissions-Policy and API defaults", () => {
  it("turns off unused browser features but keeps the microphone for our own pages", async () => {
    const res = await request(createApiApp()).get("/page");
    expect(res.headers["permissions-policy"]).toBe(BASELINE_PERMISSIONS_POLICY);
    expect(res.headers["permissions-policy"]).toContain("microphone=(self)");
    expect(res.headers["cache-control"]).toBeUndefined();
  });

  it("defaults /api JSON responses and errors to no-store and a locked-down CSP", async () => {
    const app = createApiApp();
    for (const [path, status] of [
      ["/api/profile", 200],
      ["/api/writehead-json", 200],
      ["/api/error-400", 400],
      ["/api/unknown", 404],
    ] as const) {
      const res = await request(app).get(path).expect(status);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.headers["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
    }
  });

  it("keeps a route's own Cache-Control and Content-Security-Policy", async () => {
    const app = createApiApp();
    const avatar = await request(app).get("/api/avatar.png").expect(200);
    expect(avatar.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(avatar.headers["content-security-policy"]).toContain("frame-ancestors 'self'");
    const asset = await request(app).get("/api/asset").expect(200);
    expect(asset.headers["cache-control"]).toBe("private, no-cache");
    expect(asset.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
  });
});
