import { useSyncExternalStore } from "react";
import { holdShellBoot } from "./shell-boot";

export const ISSUE_DETAIL_NAVIGATE_MARK = "issue-detail:navigate";
export const ISSUE_DETAIL_HEADER_PAINT_MARK = "issue-detail:header-paint";
export const ISSUE_DETAIL_CONTENT_PAINT_MARK = "issue-detail:content-paint";
export const ISSUE_DETAIL_HEADER_MEASURE = "issue-detail:navigate→header-paint";
export const ISSUE_DETAIL_CONTENT_MEASURE = "issue-detail:navigate→content-paint";

let issueDetailNavigationGeneration = 0;

declare global {
  interface Window {
    __GSAM_ISSUE_DETAIL_NAVIGATE_START__?: number;
  }
}

function supportsPerformanceMarks(): boolean {
  return typeof window !== "undefined" && typeof performance !== "undefined" && typeof performance.mark === "function";
}

/**
 * Whether the task page has painted its thread for the current navigation.
 *
 * The side panel (6,000 lines of properties UI and a dozen requests) and the
 * page's secondary lists used to render and fetch in the same task as the
 * thread, and the thread waited for them (GRE-8208). They now follow this
 * flag, which flips once the content-paint mark is placed, or after
 * CONTENT_PAINT_FALLBACK_MS if the thread never reports (an error page).
 * Always true where marks are unavailable, and in unit tests.
 */
export const CONTENT_PAINT_FALLBACK_MS = 2_000;
const alwaysPainted = !supportsPerformanceMarks() || import.meta.env.MODE === "test";
let contentPainted = alwaysPainted;
let paintFallback: ReturnType<typeof setTimeout> | null = null;
let releaseShellBoot: (() => void) | null = null;
const paintListeners = new Set<() => void>();

function setContentPainted(painted: boolean): void {
  if (paintFallback) {
    clearTimeout(paintFallback);
    paintFallback = null;
  }
  if (!painted && !alwaysPainted) {
    paintFallback = setTimeout(() => setContentPainted(true), CONTENT_PAINT_FALLBACK_MS);
    // The shell's badge requests wait for this paint too (lib/shell-boot).
    releaseShellBoot ??= holdShellBoot();
  }
  const next = alwaysPainted || painted;
  if (next) {
    releaseShellBoot?.();
    releaseShellBoot = null;
  }
  if (next === contentPainted) return;
  contentPainted = next;
  for (const listener of paintListeners) listener();
}

export function isIssueDetailContentPainted(): boolean {
  return contentPainted;
}

/**
 * Say that a thread paint is coming, so the shell's badge requests wait for it.
 * Called at boot for a cold task URL (the task's own requests, started by the
 * page before the app's code ran, may already be answered when the shell
 * mounts) and on a plain click on a task link (the route commits only once the
 * router's transition renders, GRE-8220). The page's navigation effect takes
 * over from here; a navigation that never arrives lets go after
 * CONTENT_PAINT_FALLBACK_MS.
 */
export function expectIssueDetailContentPaint(): void {
  setContentPainted(false);
}

export function subscribeIssueDetailContentPainted(listener: () => void): () => void {
  paintListeners.add(listener);
  return () => {
    paintListeners.delete(listener);
  };
}

/** True once the thread of the task on screen has painted; false again when a new task starts loading. */
export function useIssueDetailContentPainted(): boolean {
  return useSyncExternalStore(subscribeIssueDetailContentPainted, isIssueDetailContentPainted, isIssueDetailContentPainted);
}

export function beginIssueDetailNavigation(): void {
  issueDetailNavigationGeneration += 1;
  setContentPainted(false);
  if (!supportsPerformanceMarks()) return;

  performance.clearMarks(ISSUE_DETAIL_NAVIGATE_MARK);
  performance.clearMarks(ISSUE_DETAIL_HEADER_PAINT_MARK);
  performance.clearMarks(ISSUE_DETAIL_CONTENT_PAINT_MARK);
  performance.clearMeasures(ISSUE_DETAIL_HEADER_MEASURE);
  performance.clearMeasures(ISSUE_DETAIL_CONTENT_MEASURE);

  const externallyCapturedStart = window.__GSAM_ISSUE_DETAIL_NAVIGATE_START__;
  delete window.__GSAM_ISSUE_DETAIL_NAVIGATE_START__;
  performance.mark(ISSUE_DETAIL_NAVIGATE_MARK, {
    startTime: typeof externallyCapturedStart === "number" ? externallyCapturedStart : performance.now(),
  });
}

export function scheduleIssueDetailPaintMeasure(
  markName: typeof ISSUE_DETAIL_HEADER_PAINT_MARK | typeof ISSUE_DETAIL_CONTENT_PAINT_MARK,
  measureName: typeof ISSUE_DETAIL_HEADER_MEASURE | typeof ISSUE_DETAIL_CONTENT_MEASURE,
): void {
  const isContent = markName === ISSUE_DETAIL_CONTENT_PAINT_MARK;
  if (!supportsPerformanceMarks() || performance.getEntriesByName(measureName).length > 0) {
    if (isContent) setContentPainted(true);
    return;
  }

  const navigationGeneration = issueDetailNavigationGeneration;
  requestAnimationFrame(() => {
    if (navigationGeneration !== issueDetailNavigationGeneration) return;
    requestAnimationFrame(() => {
      if (navigationGeneration !== issueDetailNavigationGeneration) return;
      if (performance.getEntriesByName(measureName).length > 0) return;
      if (performance.getEntriesByName(ISSUE_DETAIL_NAVIGATE_MARK).length === 0) {
        performance.mark(ISSUE_DETAIL_NAVIGATE_MARK);
      }
      performance.mark(markName);
      performance.measure(measureName, ISSUE_DETAIL_NAVIGATE_MARK, markName);
      if (isContent) setContentPainted(true);
    });
  });
}

type VitalMetric = {
  name: "TTFB" | "LCP" | "INP";
  value: number;
};

function reportVital(metric: VitalMetric): void {
  console.info("[issue-detail:web-vital]", metric);
}

export function reportIssueDetailWebVitals(): () => void {
  if (typeof window === "undefined" || typeof PerformanceObserver === "undefined") return () => undefined;

  const observers: PerformanceObserver[] = [];
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation) {
    reportVital({ name: "TTFB", value: navigation.responseStart - navigation.requestStart });
  }

  try {
    const lcpObserver = new PerformanceObserver((list) => {
      const latest = list.getEntries().at(-1);
      if (latest) reportVital({ name: "LCP", value: latest.startTime });
    });
    lcpObserver.observe({ type: "largest-contentful-paint", buffered: true });
    observers.push(lcpObserver);
  } catch {}

  try {
    let longestInteraction = 0;
    const inpObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const interactionEntry = entry as PerformanceEventTiming & { interactionId?: number };
        if (!interactionEntry.interactionId) continue;
        longestInteraction = Math.max(longestInteraction, interactionEntry.duration);
      }
      if (longestInteraction > 0) reportVital({ name: "INP", value: longestInteraction });
    });
    inpObserver.observe({ type: "event", buffered: true, durationThreshold: 40 } as PerformanceObserverInit);
    observers.push(inpObserver);
  } catch {}

  return () => observers.forEach((observer) => observer.disconnect());
}
