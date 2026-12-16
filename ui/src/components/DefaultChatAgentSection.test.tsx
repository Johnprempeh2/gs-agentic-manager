// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DefaultChatAgentSection } from "./DefaultChatAgentSection";

const mockCompaniesApi = vi.hoisted(() => ({ update: vi.fn() }));
const mockAgentsApi = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("../api/companies", () => ({ companiesApi: mockCompaniesApi }));
vi.mock("../api/agents", () => ({ agentsApi: mockAgentsApi }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

const agents = [
  { id: "hermes", name: "Hermes Mac", role: "general", status: "idle", reportsTo: null },
  { id: "everest", name: "Everest", role: "general", status: "idle", reportsTo: null },
  { id: "keystone", name: "Keystone", role: "engineer", status: "idle", reportsTo: "everest" },
  { id: "memory", name: "Codex memory link", role: "general", status: "paused", reportsTo: null },
];

function select() {
  return document.getElementById("default-chat-agent") as HTMLSelectElement;
}

describe("DefaultChatAgentSection (GRE-8806)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockAgentsApi.list.mockResolvedValue(agents);
    mockCompaniesApi.update.mockImplementation(async (id: string, body: object) => ({ id, ...body }));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  async function render(defaultChatAgentId: string | null) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <DefaultChatAgentSection company={{ id: "company-1", defaultChatAgentId }} />
        </QueryClientProvider>,
      ),
    );
    await flushReact();
  }

  it("offers the team lead first and only agents that can chat", async () => {
    await render(null);
    const labels = [...select().options].map((option) => option.textContent);
    expect(labels).toEqual(["Team lead (Everest)", "Everest", "Hermes Mac", "Keystone"]);
    expect(select().value).toBe("");
  });

  it("saves the picked agent, and the team lead clears it", async () => {
    await render(null);
    await act(() => {
      select().value = "keystone";
      select().dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushReact();
    expect(mockCompaniesApi.update).toHaveBeenCalledWith("company-1", { defaultChatAgentId: "keystone" });

    await render("keystone");
    await act(() => {
      select().value = "";
      select().dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushReact();
    expect(mockCompaniesApi.update).toHaveBeenLastCalledWith("company-1", { defaultChatAgentId: null });
  });

  it("says why a paused choice is not used", async () => {
    await render("memory");
    expect(container.textContent).toContain("Codex memory link cannot chat now, so new chats open with Everest");
  });
});
