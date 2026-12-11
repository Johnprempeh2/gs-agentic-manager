// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decisionsCountOf, useDecisionsCount } from "./useDecisionsFeed";
import { markShellSettled, resetShellBootForTests } from "../lib/shell-boot";

const mockDecisionsFeedApi = vi.hoisted(() => ({
  needsMe: vi.fn(),
}));

vi.mock("../api/decisionsFeed", () => ({
  decisionsFeedApi: mockDecisionsFeedApi,
}));

async function flushReact(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flushSync(() => {});
}

function Badge() {
  const count = useDecisionsCount("company-1");
  return <output>{count}</output>;
}

describe("decisionsCountOf (one count everywhere)", () => {
  it("is the server's decisionCount, never the assigned tasks", () => {
    expect(decisionsCountOf({ decisionCount: 0 })).toBe(0);
    expect(decisionsCountOf({ decisionCount: 3 })).toBe(3);
  });
});

describe("useDecisionsCount (GRE-8197: starts after the first page settles)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    resetShellBootForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
    mockDecisionsFeedApi.needsMe.mockResolvedValue({
      companyId: "company-1",
      generatedAt: "2026-12-10T00:00:00.000Z",
      count: 3,
      decisionCount: 2,
      assignedTaskCount: 1,
      decisions: [],
      assignedTasks: [],
      overdueWaits: [],
    });
  });

  afterEach(() => {
    if (root) {
      flushSync(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.clearAllMocks();
    resetShellBootForTests();
  });

  it("does not ask for needs-me until the gate opens, then shows the count", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <Badge />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).not.toHaveBeenCalled();
    expect(container.textContent).toBe("0");

    markShellSettled();
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).toHaveBeenCalledWith("company-1");
    expect(container.textContent).toBe("2");
  });

  it("reads the count at once when the gate is already open (warm navigation)", async () => {
    markShellSettled();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <Badge />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe("2");
  });
});
