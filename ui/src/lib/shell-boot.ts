import { useSyncExternalStore } from "react";
import type { QueryFunction, QueryKey } from "@tanstack/react-query";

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
    // A page has painted: the shell requests that waited for it may go.
    noteLaneActivity();
    pumpShellLane();
  };
}

// --- The shell lane (GRE-8220) -----------------------------------------------
//
// When the gate opens, every badge and sidebar query starts at once: ~35 GETs
// handed to the browser in one tick. The browser sends six at a time and the
// server answers one at a time, so a navigation that starts a moment later (a
// click on a task while the list is still settling) queues its own requests
// behind the whole burst: +110 ms on an early click after W4.
//
// Shell queries wrap their fetch in the lane. It lets SHELL_LANE_WIDTH run at
// once, starts none while a page holds the gate for its first paint
// (holdShellBoot), and delivers a response that lands during such a hold only
// once the page has painted, so the requests a person is waiting for go first
// and the shell does not re-render in the page's first frames. The server is
// single-threaded, so the narrower lane costs the badges no throughput; they
// finish about when they did before.

/** Shell requests in flight at once. Three keeps the server busy and leaves the browser's six connections for the page. */
export const SHELL_LANE_WIDTH = 3;

/**
 * Most shell requests take the server under 10 ms. A few (needs-me, the chat
 * list, the skill list, the tour engine's files) take 100 ms or more, and a
 * click that lands while one of them is in flight waits for it, lane or no
 * lane. Those are marked heavy: they go after every light request, one at a
 * time, and only once the lane has been quiet for SHELL_HEAVY_QUIET_MS, so a
 * click in the moments after a page appears meets none of them, and a later
 * click meets at most one.
 */
export type ShellLaneOptions = {
  heavy?: boolean;
  /** Names the data so a page that shows it as content can claim it (see `claimShellLaneWork`). */
  key?: string;
};

/** Quiet time (no light request, no hold released, gate not just opened) before heavy work starts. */
export const SHELL_HEAVY_QUIET_MS = 1_000;
let heavyQuietMs = SHELL_HEAVY_QUIET_MS;

type LaneEntry = { key?: string; start: (claimed: boolean) => void };

let laneInFlight = 0;
const laneWaiting: LaneEntry[] = [];
const laneWaitingHeavy: LaneEntry[] = [];
let laneLastActivityAt = 0;
let heavyTimer: ReturnType<typeof setTimeout> | null = null;
// Keys a page is showing as its content right now, with how many pages want each.
const laneClaims = new Map<string, number>();

function noteLaneActivity(): void {
  laneLastActivityAt = Date.now();
}

function isClaimed(key: string | undefined): boolean {
  return key !== undefined && laneClaims.has(key);
}

/**
 * Shell data that a page shows as its content is page content while that page
 * is up: the Desk shows the needs-me list the sidebar badge only counts. A page
 * claims the key while mounted. Work with a claimed key starts at once, hold or
 * no hold, heavy or not, and anything already waiting under that key starts
 * now, so a click on Desk a moment after a cold open does not sit behind the
 * badge's quiet wait. Returns the release for effect cleanup.
 */
export function claimShellLaneWork(key: string): () => void {
  laneClaims.set(key, (laneClaims.get(key) ?? 0) + 1);
  for (const queue of [laneWaiting, laneWaitingHeavy]) {
    for (const entry of queue.filter((candidate) => candidate.key === key)) {
      queue.splice(queue.indexOf(entry), 1);
      entry.start(true);
    }
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (laneClaims.get(key) ?? 1) - 1;
    if (left <= 0) laneClaims.delete(key);
    else laneClaims.set(key, left);
  };
}

function deliverWhenUnheld(deliver: () => void): void {
  if (holds === 0) {
    deliver();
    return;
  }
  const unsubscribe = subscribeShellBootHolds(() => {
    if (holds > 0) return;
    unsubscribe();
    deliver();
  });
}

