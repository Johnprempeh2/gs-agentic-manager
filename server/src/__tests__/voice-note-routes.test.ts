import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/instance-settings.js", () => ({
  instanceSettingsService: () => ({ getGeneral: async () => ({ voiceCalls: { speech: "local" } }) }),
}));
vi.mock("../services/activity-log.js", () => ({ logActivity: vi.fn(async () => undefined) }));

const { errorHandler } = await import("../middleware/error-handler.js");
const { voiceCallRoutes } = await import("../routes/voice-calls.js");
const { VoiceCallManager } = await import("../services/voice-calls/calls.js");

function wav(samples: number) {
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function appWith(actor: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor as never;
    next();
  });
  app.use("/api", voiceCallRoutes({} as never, { serverPort: 3100, env: { GSAM_VOICE_SPEECH_URL: "http://voice.test" }, manager: new VoiceCallManager() }).router);
  app.use(errorHandler);
  return app;
}

const agent = { type: "agent", agentId: "a1", companyId: "c1", runId: "r1" };

describe("agent voice notes", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("speaks the text and returns a CAF voice note", async () => {
    const spoken: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/health")) return new Response("{}", { status: 200 });
      spoken.push(JSON.parse(String(init?.body)).text);
      return new Response(new Uint8Array(wav(10)), { headers: { "content-type": "audio/wav" } });
    }));
    const res = await request(appWith(agent))
      .post("/api/agents/me/voice-notes")
      .send({ text: "**Morning John.** The deck is in your chat." })
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("audio/x-caf");
    expect((res.body as Buffer).toString("ascii", 0, 4)).toBe("caff");
    expect(spoken).toEqual(["Morning John. The deck is in your chat."]);
  });

  it("says plainly when speech is not running", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("connection refused"); }));
    const res = await request(appWith(agent)).post("/api/agents/me/voice-notes").send({ text: "Hello" });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/voice service is not running/);
  });

  it("is for agents only and needs text", async () => {
    const board = await request(appWith({ type: "board", userId: "u1" })).post("/api/agents/me/voice-notes").send({ text: "Hi" });
    expect(board.status).toBe(403);
    const empty = await request(appWith(agent)).post("/api/agents/me/voice-notes").send({ text: " " });
    expect(empty.status).toBe(400);
  });
});
