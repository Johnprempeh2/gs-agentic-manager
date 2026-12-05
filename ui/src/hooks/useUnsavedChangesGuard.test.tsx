// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/context/ConfirmContext";
import {
  discardChangesOptions,
  historyRestoreDelta,
  restoreHistoryEntry,
  useUnsavedChangesGuard,
} from "./useUnsavedChangesGuard";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS = discardChangesOptions("test form");

function Harness({ dirty }: { dirty: boolean }) {
  useUnsavedChangesGuard(dirty, OPTIONS);
  return <div>guarded editor</div>;
}

function dialog(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>("[data-slot='confirm-dialog']");
}

function dialogButton(label: string): HTMLButtonElement {
  const button = [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) throw new Error(`No "${label}" button in the confirm dialog`);
  return button;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useUnsavedChangesGuard", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let link: HTMLAnchorElement;
  let linkDefaultActions: MouseEvent[];

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    link = document.createElement("a");
    link.href = "/agents/dashboard";
    link.textContent = "Agents";
    document.body.appendChild(link);
    // jsdom does not navigate; count the clicks that reach the link unblocked.
    linkDefaultActions = [];
    link.addEventListener("click", (event) => {
      if (!event.defaultPrevented) linkDefaultActions.push(event);
    });
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    link.remove();
    container.remove();
    vi.restoreAllMocks();
  });

  function render(dirty: boolean) {
    root ??= createRoot(container);
    act(() => {
      root!.render(
        <ConfirmProvider>
          <Harness dirty={dirty} />
        </ConfirmProvider>,
      );
    });
  }

  function clickLink(): MouseEvent {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      link.dispatchEvent(event);
    });
    return event;
  }

  it("lets an in-app link click through with no dialog when the editor is clean", () => {
    render(false);

    const event = clickLink();

    expect(event.defaultPrevented).toBe(false);
    expect(dialog()).toBeNull();
    expect(linkDefaultActions).toHaveLength(1);
  });

  it("holds a dirty in-app link click and shows the branded dialog with the editor's wording", async () => {
    render(true);

    const event = clickLink();
    await flush();

    expect(event.defaultPrevented).toBe(true);
    expect(linkDefaultActions).toHaveLength(0);
    expect(dialog()?.textContent).toContain("Discard unsaved test form changes?");
    expect(dialog()?.textContent).toContain("Your test form changes have not been saved.");
    expect(dialogButton("Discard changes")).toBeTruthy();
  });

  it("keeps the page when the dialog is cancelled", async () => {
    render(true);

    clickLink();
    await flush();
    await act(async () => {
      dialogButton("Cancel").click();
    });
    await flush();

    expect(linkDefaultActions).toHaveLength(0);
    expect(dialog()?.getAttribute("data-state") ?? "closed").not.toBe("open");
  });

  it("replays the navigation exactly once when the dialog is confirmed", async () => {
    render(true);

    clickLink();
    await flush();
    await act(async () => {
      dialogButton("Discard changes").click();
    });
    await flush();

    expect(linkDefaultActions).toHaveLength(1);
    expect(dialog()?.getAttribute("data-state") ?? "closed").not.toBe("open");
  });

  it("ignores modified clicks, new-tab links and same-page links", () => {
    render(true);

    const modified = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
    act(() => {
      link.dispatchEvent(modified);
    });
    expect(modified.defaultPrevented).toBe(false);

    link.target = "_blank";
    const newTab = clickLink();
    expect(newTab.defaultPrevented).toBe(false);
    link.target = "";

    link.href = window.location.href;
    const samePage = clickLink();
    expect(samePage.defaultPrevented).toBe(false);

    expect(dialog()).toBeNull();
  });

  it("warns on beforeunload only while dirty", () => {
    render(true);

    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);

    render(false);

    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);
  });

  it("resolves the returned confirm helper to true without a dialog when clean", async () => {
    let confirmLeave: (() => Promise<boolean>) | null = null;
    function Probe() {
      confirmLeave = useUnsavedChangesGuard(false, OPTIONS);
      return null;
    }
    root = createRoot(container);
    act(() => {
      root!.render(
        <ConfirmProvider>
          <Probe />
        </ConfirmProvider>,
      );
    });

    await expect(confirmLeave!()).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });
});

describe("history restore helpers", () => {
  it("restores the prior history entry when Back or Forward navigation is rejected", () => {
    expect(historyRestoreDelta(4, 2)).toBe(2);
    expect(historyRestoreDelta(2, 4)).toBe(-2);
    expect(historyRestoreDelta(2, 2)).toBeNull();
    expect(historyRestoreDelta(undefined, 1)).toBeNull();
  });

  it("restores the guarded URL when React Router history indexes are unavailable", () => {
    const history = {
      go: vi.fn(),
      pushState: vi.fn(),
    };
    const currentState = { key: "agent-config" };

    expect(restoreHistoryEntry(history, {
      index: undefined,
      state: currentState,
      url: "https://paperclip.test/agents/eng/secrets",
    }, undefined)).toBe(false);
    expect(history.pushState).toHaveBeenCalledWith(
      currentState,
      "",
      "https://paperclip.test/agents/eng/secrets",
    );
    expect(history.go).not.toHaveBeenCalled();
  });
});