function pumpShellLane(): void {
  if (holds > 0) return;
  while (laneInFlight < SHELL_LANE_WIDTH && laneWaiting.length > 0) {
    laneWaiting.shift()?.start(false);
  }
  if (laneInFlight > 0 || laneWaiting.length > 0 || laneWaitingHeavy.length === 0) return;
  // A heavy request runs alone, once the lane has been quiet long enough.
  const quietFor = Date.now() - laneLastActivityAt;
  if (quietFor >= heavyQuietMs) {
    laneWaitingHeavy.shift()?.start(false);
    return;
  }
  if (heavyTimer === null) {
    heavyTimer = setTimeout(() => {
      heavyTimer = null;
      pumpShellLane();
    }, heavyQuietMs - quietFor);
  }
}

/** Tests and diagnostics: how many shell requests are waiting for a turn. */
export function shellLaneWaitingCount(): number {
  return laneWaiting.length + laneWaitingHeavy.length;
}

/**
 * Run `work` (a fetch) when a lane slot is free and no page is holding the gate.
 * Starts synchronously when it can, so an idle lane changes nothing. An aborted
 * `signal` while waiting drops the work and rejects like a cancelled fetch.
 */
export function runInShellLane<T>(work: () => T | Promise<T>, signal?: AbortSignal, options: ShellLaneOptions = {}): Promise<T> {
  const queue = options.heavy ? laneWaitingHeavy : laneWaiting;
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The operation was aborted.", "AbortError"));
      return;
    }
    const start = (claimed: boolean) => {
      signal?.removeEventListener("abort", onAbort);
      laneInFlight += 1;
      let result: Promise<T>;
      try {
        result = Promise.resolve(work());
      } catch (error) {
        result = Promise.reject(error);
      }
      // A response that lands while a page is painting is delivered once the
      // page has painted, so the shell's re-render does not share those frames.
      // The slot is freed at once; the lane stays closed by the hold anyway.
      // Claimed work is the page's own content: delivered the moment it lands.
      const deliver = claimed ? (done: () => void) => done() : deliverWhenUnheld;
      result
        .then(
          (value) => deliver(() => resolve(value)),
          (error) => deliver(() => reject(error)),
        )
        .finally(() => {
          laneInFlight -= 1;
          if (!options.heavy || claimed) noteLaneActivity();
          pumpShellLane();
        });
    };
    const entry: LaneEntry = { key: options.key, start };
    const onAbort = () => {
      const index = queue.indexOf(entry);
      if (index !== -1) queue.splice(index, 1);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    // A page is showing this data: it is the page's own request, so it starts now.
    if (isClaimed(options.key)) {
      start(true);
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    queue.push(entry);
    pumpShellLane();
  });
}

/**
 * Wrap a React Query `queryFn` so its request goes through the shell lane.
 * The query's own cancellation (its `signal`) still applies while it waits.
 */
export function shellLaneQueryFn<T, TKey extends QueryKey = QueryKey>(
  queryFn: QueryFunction<T, TKey>,
  options?: ShellLaneOptions,
): QueryFunction<T, TKey> {
  return (context) => runInShellLane(() => queryFn(context), context.signal, options);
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
  // The gate opening starts the light requests; heavy work waits for quiet after them.
  noteLaneActivity();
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

/**
 * Tests only: how long heavy shell work waits for a quiet lane. Component tests
 * that check a badge, not the lane's timing, set it to 0 so the badge's request
 * runs at once; `shell-boot.test.tsx` covers the wait itself.
 */
export function setShellHeavyQuietMsForTests(ms: number): void {
  heavyQuietMs = ms;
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
  laneInFlight = 0;
  laneWaiting.length = 0;
  laneWaitingHeavy.length = 0;
  laneLastActivityAt = 0;
  laneClaims.clear();
  heavyQuietMs = SHELL_HEAVY_QUIET_MS;
  if (heavyTimer !== null) {
    clearTimeout(heavyTimer);
    heavyTimer = null;
  }
}
