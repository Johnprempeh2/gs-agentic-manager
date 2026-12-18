// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyBrief as Brief } from "@greatstone/shared";
import { OPEN_ASK_EVEREST_EVENT, type OpenAskEverestDetail } from "../lib/ask-everest-events";
import { DailyBrief, catchUpPrompt, sinceLabel } from "./DailyBrief";

const server = vi.hoisted(() => ({ brief: null as Brief | null, opens: 0, dismissals: 0 }));

vi.mock("../api/notificationPreferences", () => ({
  dailyBriefApi: {
    open: async () => { server.opens += 1; return server.brief; },
    dismiss: async () => { server.dismissals += 1; return { dismissedOn: "2026-12-17" }; },
  },
}));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));

const task = (n: number, prefix: string) => ({ id: `${prefix}${n}`, identifier: `GRE-${n}`, title: `${prefix} task ${n}` });
const brief = (over: Partial<NonNullable<Brief["brief"]>> = {}): Brief => ({
  companyId: "company-1",
  localDate: "2026-12-17",
  since: "2026-12-16T18:30:00Z",
  brief: {
    needsYou: { count: 4, items: [1, 2, 3].map((n) => task(n, "Needs")) },
    finished: { count: 5, items: [1, 2, 3, 4, 5].map((n) => task(n, "Done")) },
    stuck: { count: 1, items: [task(1, "Stuck")] },
    ...over,
  },
});

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  Object.assign(server, { brief: brief(), opens: 0, dismissals: 0 });
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

async function render() {
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <DailyBrief />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

const section = (name: string) => container.querySelector(`section[aria-label="${name}"]`);
const button = (label: string) => [...container.querySelectorAll("button")].find((el) => el.textContent?.trim() === label || el.getAttribute("aria-label") === label)!;

describe("daily brief", () => {
  it("shows needs you, finished and stuck in that order, with counts and one line per task", async () => {
    await render();
    expect(server.opens).toBe(1);
    const headings = [...container.querySelectorAll("h3")].map((h) => h.textContent);
    expect(headings).toEqual(["Needs you", "Finished", "Stuck"]);
    expect(section("Needs you")?.textContent).toContain("4");
    expect(section("Needs you")?.querySelectorAll("li a[href^='/issues/']")).toHaveLength(3);
    expect(section("Needs you")?.textContent).toContain("See all 4");
    expect(section("Finished")?.querySelectorAll("li a[href^='/issues/']")).toHaveLength(5);
    expect(section("Finished")?.textContent).not.toContain("See all");
    expect(section("Stuck")?.textContent).toContain("Stuck task 1");
  });

  it("says when one section is empty, and shows one quiet line when all are", async () => {
    server.brief = brief({ stuck: { count: 0, items: [] } });
    await render();
    expect(section("Stuck")?.textContent).toContain("Nothing is stuck.");
    act(() => root?.unmount());

    server.brief = brief({ needsYou: { count: 0, items: [] }, finished: { count: 0, items: [] }, stuck: { count: 0, items: [] } });
    await render();
    expect(container.querySelector("[data-testid='daily-brief-quiet']")?.textContent).toContain("All quiet");
    expect(container.querySelectorAll("h3")).toHaveLength(0);
    expect(button("Catch me up")).toBeTruthy();
  });

  it("hides when dismissed and tells the server", async () => {
    await render();
    await act(async () => { button("Dismiss").click(); });
    expect(container.querySelector("[data-testid='daily-brief']")).toBeNull();
    expect(server.dismissals).toBe(1);
  });

  it("shows nothing when the server says it was dismissed today", async () => {
    server.brief = { ...brief(), brief: null };
    await render();
    expect(container.querySelector("[data-testid='daily-brief']")).toBeNull();
  });

  it("opens Everest with 'Catch me up since <last open>' typed in, not sent", async () => {
    const seen: OpenAskEverestDetail[] = [];
    const listener = (event: Event) => seen.push((event as CustomEvent<OpenAskEverestDetail>).detail);
    window.addEventListener(OPEN_ASK_EVEREST_EVENT, listener);
    await render();
    act(() => button("Catch me up").click());
    window.removeEventListener(OPEN_ASK_EVEREST_EVENT, listener);
    expect(seen).toEqual([{ draft: catchUpPrompt("2026-12-16T18:30:00Z") }]);
    expect(seen[0]!.question).toBeUndefined();
  });

  it("counts a return to the app as a new open", async () => {
    await render();
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(server.opens).toBe(2);
  });
});

describe("since label", () => {
  const now = new Date(2026, 11, 17, 9, 0);
  it("reads today, yesterday or the date, with the time", () => {
    expect(sinceLabel(new Date(2026, 11, 17, 7, 5).toISOString(), now)).toBe("today at 07:05");
    expect(sinceLabel(new Date(2026, 11, 16, 18, 30).toISOString(), now)).toBe("yesterday at 18:30");
    expect(sinceLabel(new Date(2026, 11, 14, 18, 30).toISOString(), now)).toBe("Mon 14 Dec at 18:30");
    expect(catchUpPrompt(new Date(2026, 11, 16, 18, 30).toISOString(), now)).toBe("Catch me up since yesterday at 18:30");
  });
});
