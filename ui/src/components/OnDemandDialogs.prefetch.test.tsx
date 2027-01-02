// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Its own file: the prefetch is once per page load, and so is the module mock below.
const loads = vi.hoisted(() => ({ newIssueDialog: 0 }));
let pathname = "/GRE/issues";

vi.mock("../context/DialogContext", () => ({
  useDialog: () => ({ newIssueOpen: false, newProjectOpen: false, newGoalOpen: false, newAgentOpen: false, onboardingOpen: false }),
}));
vi.mock("@/lib/router", () => ({ useLocation: () => ({ pathname }) }));
vi.mock("./NewIssueDialog", () => {
  loads.newIssueDialog += 1;
  return { NewIssueDialog: () => null };
});

const { OnDemandCreateDialogs, NEW_ISSUE_DIALOG_PREFETCH_DELAY_MS } = await import("./OnDemandDialogs");

describe("New task dialog prefetch", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  // GRE-10170: on a slow runner the 3 s wait ran out while a task was opening from
  // the list, and the dialog's 7 files counted against the warm open's budget.
  it("restarts its quiet wait on navigation, so it does not land inside a task open", async () => {
    await act(async () => root.render(<OnDemandCreateDialogs />));
    await act(async () => vi.advanceTimersByTime(NEW_ISSUE_DIALOG_PREFETCH_DELAY_MS - 500));

    pathname = "/GRE/issues/GRE-1";
    await act(async () => root.render(<OnDemandCreateDialogs />));
    await act(async () => vi.advanceTimersByTime(NEW_ISSUE_DIALOG_PREFETCH_DELAY_MS - 500));
    expect(loads.newIssueDialog).toBe(0);

    await act(async () => vi.advanceTimersByTime(500));
    await vi.waitFor(() => expect(loads.newIssueDialog).toBe(1));

    pathname = "/GRE/inbox";
    await act(async () => root.render(<OnDemandCreateDialogs />));
    await act(async () => vi.advanceTimersByTime(NEW_ISSUE_DIALOG_PREFETCH_DELAY_MS * 2));
    expect(loads.newIssueDialog).toBe(1);
  });
});
