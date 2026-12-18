// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatOwnerBanner, isReadingOthersChat } from "./ChatOwnerBanner";

const bensChat = {
  id: "issue-1",
  title: "Ben's chat with Everest",
  conversationAgentId: "agent-everest",
  conversationUserId: "user-ben",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ChatOwnerBanner (GRE-8949)", () => {
  it("tells a reader whose chat it is and that only they can write", () => {
    act(() => root.render(
      <ChatOwnerBanner issue={bensChat} currentUserId="user-john" userLabelMap={new Map([["user-ben", "Ben Example"]])} />,
    ));
    expect(container.textContent).toBe("You are viewing Ben's chat. Only Ben can write here.");
  });

  it("falls back to the name in the title", () => {
    act(() => root.render(<ChatOwnerBanner issue={bensChat} currentUserId="user-john" userLabelMap={null} />));
    expect(container.textContent).toContain("Only Ben can write here.");
  });

  it("shows nothing to the owner", () => {
    act(() => root.render(<ChatOwnerBanner issue={bensChat} currentUserId="user-ben" userLabelMap={null} />));
    expect(container.textContent).toBe("");
  });

  it("hides the composer only for someone else's chat", () => {
    expect(isReadingOthersChat(bensChat, "user-john")).toBe(true);
    expect(isReadingOthersChat(bensChat, "user-ben")).toBe(false);
    expect(isReadingOthersChat(bensChat, null)).toBe(false);
    expect(isReadingOthersChat({ ...bensChat, id: "chat:agent-everest", conversationUserId: "draft" }, "user-john")).toBe(false);
    expect(isReadingOthersChat({ ...bensChat, conversationAgentId: null }, "user-john")).toBe(false);
  });
});
