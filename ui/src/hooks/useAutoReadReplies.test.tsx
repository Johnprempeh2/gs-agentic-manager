// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const enqueue = vi.fn();
vi.mock("@/lib/reply-speech", () => ({ replySpeech: { enqueue } }));

const { newRepliesToRead, useAutoReadReplies } = await import("./useAutoReadReplies");

describe("useAutoReadReplies", () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    enqueue.mockReset();
  });

  function Probe({ ready, replies }: { ready: boolean; replies: { id: string; text: string }[] }) {
    useAutoReadReplies({ enabled: true, ready, companyId: "c1", replies });
    return null;
  }

  it("waits for the history to load, then reads only replies that arrive after", () => {
    const container = document.createElement("div");
    root = createRoot(container);
    const history = [{ id: "a", text: "Earlier." }];
    act(() => root!.render(<Probe ready={false} replies={[]} />));
    act(() => root!.render(<Probe ready={true} replies={history} />));
    expect(enqueue).not.toHaveBeenCalled();
    act(() => root!.render(<Probe ready={true} replies={[...history, { id: "b", text: "Fresh." }]} />));
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith({ companyId: "c1", id: "b", text: "Fresh." });
  });
});

describe("newRepliesToRead", () => {
  it("marks the thread as seen on the first look and reads only what arrives after", () => {
    const seen = new Set<string>();
    const history = [
      { id: "a", text: "Earlier reply." },
      { id: "b", text: "Another earlier reply." },
    ];
    expect(newRepliesToRead(history, seen, false)).toEqual([]);
    expect(seen).toEqual(new Set(["a", "b"]));

    const withNew = [...history, { id: "c", text: "Fresh reply." }, { id: "d", text: "   " }];
    expect(newRepliesToRead(withNew, seen, true)).toEqual([{ id: "c", text: "Fresh reply." }]);
    // Each reply is read once: the same list again yields nothing.
    expect(newRepliesToRead(withNew, seen, true)).toEqual([]);
  });
});
