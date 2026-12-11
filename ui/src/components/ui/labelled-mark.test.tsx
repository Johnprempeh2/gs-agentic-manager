// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LabelledMark } from "./labelled-mark";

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

describe("LabelledMark", () => {
  it("is a static image by default and keeps its visible content", () => {
    act(() => root.render(<LabelledMark label="Locked document" className="size-4" title="Locked">🔒</LabelledMark>));
    const mark = container.querySelector("span");
    expect(mark?.getAttribute("role")).toBe("img");
    expect(mark?.getAttribute("aria-label")).toBe("Locked document");
    expect(mark?.getAttribute("title")).toBe("Locked");
    expect(mark?.className).toBe("size-4");
    expect(mark?.textContent).toBe("🔒");
  });

  it("is a status region when live", () => {
    act(() => root.render(<LabelledMark label="5 unread" live>5</LabelledMark>));
    const mark = container.querySelector("span");
    expect(mark?.getAttribute("role")).toBe("status");
    expect(mark?.getAttribute("aria-label")).toBe("5 unread");
  });
});
