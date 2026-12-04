// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Integrations, connectionState, describeImport, mailboxState } from "./Integrations";
import { outboundState, webhookState } from "./Integrations";

const mocks = vi.hoisted(() => ({
  listConnections: vi.fn(),
  listMailboxes: vi.fn(),
  listActivity: vi.fn(),
  listHooks: vi.fn(),
  feedStatus: vi.fn(),
  listOutbound: vi.fn(),
}));

vi.mock("@/api/tools", () => ({ toolsApi: { listConnections: mocks.listConnections } }));
vi.mock("@/api/activity", () => ({ activityApi: { list: mocks.listActivity } }));
vi.mock("@/api/mailboxes", () => ({ mailboxesApi: { list: mocks.listMailboxes } }));
vi.mock("@/api/inboundTaskHooks", () => ({ inboundTaskHooksApi: { list: mocks.listHooks } }));
vi.mock("@/components/InboundTaskHooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/InboundTaskHooks")>()),
  InboundTaskHooksDialog: () => null,
}));
vi.mock("@/api/outboundWebhooks", () => ({ outboundWebhooksApi: { list: mocks.listOutbound } }));
vi.mock("@/components/OutboundWebhooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/OutboundWebhooks")>()),
  OutboundWebhooksDialog: () => null,
}));
vi.mock("@/components/IntegrationKeysPanel", () => ({ IntegrationKeysPanel: () => null }));
vi.mock("@/components/DataExport", () => ({ DataExportPanel: () => null }));
vi.mock("@/api/calendar", () => ({ calendarApi: { feedStatus: mocks.feedStatus } }));
vi.mock("@/components/CalendarFeed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/CalendarFeed")>()),
  CalendarFeedDialog: () => null,
}));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: () => {} }) }));
vi.mock("@/pages/apps/AppLogo", () => ({ AppLogo: () => null }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const connection = (slug: string, values: Record<string, unknown> = {}) => ({
  id: `conn-${slug}`,
  name: slug,
  status: "active",
  enabled: true,
  healthStatus: "ok",
  config: { sourceTemplateKey: slug },
  transportConfig: { sourceTemplateKey: slug },
  ...values,
});

describe("Integrations", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.listConnections.mockReset();
    mocks.listMailboxes.mockReset();
    mocks.listActivity.mockReset();
    mocks.listActivity.mockResolvedValue([]);
    mocks.listHooks.mockResolvedValue([]);
    mocks.feedStatus.mockResolvedValue({ enabled: false, lastFetchedAt: null });
    mocks.listOutbound.mockResolvedValue([]);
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
          <MemoryRouter>
            <Integrations />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }

  function card(slug: string) {
    return container.querySelector(`[data-testid=integration-${slug}]`) as HTMLElement;
  }

  it("shows each integration's status and the right button", async () => {
    mocks.listConnections.mockResolvedValue({
      connections: [
        connection("pipedrive"),
        connection("notion", { status: "draft" }),
        connection("slack", { enabled: false }),
      ],
    });
    mocks.listMailboxes.mockResolvedValue([{ id: "m1", address: "ben@example.test", healthStatus: "ok" }]);
    mocks.listActivity.mockResolvedValue([
      {
        id: "a1",
        action: "organisation.import_completed",
        createdAt: new Date().toISOString(),
        details: { source: "pipedrive", organisations: { created: 3, updated: 0, errors: 0 }, contacts: { created: 1, updated: 0, errors: 0 } },
      },
    ]);
    await render();
    expect(mocks.listActivity).toHaveBeenCalledWith("company-1", { action: ["organisation.import_completed"], limit: 20 });
    expect(card("pipedrive").textContent).toContain("3 organisations and 1 person added");
    expect(card("hubspot").textContent).toContain("Not connected");
    expect(card("hubspot").querySelector("a[href='/organisations']")?.textContent).toBe("Upload export");

    expect(card("pipedrive").textContent).toContain("Connected");
    expect(card("pipedrive").querySelector("a[href='/apps/conn-pipedrive']")?.textContent).toBe("Manage");
    expect(card("pipedrive").textContent).toContain("No API key? Upload a Pipedrive export");

    expect(card("notion").textContent).toContain("Setup not finished");
    expect(card("notion").querySelector("a[href*='resume=conn-notion']")?.textContent).toBe("Finish setup");

    expect(card("slack").textContent).toContain("Turned off");

    expect(card("google-calendar").textContent).toContain("Not connected");
    expect(card("google-calendar").textContent).toContain("preview programme");
    expect(card("google-calendar").querySelector("a[href='/apps/connect?source=google-calendar']")?.textContent).toBe("Connect");

    expect(card("mailboxes").textContent).toContain("1 inbox: ben@example.test");
    expect(card("mailboxes").querySelector("a[href='/apps/mailboxes']")?.textContent).toBe("Manage");
  });

  it("puts adding a company AI key on this page, opening the API key setup", async () => {
    await render();
    const panel = container.querySelector("[data-testid=integrations-ai-keys]");
    expect(panel?.textContent).toContain("AI keys for agents");
    const hrefs = [...(panel?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/apps/connect?source=anthropic&method=ai-api_key");
    expect(hrefs).toContain("/apps/connect?source=openai&method=ai-api_key");
    expect(hrefs).toContain("/company/settings/members?tab=ai-access");
  });

  it("shows a HubSpot file import as imported, with what came in", async () => {
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listMailboxes.mockResolvedValue([]);
    mocks.listActivity.mockResolvedValue([
      { id: "a2", action: "organisation.import_completed", createdAt: new Date().toISOString(), details: { source: "hubspot", deals: { created: 2 } } },
    ]);
    await render();
    expect(card("hubspot").textContent).toContain("Imported from a file");
    expect(card("hubspot").textContent).toContain("2 deals added");
  });

  it("shows a connection's problem in words", async () => {
    mocks.listConnections.mockResolvedValue({
      connections: [connection("slack", { healthStatus: "failed", healthMessage: "Slack refused the token." })],
    });
    mocks.listMailboxes.mockResolvedValue([]);
    await render();
    expect(card("slack").textContent).toContain("Needs attention");
    expect(card("slack").textContent).toContain("Problem: Slack refused the token.");
  });

  it("describes an import in one sentence", () => {
    const event = {
      createdAt: new Date(),
      details: {
        organisations: { created: 2, updated: 1, errors: 0 },
        contacts: { created: 0, updated: 4, errors: 1 },
        deals: { created: 1, updated: 0, errors: 0 },
        activities: { created: 0, updated: 0, errors: 0 },
      },
    };
    expect(describeImport(event, "5 minutes ago")).toBe(
      "Last import 5 minutes ago: 2 organisations and 1 deal added; 1 organisation and 4 people updated. 1 row could not be imported.",
    );
    expect(describeImport({ createdAt: new Date(), details: {} }, "today")).toBe("Last import today: nothing new.");
  });

  it("says what a Pipedrive re-import changed and how much it left as it was", () => {
    const event = {
      createdAt: new Date(),
      details: {
        source: "pipedrive",
        organisations: { created: 0, updated: 1, skipped: 40, errors: 0 },
        contacts: { created: 0, updated: 0, skipped: 90, errors: 0 },
        products: { created: 1, updated: 0, skipped: 5, errors: 0 },
        leads: { created: 2, updated: 0, skipped: 0, errors: 0 },
        participants: { created: 0, updated: 3, skipped: 10, errors: 0 },
        errorCount: 0,
      },
    };
    expect(describeImport(event, "just now")).toBe(
      "Last import just now: 1 product and 2 leads added; 1 organisation and 3 people on deals updated; 145 unchanged.",
    );
  });

  it("shows the incoming webhook with what came in", async () => {
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listMailboxes.mockResolvedValue([]);
    mocks.listHooks.mockResolvedValue([
      { id: "h1", name: "Website form", path: "/api/inbound/tasks/ith_1", enabled: true, useCount: 3, lastUsedAt: new Date().toISOString(), lastError: null, lastErrorAt: null },
    ]);
    await render();
    expect(card("webhook").textContent).toContain("Connected");
    expect(card("webhook").textContent).toContain("Website form: 3 tasks created");
    expect(card("webhook").textContent).toContain("Manage");
  });

  it("works out the webhook state", () => {
    const hook = (values: Record<string, unknown>) => ({ enabled: true, lastUsedAt: null, lastErrorAt: null, ...values });
    expect(webhookState([])).toBe("not_connected");
    expect(webhookState([hook({ enabled: false })] as never)).toBe("off");
    expect(webhookState([hook({ lastErrorAt: "2026-10-16T02:00:00Z" })] as never)).toBe("attention");
    expect(webhookState([hook({ lastErrorAt: "2026-10-16T01:00:00Z", lastUsedAt: "2026-10-16T02:00:00Z" })] as never)).toBe("connected");
  });

  it("shows outbound webhooks and their last send", async () => {
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listMailboxes.mockResolvedValue([]);
    mocks.listOutbound.mockResolvedValue([
      { id: "o1", name: "Slack #ops", maskedUrl: "https://hooks.slack.com/…ABCD", events: ["task.done"], enabled: true, lastDeliveryAt: new Date().toISOString(), lastDeliveryOk: false, lastError: "The address answered 404", createdAt: new Date().toISOString() },
    ]);
    await render();
    expect(card("outbound-webhook").textContent).toContain("Needs attention");
    expect(card("outbound-webhook").textContent).toContain("Slack #ops: Last send failed");
    expect(card("outbound-webhook").textContent).toContain("Manage");
  });

  it("works out the outbound webhook state", () => {
    expect(outboundState([])).toBe("not_connected");
    expect(outboundState([{ enabled: false }] as never)).toBe("off");
    expect(outboundState([{ enabled: true, lastDeliveryOk: null }] as never)).toBe("connected");
    expect(outboundState([{ enabled: true, lastDeliveryOk: false }] as never)).toBe("attention");
  });

  it("shows the deadlines calendar feed as off until turned on", async () => {
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listMailboxes.mockResolvedValue([]);
    await render();
    expect(card("calendar-feed").textContent).toContain("Turned off");
    expect(card("calendar-feed").textContent).toContain("Turn on");
  });

  it("says what the page and each built-in integration is for, and marks the tour stops", async () => {
    mocks.listConnections.mockResolvedValue({ connections: [] });
    mocks.listMailboxes.mockResolvedValue([]);
    await render();
    expect(container.querySelector("[data-testid=integrations-purpose]")?.textContent).toContain("move your work in and out of GSAM");
    for (const slug of ["webhook", "outbound-webhook", "calendar-feed", "hubspot", "notion"]) {
      expect(container.querySelector(`[data-testid=integration-${slug}-purpose]`)?.textContent).toMatch(/^Use it when /);
    }
    for (const stop of ["integrations-apps", "integrations-builtin", "integrations-export", "integrations-keys"]) {
      expect(container.querySelector(`[data-tour=${stop}]`)).not.toBeNull();
    }
  });

  it("works out states from connection and mailbox health", () => {
    expect(connectionState(null)).toBe("not_connected");
    expect(connectionState(connection("x", { healthStatus: "failed" }) as never)).toBe("attention");
    expect(mailboxState([])).toBe("not_connected");
    expect(mailboxState([{ healthStatus: "error" }] as never)).toBe("attention");
    expect(mailboxState([{ healthStatus: "error" }, { healthStatus: "ok" }] as never)).toBe("connected");
  });
});
