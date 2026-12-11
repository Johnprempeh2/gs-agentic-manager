// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeamChatPinned } from "./TeamChatPinned";

const pin = (n: number) => ({ commentId: `c${n}`, text: `Pinned ${n}`, author: "Alice", pinnedBy: "Alice", pinnedAt: "2026-12-11T12:00:00Z" });

describe("TeamChatPinned", () => {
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

  it("shows the newest pin as a link to the message and unpins it", () => {
    const onUnpin = vi.fn();
    act(() => root.render(<TeamChatPinned pinned={[pin(1)]} onUnpin={onUnpin} />));
    const link = container.querySelector("a")!;
    expect(link.textContent).toBe("Pinned 1");
    expect(link.getAttribute("href")).toBe("#comment-c1");
    act(() => (container.querySelector('button[aria-label="Unpin"]') as HTMLButtonElement).click());
    expect(onUnpin).toHaveBeenCalledWith("c1");
  });

  it("folds older pins behind a count", () => {
    act(() => root.render(<TeamChatPinned pinned={[pin(3), pin(2), pin(1)]} onUnpin={() => {}} />));
    expect(container.querySelectorAll("a")).toHaveLength(1);
    const more = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("2 more"))!;
    act(() => more.click());
    expect([...container.querySelectorAll("li a")].map((a) => a.textContent)).toEqual(["Pinned 3", "Pinned 2", "Pinned 1"]);
  });
});
