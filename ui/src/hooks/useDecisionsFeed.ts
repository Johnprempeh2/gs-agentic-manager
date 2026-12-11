import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import type { NeedsMe } from "@greatstone/shared";
import { decisionsFeedApi } from "../api/decisionsFeed";
import { queryKeys } from "../lib/queryKeys";
import { claimShellLaneWork, shellLaneQueryFn, useShellSettled } from "../lib/shell-boot";

/** The needs-me request's name in the shell lane: a page that shows the list claims it. */
export const NEEDS_ME_LANE_KEY = "needs-me";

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
 * The one "needs me" query (GRE-358): open decisions plus tasks assigned to the
 * user. The nav badge, the in-app alert, Inbox Mine, the Desk and Focus all
 * share it, so the numbers cannot disagree.
 *
 * Shell data first of all (the badge): the request goes through the shell lane
 * so a task someone opens is not queued behind it, and it is heavy on the
 * server (100 ms+), so it goes after the light badges, alone, once the lane is
 * quiet (GRE-8220). A page that shows the list claims it (`useNeedsMe`), and
 * then it starts at once.
 */
export function useNeedsMeInShell(companyId: string | null | undefined) {
  return useQuery({
    queryKey: queryKeys.decisionsFeed.needsMe(companyId!),
    queryFn: shellLaneQueryFn(() => decisionsFeedApi.needsMe(companyId!), { heavy: true, key: NEEDS_ME_LANE_KEY }),
    enabled: !!companyId,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}

/**
 * The "needs me" list for a page that shows it (Desk, Inbox Mine, Focus, the
 * dashboard box). While the page is up the list is page content, not shell
 * work: the request starts the moment it is asked for, even if the badge had it
 * waiting for a quiet lane (GRE-8220).
 */
export function useNeedsMe(companyId: string | null | undefined) {
  useEffect(() => (companyId ? claimShellLaneWork(NEEDS_ME_LANE_KEY) : undefined), [companyId]);
  return useNeedsMeInShell(companyId);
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
  const { data } = useNeedsMeInShell(ready ? companyId : null);
  return data ? decisionsCountOf(data) : 0;
}
