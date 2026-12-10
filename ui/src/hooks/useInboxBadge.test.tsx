// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Issue } from "@greatstone/shared";
import { useInboxBadge } from "./useInboxBadge";
import { markShellSettled, resetShellBootForTests } from "../lib/shell-boot";

const mocks = vi.hoisted(() => ({
  approvalsApi: { list: vi.fn() },
  accessApi: { listJoinRequests: vi.fn() },
  dashboardApi: { summary: vi.fn() },
  heartbeatsApi: { list: vi.fn() },
  issuesApi: { list: vi.fn() },
  agentsApi: { list: vi.fn() },
  inboxDismissalsApi: { list: vi.fn(), dismiss: vi.fn(), snooze: vi.fn(), restore: vi.fn() },
  authApi: { getSession: vi.fn() },
}));

vi.mock("../api/approvals", () => ({ approvalsApi: mocks.approvalsApi }));
vi.mock("../api/access", () => ({ accessApi: mocks.accessApi }));
vi.mock("../api/dashboard", () => ({ dashboardApi: mocks.dashboardApi }));
vi.mock("../api/heartbeats", () => ({ heartbeatsApi: mocks.heartbeatsApi }));
vi.mock("../api/issues", () => ({ issuesApi: mocks.issuesApi }));
vi.mock("../api/agents", () => ({ agentsApi: mocks.agentsApi }));
vi.mock("../api/inboxDismissals", () => ({ inboxDismissalsApi: mocks.inboxDismissalsApi }));
vi.mock("../api/auth", () => ({ authApi: mocks.authApi }));
// Cross-tab sharing is not under test: every tab is its own leader here.
vi.mock("./useSharedPolling", () => ({
  useSharedPollingQuery: () => ({ isLeader: true, enabled: true, refetchInterval: false, publish: () => undefined }),
  usePublishSharedQueryData: () => undefined,
}));

async function flushReact(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flushSync(() => {});
}

function issue(id: string, isUnreadForMe: boolean): Issue {
  const now = new Date("2026-12-10T12:00:00.000Z");
  return {
    id,
    companyId: "company-1",
    identifier: `GRE-${id}`,
    title: `Task ${id}`,
    status: "in_progress",
    priority: "medium",
    isUnreadForMe,
    createdAt: now,
    updatedAt: now,
  } as unknown as Issue;
}

function Badge() {
  const badge = useInboxBadge("company-1");
  return <output>{badge.mineIssues}</output>;
}

describe("useInboxBadge (GRE-8197: starts after the first page settles)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    resetShellBootForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
    mocks.authApi.getSession.mockResolvedValue({ user: { id: "user-1" }, session: { userId: "user-1" } });
    mocks.approvalsApi.list.mockResolvedValue([]);
    mocks.accessApi.listJoinRequests.mockResolvedValue([]);
    mocks.dashboardApi.summary.mockResolvedValue({
      agents: { error: 0 },
      costs: { monthBudgetCents: 0, monthUtilizationPercent: 0 },
    });
    mocks.heartbeatsApi.list.mockResolvedValue([]);
    mocks.agentsApi.list.mockResolvedValue([]);
    mocks.inboxDismissalsApi.list.mockResolvedValue([]);
    mocks.issuesApi.list.mockResolvedValue([issue("1", true), issue("2", true), issue("3", false)]);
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

  function render() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    flushSync(() => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <Badge />
        </QueryClientProvider>,
      );
    });
  }

  it("asks the server for nothing but the session until the gate opens", async () => {
    render();
    await flushReact();

    expect(mocks.issuesApi.list).not.toHaveBeenCalled();
    expect(mocks.approvalsApi.list).not.toHaveBeenCalled();
    expect(mocks.accessApi.listJoinRequests).not.toHaveBeenCalled();
    expect(mocks.dashboardApi.summary).not.toHaveBeenCalled();
    expect(mocks.heartbeatsApi.list).not.toHaveBeenCalled();
    expect(mocks.agentsApi.list).not.toHaveBeenCalled();
    expect(mocks.inboxDismissalsApi.list).not.toHaveBeenCalled();
    expect(container.textContent).toBe("0");
  });

  it("starts every badge query once the gate opens and shows the unread count", async () => {
    render();
    await flushReact();

    markShellSettled();
    await flushReact();

    expect(mocks.issuesApi.list).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ touchedByUserId: "me", inboxArchivedByUserId: "me" }),
    );
    expect(mocks.approvalsApi.list).toHaveBeenCalledWith("company-1");
    expect(mocks.accessApi.listJoinRequests).toHaveBeenCalledWith("company-1", "pending_approval");
    expect(mocks.dashboardApi.summary).toHaveBeenCalledWith("company-1");
    expect(mocks.heartbeatsApi.list).toHaveBeenCalledTimes(1);
    expect(mocks.agentsApi.list).toHaveBeenCalledWith("company-1");
    expect(mocks.inboxDismissalsApi.list).toHaveBeenCalledWith("company-1");
    // Two of the three touched tasks are unread.
    expect(container.textContent).toBe("2");
  });

  it("loads at once when the gate is already open (warm navigation)", async () => {
    markShellSettled();
    render();
    await flushReact();

    expect(mocks.issuesApi.list).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe("2");
  });
});
