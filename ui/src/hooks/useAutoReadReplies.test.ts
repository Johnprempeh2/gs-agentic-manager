import { describe, expect, it } from "vitest";
import { newRepliesToRead } from "./useAutoReadReplies";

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
