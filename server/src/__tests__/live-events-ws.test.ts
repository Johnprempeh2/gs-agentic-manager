import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentApiKeys, agents, companyMemberships, instanceUserRoles } from "@greatstone/db";
import { authorizeUpgrade, setupLiveEventsWebSocketServer } from "../realtime/live-events-ws.js";
import { logger } from "../middleware/logger.js";

vi.mock("../auth/two-step-requirement.js", () => ({
  isTwoStepExemptEmail: () => false,
  isTwoStepSignInRequired: async () => false,
}));

vi.mock("../middleware/logger.js", () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

class FakeUpgradeSocket extends EventEmitter {
  destroyed = false;
  writable = true;
  writableEnded = false;
  writableDestroyed = false;
  endedChunks: string[] = [];
  destroyCalls = 0;

  end(chunk?: string) {
    if (chunk) this.endedChunks.push(chunk);
    this.writableEnded = true;
    this.writable = false;
    setImmediate(() => {
      if (this.destroyed) return;
      this.emit("finish");
      if (!this.destroyed) {
        this.emit("close");
      }
    });
    return this;
  }

  destroy() {
    this.destroyCalls += 1;
    this.destroyed = true;
    this.writable = false;
    this.writableDestroyed = true;
    this.emit("close");
    return this;
  }

  emitSocketError(err: Error) {
    this.writable = false;
    this.writableDestroyed = true;
    this.emit("error", err);
  }
}

function createUpgradeRequest(overrides: Partial<IncomingMessage> = {}) {
  return {
    url: "/api/companies/company-1/events/ws",
    headers: {},
    ...overrides,
  } as IncomingMessage;
}

async function flushPromises() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe("setupLiveEventsWebSocketServer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not write a rejection response after the raw upgrade socket is already closed", async () => {
    const server = new EventEmitter();
    setupLiveEventsWebSocketServer(server as never, {} as never, { deploymentMode: "authenticated" });
    const socket = new FakeUpgradeSocket();

    server.emit("upgrade", createUpgradeRequest(), socket as unknown as Duplex, Buffer.alloc(0));
    socket.destroy();
    await flushPromises();

    expect(socket.endedChunks).toEqual([]);
    expect(socket.destroyCalls).toBe(1);
  });

  it("handles raw upgrade socket errors during async authorization", async () => {
    const server = new EventEmitter();
    let resolveSession: (value: null) => void = () => undefined;
    setupLiveEventsWebSocketServer(server as never, {} as never, {
      deploymentMode: "authenticated",
      resolveSessionFromHeaders: () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    });
    const socket = new FakeUpgradeSocket();

    server.emit("upgrade", createUpgradeRequest(), socket as unknown as Duplex, Buffer.alloc(0));
    expect(() => socket.emitSocketError(new Error("write EPIPE"))).not.toThrow();
    resolveSession(null);
    await flushPromises();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error), path: "/api/companies/company-1/events/ws" }),
      "live websocket upgrade socket error",
    );
    expect(socket.endedChunks).toEqual([]);
    expect(socket.destroyed).toBe(true);
  });

  it("destroys and cleans up listeners after flushing a rejection response", async () => {
    const server = new EventEmitter();
    setupLiveEventsWebSocketServer(server as never, {} as never, { deploymentMode: "authenticated" });
    const socket = new FakeUpgradeSocket();

    server.emit("upgrade", createUpgradeRequest(), socket as unknown as Duplex, Buffer.alloc(0));
    await flushPromises();
    await flushPromises();

    expect(socket.endedChunks[0]).toContain("403 Forbidden");
    expect(socket.destroyed).toBe(true);
    expect(socket.listenerCount("error")).toBe(0);
    expect(socket.listenerCount("close")).toBe(0);
    expect(socket.listenerCount("finish")).toBe(0);
  });

  it.each([
    "/api/companies/company-1/events/ws?token=pk_agent_key",
    "/api/companies/company-1/events/ws?token=",
    "/api/companies/company-1/events/ws?other=1&token=pk_agent_key",
    "/api/companies/company-1/events/ws?operator=v1.operator_token",
  ])("refuses a credential in the URL query string (%s)", async (url) => {
    const server = new EventEmitter();
    const select = vi.fn(() => {
      throw new Error("the agent key store must not be consulted");
    });
    const resolveCloudActor = vi.fn(async () => ({ userId: "cloud-user-1", companyIds: ["company-1"] }));
    setupLiveEventsWebSocketServer(server as never, { select } as never, {
      deploymentMode: "authenticated",
      resolveCloudActor,
    });
    const socket = new FakeUpgradeSocket();

    server.emit("upgrade", createUpgradeRequest({ url }), socket as unknown as Duplex, Buffer.alloc(0));
    await flushPromises();
    await flushPromises();

    expect(socket.endedChunks[0]).toContain("400 Bad Request");
    expect(select).not.toHaveBeenCalled();
    expect(resolveCloudActor).not.toHaveBeenCalled();
  });

  it("keeps a query-string credential out of upgrade socket error logs", async () => {
    const server = new EventEmitter();
    setupLiveEventsWebSocketServer(server as never, {} as never, { deploymentMode: "authenticated" });
    const socket = new FakeUpgradeSocket();

    server.emit("upgrade", createUpgradeRequest({ url: "/api/companies/company-1/events/ws?token=pk_secret_key" }), socket as unknown as Duplex, Buffer.alloc(0));
    socket.emitSocketError(new Error("read ECONNRESET"));
    await flushPromises();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/api/companies/company-1/events/ws" }),
      "live websocket upgrade socket error",
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain("pk_secret_key");
  });

  it("authorizes a cloud-proxied browser for a company in its membership scope", async () => {
    const server = new EventEmitter();
    const resolveSessionFromHeaders = vi.fn(async () => null);
    const socket = new FakeUpgradeSocket();
    setupLiveEventsWebSocketServer(server as never, {} as never, {
      deploymentMode: "authenticated",
      resolveSessionFromHeaders,
      resolveCloudActor: async () => {
        // Stop before the ws handshake writes to the fake socket; the
        // assertion is that authorization passed without any rejection.
        socket.writable = false;
        return { userId: "cloud-user-1", companyIds: ["company-1", "company-2"] };
      },
    });

    server.emit("upgrade", createUpgradeRequest(), socket as unknown as Duplex, Buffer.alloc(0));
    await flushPromises();
    await flushPromises();

    expect(socket.endedChunks).toEqual([]);
    expect(resolveSessionFromHeaders).not.toHaveBeenCalled();
  });

  it("rejects a cloud actor for a company outside its membership scope", async () => {
    const server = new EventEmitter();
    const resolveSessionFromHeaders = vi.fn(async () => null);
    setupLiveEventsWebSocketServer(server as never, {} as never, {
      deploymentMode: "authenticated",
      resolveSessionFromHeaders,
      resolveCloudActor: async () => ({ userId: "cloud-user-1", companyIds: ["company-other"] }),
    });
    const socket = new FakeUpgradeSocket();

    server.emit("upgrade", createUpgradeRequest(), socket as unknown as Duplex, Buffer.alloc(0));
    await flushPromises();
    await flushPromises();

    expect(socket.endedChunks[0]).toContain("403 Forbidden");
    // A resolved cloud actor is authoritative; the session path must not run.
    expect(resolveSessionFromHeaders).not.toHaveBeenCalled();
  });

  it("falls through to session auth when no cloud actor resolves", async () => {
    const server = new EventEmitter();
    const resolveSessionFromHeaders = vi.fn(async () => null);
    setupLiveEventsWebSocketServer(server as never, {} as never, {
      deploymentMode: "authenticated",
      resolveSessionFromHeaders,
      resolveCloudActor: async () => null,
    });
    const socket = new FakeUpgradeSocket();

    server.emit(
      "upgrade",
      createUpgradeRequest({ headers: { host: "board.example.test", origin: "https://board.example.test" } }),
      socket as unknown as Duplex,
      Buffer.alloc(0),
    );
    await flushPromises();
    await flushPromises();

    expect(resolveSessionFromHeaders).toHaveBeenCalledTimes(1);
    expect(socket.endedChunks[0]).toContain("403 Forbidden");
  });
});

