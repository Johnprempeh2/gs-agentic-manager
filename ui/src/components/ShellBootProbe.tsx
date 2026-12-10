import { useEffect } from "react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import {
  PAGE_SETTLE_MAX_WAIT_MS,
  markShellSettled,
  scheduleWhenIdle,
  useShellSettled,
} from "../lib/shell-boot";

/**
 * Opens the shell boot gate (lib/shell-boot) once the first page has painted
 * and its queries have settled. Rendered inside the route's Suspense boundary,
 * so it mounts with the page, not with the loading skeleton.
 *
 * Renders nothing. Once the gate is open it stops watching the query cache.
 */
export function ShellBootProbe() {
  const settled = useShellSettled();
  return settled ? null : <ShellBootWatcher />;
}

function ShellBootWatcher() {
  const queryClient = useQueryClient();
  const fetching = useIsFetching();

  useEffect(() => {
    if (fetching > 0) {
      // The page is still loading. Give it PAGE_SETTLE_MAX_WAIT_MS; a long
      // poll or a slow server must not keep the badges empty.
      const id = window.setTimeout(markShellSettled, PAGE_SETTLE_MAX_WAIT_MS);
      return () => window.clearTimeout(id);
    }
    // Nothing in flight: the page's first queries are done. Open on the next
    // idle moment, so the paint that shows their data lands first.
    return scheduleWhenIdle(() => {
      if (queryClient.isFetching() === 0) markShellSettled();
    });
  }, [fetching, queryClient]);

  return null;
}
