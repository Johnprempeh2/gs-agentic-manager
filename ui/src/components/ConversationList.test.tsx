// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/lib/conversations";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { ConversationList } from "./ConversationList";

let container: HTMLDivElement;
let root: Root;

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    key: "chat:1",
    kind: "direct",
    name: "Everest",
    href: "/messages/chat/1",
    issueId: "issue-1",
    lastMessageAt: "2026-12-11T09:00:00.000Z",
    lastMessagePreview: "Can you look at the badge?",
    lastMessageFromMe: false,
    unreadCount: 0,
    muted: false,
    workingOn: 0,
    typing: false,
    ...overrides,
  };
}

/** What a screen reader would land on: an element with this role and name. */
function byAccessibleName(role: string, name: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[role="${role}"][aria-label="${name}"]`);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ConversationList unread marks", () => {
  it("exposes the unread count and the @ marker by accessible name, with the same text on screen", () => {
    act(() =>
      root.render(
        <ConversationList
          rows={[conversation({ unreadCount: 5, unreadForMe: 3 })]}
          query=""
          onQueryChange={() => {}}
        />,
      ),
    );

    // GRE-8285: a plain span with aria-label is skipped by screen readers,
    // which then read "5" and "@". A role carries the label.
    const unread = byAccessibleName("status", "5 unread");
    expect(unread).not.toBeNull();
    expect(unread?.textContent).toBe("5");

    const forYou = byAccessibleName("status", "3 for you");
    expect(forYou).not.toBeNull();
    expect(forYou?.textContent).toBe("@");
  });

  it("shows no marks on a conversation with nothing unread", () => {
    act(() =>
      root.render(
        <ConversationList rows={[conversation()]} query="" onQueryChange={() => {}} />,
      ),
    );
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector('[data-testid="conversation-for-you"]')).toBeNull();
  });
});
