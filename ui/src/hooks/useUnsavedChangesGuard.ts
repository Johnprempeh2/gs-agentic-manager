import { useCallback, useEffect, useRef } from "react";
import { useConfirm, type ConfirmOptions } from "@/context/ConfirmContext";

/**
 * One branded "you have unsaved changes" guard for every editor (GRE-7415).
 *
 * While `dirty` is true the hook:
 * - warns before the tab reloads or closes (`beforeunload`);
 * - holds any same-origin in-app link click, asks with the branded confirm
 *   dialog, and replays the click once when the person confirms;
 * - holds Back/Forward (`popstate`), restores the current history entry so
 *   React Router does not unmount the editor, and replays the traversal once
 *   when confirmed.
 *
 * It returns `confirmLeave`, which resolves `true` when the editor is clean or
 * the person confirmed, so callers can guard their own programmatic
 * navigations (tab changes, Cancel buttons, action menus) with the same dialog.
 *
 * Ownership rule: exactly one guard per editor. A child editor that reports its
 * dirty state to a parent (for example through `onDirtyChange`) must leave the
 * guard to that parent, otherwise the person is asked twice.
 */

/** Same wording everywhere: the subject names what is unsaved. */
export function discardChangesOptions(subject: string): ConfirmOptions {
  return {
    title: `Discard unsaved ${subject} changes?`,
    description: `Your ${subject} changes have not been saved.`,
    confirmLabel: "Discard changes",
    tone: "destructive",
  };
}

export const DISCARD_CHANGES_OPTIONS: ConfirmOptions = {
  title: "Discard unsaved changes?",
  description: "Your changes have not been saved.",
  confirmLabel: "Discard changes",
  tone: "destructive",
};

export function historyRestoreDelta(currentIndex: unknown, nextIndex: unknown): number | null {
  if (typeof currentIndex !== "number" || typeof nextIndex !== "number") return null;
  const delta = currentIndex - nextIndex;
  return delta === 0 ? null : delta;
}

export function restoreHistoryEntry(
  history: Pick<History, "go" | "pushState">,
  currentEntry: { index: unknown; state: unknown; url: string },
  nextIndex: unknown,
): boolean {
  const restoreDelta = historyRestoreDelta(currentEntry.index, nextIndex);
  if (restoreDelta === null) {
    // Some legacy URL-cleanup paths erased React Router's history index. A
    // fresh copy of the guarded entry is the only safe way to return without
    // letting Router consume the unindexed destination and discard the form.
    history.pushState(currentEntry.state, "", currentEntry.url);
    return false;
  }

  history.go(restoreDelta);
  return true;
}

// The confirmed click is replayed synchronously through `anchor.click()`.
// Module-wide so that, should two guards ever be live at once, the replay
// passes both instead of raising a second dialog.
let replayingNavigation = false;

function isGuardedAnchorClick(event: MouseEvent): HTMLAnchorElement | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target && anchor.target !== "_self") return null;

  const nextUrl = new URL(anchor.href, window.location.href);
  const currentUrl = new URL(window.location.href);
  if (nextUrl.origin !== currentUrl.origin) return null;
  if (
    nextUrl.pathname === currentUrl.pathname &&
    nextUrl.search === currentUrl.search &&
    nextUrl.hash === currentUrl.hash
  ) {
    return null;
  }
  return anchor;
}

export function useUnsavedChangesGuard(
  dirty: boolean,
  confirmOptions: ConfirmOptions = DISCARD_CHANGES_OPTIONS,
): () => Promise<boolean> {
  const confirmAction = useConfirm();
  // Read through a ref so an inline options object does not re-arm the effects.
  const confirmOptionsRef = useRef(confirmOptions);
  confirmOptionsRef.current = confirmOptions;
  // Set for the one history traversal replayed after the dialog is confirmed.
  const popStateBypassRef = useRef(false);

  // The branded dialog cannot block like window.confirm, so this resolves.
  const confirmLeave = useCallback(async () => {
    if (!dirty) return true;
    return confirmAction(confirmOptionsRef.current);
  }, [confirmAction, dirty]);

  useEffect(() => {
    if (!dirty) return;

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }

    // Capture phase on the document so the click is held before React Router's
    // <Link> handler runs. On confirm the same click is replayed with a
    // one-time bypass.
    function handleDocumentClick(event: MouseEvent) {
      if (replayingNavigation) return;
      const anchor = isGuardedAnchorClick(event);
      if (!anchor) return;
      event.preventDefault();
      event.stopPropagation();
      void confirmLeave().then((confirmed) => {
        if (!confirmed) return;
        replayingNavigation = true;
        try {
          anchor.click();
        } finally {
          replayingNavigation = false;
        }
      });
    }

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleDocumentClick, true);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleDocumentClick, true);
    };
  }, [confirmLeave, dirty]);

  useEffect(() => {
    if (!dirty) return;

    // BrowserRouter updates after popstate. Run first in the capture phase so a
    // rejected Back/Forward navigation can be restored before React Router
    // consumes it and unmounts the route-backed editor.
    const currentEntry = {
      index: window.history.state?.idx,
      state: window.history.state,
      url: window.location.href,
    };
    let restoring = false;

    function handlePopState(event: PopStateEvent) {
      if (restoring) {
        restoring = false;
        return;
      }

      if (popStateBypassRef.current) {
        popStateBypassRef.current = false;
        return;
      }

      event.stopImmediatePropagation();
      const targetIndex: unknown = event.state?.idx;
      restoring = restoreHistoryEntry(window.history, currentEntry, targetIndex);
      void confirmLeave().then((confirmed) => {
        if (!confirmed) return;
        if (typeof targetIndex !== "number" || typeof currentEntry.index !== "number") return;
        const delta = targetIndex - currentEntry.index;
        if (delta === 0) return;
        popStateBypassRef.current = true;
        window.history.go(delta);
      });
    }

    window.addEventListener("popstate", handlePopState, true);
    return () => window.removeEventListener("popstate", handlePopState, true);
  }, [confirmLeave, dirty]);

  return confirmLeave;
}
