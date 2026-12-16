// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toggle = vi.fn();
const stop = vi.fn();
let snapshot = { status: "idle", id: null as string | null, deviceVoice: false, truncated: false, error: null as string | null };
vi.mock("@/lib/reply-speech", () => ({
  replySpeech: { toggle, stop, supported: true },
  useReplySpeech: () => snapshot,
}));

const { ListenToReplyButton } = await import("./ListenToReplyButton");

describe("ListenToReplyButton", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    toggle.mockReset();
    stop.mockReset();
    snapshot = { status: "idle", id: null, deviceVoice: false, truncated: false, error: null };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render() {
    act(() => {
      root.render(<ListenToReplyButton id="m1" text="The deck is in your chat." companyId="c1" />);
    });
    return container.querySelector<HTMLButtonElement>("[data-testid='listen-to-reply']")!;
  }

  it("asks the shared player to read this reply", () => {
    const button = render();
    expect(button.getAttribute("aria-label")).toBe("Listen");
    act(() => button.click());
    expect(toggle).toHaveBeenCalledWith({ companyId: "c1", id: "m1", text: "The deck is in your chat." });
  });

  it("becomes Stop while this reply is playing and says when only the first part was read", () => {
    snapshot = { status: "playing", id: "m1", deviceVoice: false, truncated: true, error: null };
    const button = render();
    expect(button.getAttribute("aria-label")).toBe("Stop reading (first part only)");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    act(() => button.click());
    expect(stop).toHaveBeenCalled();
  });

  it("stays plain while another reply plays", () => {
    snapshot = { status: "playing", id: "other", deviceVoice: false, truncated: false, error: null };
    const button = render();
    expect(button.getAttribute("aria-label")).toBe("Listen");
    expect(button.getAttribute("data-state")).toBe("idle");
  });

  it("renders nothing without a company or text", () => {
    act(() => {
      root.render(<ListenToReplyButton id="m1" text="   " companyId="c1" />);
    });
    expect(container.querySelector("[data-testid='listen-to-reply']")).toBeNull();
  });
});
