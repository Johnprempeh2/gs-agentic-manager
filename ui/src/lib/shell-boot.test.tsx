// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAGE_SETTLE_MAX_WAIT_MS,
  SHELL_LANE_WIDTH,
  SHELL_SETTLE_HARD_FALLBACK_MS,
  claimShellLaneWork,
  holdShellBoot,
  isShellSettled,
  markShellSettled,
  resetShellBootForTests,
  runInShellLane,
  shellLaneQueryFn,
  SHELL_HEAVY_QUIET_MS,
  shellLaneWaitingCount,
  useShellSettled,
} from "./shell-boot";
import { ShellBootProbe } from "../components/ShellBootProbe";

async function flushReact(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flushSync(() => {});
}

function GateReader() {
  const settled = useShellSettled();
  return <output data-testid="gate">{settled ? "open" : "closed"}</output>;
}

function PageQuery({ queryFn }: { queryFn: () => Promise<string> }) {
  const { data } = useQuery({ queryKey: ["page", "main"], queryFn });
  return <p>{data ?? "loading"}</p>;
}

describe("shell boot gate (GRE-8197)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    resetShellBootForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      flushSync(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.useRealTimers();
    resetShellBootForTests();
  });

  function render(node: React.ReactNode, queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
    root = createRoot(container);
    flushSync(() => {
      root!.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
    });
    return queryClient;
  }

  const gate = () => container.querySelector('[data-testid="gate"]')?.textContent;

  it("starts closed and tells every subscriber once it opens", async () => {
    render(<GateReader />);
    expect(isShellSettled()).toBe(false);
    expect(gate()).toBe("closed");

    markShellSettled();
    await flushReact();
    expect(gate()).toBe("open");

    // Opening twice is harmless and it stays open.
    markShellSettled();
    expect(isShellSettled()).toBe(true);
  });

  it("the probe opens the gate once the page has nothing in flight", async () => {
    render(
      <>
        <GateReader />
        <ShellBootProbe />
      </>,
    );
    expect(gate()).toBe("closed");

    await flushReact();
    expect(gate()).toBe("open");
  });

  it("the probe waits for the page's own query to settle first", async () => {
    let resolvePage: (value: string) => void = () => undefined;
    const pageQuery = vi.fn(() => new Promise<string>((resolve) => { resolvePage = resolve; }));

    render(
      <>
        <PageQuery queryFn={pageQuery} />
        <ShellBootProbe />
        <GateReader />
      </>,
    );
    await flushReact();
    expect(pageQuery).toHaveBeenCalledTimes(1);
    expect(gate()).toBe("closed");

    resolvePage("task on screen");
    await flushReact();
    expect(container.textContent).toContain("task on screen");
    expect(gate()).toBe("open");
  });

  it("a page that never settles still gets its badges after the wait limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(
      <>
        <PageQuery queryFn={() => new Promise<string>(() => undefined)} />
        <ShellBootProbe />
        <GateReader />
      </>,
    );
    await vi.advanceTimersByTimeAsync(PAGE_SETTLE_MAX_WAIT_MS - 1);
    flushSync(() => {});
    expect(gate()).toBe("closed");

    await vi.advanceTimersByTimeAsync(1);
    flushSync(() => {});
    expect(gate()).toBe("open");
  });

  it("opens on its own when no page ever reports in", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<GateReader />);
    expect(gate()).toBe("closed");

    await vi.advanceTimersByTimeAsync(SHELL_SETTLE_HARD_FALLBACK_MS);
    flushSync(() => {});
    expect(gate()).toBe("open");
  });

  it("a page holding the gate for its first paint keeps it closed until it lets go (GRE-8208)", async () => {
    const release = holdShellBoot();
    render(
      <>
        <GateReader />
        <ShellBootProbe />
      </>,
    );
    await flushReact();
    expect(gate()).toBe("closed");

    release();
    await flushReact();
    expect(gate()).toBe("open");

    // Letting go twice, or after the gate opened, changes nothing.
    release();
    expect(isShellSettled()).toBe(true);
  });

  it("a hold that is never released still opens after the wait limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    holdShellBoot();
    render(
      <>
        <GateReader />
        <ShellBootProbe />
      </>,
    );
    await vi.advanceTimersByTimeAsync(PAGE_SETTLE_MAX_WAIT_MS - 1);
    flushSync(() => {});
    expect(gate()).toBe("closed");

    await vi.advanceTimersByTimeAsync(1);
    flushSync(() => {});
    expect(gate()).toBe("open");
  });
});

