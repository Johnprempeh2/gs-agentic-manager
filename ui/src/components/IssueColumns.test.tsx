// @vitest-environment jsdom

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Issue } from "@greatstone/shared";
import {
  InboxIssueMetaLeading,
  InboxIssueTrailingColumns,
  IssueColumnPicker,
  issueColumnDescription,
} from "./IssueColumns";
import { TooltipProvider } from "@/components/ui/tooltip";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function act(callback: () => void): void {
  flushSync(callback);
}

function makeIssue(overrides: Partial<Issue>): Issue {
  return {
    id: "issue-id",
    identifier: "PAP-1",
    status: "in_progress",
    blockerAttention: false,
    ...overrides,
  } as unknown as Issue;
}

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
});

function renderLeading(element: React.ReactElement): string {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<TooltipProvider>{element}</TooltipProvider>));
  return container.textContent ?? "";
}

describe("IssueColumnPicker presentation options", () => {
  it("offers date group separators as a toggle in the Columns menu", () => {
    const onToggleDateGroupSeparators = vi.fn();
    renderLeading(
      <IssueColumnPicker
        availableColumns={["status", "id", "updated"]}
        visibleColumnSet={new Set(["status", "id", "updated"] as const)}
        onToggleColumn={() => undefined}
        showDateGroupSeparators
        onToggleDateGroupSeparators={onToggleDateGroupSeparators}
        onResetColumns={() => undefined}
        title="Choose which task columns stay visible"
        iconOnly
        rowPresentation="task"
      />,
    );

    const columnsButton = container?.querySelector<HTMLButtonElement>('button[aria-label="Columns"]');
    expect(columnsButton).not.toBeNull();
    act(() => columnsButton?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));

    const option = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'))
      .find((item) => item.textContent?.includes("Date group separators"));
    expect(option?.getAttribute("aria-checked")).toBe("true");

    act(() => option?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onToggleDateGroupSeparators).toHaveBeenCalledWith(false);
  });
});

describe("InboxIssueMetaLeading live state", () => {
  it("describes the canonical identifier at the trailing edge", () => {
    expect(issueColumnDescription("id", "task")).toContain("trailing edge");
    expect(issueColumnDescription("id", "legacy")).not.toContain("trailing edge");
  });

  it("shows the own Live chip for a running issue and never the subtree chip", () => {
    const text = renderLeading(
      <InboxIssueMetaLeading
        issue={makeIssue({ id: "child", identifier: "PAP-2", status: "in_progress" })}
        isLive
        subtreeLiveCount={3}
      />,
    );
    expect(text).toContain("Live");
    expect(text).not.toContain("live below");
  });

  it("shows Queued, not Live, when the task's run waits for its agent (GRE-2246)", () => {
    const text = renderLeading(
      <InboxIssueMetaLeading
        issue={makeIssue({ id: "gre-2019", identifier: "GRE-2019", status: "in_progress" })}
        isLive
        runState={{
          kind: "queued",
          runId: "run-2",
          agentId: "lintel",
          agentName: "Lintel",
          reason: { kind: "behind", blockingIssueId: "gre-2217", blockingRunId: "run-1", maxConcurrentRuns: 1 },
          position: 1,
          queueLength: 1,
        }}
        issueLabel={() => "GRE-2217"}
      />,
    );
    expect(text).toContain("Queued");
    expect(text).toContain("Behind GRE-2217 (Lintel runs 1 at a time)");
    expect(text).not.toContain("Live");
    expect(container!.querySelector(".animate-spin, .motion-safe\\:animate-spin")).toBeNull();
  });

  it("shows the distinct subtree chip for a done parent with live descendants", () => {
    const text = renderLeading(
      <InboxIssueMetaLeading
        issue={makeIssue({ id: "parent", identifier: "PAP-1", status: "done" })}
        isLive={false}
        subtreeLiveCount={2}
      />,
    );
    // The done parent must NOT borrow the running child's "Live" chip.
    expect(text).toContain("2 live below");
    expect(text).not.toMatch(/(^|[^a-z])Live([^a-z]|$)/);
  });

  it("can suppress the subtree chip when the status glyph already carries descendant liveness", () => {
    const text = renderLeading(
      <InboxIssueMetaLeading
        issue={makeIssue({ id: "parent", identifier: "PAP-1", status: "blocked" })}
        isLive={false}
        subtreeLiveCount={2}
        showSubtreeLiveChip={false}
      />,
    );
    expect(text).not.toContain("live below");
  });

  it("renders no live treatment when the issue and its subtree are idle", () => {
    const text = renderLeading(
      <InboxIssueMetaLeading
        issue={makeIssue({ id: "idle", identifier: "PAP-3", status: "done" })}
        isLive={false}
        subtreeLiveCount={0}
      />,
    );
    expect(text).not.toContain("Live");
    expect(text).not.toContain("live below");
  });
});

