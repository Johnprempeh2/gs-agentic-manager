import { describe, expect, it } from "vitest";
import {
  CLAUDE_WAKE_BETA,
  claudeWakeConfig,
  claudeWakeLimiter,
  claudeWakeText,
  fireClaudeWake,
} from "../services/claude-wake.js";

const FIRE_URL = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGHJKLMNOPQRSTUVW/fire";

describe("waking a Claude chat", () => {
  it("accepts only Anthropic's fire endpoint", () => {
    expect(claudeWakeConfig({ GSAM_CLAUDE_WAKE_URL: FIRE_URL, GSAM_CLAUDE_WAKE_TOKEN: " tok " })).toEqual({ url: FIRE_URL, token: "tok" });
    expect(claudeWakeConfig({ GSAM_CLAUDE_WAKE_URL: FIRE_URL })).toBeNull();
    expect(claudeWakeConfig({ GSAM_CLAUDE_WAKE_URL: "https://evil.example.com/v1/claude_code/routines/trig_1/fire", GSAM_CLAUDE_WAKE_TOKEN: "t" })).toBeNull();
    expect(claudeWakeConfig({ GSAM_CLAUDE_WAKE_URL: FIRE_URL.replace("https", "http"), GSAM_CLAUDE_WAKE_TOKEN: "t" })).toBeNull();
    expect(claudeWakeConfig({ GSAM_CLAUDE_WAKE_URL: `${FIRE_URL}?x=1`, GSAM_CLAUDE_WAKE_TOKEN: "t" })).toBeNull();
    expect(claudeWakeConfig({ GSAM_CLAUDE_WAKE_URL: "https://api.anthropic.com/v1/messages", GSAM_CLAUDE_WAKE_TOKEN: "t" })).toBeNull();
  });

  it("says who is asking above the brief", () => {
    expect(claudeWakeText({ agentName: "Everest", companyName: "Greatstone", text: " Research X ", link: "https://gsam/t/1" })).toBe(
      "From: Everest (GSAM, Greatstone)\nGSAM link: https://gsam/t/1\n\nResearch X",
    );
  });

  it("fires with the beta header and returns the chat link", async () => {
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null;
    const result = await fireClaudeWake({ url: FIRE_URL, token: "tok" }, "hello", async (url, init) => {
      seen = { url, headers: init.headers, body: init.body };
      return {
        ok: true,
        status: 200,
        json: async () => ({ claude_code_session_id: "session_1", claude_code_session_url: "https://claude.ai/code/session_1" }),
      };
    });
    expect(result).toEqual({ sessionId: "session_1", sessionUrl: "https://claude.ai/code/session_1" });
    expect(seen!.url).toBe(FIRE_URL);
    expect(seen!.headers.Authorization).toBe("Bearer tok");
    expect(seen!.headers["anthropic-beta"]).toBe(CLAUDE_WAKE_BETA);
    expect(JSON.parse(seen!.body)).toEqual({ text: "hello" });
  });

  it("explains a refused token and a missing link", async () => {
    await expect(fireClaudeWake({ url: FIRE_URL, token: "t" }, "x", async () => ({ ok: false, status: 401, json: async () => ({}) }))).rejects.toThrow(/refused the wake token/);
    await expect(fireClaudeWake({ url: FIRE_URL, token: "t" }, "x", async () => ({ ok: true, status: 200, json: async () => ({ claude_code_session_url: "https://evil.example.com" }) }))).rejects.toThrow(/did not return a chat link/);
  });

  it("caps wakes per company per hour", () => {
    let now = 0;
    const limiter = claudeWakeLimiter(2, () => now);
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(true);
    expect(limiter.take("a")).toBe(false);
    expect(limiter.take("b")).toBe(true);
    now = 60 * 60 * 1000 + 1;
    expect(limiter.take("a")).toBe(true);
  });
});
