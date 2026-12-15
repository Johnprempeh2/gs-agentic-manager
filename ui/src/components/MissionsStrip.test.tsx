// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MissionSummary } from "@greatstone/shared";
import { MissionsStrip, missionNextLine } from "./MissionsStrip";

const list = vi.fn();
const standingOrders = vi.fn(async () => [] as unknown[]);
vi.mock("@/api/missions", () => ({
  missionsApi: { list: (...args: unknown[]) => list(...args), standingOrders: () => standingOrders() },
}));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => <a href={to} {...rest}>{children}</a>,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mission(extra: Partial<MissionSummary> = {}): MissionSummary {
  return {
    approvalId: "a1",
    status: "active",
    title: "Schengen visa for Paris",
    outcome: "Visa before 20 March",
    targetDate: "2027-03-06",
    userId: "u1",
    agentId: "everest",
    missionIssueId: "i1",
    missionIdentifier: "GRE-9001",
    checkIn: "every_2_days",
    nextCheckInAt: null,
    pausedUntil: null,
    doneAt: null,
    stepsDone: 1,
    stepsTotal: 4,
    nextStep: { key: "appointment", title: "Attend the appointment", owner: "person", dueDate: "2027-02-10", issueId: "s2", identifier: "GRE-9003", status: "todo" },
    steps: [],
    createdAt: "2026-12-11T10:00:00Z",
    ...extra,
  };
}

describe("missionNextLine", () => {
  it("names the next step, who does it and by when", () => {
    expect(missionNextLine(mission())).toBe("Next: Attend the appointment (You, by 10 Feb)");
    expect(missionNextLine(mission({ status: "proposed" }))).toBe("Waiting for your yes in chat");
    expect(missionNextLine(mission({ nextStep: null }))).toBe("Wrapping up");
    expect(missionNextLine(mission({ status: "paused", pausedUntil: "2027-01-05" }))).toBe("Paused until 5 Jan");
    expect(missionNextLine(mission({ status: "paused" }))).toBe("Paused until you say");
    expect(missionNextLine(mission({ status: "done", doneAt: "2027-03-02T10:00:00.000Z" }))).toBe("Done on 2 Mar");
  });
});

describe("MissionsStrip", () => {
  afterEach(() => list.mockReset());

  async function render() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(<QueryClientProvider client={client}><MissionsStrip /></QueryClientProvider>);
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    return { container, cleanup: () => { act(() => root.unmount()); container.remove(); } };
  }

  it("shows open missions with progress, linking to the mission or the plan", async () => {
    list.mockResolvedValue([
      mission(),
      mission({ approvalId: "a2", status: "proposed", title: "Move to a new flat", missionIssueId: null, missionIdentifier: null, stepsDone: 0, stepsTotal: 6 }),
      mission({ approvalId: "a3", status: "done", title: "Finished one", doneAt: "2026-12-12T10:00:00.000Z" }),
      mission({ approvalId: "a4", status: "cancelled", title: "Dropped one" }),
    ]);
    const { container, cleanup } = await render();
    const cards = container.querySelectorAll("[data-testid='mission-card']");
    expect(cards).toHaveLength(3);
    expect(cards[0]!.getAttribute("href")).toBe("/issues/GRE-9001");
    expect(cards[0]!.textContent).toContain("1/4");
    expect(cards[0]!.textContent).toContain("by 6 Mar");
    expect(cards[1]!.getAttribute("href")).toBe("/approvals/a2");
    expect(cards[2]!.textContent).toContain("Done on 12 Dec");
    expect(container.textContent).not.toContain("Dropped one");
    cleanup();
  });

  it("hides the On repeat button when there are no standing orders", async () => {
    list.mockResolvedValue([mission()]);
    const { container, cleanup } = await render();
    expect(container.querySelector("[data-testid='on-repeat-button']")).toBeNull();
    expect(container.querySelector("[data-testid='standing-orders']")).toBeNull();
    cleanup();
  });

  it("keeps standing orders behind an On repeat button that opens the list, even with no missions", async () => {
    list.mockResolvedValue([]);
    standingOrders.mockResolvedValueOnce([
      { routineId: "r1", title: "Friday leads summary", kind: "report", scheduleLabel: "Fridays at 5pm", userId: "u1", agentId: "e", status: "active", nextRunAt: null, lastTriggeredAt: null, createdAt: "2026-12-11T10:00:00Z" },
      { routineId: "r2", title: "Watch the inbox for client replies", kind: "watch", scheduleLabel: "Weekdays at 6pm", userId: "u1", agentId: "e", status: "active", nextRunAt: null, lastTriggeredAt: null, createdAt: "2026-12-11T10:00:00Z" },
      { routineId: "r3", title: "Old one", kind: "report", scheduleLabel: null, userId: "u1", agentId: "e", status: "cancelled", nextRunAt: null, lastTriggeredAt: null, createdAt: "2026-12-11T10:00:00Z" },
    ]);
    const { container, cleanup } = await render();
    const button = container.querySelector<HTMLButtonElement>("[data-testid='on-repeat-button']");
    expect(button?.textContent).toBe("On repeat2");
    // No pills in the strip: the orders are not on the page until the button opens.
    expect(container.textContent).not.toContain("Friday leads summary");
    expect(container.textContent).not.toContain("Missions");
    expect(document.body.querySelector("[data-testid='standing-orders']")).toBeNull();

    await act(async () => {
      button!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      button!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const rows = document.body.querySelectorAll("[data-testid='standing-orders'] li");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toBe("Friday leads summaryFridays at 5pm");
    expect(rows[1]!.textContent).toBe("Watch the inbox for client repliesWeekdays at 6pm");
    expect(rows[1]!.getAttribute("title")).toBe("Tells you only when it matters");
    cleanup();
  });

  it("shows nothing when there are no open missions", async () => {
    list.mockResolvedValue([]);
    const { container, cleanup } = await render();
    expect(container.querySelector("[data-testid='missions-strip']")).toBeNull();
    cleanup();
  });
});
