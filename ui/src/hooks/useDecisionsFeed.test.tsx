// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decisionsCountOf, useDecisionsCount, useNeedsMe } from "./useDecisionsFeed";
import { SHELL_HEAVY_QUIET_MS, markShellSettled, resetShellBootForTests } from "../lib/shell-boot";

const mockDecisionsFeedApi = vi.hoisted(() => ({
  needsMe: vi.fn(),
}));

vi.mock("../api/decisionsFeed", () => ({
  decisionsFeedApi: mockDecisionsFeedApi,
}));

// Timers are faked in these tests: the badge's request waits for a quiet lane.
// Each round moves the clock a millisecond so a zero-delay notify that React
// Query queued at the end of an earlier advance gets its turn.
async function flushReact(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await vi.advanceTimersByTimeAsync(1);
  }
  flushSync(() => {});
}

function Badge() {
  const count = useDecisionsCount("company-1");
  return <output>{count}</output>;
}

function ListPage() {
  const { data } = useNeedsMe("company-1");
  return <p>{data ? `${data.count} items` : "loading"}</p>;
}

describe("decisionsCountOf (one count everywhere)", () => {
  it("is the server's decisionCount, never the assigned tasks", () => {
    expect(decisionsCountOf({ decisionCount: 0 })).toBe(0);
    expect(decisionsCountOf({ decisionCount: 3 })).toBe(3);
  });
});

describe("useDecisionsCount (GRE-8197: starts after the first page settles; GRE-8220: heavy lane work)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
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
    vi.useRealTimers();
  });

  let queryClient: QueryClient;

  function render(node: React.ReactNode) {
    if (!root) {
      queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      root = createRoot(container);
    }
    flushSync(() => {
      root!.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
    });
  }

  it("does not ask for needs-me until the gate opens and the lane has been quiet, then shows the count", async () => {
    render(<Badge />);
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).not.toHaveBeenCalled();
    expect(container.textContent).toBe("0");

    // The gate opens: the light badges go first; needs-me is heavy on the
    // server and waits for the lane to be quiet, so an early click meets no
    // 100 ms request (GRE-8220).
    markShellSettled();
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).toHaveBeenCalledWith("company-1");
    expect(container.textContent).toBe("2");
  });

  it("reads the count once the lane is quiet when the gate is already open (warm navigation)", async () => {
    markShellSettled();
    await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
    render(<Badge />);
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe("2");
  });

  it("a page that shows the list gets it at once, and pulls the badge's waiting request forward", async () => {
    render(<Badge />);
    markShellSettled();
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).not.toHaveBeenCalled();

    // The person clicks Desk a moment after the cold open: the list is page
    // content now, so the request the badge had queued starts at once.
    render(
      <>
        <Badge />
        <ListPage />
      </>,
    );
    await flushReact();
    expect(mockDecisionsFeedApi.needsMe).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe("23 items");
  });
});