describe("shell lane (GRE-8220)", () => {
  beforeEach(() => {
    resetShellBootForTests();
  });

  afterEach(() => {
    resetShellBootForTests();
  });

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  }

  it("starts work at once while a slot is free, and queues the rest", async () => {
    const started: number[] = [];
    const gates = Array.from({ length: SHELL_LANE_WIDTH + 2 }, () => deferred<string>());
    const results = gates.map((gate, index) => runInShellLane(() => { started.push(index); return gate.promise; }));

    expect(started).toEqual([0, 1, 2]);
    expect(shellLaneWaitingCount()).toBe(2);

    gates[0].resolve("a");
    await results[0];
    await flushReact(1);
    expect(started).toEqual([0, 1, 2, 3]);

    gates[1].resolve("b");
    await results[1];
    await flushReact(1);
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(shellLaneWaitingCount()).toBe(0);

    gates.slice(2).forEach((gate, index) => gate.resolve(`late ${index}`));
    await expect(Promise.all(results)).resolves.toEqual(["a", "b", "late 0", "late 1", "late 2"]);
  });

  it("starts nothing while a page holds the gate for its paint, and resumes when it lets go", async () => {
    const release = holdShellBoot();
    const started: string[] = [];
    const result = runInShellLane(() => { started.push("badge"); return Promise.resolve(1); });

    await flushReact(1);
    expect(started).toEqual([]);
    expect(shellLaneWaitingCount()).toBe(1);

    release();
    expect(started).toEqual(["badge"]);
    await expect(result).resolves.toBe(1);
  });

  it("work queued behind a hold does not jump a slot once the hold is gone", async () => {
    const release = holdShellBoot();
    const gates = Array.from({ length: SHELL_LANE_WIDTH + 1 }, () => deferred<number>());
    const started: number[] = [];
    const results = gates.map((gate, index) => runInShellLane(() => { started.push(index); return gate.promise; }));
    expect(started).toEqual([]);

    release();
    expect(started).toEqual([0, 1, 2]);
    gates.forEach((gate, index) => gate.resolve(index));
    await expect(Promise.all(results)).resolves.toEqual([0, 1, 2, 3]);
    expect(started).toEqual([0, 1, 2, 3]);
  });

  it("heavy work goes after every light request, one at a time, once the lane has been quiet", async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      const heavyA = deferred<string>();
      const heavyB = deferred<string>();
      const light = [deferred<string>(), deferred<string>()];

      // The gate opens: the light requests start, the heavy ones wait.
      markShellSettled();
      const resultA = runInShellLane(() => { started.push("heavy A"); return heavyA.promise; }, undefined, { heavy: true });
      const resultB = runInShellLane(() => { started.push("heavy B"); return heavyB.promise; }, undefined, { heavy: true });
      const lightResults = light.map((gate, index) => runInShellLane(() => { started.push(`light ${index}`); return gate.promise; }));
      expect(started).toEqual(["light 0", "light 1"]);
      expect(shellLaneWaitingCount()).toBe(2);

      light.forEach((gate, index) => gate.resolve(`l${index}`));
      await Promise.all(lightResults);
      await vi.advanceTimersByTimeAsync(0);
      // Light work is done, but the lane has not been quiet long enough.
      expect(started).toEqual(["light 0", "light 1"]);

      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
      expect(started).toEqual(["light 0", "light 1", "heavy A"]);

      // A late light request is not kept waiting by heavy work, and heavy B waits for heavy A.
      const lateLight = runInShellLane(() => { started.push("light late"); return Promise.resolve("late"); });
      expect(started).toEqual(["light 0", "light 1", "heavy A", "light late"]);
      await lateLight;
      heavyA.resolve("A");
      await resultA;
      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
      expect(started).toEqual(["light 0", "light 1", "heavy A", "light late", "heavy B"]);
      heavyB.resolve("B");
      await expect(resultB).resolves.toBe("B");

      // A hold stops heavy work like any other.
      const release = holdShellBoot();
      const held = runInShellLane(() => { started.push("heavy C"); return Promise.resolve("C"); }, undefined, { heavy: true });
      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS * 2);
      expect(started).not.toContain("heavy C");
      release();
      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
      await expect(held).resolves.toBe("C");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a page that claims a key starts its waiting work at once and skips the queue after that", async () => {
    vi.useFakeTimers();
    try {
      const started: string[] = [];
      markShellSettled();
      const release = holdShellBoot();
      // The badge's heavy request waits for the hold and then for a quiet lane.
      const badge = runInShellLane(() => { started.push("needs-me (badge)"); return Promise.resolve("badge"); }, undefined, { heavy: true, key: "needs-me" });
      const other = runInShellLane(() => { started.push("other heavy"); return Promise.resolve("other"); }, undefined, { heavy: true });
      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS * 2);
      expect(started).toEqual([]);

      // The Desk page mounts: the list is its content, so the request starts now, hold or no hold.
      const unclaim = claimShellLaneWork("needs-me");
      expect(started).toEqual(["needs-me (badge)"]);
      await expect(badge).resolves.toBe("badge");
      expect(shellLaneWaitingCount()).toBe(1);

      // While the page is up, a refetch under that key does not queue either; unrelated heavy work still waits.
      // A real query carries a signal: it must not trip the claimed path.
      const refetch = runInShellLane(() => { started.push("needs-me (refetch)"); return Promise.resolve("again"); }, new AbortController().signal, { heavy: true, key: "needs-me" });
      expect(started).toEqual(["needs-me (badge)", "needs-me (refetch)"]);
      await expect(refetch).resolves.toBe("again");
      expect(started).not.toContain("other heavy");

      // The page leaves: the key is shell work again and waits like any other.
      unclaim();
      release();
      const later = runInShellLane(() => { started.push("needs-me (later)"); return Promise.resolve("later"); }, undefined, { heavy: true, key: "needs-me" });
      expect(started).not.toContain("needs-me (later)");
      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
      expect(started).toContain("other heavy");
      await other;
      await vi.advanceTimersByTimeAsync(SHELL_HEAVY_QUIET_MS);
      await expect(later).resolves.toBe("later");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a response that lands while a page holds the gate is delivered once the page lets go", async () => {
    const gate = deferred<string>();
    let delivered: string | null = null;
    const result = runInShellLane(() => gate.promise);
    void result.then((value) => { delivered = value; });

    const release = holdShellBoot();
    gate.resolve("badge");
    await flushReact(2);
    expect(delivered).toBeNull();
    // The slot is free while the delivery waits: the next request is only held by the hold itself.
    expect(shellLaneWaitingCount()).toBe(0);

    release();
    await flushReact(1);
    expect(delivered).toBe("badge");
  });

  it("a query cancelled while waiting is dropped and rejects like an aborted fetch", async () => {
    holdShellBoot();
    const controller = new AbortController();
    const work = vi.fn(() => Promise.resolve("never"));
    const result = runInShellLane(work, controller.signal);
    expect(shellLaneWaitingCount()).toBe(1);

    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(shellLaneWaitingCount()).toBe(0);
    expect(work).not.toHaveBeenCalled();
  });

  it("a failing request frees its slot", async () => {
    const gates = Array.from({ length: SHELL_LANE_WIDTH - 1 }, () => deferred<number>());
    const held = gates.map((gate) => runInShellLane(() => gate.promise));
    const failing = runInShellLane(() => { throw new Error("server said no"); });
    const started = vi.fn(() => Promise.resolve("next"));
    const next = runInShellLane(started);
    expect(started).not.toHaveBeenCalled();

    await expect(failing).rejects.toThrow("server said no");
    await flushReact(1);
    expect(started).toHaveBeenCalledTimes(1);
    await expect(next).resolves.toBe("next");
    gates.forEach((gate, index) => gate.resolve(index));
    await Promise.all(held);
  });

  it("shellLaneQueryFn hands the query its context and honours its signal", async () => {
    const queryFn = vi.fn((context: { queryKey: readonly string[]; signal: AbortSignal }) => Promise.resolve(context.queryKey.join("/")));
    const wrapped = shellLaneQueryFn(queryFn);
    const context = { queryKey: ["badges", "x"] as const, signal: new AbortController().signal };
    await expect(wrapped(context as never)).resolves.toBe("badges/x");
    expect(queryFn).toHaveBeenCalledWith(context);

    const release = holdShellBoot();
    const controller = new AbortController();
    const waiting = wrapped({ queryKey: ["badges", "y"], signal: controller.signal } as never);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    release();
    expect(queryFn).toHaveBeenCalledTimes(1);
  });
});
