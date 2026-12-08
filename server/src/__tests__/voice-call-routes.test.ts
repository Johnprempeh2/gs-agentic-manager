import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "../middleware/error-handler.js";
import { voiceCallRoutes } from "../routes/voice-calls.js";
import { VoiceCallManager, type VoiceCall } from "../services/voice-calls/calls.js";
import type { BrainEvent } from "../services/voice-calls/brain.js";

function fakeCall(overrides: Partial<VoiceCall> = {}): VoiceCall {
  const brain = {
    answering: false,
    lastError: null,
    interrupt: vi.fn(),
    settle: vi.fn(async () => undefined),
    stop: vi.fn(),
    async *ask(text: string): AsyncGenerator<BrainEvent> {
      yield { type: "text", delta: "Sure, one moment. " };
      yield { type: "tool", name: "mcp__gsam_call__list_tasks" };
      yield { type: "text", delta: `You asked: ${text}.` };
      yield { type: "done", text: "", isError: false };
    },
  };
  return {
    id: "call-1",
    companyId: "c1",
    userId: "u1",
    agentId: "a1",
    agentName: "Everest",
    boardKeyId: "key-1",
    tools: { baseUrl: "http://gsam", token: "t", companyId: "c1", agentId: "a1", agentName: "Everest" },
    brain: brain as never,
    speech: {
      provider: "local",
      health: async () => ({ ok: true }),
      transcribe: vi.fn(async () => ({ text: "what's locked", unsure: [] })),
      synthesize: vi.fn(async (text: string) => ({ audio: Buffer.from(text), contentType: "audio/wav" })),
    },
    vocabulary: { sttPrompt: "Everest.", glossary: ["Everest"], corrections: [{ heard: "what's locked", meant: "What's blocked" }] },
    cleanup: null,
    startedAt: new Date(),
    lastActiveAt: new Date(),
    transcript: [],
    endRequested: false,
    handedOffIssueId: null,
    followUp: true,
    maxMinutes: 30,
    idleMinutes: 5,
    timer: setInterval(() => undefined, 60_000),
    ...overrides,
  };
}

function appWith(manager: VoiceCallManager, actor: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = { type: "board", companyIds: ["c1"], memberships: [], isInstanceAdmin: false, ...actor } as never;
    next();
  });
  app.use("/api", voiceCallRoutes({} as never, { serverPort: 3100, env: {}, manager }).router);
  app.use(errorHandler);
  return app;
}

describe("voice call routes", () => {
  it("streams what was heard, tool activity and each spoken sentence", async () => {
    const manager = new VoiceCallManager();
    const call = fakeCall();
    manager.calls.set(call.id, call);
    const res = await request(appWith(manager, { userId: "u1", source: "session" }))
      .post("/api/voice-calls/call-1/turns")
      .set("Content-Type", "audio/wav")
      .send(Buffer.alloc(4000));
    clearInterval(call.timer);
    expect(res.status).toBe(200);
    const events = res.text.trim().split("\n").map((line) => JSON.parse(line));
    expect(events[0]).toEqual({ type: "heard", text: "What's blocked", unsure: [] });
    expect(events).toContainEqual({ type: "status", text: "Checking tasks" });
    const said = events.filter((event) => event.type === "say");
    // The fake brain echoes its prompt: the learned correction was applied and noted.
    expect(said.map((event) => event.text).slice(0, 2)).toEqual(["Sure, one moment.", "You asked: What's blocked"]);
    expect(said[2].text).toContain(`corrected known mis-hearings: "what's locked" to "What's blocked"`);
    expect(Buffer.from(said[0].audio, "base64").toString()).toBe("Sure, one moment.");
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(call.transcript.map((line) => line.who)).toEqual(["person", "agent"]);
  });

  // GRE-7828: each new sound cut off the answer in progress, so the person
  // never heard one. An answer is cut off only by the browser (barge-in).
  it("does not cut off the answer in progress when the next turn hears nothing", async () => {
    const manager = new VoiceCallManager();
    const call = fakeCall();
    (call.brain as unknown as { answering: boolean }).answering = true;
    vi.mocked(call.speech.transcribe).mockResolvedValue({ text: "", unsure: [] });
    manager.calls.set(call.id, call);
    const res = await request(appWith(manager, { userId: "u1", source: "session" }))
      .post("/api/voice-calls/call-1/turns")
      .set("Content-Type", "audio/wav")
      .send(Buffer.alloc(4000));
    clearInterval(call.timer);
    expect(res.text.trim().split("\n").map((line) => JSON.parse(line))).toEqual([{ type: "heard", text: "", unsure: [] }, { type: "done" }]);
    expect(call.brain.interrupt).not.toHaveBeenCalled();
    expect(call.brain.settle).not.toHaveBeenCalled();
  });

  it("answers words said while the agent is still answering after that answer, without cutting it off", async () => {
    const manager = new VoiceCallManager();
    const brainState = { answering: true };
    const call = fakeCall();
    Object.defineProperty(call.brain, "answering", { get: () => brainState.answering });
    vi.mocked(call.brain.settle).mockImplementation(async () => {
      brainState.answering = false;
    });
    manager.calls.set(call.id, call);
    const res = await request(appWith(manager, { userId: "u1", source: "session" }))
      .post("/api/voice-calls/call-1/turns")
      .set("Content-Type", "audio/wav")
      .send(Buffer.alloc(4000));
    clearInterval(call.timer);
    expect(call.brain.interrupt).not.toHaveBeenCalled();
    expect(call.brain.settle).toHaveBeenCalledTimes(1);
    const said = res.text.trim().split("\n").map((line) => JSON.parse(line)).filter((event) => event.type === "say");
    expect(said[0].text).toBe("Sure, one moment.");
  });

  it("refuses someone else's call", async () => {
    const manager = new VoiceCallManager();
    const call = fakeCall();
    manager.calls.set(call.id, call);
    const res = await request(appWith(manager, { userId: "u2", source: "session" })).post("/api/voice-calls/call-1/turns").send(Buffer.alloc(10));
    clearInterval(call.timer);
    expect(res.status).toBe(403);
  });

  it("lets only the call's own key use its MCP tools", async () => {
    const manager = new VoiceCallManager();
    const call = fakeCall();
    manager.calls.set(call.id, call);
    const body = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const browser = await request(appWith(manager, { userId: "u1", source: "session" })).post("/api/voice-calls/call-1/mcp").send(body);
    expect(browser.status).toBe(403);
    const otherKey = await request(appWith(manager, { userId: "u1", source: "board_key", keyId: "key-2" })).post("/api/voice-calls/call-1/mcp").send(body);
    expect(otherKey.status).toBe(403);
    const own = await request(appWith(manager, { userId: "u1", source: "board_key", keyId: "key-1" })).post("/api/voice-calls/call-1/mcp").send(body);
    clearInterval(call.timer);
    expect(own.status).toBe(200);
    const names = own.body.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["search_gsam", "list_tasks", "hand_to_agent", "end_call"]));
    expect(own.body.result.tools.find((tool: { name: string }) => tool.name === "hand_to_agent").description).toContain("Everest's written chat");
  });

  it("says the call has ended once it is gone", async () => {
    const res = await request(appWith(new VoiceCallManager(), { userId: "u1", source: "session" })).delete("/api/voice-calls/nope");
    expect(res.status).toBe(404);
  });
});
