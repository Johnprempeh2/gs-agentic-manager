// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectFocus, ProjectFocusItem } from "@greatstone/shared";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProjectMyWork } from "./ProjectMyWork";

const mockIssuesApi = vi.hoisted(() => ({ getProjectFocus: vi.fn(), follow: vi.fn(), unfollow: vi.fn(), listFollows: vi.fn() }));

vi.mock("../../api/issues", () => ({ issuesApi: mockIssuesApi }));
vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function item(id: string, title: string, overrides: Partial<ProjectFocusItem> = {}): ProjectFocusItem {
  return {
    issue: {
      id,
      identifier: `GRE-${id}`,
      title,
      status: "in_progress",
      priority: "medium",
      originKind: "manual",
      updatedAt: new Date("2026-12-16T09:00:00Z"),
    },
    lastTouchedAt: new Date("2026-12-16T09:00:00Z"),
    pinned: false,
    nextStep: { kind: "agent_working", text: "Mica is working on it", onYou: false },
    lastMessage: null,
    ...overrides,
  };
}

describe("ProjectMyWork", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockIssuesApi.getProjectFocus.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render(data: ProjectFocus) {
    mockIssuesApi.getProjectFocus.mockResolvedValue(data);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <ProjectMyWork companyId="company-1" projectId="project-1" projectRef="launch" />
          </TooltipProvider>
        </QueryClientProvider>,
      );
    });
    for (let index = 0; index < 5; index += 1) {
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      });
    }
  }

  it("puts the last task first with what it needs and a way back into its chat", async () => {
    await render({
      projectId: "project-1",
      recent: [
        item("1", "Write the brief", {
          lastMessage: { author: "Mica", excerpt: "Draft two is up for you", at: new Date("2026-12-16T08:00:00Z") },
        }),
        item("2", "Pick the logo"),
      ],
      pinned: [item("3", "Website", { pinned: true })],
      needsYou: [item("4", "Sign the contract", { nextStep: { kind: "your_move", text: "Your move: it is assigned to you", onYou: true } })],
    });

    expect(mockIssuesApi.getProjectFocus).toHaveBeenCalledWith("company-1", "project-1");
    const hero = container.querySelector("[data-focus-continue]")!;
    expect(hero.textContent).toContain("Pick up where you left off");
    expect(hero.textContent).toContain("Write the brief");
    expect(hero.textContent).toContain("Mica is working on it");
    expect(hero.textContent).toContain("Draft two is up for you");
    expect(hero.querySelector("[data-focus-continue-button]")?.getAttribute("href")).toBe("/issues/GRE-1?view=task");

    const sections = [...container.querySelectorAll("[data-focus-section]")].map((section) => section.getAttribute("data-focus-section"));
    expect(sections).toEqual(["focus-needs-you", "focus-pinned", "focus-recent"]);
    expect(container.querySelector("[data-focus-section='focus-recent']")?.textContent).toContain("Pick the logo");
    expect(container.querySelector("[data-focus-section='focus-recent']")?.textContent).not.toContain("Write the brief");
    expect(container.querySelector("[data-focus-whole-project] a[href='/projects/launch/tree']")).not.toBeNull();
  });

  it("explains how to fill it when there is nothing of yours yet", async () => {
    await render({ projectId: "project-1", recent: [], pinned: [], needsYou: [] });
    expect(container.querySelector("[data-focus-empty]")?.textContent).toContain("Nothing of yours here yet");
    expect(container.querySelector("[data-focus-whole-project]")).not.toBeNull();
  });
});
