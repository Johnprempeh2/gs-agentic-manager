import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { privateHostnameGuard } from "../middleware/private-hostname-guard.js";

const unknownHostname = "blocked-host.invalid";

function createApp(opts: { enabled: boolean; allowedHostnames?: string[]; bindHost?: string }) {
  const app = express();
  app.use(
    privateHostnameGuard({
      enabled: opts.enabled,
      allowedHostnames: opts.allowedHostnames ?? [],
      bindHost: opts.bindHost ?? "0.0.0.0",
    }),
  );
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  app.get("/dashboard", (_req, res) => {
    res.status(200).send("ok");
  });
  return app;
}

describe("privateHostnameGuard", () => {
  it("allows requests when disabled", async () => {
    const app = createApp({ enabled: false });
    const res = await request(app).get("/api/health").set("Host", "dotta-macbook-pro:3100");
    expect(res.status).toBe(200);
  });

  it("allows loopback hostnames", async () => {
    const app = createApp({ enabled: true });
    const res = await request(app).get("/api/health").set("Host", "localhost:3100");
    expect(res.status).toBe(200);
  });

  it("allows explicitly configured hostnames", async () => {
    const app = createApp({ enabled: true, allowedHostnames: ["dotta-macbook-pro"] });
    const res = await request(app).get("/api/health").set("Host", "dotta-macbook-pro:3100");
    expect(res.status).toBe(200);
  });

  it("blocks unknown hostnames with a static remediation command", async () => {
    const app = createApp({ enabled: true, allowedHostnames: ["some-other-host"] });
    const res = await request(app).get("/api/health").set("Host", `${unknownHostname}:3100`);
    expect(res.status).toBe(403);
    // The remediation command carries a static `<host>` placeholder. It never
    // interpolates the request Host header into the command.
    expect(res.body?.error).toContain("run npx gsam allowed-hostname <host>");
    expect(res.body?.error).not.toContain(unknownHostname);
  });

  it("blocks unknown hostnames on page routes with a static plain-text remediation command", async () => {
    const middleware = privateHostnameGuard({
      enabled: true,
      allowedHostnames: ["some-other-host"],
      bindHost: "0.0.0.0",
    });
    const req = {
      path: "/dashboard",
      header: (name: string) => (name.toLowerCase() === "host" ? `${unknownHostname}:3100` : undefined),
      accepts: () => "html",
    } as any;
    const res = {
      status: vi.fn().mockReturnThis(),
      type: vi.fn().mockReturnThis(),
      send: vi.fn(),
      json: vi.fn(),
    } as any;
    const next = vi.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.send).toHaveBeenCalledWith(
      expect.stringContaining("run npx gsam allowed-hostname <host>"),
    );
    expect(res.send).not.toHaveBeenCalledWith(expect.stringContaining(unknownHostname));
  }, 20_000);

  it("does not reflect a hostile Host header into the remediation command", async () => {
    // An unauthenticated requester can send an invalid Host header that holds
    // shell metacharacters. `extractHostname` falls back to the raw header when
    // URL parsing fails. The 403 guidance must not echo that value, so an
    // operator or an agent cannot paste an attacker-controlled span into a
    // shell. Use a harmless, nonexistent command name inside the span.
    const hostileHost = "evil$(echo marker)host";
    const app = createApp({ enabled: true, allowedHostnames: ["some-other-host"] });
    const res = await request(app).get("/api/health").set("Host", hostileHost);
    expect(res.status).toBe(403);
    expect(res.body?.error).toContain("run npx gsam allowed-hostname <host>");
    expect(res.body?.error).not.toContain("evil");
    expect(res.body?.error).not.toContain("$(");
    expect(res.body?.error).not.toContain("marker");
  });
});

describe("privateHostnameGuard and X-Forwarded-Host", () => {
  it("ignores X-Forwarded-Host from a direct client", async () => {
    const app = createApp({ enabled: true, allowedHostnames: ["gsam.example.com"] });
    const res = await request(app)
      .get("/api/health")
      .set("Host", `${unknownHostname}:3100`)
      .set("X-Forwarded-Host", "localhost");
    expect(res.status).toBe(403);
  });

  it("uses X-Forwarded-Host from a trusted proxy", async () => {
    const app = express();
    app.set("trust proxy", "loopback");
    app.use(privateHostnameGuard({ enabled: true, allowedHostnames: ["gsam.example.com"], bindHost: "127.0.0.1" }));
    app.get("/api/health", (_req, res) => {
      res.status(200).json({ status: "ok" });
    });
    const allowed = await request(app)
      .get("/api/health")
      .set("Host", "127.0.0.1:3100")
      .set("X-Forwarded-Host", "gsam.example.com");
    expect(allowed.status).toBe(200);
    const blocked = await request(app)
      .get("/api/health")
      .set("Host", "127.0.0.1:3100")
      .set("X-Forwarded-Host", unknownHostname);
    expect(blocked.status).toBe(403);
  });
});

describe("privateHostnameGuard and Host userinfo", () => {
  it("rejects Host headers containing URL userinfo smuggling", async () => {
    const app = createApp({ enabled: true });
    const res = await request(app)
      .get("/api/health")
      .set("Host", "evil.example@localhost:3100");
    expect(res.status).toBe(403);
  });

  it("rejects userinfo smuggling in X-Forwarded-Host from a trusted proxy", async () => {
    const app = express();
    app.set("trust proxy", "loopback");
    app.use(privateHostnameGuard({ enabled: true, allowedHostnames: ["gsam.example.com"], bindHost: "127.0.0.1" }));
    app.get("/api/health", (_req, res) => {
      res.status(200).json({ status: "ok" });
    });
    const res = await request(app)
      .get("/api/health")
      .set("Host", "127.0.0.1:3100")
      .set("X-Forwarded-Host", "evil.example@gsam.example.com");
    expect(res.status).toBe(403);
  });
});
