// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentChat } from "./AgentChat";

const setBreadcrumbs = vi.hoisted(() => vi.fn());
const chatEnabled = vi.hoisted(() => ({ enabled: false, loaded: true }));
const mockAgentChatsApi = vi.hoisted(() => ({ get: vi.fn(), ensure: vi.fn() }));
const mockChatsApi = vi.hoisted(() => ({ get: vi.fn(), setArchived: vi.fn() }));
const route = vi.hoisted(() => ({ agentRef: "everest" }));
const surface = vi.hoisted(() => vi.fn());

vi.mock("@/api/agents", () => ({
  agentsApi: {
    list: vi.fn(async () => [{ id: "agent-1", companyId: "company-1", name: "Everest", urlKey: "everest" }]),
  },
}));
vi.mock("@/api/auth", () => ({
  authApi: { getSession: vi.fn(async () => ({ user: { id: "user-1" } })) },
}));
vi.mock("@/api/agentChats", () => ({ agentChatsApi: mockAgentChatsApi }));
vi.mock("@/api/chats", () => ({ chatsApi: mockChatsApi }));
vi.mock("@/hooks/useAgentChatEnabled", () => ({ useAgentChatEnabled: () => chatEnabled }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("@/lib/router", () => ({
  useParams: () => ({ agentRef: route.agentRef }),
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
}));
vi.mock("./IssueDetail", () => ({
  TaskDetailSurface: (props: unknown) => {
    surface(props);
    return <div data-testid="chat-surface" />;
  },
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("AgentChat with Agent Chat turned off", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    setBreadcrumbs.mockClear();
    surface.mockClear();
    mockChatsApi.get.mockReset();
    route.agentRef = "everest";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <AgentChat />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it("keeps the normal header so a phone gets a title and a back arrow", async () => {
    await render();

    expect(setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Agents", href: "/agents" },
      { label: "Everest" },
    ]);
  });

  it("says Agent Chat is not in the plan, with no Experimental link (GRE-1633)", async () => {
    await render();

    expect(container.textContent).toContain("Agent Chat is not part of this plan.");
    expect(container.querySelector("a")).toBeNull();
    expect(mockAgentChatsApi.get).not.toHaveBeenCalled();
  });

  it("opens a chat by its own id and shows its history (GRE-8959)", async () => {
    const chatId = "6d1f6f0e-6c43-4a4f-9a51-0d6c2b8f7a10";
    route.agentRef = chatId;
    const issue = { id: "issue-9", title: "Ben's chat with Everest", conversationAgentId: "agent-1", conversationUserId: "user-2" };
    mockChatsApi.get.mockResolvedValue({ chat: { id: chatId, agentId: "agent-1", access: "reader" }, issue });
    await render();

    expect(mockChatsApi.get).toHaveBeenCalledWith(chatId);
    expect(mockAgentChatsApi.get).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="chat-surface"]')).not.toBeNull();
    const props = surface.mock.lastCall?.[0] as { conversation: { agent: { id: string }; issue: unknown; ensureIssue: () => Promise<unknown> } };
    expect(props.conversation.agent.id).toBe("agent-1");
    expect(props.conversation.issue).toBe(issue);
    // Never makes a new chat for the viewer: it is that chat.
    await expect(props.conversation.ensureIssue()).resolves.toBe(issue);
    expect(mockAgentChatsApi.ensure).not.toHaveBeenCalled();
  });

  it("answers a chat it cannot see like a missing one", async () => {
    route.agentRef = "6d1f6f0e-6c43-4a4f-9a51-0d6c2b8f7a11";
    mockChatsApi.get.mockRejectedValue(Object.assign(new Error("Chat not found"), { status: 404 }));
    await render();

    expect(container.textContent).toContain("We could not find this chat.");
    expect(surface).not.toHaveBeenCalled();
  });
});
