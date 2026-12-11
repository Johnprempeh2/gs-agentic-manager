import { useQuery } from "@tanstack/react-query";
import type { NeedsMe } from "@greatstone/shared";
import { decisionsFeedApi } from "../api/decisionsFeed";
import { queryKeys } from "../lib/queryKeys";
import { shellLaneQueryFn, useShellSettled } from "../lib/shell-boot";

/** The one Decisions feed (GRE-263). List and Focus read the same query. */
export function useDecisionsFeed(companyId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.decisionsFeed.feed(companyId!),
    queryFn: () => decisionsFeedApi.get(companyId!),
    enabled: !!companyId,
    refetchOnWindowFocus: true,
  });
}

/**
 * The one "needs me" list (GRE-358): open decisions plus tasks assigned to the
 * user. Inbox Mine, the Decisions header, Focus and the nav badge all read it.
 */
export function useNeedsMe(companyId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.decisionsFeed.needsMe(companyId!),
    // Shell data first of all (the badge): through the shell lane, so a task
    // someone opens is not queued behind it (GRE-8220). Pages that show the
    // list share the query and wait no longer than the task's first paint.
    // Heavy on the server (100 ms+): goes after the light badges, alone (GRE-8220).
    queryFn: shellLaneQueryFn(() => decisionsFeedApi.needsMe(companyId!), { heavy: true }),
    enabled: !!companyId,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}

/**
 * The one "needs you" number (22 Oct): every decision card, overdue wait and
 * expired question, computed once on the server. Tasks merely assigned to the
 * user are not in it; they are tasks on the Desk.
 */
export function decisionsCountOf(needsMe: Pick<NeedsMe, "decisionCount">): number {
  return Math.max(0, needsMe.decisionCount);
}

/**
 * The one Decisions count: sidebar badge, mobile nav and the Decisions header
 * all read it from the same query, so the numbers cannot disagree.
 *
 * The badge's query waits for the shell boot gate (GRE-8197): on a cold open
 * the page's own requests go first, then needs-me starts and keeps polling.
 * Pages that show the list call `useNeedsMe` directly and are not held.
 */
export function useDecisionsCount(companyId: string | null | undefined): number {
  const ready = useShellSettled();
  const { data } = useNeedsMe(ready ? companyId : null);
  return data ? decisionsCountOf(data) : 0;
}
