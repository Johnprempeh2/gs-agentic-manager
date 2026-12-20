import express from "express";
import request from "supertest";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agents, authUsers, companies } from "@greatstone/db";

// GRE-8808: the iPhone app holds a board key from the CLI sign-in challenge
// and sends it as a bearer token, with no cookie and no Origin header. It
// must start, talk on and end a voice call just as the browser does, and the
// transcript must land on the agent's chat task.

const mocks = vi.hoisted(() => ({
  gsamRequest: vi.fn(),
  createNamedBoardApiKey: vi.fn(async () => ({ id: "call-key", token: "call-token" })),
  revokeBoardApiKey: vi.fn(async () => undefined),
  transcribe: vi.fn(async () => ({ text: "What is blocked today", unsure: [] as string[] })),
}));

vi.mock("../services/voice-calls/loopback.js", () => ({ gsamRequest: mocks.gsamRequest }));
vi.mock("../services/activity-log.js", () => ({ logActivity: vi.fn(async () => undefined) }));
vi.mock("../services/board-auth.js", () => ({
  boardAuthService: () => ({ createNamedBoardApiKey: mocks.createNamedBoardApiKey, revokeBoardApiKey: mocks.revokeBoardApiKey }),
}));
vi.mock("../services/instance-settings.js", () => ({
  instanceSettingsService: () => ({
    getGeneral: async () => ({ voiceCalls: { speech: "local", followUp: false } }),
    updateGeneral: async () => undefined,
  }),
}));
vi.mock("../services/voice-calls/brain-credentials.js", () => ({
  brainCredentialsForCall: async () => ({ env: null, cleanup: null, accountLabel: "this machine" }),
}));
vi.mock("../services/voice-calls/speech.js", async (importActual) => ({
  ...(await importActual<typeof import("../services/voice-calls/speech.js")>()),
  createLocalSpeechClient: () => ({
    provider: "local",
    health: async () => ({ ok: true }),
    transcribe: mocks.transcribe,
    synthesize: async (text: string) => ({ audio: Buffer.from(`wav:${text}`), contentType: "audio/wav" }),
  }),
}));

const { voiceCallRoutes } = await import("../routes/voice-calls.js");
const { boardMutationGuard } = await import("../middleware/board-mutation-guard.js");
const { errorHandler } = await import("../middleware/error-handler.js");

const rowsFor = new Map<unknown, unknown[]>([
  [agents, [{ id: "everest", name: "Everest", title: "Chief of Staff", companyId: "c1", adapterType: "claude_local", runtimeConfig: {} }]],
  [companies, [{ name: "Greatstone" }]],
  [authUsers, [{ name: "John Prempeh" }]],
]);

function fakeDb() {
  return {
    select: () => {
      let table: unknown;
      const chain = {
        from: (from: unknown) => ((table = from), chain),
        where: () => chain,
        orderBy: () => chain,
        limit: async () => rowsFor.get(table) ?? [],
      };
      return chain;
    },
  };
}

// The actor the auth middleware builds for a board key sent as a bearer token.
function appTokenClient(userId: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = { type: "board", userId, companyIds: ["c1"], memberships: [{ companyId: "c1", status: "active", membershipRole: "owner" }], isInstanceAdmin: false, keyId: `app-key-${userId}`, source: "board_key" } as never;
    next();
  });
  app.use(boardMutationGuard());
  return app;
}

const fakeClaude = fileURLToPath(new URL("../services/voice-calls/__fixtures__/fake-claude.mjs", import.meta.url));

function setup() {
  const { router, manager } = voiceCallRoutes(fakeDb() as never, { serverPort: 3100, env: { GSAM_VOICE_BRAIN_COMMAND: fakeClaude } });
  const mount = (app: express.Express) => app.use("/api", router).use(errorHandler);
  return { manager, john: mount(appTokenClient("john")), other: mount(appTokenClient("someone-else")) };
}

const events = (res: request.Response) => res.text.trim().split("\n").map((line) => JSON.parse(line));

