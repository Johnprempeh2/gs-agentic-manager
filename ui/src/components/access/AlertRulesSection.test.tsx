// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CompanyMember } from "@/api/access";
import { AlertRulesSection, alertRuleStatusLine } from "./AlertRulesSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/api/alertRules", () => ({ alertRulesApi: mocks }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// The checkboxes measure themselves; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const member = (id: string, name: string, status: CompanyMember["status"] = "active") =>
  ({ id: `m-${id}`, principalType: "user", principalId: id, status, user: { id, name, email: null, image: null } }) as unknown as CompanyMember;
const members = [member("ben", "Ben That"), member("john", "John"), member("gone", "Old Hand", "archived")];

const rule = {
  id: "r1",
  name: "Ben's big actions",
  watchedUserId: "ben",
  actionGroups: ["answers", "money"],
  notifyUserId: "john",
  throttleMinutes: 5,
  enabled: true,
  pendingCount: 0,
  lastNotifiedAt: null,
  notifyCount: 0,
  lastError: null,
  createdAt: "2026-12-14T21:00:00Z",
};

describe("AlertRulesSection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    for (const fn of Object.values(mocks)) fn.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function flush() {
    for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }

  const button = (label: string) =>
    [...document.body.querySelectorAll("button")].find((element) => element.textContent?.trim() === label) as HTMLButtonElement;

  function choose(selector: string, value: string) {
    const select = document.body.querySelector(selector) as HTMLSelectElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    act(() => {
      setter.call(select, value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  async function render() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <AlertRulesSection companyId="company-1" members={members} />
        </QueryClientProvider>,
      );
    });
    await flush();
  }

  it("adds an alert for a chosen person with every kind of action ticked", async () => {
    mocks.list.mockResolvedValue([]);
    mocks.create.mockResolvedValue(rule);
    await render();
    expect(document.body.textContent).toContain("No alerts yet.");
    const options = [...document.body.querySelectorAll("#alert-watched option")].map((option) => option.textContent);
    expect(options).toEqual(["Choose a person", "Ben That", "John"]);
    expect(button("Add alert").disabled).toBe(true);
    choose("#alert-watched", "ben");
    choose("#alert-notify", "john");
    await act(async () => { button("Add alert").click(); });
    await flush();
    expect(mocks.create).toHaveBeenCalledWith("company-1", {
      name: "Ben That's big actions",
      watchedUserId: "ben",
      notifyUserId: "john",
      actionGroups: ["answers", "tasks", "money", "website", "agents_connections", "outside"],
    });
  });

  it("lists a rule in words", async () => {
    mocks.list.mockResolvedValue([rule]);
    await render();
    const item = document.body.querySelector("[data-testid='alert-rule-r1']")!;
    expect(item.textContent).toContain("When Ben That: answers a question card or approval; touches money: orders, refunds, prices, licences.");
    expect(item.textContent).toContain("Tell John, at most once every 5 minutes.");
    expect(item.textContent).toContain("Nothing sent yet.");
  });

  it("words the status", () => {
    expect(alertRuleStatusLine({ ...rule, enabled: false } as never)).toContain("Turned off");
    expect(alertRuleStatusLine({ ...rule, lastError: "chat closed" } as never)).toBe("Last message failed: chat closed");
    expect(alertRuleStatusLine({ ...rule, pendingCount: 2 } as never)).toBe("Nothing sent yet. 2 more waiting to go out together.");
  });
});
