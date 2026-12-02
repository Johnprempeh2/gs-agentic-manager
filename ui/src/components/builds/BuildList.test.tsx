// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Build } from "@/api/builds";

const openNewIssue = vi.fn();
const setBuild = vi.fn(async () => ({ build: true, changed: true }));
const listBuilds = vi.fn(async () => ({ builds: [build()] }));
const listCompact = vi.fn(async () => [
  { id: "i-9", identifier: "GRE-9", title: "Northwind CICE demo", status: "done" },
  { id: "i-1", identifier: "GRE-1", title: "Already a build", status: "done" },
]);

vi.mock("@/api/builds", () => ({ buildsApi: { list: () => listBuilds(), set: (...args: unknown[]) => setBuild(...(args as [])) } }));
vi.mock("@/api/prototypes", () => ({ prototypesApi: { list: async () => ({ prototypes: [] }) } }));
vi.mock("@/api/issues", () => ({ issuesApi: { listCompact: () => listCompact() } }));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue }) }));
vi.mock("@/context/ToastContext", () => ({ useOptionalToastActions: () => null }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));

import { BuildsSection } from "./BuildList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function build(overrides: Partial<Build> = {}): Build {
  return {
    issue: { id: "i-1", identifier: "GRE-1", title: "Northwind prototype: Survey features", status: "done" },
    project: { id: "pr-1", name: "Northwind" },
    previewImagePath: "/api/attachments/att-1/content",
    url: "https://northwind-preview.example.invalid",
    urlLabel: "Live link",
    source: "marked",
    owner: { type: "agent", id: "a-1", name: "Lintel" },
    tasks: { total: 3, open: 1 },
    workProductCount: 22,
    updatedAt: "2026-11-29T10:00:00.000Z",
    ...overrides,
  };
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root!.render(
    <QueryClientProvider client={client}>
      <MemoryRouter><BuildsSection companyId="c-1" projectId="pr-1" /></MemoryRouter>
    </QueryClientProvider>,
  ));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Northwind prototype"));
}

const button = (label: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.includes(label))!;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("BuildsSection", () => {
  it("says so when a build has no preview yet", async () => {
    listBuilds.mockResolvedValueOnce({ builds: [build({ previewImagePath: null, url: null })] });
    await render();
    expect(document.querySelector("img")).toBeNull();
    expect(document.body.textContent).toContain("No preview yet");
  });

  it("shows each build with its tasks and live link", async () => {
    await render();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Prototypes and builds");
    expect(text).toContain("3 tasks, 1 open");
    expect(text).toContain("Lintel");
    const links = [...document.querySelectorAll('a[href="https://northwind-preview.example.invalid"]')];
    expect(links.map((link) => link.textContent)).toContain("Live link");
    expect(document.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/att-1/content");
  });

  it("adds a task under the build as a subtask in the same project", async () => {
    await render();
    await act(async () => button("Add task").click());
    expect(openNewIssue).toHaveBeenCalledWith({
      projectId: "pr-1",
      parentId: "i-1",
      parentIdentifier: "GRE-1",
      parentTitle: "Northwind prototype: Survey features",
    });
  });

  it("marks another project task as a build, leaving out the ones already listed", async () => {
    await render();
    await act(async () => button("Mark a task as a build").click());
    await vi.waitFor(() => expect(document.querySelectorAll("select option").length).toBe(2));
    const select = document.querySelector<HTMLSelectElement>("select")!;
    expect([...select.options].map((option) => option.textContent)).toEqual(["Choose a task", "GRE-9 Northwind CICE demo"]);
    await act(async () => {
      select.value = "i-9";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => [...document.querySelectorAll("button")].find((item) => item.textContent === "Add")!.click());
    expect(setBuild).toHaveBeenCalledWith("c-1", "i-9", true);
  });
});