function fakeUpgradeDb(rowsByTable: Map<unknown, unknown[]>) {
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: () => Promise.resolve(rowsByTable.get(table) ?? []),
      }),
    }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  } as never;
}

describe("authorizeUpgrade (upstream #25885)", () => {
  const sessionOpts = (resolveSessionFromHeaders: ReturnType<typeof vi.fn>) => ({
    deploymentMode: "authenticated" as const,
    resolveSessionFromHeaders: resolveSessionFromHeaders as never,
  });
  const memberDb = () => fakeUpgradeDb(new Map<unknown, unknown[]>([
    [instanceUserRoles, []],
    [companyMemberships, [{ companyId: "company-1" }]],
  ]));

  it("rejects a session-cookie upgrade from a cross-site Origin", async () => {
    const resolveSession = vi.fn(async () => ({ user: { id: "user-1" } }));
    const req = createUpgradeRequest({ headers: { host: "board.example.test", origin: "https://evil.example" } });

    await expect(authorizeUpgrade(memberDb(), req, "company-1", sessionOpts(resolveSession))).resolves.toBeNull();
    expect(resolveSession).not.toHaveBeenCalled();
  });

  it("rejects a session-cookie upgrade with no Origin", async () => {
    const resolveSession = vi.fn(async () => ({ user: { id: "user-1" } }));
    const req = createUpgradeRequest({ headers: { host: "board.example.test" } });

    await expect(authorizeUpgrade(memberDb(), req, "company-1", sessionOpts(resolveSession))).resolves.toBeNull();
  });

  it("accepts a same-origin session-cookie upgrade", async () => {
    const resolveSession = vi.fn(async () => ({ user: { id: "user-1" } }));
    const req = createUpgradeRequest({ headers: { host: "board.example.test", origin: "https://board.example.test" } });

    await expect(authorizeUpgrade(memberDb(), req, "company-1", sessionOpts(resolveSession))).resolves.toEqual({
      companyId: "company-1",
      actorType: "board",
      actorId: "user-1",
    });
  });

  const key = { id: "key-1", agentId: "agent-1", companyId: "company-1", responsibleUserId: "user-1" };
  const agentUpgrade = (keyRow: object, agentRow: object | null) =>
    authorizeUpgrade(
      fakeUpgradeDb(new Map<unknown, unknown[]>([[agentApiKeys, [keyRow]], [agents, agentRow ? [agentRow] : []]])),
      createUpgradeRequest({ headers: { authorization: "Bearer pk_test" } }),
      "company-1",
      { deploymentMode: "authenticated" },
    );

  it("accepts an agent key for an active agent", async () => {
    await expect(agentUpgrade(key, { companyId: "company-1", status: "idle" })).resolves.toEqual({
      companyId: "company-1",
      actorType: "agent",
      actorId: "agent-1",
    });
  });

  it.each(["terminated", "pending_approval"])("rejects an agent key for a %s agent", async (status) => {
    await expect(agentUpgrade(key, { companyId: "company-1", status })).resolves.toBeNull();
  });

  it("rejects an agent key whose agent is missing or in another company", async () => {
    await expect(agentUpgrade(key, null)).resolves.toBeNull();
    await expect(agentUpgrade(key, { companyId: "company-2", status: "idle" })).resolves.toBeNull();
  });

  it("rejects an agent key with no responsible user", async () => {
    await expect(agentUpgrade({ ...key, responsibleUserId: " " }, { companyId: "company-1", status: "idle" }))
      .resolves.toBeNull();
  });
});
