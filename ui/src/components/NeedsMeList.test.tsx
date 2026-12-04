// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NeedsMe } from "@greatstone/shared";
import { FIXTURE_COMPANY_ID, connectionAlertCard, questionCard } from "../fixtures/decisionsFeedFixtures";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

import { NeedsMeList, blockingLabel, formatWaitAge } from "./NeedsMeList";

let container: HTMLDivElement;
let root: Root;

function needsMe(overrides: Partial<NeedsMe> = {}): NeedsMe {
  const decisions = overrides.decisions ?? [questionCard(), connectionAlertCard()];
  const assignedTasks = overrides.assignedTasks ?? [
    {
      id: "issue-9",
      identifier: "GRE-9",
      title: "Sign off the Acme statement of work",
      status: "todo",
      priority: "high",
      updatedAt: "2026-10-02T05:00:00.000Z",
    },
  ];
  return {
    companyId: FIXTURE_COMPANY_ID,
    generatedAt: "2026-10-02T05:00:00.000Z",
    count: decisions.length + assignedTasks.length,
    decisionCount: decisions.length,
    assignedTaskCount: assignedTasks.length,
    decisions,
    assignedTasks,
    overdueWaits: overrides.overdueWaits ?? [],
    expiredCards: overrides.expiredCards ?? [],
    blockingTasks: overrides.blockingTasks ?? [],
  };
}

const dismiss = vi.fn().mockResolvedValue({});
vi.mock("../api/inboxDismissals", () => ({ inboxDismissalsApi: { dismiss: (...args: unknown[]) => dismiss(...args) } }));

function render(node: ReactNode) {
  act(() => root.render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>));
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

