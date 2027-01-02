import { describe, expect, it } from "vitest";
import { newMemoryAppMessage } from "../services/memory-app-alert.js";

describe("new memory app alert (1 Jan 2027)", () => {
  it("names the app, says until when, and where to cut it off", () => {
    expect(newMemoryAppMessage({ app: "claude_ai", clientName: "Claude", expiresAt: new Date("2027-04-01T10:00:00Z") })).toBe(
      "Claude.ai (Claude) just signed in to company memory. It can read and propose memory as you until 2027-04-01, and nothing else.\n"
        + "If that wasn't you, open Memory, then Claude and ChatGPT, and press Disconnect. It stops at once.",
    );
    expect(newMemoryAppMessage({ app: "chatgpt", clientName: "ChatGPT", expiresAt: new Date("2027-04-01T10:00:00Z") })).toMatch(/^ChatGPT just signed in/);
  });
});
