// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TaskChatItem } from "./task-chat-model";
import { currentTypingTool, TaskChatTypingTurn } from "./TaskChatTypingTurn";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const tool = (status: "in_progress" | "completed", name = "WebSearch"): TaskChatItem =>
  ({ id: `t-${status}`, kind: "tool", name, status }) as TaskChatItem;
const said: TaskChatItem = { id: "m1", kind: "message", author: "agent", text: "Half a reply" } as TaskChatItem;

function render(items: TaskChatItem[], forceOpen = false) {
  act(() => root.render(
    <TaskChatTypingTurn agentName="Everest" items={items} forceOpen={forceOpen} details={<p>Run details</p>} />,
  ));
}

describe("TaskChatTypingTurn", () => {
  it("shows a typing bubble, not the agent's text, with the running tool's icon", () => {
    render([said, tool("in_progress")]);
    const bubble = container.querySelector("[data-testid='task-chat-typing-bubble']")!;
    expect(bubble.querySelector(".gs-typing")).not.toBeNull();
    expect(container.querySelector("[data-testid='task-chat-typing-tool']")).not.toBeNull();
    expect(bubble.getAttribute("aria-label")).toContain("Everest is typing");
    expect(container.textContent).not.toContain("Half a reply");
    expect(container.textContent).not.toContain("Working");
  });

  it("drops the tool icon once the tool finishes", () => {
    render([tool("completed")]);
    expect(container.querySelector("[data-testid='task-chat-typing-tool']")).toBeNull();
    expect(currentTypingTool([tool("completed"), said])).toBeNull();
  });

  it("opens the details on tap, and keeps them open when forced", () => {
    render([]);
    expect(container.textContent).not.toContain("Run details");
    act(() => (container.querySelector("[data-testid='task-chat-typing-bubble']") as HTMLButtonElement).click());
    expect(container.textContent).toContain("Run details");
    render([], true);
    expect(container.querySelector("[data-testid='task-chat-typing-details']")).not.toBeNull();
  });
});
