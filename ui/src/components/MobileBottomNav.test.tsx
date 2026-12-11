// @vitest-environment jsdom

import { type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileBottomNav } from "./MobileBottomNav";
import { markShellSettled, setShellHeavyQuietMsForTests } from "@/lib/shell-boot";

const mockDecisionsFeedApi = vi.hoisted(() => ({
  needsMe: vi.fn(),
}));

vi.mock("@/lib/router", () => ({
  useLocation: () => ({ pathname: "/PAP/dashboard" }),
  NavLink: ({ to, children, className, state: _state, ...props }: {
    to: string;
    children: ReactNode | ((state: { isActive: boolean }) => ReactNode);
    className?: string | ((state: { isActive: boolean }) => string);
    state?: unknown;
  }) => (
    <a
      href={to}
      className={typeof className === "function" ? className({ isActive: false }) : className}
      {...props}
    >
      {typeof children === "function" ? children({ isActive: false }) : children}
    </a>
  ),
}));

vi.mock("../context/DialogContext", () => ({
  useDialogActions: () => ({ openNewIssue: vi.fn() }),
}));

vi.mock("../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1" }),
}));

vi.mock("../api/decisionsFeed", () => ({
  decisionsFeedApi: mockDecisionsFeedApi,
}));

// The Everest tab has its own tests (EverestOrb.test); with no lead it renders nothing.
vi.mock("./EverestOrb", () => ({ EverestTab: () => null }));

vi.mock("../hooks/useInboxBadge", () => ({
  useInboxBadge: () => ({ inbox: 0, failedRuns: 0 }),
}));

async function flushReact() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
  flushSync(() => {});
}

describe("MobileBottomNav", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    // The badge queries wait for the first page to settle (GRE-8197); here there is no page.
    markShellSettled();
    // needs-me is heavy lane work and waits for a quiet second (GRE-8220); these tests
    // check the badge, not the lane's timing (shell-boot.test.tsx does), so no wait.
    setShellHeavyQuietMsForTests(0);
    // 2 decisions + 1 assigned task: the badge counts only the decisions (GRE-586).
    mockDecisionsFeedApi.needsMe.mockResolvedValue({
      companyId: "company-1",
      generatedAt: "2026-09-29T00:00:00.000Z",
      count: 3,
      decisionCount: 2,
      assignedTaskCount: 1,
      decisions: [],
      assignedTasks: [],
    });
  });

  afterEach(() => {
    container.remove();
    vi.clearAllMocks();
  });

  it("shows Decisions with its badge and keeps five items (GRE-66)", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRoot(container);
    flushSync(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MobileBottomNav visible />
        </QueryClientProvider>,
      );
    });
    await flushReact();

    const grid = container.querySelector("nav > div")!;
    expect(grid.children).toHaveLength(5);

    const decisionsLink = [...container.querySelectorAll("a")].find(
      (anchor) => anchor.textContent?.includes("Decisions"),
    );
    expect(decisionsLink?.getAttribute("href")).toBe("/desk#desk-needs-me");
    expect(decisionsLink?.textContent).toContain("2");
    expect(decisionsLink?.textContent).not.toContain("3");
    expect(mockDecisionsFeedApi.needsMe).toHaveBeenCalledWith("company-1");

    flushSync(() => {
      root.unmount();
    });
  });

  it("hides the bar outright, not just off-screen, so the iOS keyboard cannot reveal it", () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRoot(container);
    const render = (visible: boolean) =>
      flushSync(() => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <MobileBottomNav visible={visible} />
          </QueryClientProvider>,
        );
      });

    render(false);
    expect(container.querySelector("nav")!.classList).toContain("invisible");
    render(true);
    expect(container.querySelector("nav")!.classList).not.toContain("invisible");

    flushSync(() => {
      root.unmount();
    });
  });
});