describe("NeedsMeList (GRE-358)", () => {
  it("Inbox Mine: lists only the assigned tasks, with their own count, never decisions", () => {
    const data = needsMe();
    render(<NeedsMeList needsMe={{ ...data, overdueWaits: [], expiredCards: [] }} />);

    expect(container.querySelector('section[aria-label="Needs you"]')).toBeNull();
    const section = container.querySelector('section[aria-label="Assigned to you"]');
    expect(section!.querySelector("h2")?.textContent).toContain(String(data.assignedTaskCount));
    expect(section!.querySelectorAll("li")).toHaveLength(data.assignedTaskCount);
    expect(container.querySelector('a[href="/issues/GRE-9"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Decision");
  });

  it("Decisions and Focus: shows only assigned tasks, since cards are already on screen", () => {
    render(<NeedsMeList needsMe={needsMe()} />);

    const section = container.querySelector('section[aria-label="Assigned to you"]');
    expect(section).not.toBeNull();
    expect(section!.querySelectorAll("li")).toHaveLength(1);
    expect(container.textContent).toContain("Sign off the Acme statement of work");
    expect(container.textContent).not.toContain("Decision");
  });

  it("shows waits on the Desk under Overdue, with no second count", () => {
    const data = needsMe({
      assignedTasks: [],
      overdueWaits: [
        {
          id: "issue-7",
          identifier: "GRE-7",
          title: "Sign the contract",
          status: "blocked",
          priority: "high",
          updatedAt: "2026-10-01T05:00:00.000Z",
          assigneeAgentId: "agent-1",
          owner: "user",
          action: "John signs.",
          waitingSinceAt: "2026-09-30T03:00:00.000Z",
          waitingForMs: 48 * 60 * 60 * 1000,
          recheckWokenAt: "2026-10-01T03:00:00.000Z",
        },
      ],
    });
    render(<NeedsMeList needsMe={data} includeAssigned={false} />);
    const section = container.querySelector('section[aria-label="Overdue"]');
    expect(section).not.toBeNull();
    // The rows are part of the Decisions count above them: no number of their own.
    expect(section!.querySelector("h2")?.textContent).toBe("Overdue");
    expect(container.textContent).toContain("Waiting 2d");
    expect(container.querySelector('a[href="/issues/GRE-7"]')).not.toBeNull();
  });

  it("lists an agent's expired question under Overdue, linking to its task", () => {
    const data = needsMe({
      assignedTasks: [],
      expiredCards: [
        {
          interactionId: "card-1",
          id: "issue-12",
          identifier: "GRE-12",
          title: "Book the Acme interviews",
          question: "Which week suits you?",
          expiredAt: "2026-10-02T04:00:00.000Z",
        },
      ],
    });
    render(<NeedsMeList needsMe={data} includeAssigned={false} />);
    expect(container.querySelector('section[aria-label="Overdue"]')).not.toBeNull();
    const row = container.querySelector('[data-testid="needs-me-expired-card"]');
    expect(row?.textContent).toContain("Question expired");
    expect(row?.textContent).toContain("Which week suits you?");
    expect(row?.querySelector("a")?.getAttribute("href")).toBe("/issues/GRE-12");
  });

  it("clears expired questions one at a time or all at once", async () => {
    const card = (n: number) => ({
      interactionId: `card-${n}`,
      id: `issue-${n}`,
      identifier: `GRE-${n}`,
      title: `Task ${n}`,
      question: `Question ${n}?`,
      expiredAt: "2026-10-02T04:00:00.000Z",
    });
    render(<NeedsMeList needsMe={needsMe({ assignedTasks: [], expiredCards: [card(1), card(2), card(3)] })} includeAssigned={false} />);
    const one = container.querySelector('button[aria-label="Clear expired question: Question 1?"]') as HTMLButtonElement;
    await act(async () => one.click());
    expect(dismiss).toHaveBeenCalledWith(FIXTURE_COMPANY_ID, "interaction:card-1");
    expect(container.querySelectorAll('[data-testid="needs-me-expired-card"]')).toHaveLength(2);
    const all = [...container.querySelectorAll("button")].find((b) => b.textContent === "Clear 2 expired questions")!;
    await act(async () => all.click());
    expect(dismiss).toHaveBeenCalledWith(FIXTURE_COMPANY_ID, "interaction:card-3");
    expect(container.querySelectorAll('[data-testid="needs-me-expired-card"]')).toHaveLength(0);
  });

  it("leaves out a wait that has a decision card: the card is the one row and the one count", () => {
    const card = questionCard();
    const wait = {
      id: card.task!.id, identifier: card.task!.identifier, title: "Pick the release month", status: "blocked", priority: "high",
      updatedAt: "2026-10-01T05:00:00.000Z", assigneeAgentId: "agent-1", owner: "board" as const, action: "John picks the month.",
      waitingSinceAt: "2026-10-01T03:00:00.000Z", waitingForMs: 26 * 60 * 60 * 1000, recheckWokenAt: null,
    };
    render(<NeedsMeList needsMe={needsMe({ decisions: [card], assignedTasks: [], overdueWaits: [wait] })} includeAssigned={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("formats wait ages in days and hours", () => {
    const hour = 60 * 60 * 1000;
    expect(formatWaitAge(5 * hour)).toBe("5h");
    expect(formatWaitAge(24 * hour)).toBe("1d");
    expect(formatWaitAge(27 * hour + 59 * 60 * 1000)).toBe("1d 3h");
  });

  it("leaves assigned tasks out when asked, as on the Decisions page (GRE-586)", () => {
    render(<NeedsMeList needsMe={needsMe()} includeAssigned={false} />);
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing when nothing is assigned and decisions are left out", () => {
    render(<NeedsMeList needsMe={needsMe({ assignedTasks: [] })} />);
    expect(container.innerHTML).toBe("");
  });

  it("lists tasks the user is blocking in Decisions, with why", () => {
    const base = { identifier: "GRE-7", status: "todo", priority: "high", updatedAt: "2026-10-02T05:00:00.000Z" };
    render(
      <NeedsMeList
        includeAssigned={false}
        needsMe={needsMe({
          blockingTasks: [
            { ...base, id: "issue-7", title: "Approve the brief", blocksCount: 2, dueDate: null },
            { ...base, id: "issue-8", identifier: "GRE-8", title: "Send the invoice", blocksCount: 0, dueDate: "2026-11-10" },
          ],
        })}
      />,
    );
    const rows = [...container.querySelectorAll('[data-testid="needs-me-blocking-task"]')].map((row) => row.textContent);
    expect(rows).toEqual(["Blocks 2 tasksApprove the briefGRE-7", "Due 10 NovSend the invoiceGRE-8"]);
    expect(container.textContent).toContain("Waiting on you");
    expect(container.textContent).not.toContain("Sign off the Acme statement of work");
    expect(blockingLabel({ ...base, id: "x", title: "x", blocksCount: 1, dueDate: null })).toBe("Blocks 1 task");
  });
});