describe("voice call from the iPhone app (board key bearer token)", () => {
  let managers: Array<{ endAll(): Promise<void> }> = [];
  afterEach(async () => {
    await Promise.all(managers.map((manager) => manager.endAll()));
    managers = [];
    vi.clearAllMocks();
  });

  it("starts, talks on and ends a call with Everest, and saves the transcript on the chat task", async () => {
    mocks.gsamRequest.mockImplementation(async (_ctx: unknown, path: string) => (path.includes("/chats/") ? { id: "chat-task" } : {}));
    const { manager, john } = setup();
    managers.push(manager);

    const status = await request(john).get("/api/companies/c1/voice-calls/status");
    expect(status.status).toBe(200);
    expect(status.body.enabled).toBe(true);

    const started = await request(john).post("/api/companies/c1/voice-calls").send({ agentId: "everest" });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ callId: expect.any(String), agentName: "Everest", maxMinutes: 30 });
    const callId = started.body.callId as string;

    const greeting = await request(john).post(`/api/voice-calls/${callId}/turns?greet=1`).set("Content-Type", "application/octet-stream").send(Buffer.alloc(0));
    expect(greeting.status).toBe(200);
    expect(greeting.headers["content-type"]).toContain("application/x-ndjson");
    expect(events(greeting).filter((event) => event.type === "say").length).toBeGreaterThan(0);

    // A native recording: AAC in an MP4 container, as AVAudioRecorder writes it.
    const turn = await request(john).post(`/api/voice-calls/${callId}/turns`).set("Content-Type", "audio/mp4").send(Buffer.alloc(4000));
    expect(turn.status).toBe(200);
    expect(mocks.transcribe).toHaveBeenCalledWith(expect.any(Buffer), "audio/mp4", expect.anything());
    const lines = events(turn);
    expect(lines[0]).toEqual({ type: "heard", text: "What is blocked today", unsure: [] });
    expect(lines).toContainEqual({ type: "status", text: "Checking tasks" });
    const said = lines.filter((event) => event.type === "say");
    expect(said[0]).toMatchObject({ seq: 0, text: "Sure.", contentType: "audio/wav", answerId: expect.any(String) });
    expect(Buffer.from(said[0].audio, "base64").toString()).toBe("wav:Sure.");
    expect(lines.at(-1)).toEqual({ type: "done" });

    const played = await request(john).post(`/api/voice-calls/${callId}/answers/${said[0].answerId}/played`);
    expect(played.status).toBe(204);

    const ended = await request(john).delete(`/api/voice-calls/${callId}`);
    expect(ended.status).toBe(204);

    await vi.waitFor(() => expect(mocks.revokeBoardApiKey).toHaveBeenCalledWith("call-key", expect.anything()));
    const saved = mocks.gsamRequest.mock.calls.find(([, path]) => String(path).startsWith("/issues/chat-task/documents/voice-call-"));
    expect(saved).toBeDefined();
    expect(mocks.gsamRequest).toHaveBeenCalledWith(expect.anything(), "/companies/c1/chats/everest", { method: "POST", body: {} });
    const body = (saved![2] as { body: { body: string } }).body.body;
    expect(body).toContain("# Voice call with Everest");
    expect(body).toContain("**You:** What is blocked today");
    expect(body).toContain("**Everest:** Sure.");

    const after = await request(john).post(`/api/voice-calls/${callId}/turns`).set("Content-Type", "audio/mp4").send(Buffer.alloc(4000));
    expect(after.status).toBe(404);
  });

  it("refuses another person's app token on the call", async () => {
    const { manager, john, other } = setup();
    managers.push(manager);
    const started = await request(john).post("/api/companies/c1/voice-calls").send({ agentId: "everest" });
    const callId = started.body.callId as string;
    expect((await request(other).post(`/api/voice-calls/${callId}/turns`).set("Content-Type", "audio/mp4").send(Buffer.alloc(4000))).status).toBe(403);
    expect((await request(other).delete(`/api/voice-calls/${callId}`)).status).toBe(403);
    expect((await request(other).post(`/api/voice-calls/${callId}/mcp`).send({ jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(403);
    expect(manager.get(callId)).toBeDefined();
  });

  it("refuses a company the token cannot see", async () => {
    const { manager, john } = setup();
    managers.push(manager);
    const res = await request(john).post("/api/companies/c2/voice-calls").send({ agentId: "everest" });
    expect(res.status).toBe(403);
  });
});
