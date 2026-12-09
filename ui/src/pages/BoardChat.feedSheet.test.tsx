// @vitest-environment jsdom

import { act, forwardRef, useImperativeHandle } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardChat } from "./BoardChat";

/**
 * GRE-8035 (register row 494): the phone agent-feed sheet on Board Chat is a
 * dialog, so it must have a name. The sheet renders a visually hidden
 * `SheetTitle` ("Agent feed"); a screen reader announces it and Radix no
 * longer logs "DialogContent requires a DialogTitle" when the sheet opens.
 * Unlike the sibling BoardChat tests, this one uses the real Sheet.
 */

const mockAgentsApi = vi.hoisted(() => ({ list: vi.fn() }));
const mockGoalsApi = vi.hoisted(() => ({ list: vi.fn() }));
const mockIssuesApi = vi.hoisted(() => ({
  list: vi.fn(),
  listComments: vi.fn(),
  listFeedbackVotes: vi.fn(),
  uploadAttachment: vi.fn(),
}));
const mockBoardChatApi = vi.hoisted(() => ({ ensureIssue: vi.fn() }));

vi.mock("../api/agents", () => ({ agentsApi: mockAgentsApi }));
vi.mock("../api/goals", () => ({ goalsApi: mockGoalsApi }));
vi.mock("../api/issues", () => ({ issuesApi: mockIssuesApi }));
vi.mock("../api/boardChat", () => ({ boardChatApi: mockBoardChatApi, MAX_BOARD_CHAT_ATTACHMENTS: 5 }));

vi.mock("../context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", name: "Acme Robotics", issuePrefix: "PAP" },
  }),
}));
vi.mock("../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }),
}));
vi.mock("../context/DialogContext", () => ({
  useDialogState: () => ({ onboardingOpen: false }),
}));

vi.mock("../components/ActivityFeed", () => ({
  ActivityFeed: () => <div data-testid="activity-feed" />,
}));
vi.mock("../components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../components/ChatComposer", () => ({
  ChatComposer: forwardRef((_props, ref) => {
    useImperativeHandle(ref, () => ({ focus: vi.fn() }));
    return <div data-testid="chat-composer" />;
  }),
}));
vi.mock("../components/AgentBubbleActionRow", () => ({
  AgentBubbleActionRow: () => null,
  agentBubbleDateLabel: () => "",
}));
vi.mock("../components/AgentIconPicker", () => ({
  AgentIcon: () => null,
}));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const CEO_AGENT = { id: "agent-ceo", name: "Alex", role: "ceo", status: "active", icon: null };
const BOARD_ISSUE = { id: "issue-board", title: "Board Operations", status: "in_progress" };
const USER_COMMENT = {
  id: "comment-user-1",
  body: "Hi Alex!",
  authorAgentId: null,
  authorUserId: "user-1",
  createdAt: "2026-06-10T00:00:00.000Z",
};

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** Accessible name of an element whose name comes from `aria-labelledby`. */
function accessibleName(el: Element): string {
  const ids = el.getAttribute("aria-labelledby")?.split(/\s+/).filter(Boolean) ?? [];
  return ids
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
    .join(" ")
    .trim();
}

describe("BoardChat phone feed sheet title (GRE-8035)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, body: null }));
    // Phone width, as in the register row.
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockAgentsApi.list.mockResolvedValue([CEO_AGENT]);
    mockGoalsApi.list.mockResolvedValue([]);
    mockIssuesApi.list.mockResolvedValue([BOARD_ISSUE]);
    mockIssuesApi.listComments.mockResolvedValue([USER_COMMENT]);
    mockIssuesApi.listFeedbackVotes.mockResolvedValue([]);
    mockBoardChatApi.ensureIssue.mockResolvedValue({ issueId: "issue-board" });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    consoleErrorSpy.mockRestore();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  async function openFeedSheet() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <BoardChat />
        </QueryClientProvider>,
      );
    });
    await flush();

    const openButton = container.querySelector<HTMLButtonElement>('button[aria-label="Open agent feed"]');
    expect(openButton).not.toBeNull();
    await act(async () => {
      openButton!.click();
    });
    await flush();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    return dialog!;
  }

  it("opens a dialog named 'Agent feed' from a visually hidden title", async () => {
    const dialog = await openFeedSheet();

    expect(accessibleName(dialog)).toBe("Agent feed");

    const title = dialog.querySelector('[data-slot="sheet-title"]');
    expect(title).not.toBeNull();
    expect(title!.textContent).toBe("Agent feed");
    expect(title!.classList.contains("sr-only")).toBe(true);

    // No description, so no dangling aria-describedby either.
    expect(dialog.getAttribute("aria-describedby")).toBeNull();

    // The feed itself still renders inside the sheet.
    expect(dialog.querySelector('[data-testid="activity-feed"]')).not.toBeNull();
  });

  it("does not log the Radix 'requires a DialogTitle' warning when opened", async () => {
    await openFeedSheet();

    const titleWarnings = consoleErrorSpy.mock.calls.filter((call: unknown[]) =>
      call.some((arg) => typeof arg === "string" && /DialogTitle|DialogContent/.test(arg)),
    );
    expect(titleWarnings).toEqual([]);
  });
});
