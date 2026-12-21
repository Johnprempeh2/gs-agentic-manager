// @vitest-environment jsdom

import { webcrypto } from "node:crypto";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HoneycombRunLink } from "./HoneycombRunLink";
import { HONEYCOMB_RUN_HASH_ATTRIBUTE } from "@/lib/honeycomb-run-link";

// The link appears only after crypto.subtle hashes the run id, so wait on the
// rendered anchor itself: a fixed tick count races that hash under CI load.
async function waitForLink(container: HTMLElement) {
  return vi.waitFor(() => {
    const link = container.querySelector<HTMLAnchorElement>("a");
    expect(link?.textContent).toContain("View in Honeycomb");
    return link!;
  });
}

describe("HoneycombRunLink", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("stays hidden when GS Agentic Manager developer mode is off", async () => {
    // Turn it on first so "hidden" is proven against a link that did render,
    // not against a render that had not finished yet.
    flushSync(() => {
      root.render(<HoneycombRunLink runId="run-123" enabled />);
    });
    await waitForLink(container);

    flushSync(() => {
      root.render(<HoneycombRunLink runId="run-123" enabled={false} />);
    });

    expect(container.textContent).not.toContain("View in Honeycomb");
  });

  it("links the run hash query when GS Agentic Manager developer mode is on", async () => {
    flushSync(() => {
      root.render(<HoneycombRunLink runId="abc" enabled />);
    });
    const link = await waitForLink(container);
    expect(link.target).toBe("_blank");
    const query = JSON.parse(
      new URL(link.href).searchParams.get("query") ?? "null",
    ) as { filters: Array<{ column: string; value: string }> };
    expect(
      query.filters.find(
        (filter) => filter.column === HONEYCOMB_RUN_HASH_ATTRIBUTE,
      )?.value,
    ).toBe("ba7816bf8f01");
  });
});
