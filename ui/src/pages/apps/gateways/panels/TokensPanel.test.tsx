// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { ToolMcpGatewayToken, ToolMcpGatewayWithTokens } from "@greatstone/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TokensPanel } from "./TokensPanel";

const createGatewayTokenMock = vi.hoisted(() => vi.fn());
const revokeGatewayTokenMock = vi.hoisted(() => vi.fn());
const pushToastMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/tools", () => ({
  toolsApi: {
    createGatewayToken: (...args: unknown[]) => createGatewayTokenMock(...args),
    revokeGatewayToken: (...args: unknown[]) => revokeGatewayTokenMock(...args),
  },
}));

vi.mock("@/context/ToastContext", () => ({
  useToast: () => ({ pushToast: pushToastMock }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// Radix checkboxes measure themselves; jsdom has no ResizeObserver.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

async function flushReact() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
  }
}

function token(overrides: Partial<ToolMcpGatewayToken> = {}): ToolMcpGatewayToken {
  return {
    id: "token-1",
    companyId: "company-1",
    gatewayId: "gateway-1",
    name: "cto-cursor",
    tokenPrefix: "pcgw_live_8x4Pa",
    subjectType: "gateway_client",
    subjectId: null,
    clientLabel: "Cursor",
    ownerNote: "Local IDE",
    allowedActions: ["tools/list", "tools/call"],
    expiresAt: "2026-09-01T00:00:00.000Z",
    expiryOverrideReason: null,
    expiryOverrideByUserId: null,
    expiryOverrideByAgentId: null,
    expiryOverrideAt: null,
    lastUsedAt: null,
    revokedAt: null,
    createdByAgentId: null,
    createdByUserId: "user-1",
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function gateway(overrides: Partial<ToolMcpGatewayWithTokens> = {}): ToolMcpGatewayWithTokens {
  return {
    id: "gateway-1",
    companyId: "company-1",
    gatewayPublicId: "gw",
    name: "CTO agents",
    displaySlug: "cto-agents",
    slug: "cto-agents",
    description: null,
    status: "active",
    profileId: "profile-1",
    defaultProfileMode: "gateway_only",
    contextScopeType: "none",
    contextScopeId: null,
    agentId: null,
    projectId: null,
    issueId: null,
    approvalIssueId: null,
    endpointPath: "/g/cto-agents/mcp",
    authConfig: {} as ToolMcpGatewayWithTokens["authConfig"],
    headerPolicy: {} as ToolMcpGatewayWithTokens["headerPolicy"],
    metadataPolicy: {} as ToolMcpGatewayWithTokens["metadataPolicy"],
    onDemandToolsConfig: {} as ToolMcpGatewayWithTokens["onDemandToolsConfig"],
    metadata: null,
    createdByAgentId: null,
    createdByUserId: "user-1",
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    tokens: [],
    clientSnippets: [],
    ...overrides,
  };
}

describe("TokensPanel", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(new Date("2026-06-16T12:00:00.000Z").getTime());
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    flushSync(() => root?.unmount());
    container.remove();
    // Radix portals the revoke dialog onto body; clear leftovers between tests.
    document.body.querySelectorAll("[data-slot='alert-dialog-portal']").forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  async function render(node: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container);
    await act(async () => {
      root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
    });
    await flushReact();
  }

  // Buttons are looked up on body because the revoke dialog is portalled out of `container`.
  function clickButton(label: string) {
    const button = [...document.body.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === label,
    );
    if (!button) throw new Error(`Button "${label}" not found`);
    return act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function revokeDialog() {
    return document.body.querySelector<HTMLElement>("[data-slot='alert-dialog-content']");
  }

  function revokeInput() {
    return document.body.querySelector<HTMLInputElement>('input[aria-label="Type the token name to confirm"]');
  }

  function pressEscape() {
    const target = document.activeElement ?? document.body;
    return act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  }

  function clickButtonContaining(label: string) {
    const button = [...container.querySelectorAll("button")].find(
      (el) => el.textContent?.includes(label),
    );
    if (!button) throw new Error(`Button containing "${label}" not found`);
    return act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function actionCheckbox(action: string) {
    const box = container.querySelector<HTMLButtonElement>(`button[role="checkbox"][aria-label="${action}"]`);
    if (!box) throw new Error(`Checkbox ${action} not found`);
    return box;
  }

  function setInput(selectorText: string, value: string) {
    const input = document.body.querySelector<HTMLInputElement>(selectorText);
    if (!input) throw new Error(`Input ${selectorText} not found`);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    return act(async () => {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("masks existing tokens and never renders the full secret at rest", async () => {
    await render(<TokensPanel companyId="company-1" gateway={gateway({ tokens: [token()] })} />);
    expect(container.textContent).not.toContain("pcgw_live_8x4Pa•••");
    expect(container.textContent).toContain("fresh one-hour runtime token");
    expect(container.textContent).toContain("one run may leave two revoked rows");

    await clickButtonContaining("Token history");
    expect(container.textContent).toContain("pcgw_live_8x4Pa•••");
    expect(container.textContent).toContain("Active");
  });

  function formInput(form: HTMLFormElement, label: string) {
    const field = [...form.querySelectorAll("label")].find((el) => el.textContent?.includes(label));
    const input = field?.querySelector<HTMLInputElement>("input");
    if (!input) throw new Error(`Input "${label}" not found`);
    return input;
  }

  it("autofills a token name, falls back to it when the client label is empty, and reveals the token once", async () => {
    const created = { ...token({ id: "new-token" }), token: "pcgw_live_FULLSECRETVALUE" };
    createGatewayTokenMock.mockResolvedValue(created);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    await render(<TokensPanel companyId="company-1" gateway={gateway()} />);

    await clickButton("Issue token");
    const form = container.querySelector("form");
    if (!form) throw new Error("token form not found");
    const nameInput = formInput(form, "Token name");
    expect(nameInput.value).toMatch(/^cto-agents-\d{12}$/);
    expect(formInput(form, "Client label").value).toBe("");
    expect(form.textContent).not.toContain("Also used as the client label");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flushReact();

    expect(createGatewayTokenMock).toHaveBeenCalledTimes(1);
    expect(createGatewayTokenMock).toHaveBeenCalledWith(
      "company-1",
      "gateway-1",
      expect.objectContaining({
        name: nameInput.value,
        clientLabel: nameInput.value,
        ownerNote: "",
        allowedActions: ["tools/list", "tools/call"],
      }),
    );
    expect(container.textContent).toContain("New token: copy now");
    // Reveal-once banner shows the full value immediately after creation.
    expect(container.textContent).toContain("pcgw_live_FULLSECRETVALUE");

    await clickButton("Copy");
    expect(writeText).toHaveBeenCalledWith("pcgw_live_FULLSECRETVALUE");
  });

  it("issues a token with a client label that differs from its name (GRE-7562)", async () => {
    createGatewayTokenMock.mockResolvedValue({ ...token({ id: "new-token" }), token: "pcgw_live_FULLSECRETVALUE" });
    await render(<TokensPanel companyId="company-1" gateway={gateway()} />);

    await clickButton("Issue token");
    const form = container.querySelector("form");
    if (!form) throw new Error("token form not found");
    const labelInput = formInput(form, "Client label");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    setter?.call(labelInput, "  Cursor on John's laptop  ");
    await act(async () => {
      labelInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const name = formInput(form, "Token name").value;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flushReact();

    expect(createGatewayTokenMock).toHaveBeenCalledWith(
      "company-1",
      "gateway-1",
      expect.objectContaining({ name, clientLabel: "Cursor on John's laptop" }),
    );
  });

  it("shows the client label on a token row only when it differs from the name (GRE-7562)", async () => {
    await render(
      <TokensPanel
        companyId="company-1"
        gateway={gateway({
          tokens: [
            token({ id: "labelled", name: "cto-cursor", clientLabel: "Cursor" }),
            token({ id: "same", name: "cto-plain", clientLabel: "cto-plain", createdAt: "2026-05-01T00:00:00.000Z" }),
          ],
        })}
      />,
    );
    await clickButtonContaining("Token history");

    const table = container.querySelector("table");
    if (!table) throw new Error("token table not found");
    const rows = [...table.querySelectorAll("tbody tr")];
    expect(rows[0]?.textContent).toContain("Client: Cursor");
    expect(rows[0]?.textContent).toContain("Local IDE");
    expect(rows[1]?.textContent).not.toContain("Client:");
  });

  it("issues a list-only token when tools/call is turned off, and keeps the last action on (GRE-7561)", async () => {
    createGatewayTokenMock.mockResolvedValue({
      ...token({ id: "new-token", allowedActions: ["tools/list"] }),
      token: "pcgw_live_LISTONLY",
    });
    await render(<TokensPanel companyId="company-1" gateway={gateway()} />);

    await clickButton("Issue token");
    const listBox = actionCheckbox("tools/list");
    const callBox = actionCheckbox("tools/call");
    expect(listBox.getAttribute("aria-checked")).toBe("true");
    expect(callBox.getAttribute("aria-checked")).toBe("true");

    await act(async () => callBox.click());
    expect(actionCheckbox("tools/call").getAttribute("aria-checked")).toBe("false");
    // tools/list is now the only action, so it cannot be turned off.
    expect(actionCheckbox("tools/list").disabled).toBe(true);

    const form = container.querySelector("form");
    if (!form) throw new Error("token form not found");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flushReact();

    expect(createGatewayTokenMock).toHaveBeenCalledWith(
      "company-1",
      "gateway-1",
      expect.objectContaining({ allowedActions: ["tools/list"] }),
    );
  });

  it("shows each token's allowed actions in the history (GRE-7561)", async () => {
    await render(
      <TokensPanel
        companyId="company-1"
        gateway={gateway({ tokens: [token({ id: "list-only", name: "reader", allowedActions: ["tools/list"] })] })}
      />,
    );
    await clickButtonContaining("Token history");
    const cells = [...container.querySelectorAll("td")].map((cell) => cell.textContent);
    expect(cells).toContain("tools/list");
    expect(cells).not.toContain("tools/list, tools/call");
  });

  it("gates revoke behind a typed confirmation matching the token name", async () => {
    revokeGatewayTokenMock.mockResolvedValue(token({ revokedAt: "2026-06-16T12:00:00.000Z" }));
    await render(<TokensPanel companyId="company-1" gateway={gateway({ tokens: [token()] })} />);

    await clickButtonContaining("Token history");
    await clickButton("Revoke");
    const confirmButton = [...document.body.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === "Revoke token",
    ) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);

    await setInput('input[aria-label="Type the token name to confirm"]', "cto-cursor");
    expect(confirmButton.disabled).toBe(false);

    await clickButton("Revoke token");
    await flushReact();
    expect(revokeGatewayTokenMock).toHaveBeenCalledWith("company-1", "token-1");
  });

  it("opens the revoke confirm as the shared alert dialog with a linked title and focus inside (GRE-7303)", async () => {
    await render(<TokensPanel companyId="company-1" gateway={gateway({ tokens: [token()] })} />);
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await clickButtonContaining("Token history");
    await clickButton("Revoke");
    await flushReact();

    const dialog = revokeDialog();
    if (!dialog) throw new Error("revoke dialog not found");
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    const titleId = dialog.getAttribute("aria-labelledby");
    expect(titleId).toBeTruthy();
    expect(document.getElementById(titleId!)?.textContent).toBe("Revoke this token?");
    // Focus lands on the typed-name field and stays inside the dialog.
    expect(document.activeElement).toBe(revokeInput());
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes the revoke confirm on Escape and clears the typed name (GRE-7303)", async () => {
    await render(<TokensPanel companyId="company-1" gateway={gateway({ tokens: [token()] })} />);

    await clickButtonContaining("Token history");
    await clickButton("Revoke");
    await flushReact();
    await setInput('input[aria-label="Type the token name to confirm"]', "cto-cur");
    expect(revokeInput()?.value).toBe("cto-cur");

    await pressEscape();
    await flushReact();
    expect(revokeDialog()).toBeNull();
    expect(revokeGatewayTokenMock).not.toHaveBeenCalled();

    // Reopening starts with an empty field, so a half-typed name never carries over.
    await clickButton("Revoke");
    await flushReact();
    expect(revokeDialog()).not.toBeNull();
    expect(revokeInput()?.value).toBe("");
  });

  it("paginates the folded token log and labels past expiry as expired", async () => {
    const tokens = Array.from({ length: 11 }, (_, index) => token({
      id: `token-${index}`,
      name: `client-${index}`,
      tokenPrefix: `pcgw_${index}`,
      expiresAt: index === 0 ? "2026-06-01T00:00:00.000Z" : "2026-09-01T00:00:00.000Z",
      revokedAt: index === 0 ? "2026-06-10T00:00:00.000Z" : null,
      createdAt: new Date(Date.UTC(2026, 5, index + 1)).toISOString(),
    }));
    await render(<TokensPanel companyId="company-1" gateway={gateway({ tokens })} />);

    expect(container.textContent).not.toContain("client-10");
    await clickButtonContaining("Token history");
    expect(container.textContent).toContain("Page 1 of 2");
    expect(container.textContent).toContain("client-10");
    expect(container.textContent).not.toContain("client-0");

    const next = container.querySelector<HTMLButtonElement>('button[aria-label="Next token page"]');
    if (!next) throw new Error("next token page button not found");
    await act(async () => next.click());

    expect(container.textContent).toContain("Page 2 of 2");
    expect(container.textContent).toContain("client-0");
    expect(container.textContent).toContain("Expired");
    expect(container.textContent).not.toContain("Expires 2 months ago");
  });
});
