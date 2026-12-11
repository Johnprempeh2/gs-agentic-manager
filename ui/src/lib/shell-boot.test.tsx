// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAGE_SETTLE_MAX_WAIT_MS,
  SHELL_SETTLE_HARD_FALLBACK_MS,
  holdShellBoot,
  isShellSettled,
  markShellSettled,
  resetShellBootForTests,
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
