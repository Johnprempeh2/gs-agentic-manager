// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences } from "@greatstone/shared";
import { NotificationSettings, hourLabel } from "./NotificationSettings";

const server = vi.hoisted(() => ({
  prefs: null as NotificationPreferences | null,
  patches: [] as Array<Record<string, unknown>>,
  recent: [] as Array<{ id: string; title: string; body: string; url: string; sentAt: string }>,
}));

vi.mock("../api/notificationPreferences", () => ({
  notificationPreferencesApi: {
    get: async () => ({ ...server.prefs! }),
    update: async (_companyId: string, patch: Record<string, unknown>) => {
      server.patches.push(patch);
      server.prefs = { ...server.prefs!, ...patch } as NotificationPreferences;
      return { ...server.prefs };
    },
  },
}));
vi.mock("../api/push", () => ({ pushApi: { recent: async () => server.recent } }));
vi.mock("../hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ state: "off", error: null, enable: vi.fn(), disable: vi.fn(), sendTest: vi.fn() }),
}));
vi.mock("../context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("../context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: () => {} }) }));

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.prefs = { ...DEFAULT_NOTIFICATION_PREFERENCES, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  server.patches = [];
  server.recent = [];
  container = document.createElement("div");
  document.body.appendChild(container);
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <NotificationSettings />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const toggle = (label: string) => container.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`)!;

describe("NotificationSettings", () => {
  it("shows each choice in plain words, all on by default", async () => {
    await render();
    expect(container.textContent).toContain("Notifications are off for this computer.");
    for (const label of ["A decision needs me", "A task is given to me", "A task I asked for is done", "A deal is won or lost, or a client accepts", "An agent is stuck", "Someone messages a team chat I am in"]) {
      expect(toggle(label).getAttribute("aria-checked")).toBe("true");
    }
    expect(toggle("Use quiet hours").getAttribute("aria-checked")).toBe("false");
  });

  it("lists what reached the phone lately, each opening what it opened", async () => {
    server.recent = [{ id: "n1", title: "Deal won", body: "Acme rollout", url: "/GRE/pipelines/p1/cases/c1", sentAt: new Date(Date.now() - 5 * 60_000).toISOString() }];
    await render();
    await flush();
    const list = container.querySelector('[data-testid="recent-notifications"]')!;
    expect(list.textContent).toContain("Deal won");
    expect(list.textContent).toContain("Acme rollout");
    expect(list.querySelector("a")!.getAttribute("href")).toBe("/GRE/pipelines/p1/cases/c1");
  });

  it("says so when nothing has reached the phone yet", async () => {
    await render();
    await flush();
    expect(container.querySelector('[data-testid="recent-notifications"]')!.textContent).toContain("Nothing yet.");
  });

  it("pauses notifications for an hour and resumes them", async () => {
    await render();
    const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === text)!;
    const before = Date.now();
    await act(async () => { button("1 hour").click(); });
    await flush();
    const until = Date.parse(String(server.patches[0]?.pausedUntil));
    expect(until - before).toBeGreaterThanOrEqual(59 * 60 * 1000);
    expect(until - before).toBeLessThanOrEqual(61 * 60 * 1000);
    expect(container.textContent).toContain("Notifications paused until");

    await act(async () => { button("Resume now").click(); });
    await flush();
    expect(server.patches[1]).toEqual({ pausedUntil: null });
    expect(container.textContent).not.toContain("Notifications paused until");
    expect(button("Until tomorrow morning")).toBeTruthy();
  });

  it("saves a switch straight away", async () => {
    await render();
    await act(async () => { toggle("Someone messages a team chat I am in").click(); });
    await flush();
    expect(server.patches).toEqual([{ teamChat: false }]);
    expect(toggle("Someone messages a team chat I am in").getAttribute("aria-checked")).toBe("false");
  });

  it("turns quiet hours on from 22:00 to 07:00", async () => {
    await render();
    await act(async () => { toggle("Use quiet hours").click(); });
    await flush();
    expect(server.patches).toEqual([{ quietHoursStart: 22, quietHoursEnd: 7 }]);
    expect(container.textContent).toContain("From 22:00 to 07:00, your time.");
  });

  it("offers an evening wrap-up, off until chosen", async () => {
    await render();
    const label = "Send me an evening wrap-up";
    expect(toggle(label).getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle(label).click(); });
    await flush();
    expect(server.patches).toEqual([{ eveningSummary: true }]);
    expect(container.textContent).toContain("Every day at 18:00, your time.");
  });

  it("keeps weekends quiet when chosen", async () => {
    await render();
    const label = "Keep weekends quiet";
    expect(toggle(label).getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle(label).click(); });
    await flush();
    expect(server.patches).toEqual([{ quietWeekends: true }]);
    expect(container.textContent).toContain("Nothing is sent on Saturday or Sunday");
  });

  it("offers the weekly report on Monday mornings, off until chosen", async () => {
    await render();
    const label = "Send me the weekly report on Monday mornings";
    expect(toggle(label).getAttribute("aria-checked")).toBe("false");
    await act(async () => { toggle(label).click(); });
    await flush();
    expect(server.patches).toEqual([{ weeklyReport: true }]);
    expect(container.textContent).toContain("Every Monday at 08:00, your time.");
  });

  it("formats hours as a 24 hour clock", () => {
    expect(hourLabel(7)).toBe("07:00");
    expect(hourLabel(22)).toBe("22:00");
  });
});
