import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { boardMutationGuard, trustedWebSocketUpgradeOrigin } from "../middleware/board-mutation-guard.js";

function createApp(
  actorType: "board" | "agent",
  boardSource: "session" | "local_implicit" | "board_key" | "cloud_tenant" = "session",
) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actorType === "board"
      ? { type: "board", userId: "board", source: boardSource }
      : { type: "agent", agentId: "agent-1" };
    next();
  });
  app.use(boardMutationGuard());
  app.post("/mutate", (_req, res) => {
    res.status(204).end();
  });
  app.get("/read", (_req, res) => {
    res.status(204).end();
  });
  return app;
}

describe("boardMutationGuard", () => {
  it("allows safe methods for board actor", async () => {
    const app = createApp("board");
    const res = await request(app).get("/read");
    expect([200, 204]).toContain(res.status);
  });

  it("blocks board mutations without trusted origin", () => {
    const middleware = boardMutationGuard();
    const req = {
      method: "POST",
      actor: { type: "board", userId: "board", source: "session" },
      header: () => undefined,
    } as any;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as any;
    const next = vi.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      error: "Board mutation requires trusted browser origin",
    });
  });

  it("allows local implicit board mutations without origin", async () => {
    const app = createApp("board", "local_implicit");
    const res = await request(app).post("/mutate").send({ ok: true });
    expect([200, 204]).toContain(res.status);
  });

  it("allows board bearer-key mutations without origin", async () => {
    const app = createApp("board", "board_key");
    const res = await request(app).post("/mutate").send({ ok: true });
    expect([200, 204]).toContain(res.status);
  });

  it("allows trusted Cloud tenant mutations without origin", async () => {
    const app = createApp("board", "cloud_tenant");
    const res = await request(app).post("/mutate").send({ ok: true });
    expect([200, 204]).toContain(res.status);
  });

  it("allows board mutations from trusted origin", async () => {
    const app = createApp("board");
    const res = await request(app)
      .post("/mutate")
      .set("Origin", "http://localhost:3100")
      .send({ ok: true });
    expect([200, 204]).toContain(res.status);
  });

  it("allows board mutations from trusted referer origin", async () => {
    const app = createApp("board");
    const res = await request(app)
      .post("/mutate")
      .set("Referer", "http://localhost:3100/issues/abc")
      .send({ ok: true });
    expect([200, 204]).toContain(res.status);
  });

  it("allows HTTPS branch-runtime mutations when forwarded MagicDNS host and non-standard port match", async () => {
    const app = createApp("board");
    app.set("trust proxy", "loopback");
    const res = await request(app)
      .post("/mutate")
      .set("Host", "127.0.0.1")
      .set("X-Forwarded-Host", "branch-runner.tail123.ts.net:42000")
      .set("X-Forwarded-Proto", "https")
      .set("Origin", "https://branch-runner.tail123.ts.net:42000")
      .send({ ok: true });
    expect([200, 204]).toContain(res.status);
  });

  it("ignores x-forwarded-host from an untrusted direct client", async () => {
    const app = createApp("board");
    const res = await request(app)
      .post("/mutate")
      .set("Host", "board.example.test")
      .set("X-Forwarded-Host", "attacker.example.test")
      .set("Origin", "https://attacker.example.test")
      .send({ ok: true });
    expect(res.status).toBe(403);
  });

  it("blocks board mutations when x-forwarded-host does not match origin", async () => {
    const middleware = boardMutationGuard();
    const req = {
      method: "POST",
      actor: { type: "board", userId: "board", source: "session" },
      header: (name: string) => {
        if (name === "host") return "127.0.0.1";
        if (name === "x-forwarded-host") return "10.90.10.20:3443";
        if (name === "origin") return "https://evil.example.com";
        return undefined;
      },
    } as any;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as any;
    const next = vi.fn();

    middleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      error: "Board mutation requires trusted browser origin",
    });
  });

  it("does not block authenticated agent mutations", async () => {
    const middleware = boardMutationGuard();
    const req = {
      method: "POST",
      actor: { type: "agent", agentId: "agent-1" },
      header: () => undefined,
    } as any;
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    } as any;
    const next = vi.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe("boardMutationGuard in HTTPS deployments (upstream #25885)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects dev and cleartext origins when GSAM_PUBLIC_URL is HTTPS", async () => {
    vi.stubEnv("GSAM_PUBLIC_URL", "https://board.example.test");
    const app = createApp("board");
    for (const origin of ["http://localhost:3100", "http://board.example.test"]) {
      const res = await request(app).post("/mutate").set("Host", "board.example.test").set("Origin", origin).send({});
      expect(res.status, origin).toBe(403);
    }
    const ok = await request(app)
      .post("/mutate")
      .set("Host", "board.example.test")
      .set("Origin", "https://board.example.test")
      .send({});
    expect(ok.status).toBe(204);
  });

  it("rejects a cleartext origin when a trusted proxy forwards https", async () => {
    const app = createApp("board");
    app.set("trust proxy", "loopback");
    const res = await request(app)
      .post("/mutate")
      .set("Host", "board.example.test")
      .set("X-Forwarded-Proto", "https")
      .set("Origin", "http://board.example.test")
      .send({});
    expect(res.status).toBe(403);
  });

  it("trusts dev origins only for a loopback host", async () => {
    const app = createApp("board");
    const loopback = await request(app).post("/mutate").set("Host", "127.0.0.1:3100").set("Origin", "http://localhost:3100").send({});
    expect(loopback.status).toBe(204);
    const remote = await request(app).post("/mutate").set("Host", "board.example.test").set("Origin", "http://localhost:3100").send({});
    expect(remote.status).toBe(403);
  });
});

describe("trustedWebSocketUpgradeOrigin", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const upgrade = (headers: Record<string, string>, remoteAddress = "203.0.113.9") =>
    ({ headers, socket: { remoteAddress } }) as never;

  it("accepts a same-origin upgrade and rejects missing or cross-site origins", () => {
    expect(trustedWebSocketUpgradeOrigin(upgrade({ host: "board.example.test", origin: "https://board.example.test" })))
      .toBe("https://board.example.test");
    expect(trustedWebSocketUpgradeOrigin(upgrade({ host: "board.example.test" }))).toBeNull();
    expect(trustedWebSocketUpgradeOrigin(upgrade({ host: "board.example.test", origin: "https://evil.example" }))).toBeNull();
  });

  it("honours X-Forwarded-Host only from a TRUST_PROXY peer", () => {
    const headers = { host: "internal:3100", "x-forwarded-host": "board.example.test", origin: "https://board.example.test" };
    expect(trustedWebSocketUpgradeOrigin(upgrade(headers, "127.0.0.1"))).toBeNull();
    vi.stubEnv("TRUST_PROXY", "loopback");
    expect(trustedWebSocketUpgradeOrigin(upgrade(headers, "127.0.0.1"))).toBe("https://board.example.test");
    expect(trustedWebSocketUpgradeOrigin(upgrade(headers, "203.0.113.9"))).toBeNull();
  });
});
