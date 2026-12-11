import { useSyncExternalStore } from "react";

/**
 * The shell boot gate (GRE-8197).
 *
 * On a cold open the sidebar's badge queries (needs-me, dashboard summary,
 * approvals, join requests, the unread-updates issue list, heartbeats, agents)
 * used to start in the same tick as the page's own requests. The server is
 * single-threaded, so those ~35 requests queued ahead of the task the person
 * asked for. The gate holds them until the first page has painted and its
 * queries have settled; `ShellBootProbe` (rendered next to the route) opens it.
 *
 * It opens once per document. Later navigations never close it, so warm
 * navigation keeps every badge live and the counts stay correct once loaded.
 */

/** A page that keeps fetching (a long poll, a slow server) still gets its badges after this. */
export const PAGE_SETTLE_MAX_WAIT_MS = 2_000;
/** Upper bound on waiting for the browser to go idle once the page's queries are done. */
export const IDLE_MAX_WAIT_MS = 500;
/** If no page ever reports in (a failed page file, a route outside the probe), open anyway. */
export const SHELL_SETTLE_HARD_FALLBACK_MS = 5_000;

let settled = false;
let hardFallback: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

// Pages that paint after their queries settle (the task page paints its thread
// two frames after the data is in) hold the gate until that paint, so the
// badge requests and their responses do not land in those frames (GRE-8208).
let holds = 0;
const holdListeners = new Set<() => void>();

/** Keep the gate closed until the returned function is called. Harmless once the gate is open. */
export function holdShellBoot(): () => void {
  holds += 1;
  for (const listener of holdListeners) listener();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    for (const listener of holdListeners) listener();
  };
}

export function hasShellBootHolds(): boolean {
  return holds > 0;
}

export function subscribeShellBootHolds(listener: () => void): () => void {
  holdListeners.add(listener);
  return () => {
    holdListeners.delete(listener);
  };
}

/** True while a page is holding the gate for its first paint. */
export function useShellBootHeld(): boolean {
  return useSyncExternalStore(subscribeShellBootHolds, hasShellBootHolds, hasShellBootHolds);
}

export function isShellSettled(): boolean {
  return settled;
}

/** Open the gate. Safe to call more than once. */
export function markShellSettled(): void {
  if (hardFallback) {
    clearTimeout(hardFallback);
    hardFallback = null;
  }
  if (settled) return;
  settled = true;
  for (const listener of listeners) listener();
}

export function subscribeShellSettled(listener: () => void): () => void {
  listeners.add(listener);
  // The first subscriber is the shell mounting: start the hard fallback so a
  // page that never reports in cannot leave the badges empty.
  if (!settled && !hardFallback && typeof window !== "undefined") {
    hardFallback = setTimeout(markShellSettled, SHELL_SETTLE_HARD_FALLBACK_MS);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** True once the first page has painted and settled; true for good after that. */
export function useShellSettled(): boolean {
  return useSyncExternalStore(subscribeShellSettled, isShellSettled, isShellSettled);
}

/**
 * Run `task` once the browser is idle after the current paint, or after
 * IDLE_MAX_WAIT_MS at the latest. Returns a cancel function for effect cleanup.
 */
export function scheduleWhenIdle(task: () => void): () => void {
  if (typeof window === "undefined") {
    task();
    return () => undefined;
  }
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(task, { timeout: IDLE_MAX_WAIT_MS });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(task, 0);
  return () => window.clearTimeout(id);
}

/** Tests only: close the gate again (module state otherwise lives for the document). */
export function resetShellBootForTests(): void {
  if (hardFallback) {
    clearTimeout(hardFallback);
    hardFallback = null;
  }
  settled = false;
  listeners.clear();
  holds = 0;
  holdListeners.clear();
}
