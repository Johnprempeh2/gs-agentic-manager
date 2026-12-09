// @vitest-environment jsdom

import { act, forwardRef, useImperativeHandle } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardChat } from "./BoardChat";

/**
 * GRE-7770 (register row 416): the user's own messages in Board Chat wear the
 * shared `gs-human-bubble` class, the same bubble Task Chat, Team Chat and
 * Issue Chat use, instead of a fixed Tailwind blue. Both the persisted comment
 * and the optimistic (not yet saved) message must carry it.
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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const composer = vi.hoisted(() => ({ props: null as Record<string, any> | null }));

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ChatComposer: forwardRef((props: Record<string, any>, ref) => {
    composer.props = props;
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
vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetContent: () => null,
  SheetTitle: () => null,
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

function humanBubbles(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(".gs-human-bubble"));
}

describe("BoardChat user bubble (GRE-7770)", () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("fetch", fetchMock);
    Element.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockAgentsApi.list.mockResolvedValue([CEO_AGENT]);
    mockGoalsApi.list.mockResolvedValue([]);
    mockIssuesApi.list.mockResolvedValue([BOARD_ISSUE]);
    mockIssuesApi.listComments.mockResolvedValue([USER_COMMENT]);
    mockIssuesApi.listFeedbackVotes.mockResolvedValue([]);
    mockBoardChatApi.ensureIssue.mockResolvedValue({ issueId: "issue-board" });
    // The stream never opens, so the optimistic bubble stays on screen.
    fetchMock.mockResolvedValue({ ok: false, status: 500, body: null });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    composer.props = null;
  });

  it("paints the sent and optimistic user messages with the shared gs-human-bubble", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <BoardChat />
        </QueryClientProvider>,
      );
    });
    await flush();

    // Persisted user comment.
    const sent = humanBubbles(container);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.textContent).toBe("Hi Alex!");
    expect(sent[0]!.className).toContain("rounded-2xl");
    expect(sent[0]!.className).toContain("rounded-br-sm");
    expect(sent[0]!.className).not.toContain("bg-blue-600");

    // Optimistic message, shown before the server persists it.
    await act(async () => composer.props!.onChange("Plan the week"));
    await flush();
    await act(async () => composer.props!.onSubmit());
    await flush();

    const bubbles = humanBubbles(container);
    expect(bubbles).toHaveLength(2);
    const optimistic = bubbles.find((el) => el.textContent === "Plan the week");
    expect(optimistic).toBeDefined();
    expect(optimistic!.className).toContain("gs-human-bubble");
    expect(optimistic!.className).not.toContain("bg-blue-600");

    // No stray hardcoded blue anywhere in the thread.
    expect(container.querySelector(".bg-blue-600")).toBeNull();
  });
});
