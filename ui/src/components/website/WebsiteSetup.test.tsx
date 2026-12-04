// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebsiteProperty } from "@greatstone/shared";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const websiteApiMock = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn() }));
vi.mock("../../api/website", async () => {
  const actual = await vi.importActual<typeof import("../../api/website")>("../../api/website");
  return { ...actual, websiteApi: { ...actual.websiteApi, ...websiteApiMock } };
});

import { ConfirmProvider } from "../../context/ConfirmContext";
import { WebsiteDetailsForm } from "./WebsiteSetup";

const property = { id: "prop-1", name: "Greatstone", siteUrl: "https://greatstoneint.com" } as WebsiteProperty;

let container: HTMLDivElement;
let root: Root;
const onDone = vi.fn();
const onRemoved = vi.fn();

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <WebsiteDetailsForm companyId="co-1" property={property} onDone={onDone} onRemoved={onRemoved} />
        </ConfirmProvider>
      </QueryClientProvider>,
    );
  });
  await flush();
}

const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
// GRE-6976: the branded confirm box replaces window.confirm. The dialog is portalled, so look in the document.
const dialog = () => document.querySelector('[data-slot="confirm-dialog"]');
const dialogButton = (text: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
async function click(element: HTMLButtonElement | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await flush();
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();
  websiteApiMock.remove.mockResolvedValue({});
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("WebsiteDetailsForm", () => {
  it("asks in the branded dialog before removing a website: Cancel does nothing, Remove removes", async () => {
    await render();
    expect(dialog()).toBeNull();
    await click(button("Remove website"));
    expect(dialog()?.querySelector("h2")?.textContent).toBe('Remove "Greatstone" from the website list?');
    expect(dialog()?.textContent).toContain("Its reports go with it. The site itself is not touched.");
    await click(dialogButton("Cancel"));
    expect(websiteApiMock.remove).not.toHaveBeenCalled();
    expect(onRemoved).not.toHaveBeenCalled();

    await click(button("Remove website"));
    await click(dialogButton("Remove website"));
    expect(websiteApiMock.remove).toHaveBeenCalledWith("co-1", "prop-1");
    expect(onRemoved).toHaveBeenCalled();
  });
});
