// @vitest-environment jsdom
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/lib/conversations";
import { Messages } from "./Messages";

const state = vi.hoisted(() => ({ isMobile: true, crumbs: [] as unknown[], pathname: "/GRE/messages", pinned: [] as string[], togglePin: vi.fn() }));
const everest: Conversation = {
  key: "agent:everest", kind: "agent", name: "Everest", href: "/chats/everest", agent: { id: "everest", name: "Everest" },
  issueId: "i1", lastMessageAt: "2026-11-13T09:00:00.000Z", lastMessagePreview: "Morning brief is ready",
  lastMessageFromMe: false, unreadCount: 2, muted: false, workingOn: 1, typing: false,
};
const ops: Conversation = {
  ...everest, key: "chat:ops", kind: "group", name: "Ops room", href: "/messages/ops", agent: undefined,
  lastMessagePreview: "Standup at ten", unreadCount: 0, workingOn: 0, typing: true,
};

vi.mock("@/hooks/useConversations", () => ({
  useConversations: () => ({
    rows: [everest, ops], agents: [], userId: "me", lead: { id: "everest" }, unread: 2,
    isPinned: (row: { key: string }) => state.pinned.includes(row.key), togglePin: state.togglePin, error: null, refetch: vi.fn(), agentChatEnabled: true, teamChatEnabled: true,
  }),
}));
vi.mock("@/context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: state.isMobile }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: (c: unknown[]) => { state.crumbs = c; } }) }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to: string } & Record<string, unknown>) => <a href={to} {...rest}>{children}</a>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: state.pathname }),
}));
vi.mock("@/components/AgentAvatar", () => ({ AgentAvatar: () => <span /> }));

function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  flushSync(() => root.render(<QueryClientProvider client={new QueryClient()}><Messages /></QueryClientProvider>));
  return { container, done: () => { flushSync(() => root.unmount()); container.remove(); } };
}

describe("Messages page", () => {
  afterEach(() => { state.isMobile = true; state.pinned = []; state.togglePin.mockReset(); });

  it("on a phone is the conversation list: each row opens its thread full screen", () => {
    const { container, done } = render();
    expect(state.crumbs).toEqual([{ label: "Messages" }]);
    const rows = [...container.querySelectorAll<HTMLAnchorElement>("[data-testid='conversation-list'] li a")];
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(["/chats/everest", "/messages/ops"]);
    expect(rows[0]!.textContent).toContain("Morning brief is ready");
    expect(rows[0]!.querySelector("[aria-label='2 unread']")).not.toBeNull();
    expect(rows[1]!.textContent).toContain("Typing");
    // The page bar already says Messages: no second heading in the list.
    expect(container.querySelector("h2")).toBeNull();
    expect(container.querySelector("[data-testid='new-message']")).not.toBeNull();
    done();
  });

  it("on desktop is the pick-a-conversation pane beside the list, with the list as the one-pane fallback", () => {
    state.isMobile = false;
    const { container, done } = render();
    // The hub's size container shows one or the other (greatstone-glass.css gs-hub-*).
    const empty = container.querySelector(".gs-hub-empty");
    expect(empty?.textContent).toContain("Your messages");
    expect(empty?.querySelector("a")?.getAttribute("href")).toBe("/chats/everest");
    const fallback = container.querySelector(".gs-hub-inline-list");
    expect(fallback?.querySelector("[data-testid='conversation-list']")).not.toBeNull();
    done();
  });

  it("shows pinned chats under Pinned, above the rest (GRE-9170)", () => {
    state.pinned = ["agent:everest"];
    const { container, done } = render();
    const headings = [...container.querySelectorAll("[data-testid^='conversation-section-']")].map((node) => node.textContent);
    expect(headings).toEqual(["Pinned", "All chats"]);
    const pinned = container.querySelector("ul[aria-label='Pinned']");
    expect([...pinned!.querySelectorAll("a")].map((row) => row.getAttribute("href"))).toEqual(["/chats/everest"]);
    expect(container.querySelector("ul[aria-label='All chats'] a")?.getAttribute("href")).toBe("/messages/ops");
    done();
  });

  it("has no section headings when nothing is pinned", () => {
    const { container, done } = render();
    expect(container.querySelector("[data-testid^='conversation-section-']")).toBeNull();
    done();
  });

  it("long-press opens the row's menu, and Pin to top pins it", async () => {
    vi.useFakeTimers();
    const { container, done } = render();
    const row = container.querySelector<HTMLAnchorElement>("a[href='/messages/ops']")!;
    flushSync(() => { row.dispatchEvent(new TouchEvent("touchstart", { bubbles: true })); });
    flushSync(() => { vi.advanceTimersByTime(600); });
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const item = document.querySelector<HTMLElement>("[data-testid='conversation-toggle-pin']");
    expect(item?.textContent).toContain("Pin to top");
    flushSync(() => { item!.click(); });
    expect(state.togglePin).toHaveBeenCalledWith(expect.objectContaining({ key: "chat:ops" }));
    done();
  });
});
