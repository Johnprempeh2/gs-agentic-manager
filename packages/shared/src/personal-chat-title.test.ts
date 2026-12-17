import { describe, expect, it } from "vitest";
import { personalChatTitle, personalChatTitleForViewer } from "./personal-chat-title.js";

describe("personal chat titles (GRE-8949)", () => {
  it("names the owner by first name", () => {
    expect(personalChatTitle({ id: "u-ben", name: "Ben Example" }, "Everest")).toBe("Ben's chat with Everest");
  });

  it("falls back to the plain title with no name or on a local install", () => {
    expect(personalChatTitle({ id: "u-x", name: "  " }, "Everest")).toBe("Chat with Everest");
    expect(personalChatTitle(null, "Everest")).toBe("Chat with Everest");
    expect(personalChatTitle({ id: "local-board", name: "Local Board" }, "Everest")).toBe("Chat with Everest");
  });

  it("says 'Your chat' only to the owner", () => {
    const chat = { title: "Ben's chat with Everest", conversationAgentId: "a", conversationUserId: "u-ben" };
    expect(personalChatTitleForViewer(chat, "u-ben")).toBe("Your chat with Everest");
    expect(personalChatTitleForViewer(chat, "u-john")).toBe("Ben's chat with Everest");
    expect(personalChatTitleForViewer({ ...chat, title: "Chat with Everest" }, "u-ben")).toBe("Your chat with Everest");
  });

  it("keeps a renamed chat and ordinary tasks as they are", () => {
    expect(personalChatTitleForViewer(
      { title: "Pricing ideas", conversationAgentId: "a", conversationUserId: "u-ben" }, "u-ben",
    )).toBe("Pricing ideas");
    expect(personalChatTitleForViewer({ title: "Chat with support", conversationAgentId: null }, "u-ben"))
      .toBe("Chat with support");
  });
});