describe("InboxIssueTrailingColumns attribution", () => {
  it("renders a kicked off by column for agent creators with a character identity", () => {
    const text = renderLeading(
      <InboxIssueTrailingColumns
        issue={makeIssue({
          createdByAgentId: "agent-1",
          createdByUserId: null,
          updatedAt: new Date("2026-04-06T12:00:00.000Z"),
        })}
        columns={["kickedOffBy"]}
        projectName={null}
        projectColor={null}
        workspaceName={null}
        assigneeName={null}
        creatorAgentName="CodexCoder"
        currentUserId="user-1"
        parentIdentifier={null}
        parentTitle={null}
      />,
    );

    expect(text).toContain("CodexCoder");
    expect(container?.querySelector('[data-slot="agent-avatar"]')).not.toBeNull();
  });

  it("renders a kicked off by column for user creators", () => {
    const text = renderLeading(
      <InboxIssueTrailingColumns
        issue={makeIssue({
          createdByAgentId: null,
          createdByUserId: "user-1",
          updatedAt: new Date("2026-04-06T12:00:00.000Z"),
        })}
        columns={["kickedOffBy"]}
        projectName={null}
        projectColor={null}
        workspaceName={null}
        assigneeName={null}
        creatorUserName="Riley Board"
        currentUserId="user-1"
        parentIdentifier={null}
        parentTitle={null}
      />,
    );

    expect(text).toContain("Riley Board");
    expect(container?.querySelector('[data-shape="circle"]')).not.toBeNull();
  });

  it("attributes an agent-created issue to the transitive responsible user (circle, not agent square)", () => {
    const text = renderLeading(
      <InboxIssueTrailingColumns
        issue={makeIssue({
          createdByAgentId: "agent-1",
          createdByUserId: null,
          responsibleUserId: "user-2",
          updatedAt: new Date("2026-04-06T12:00:00.000Z"),
        })}
        columns={["kickedOffBy"]}
        projectName={null}
        projectColor={null}
        workspaceName={null}
        assigneeName={null}
        creatorAgentName="CodexCoder"
        creatorUserName="Morgan Product"
        viaAgentName="CodexCoder"
        currentUserId="user-1"
        parentIdentifier={null}
        parentTitle={null}
      />,
    );

    // The responsible user wins over the creating agent.
    expect(text).toContain("Morgan Product");
    expect(container?.querySelector('[data-shape="circle"]')).not.toBeNull();
    expect(container?.querySelector('[data-slot="agent-avatar"]')).toBeNull();
  });

  it("surfaces the responsible user for a routine execution with no creator", () => {
    const text = renderLeading(
      <InboxIssueTrailingColumns
        issue={makeIssue({
          createdByAgentId: null,
          createdByUserId: null,
          responsibleUserId: "user-2",
          updatedAt: new Date("2026-04-06T12:00:00.000Z"),
        })}
        columns={["kickedOffBy"]}
        projectName={null}
        projectColor={null}
        workspaceName={null}
        assigneeName={null}
        creatorUserName="Morgan Product"
        currentUserId="user-1"
        parentIdentifier={null}
        parentTitle={null}
      />,
    );

    expect(text).toContain("Morgan Product");
    expect(text).not.toContain("Unknown");
  });
});

describe("InboxIssueTrailingColumns project column", () => {
  it("falls back to the --project-none token when the project has no colour", () => {
    renderLeading(
      <InboxIssueTrailingColumns
        issue={makeIssue({ updatedAt: new Date("2026-04-06T12:00:00.000Z") })}
        columns={["project"]}
        projectName="Website"
        projectColor={null}
        workspaceName={null}
        assigneeName={null}
        currentUserId="user-1"
        parentIdentifier={null}
        parentTitle={null}
      />,
    );

    const dot = container?.querySelector<HTMLElement>("span.rounded-full");
    expect(dot?.style.backgroundColor).toBe("var(--project-none)");
    const pill = dot?.parentElement as HTMLElement;
    expect(pill.textContent).toContain("Website");
    // Contrast math still gets a parseable colour, so the text colour is always set.
    expect(pill.style.color).not.toBe("");
  });

  it("keeps the project's own colour when it has one", () => {
    renderLeading(
      <InboxIssueTrailingColumns
        issue={makeIssue({ updatedAt: new Date("2026-04-06T12:00:00.000Z") })}
        columns={["project"]}
        projectName="Website"
        projectColor="var(--status-task-done)"
        workspaceName={null}
        assigneeName={null}
        currentUserId="user-1"
        parentIdentifier={null}
        parentTitle={null}
      />,
    );

    const dot = container?.querySelector<HTMLElement>("span.rounded-full");
    expect(dot?.style.backgroundColor).toBe("var(--status-task-done)");
  });
});
