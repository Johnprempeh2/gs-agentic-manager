import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useIssueDetailContentPainted } from "../../lib/issue-detail-performance";

/** Rows in the shape of the properties list, so the panel keeps its place while the thread paints. */
export function SidePanelSkeleton() {
  return (
    <div className="space-y-3 p-4" aria-hidden="true" data-testid="side-panel-skeleton">
      <Skeleton className="h-5 w-2/5" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

/**
 * Holds its children until the task's thread has painted, then lets them load
 * and render. The side panel's code (6,000 lines) and its dozen requests used
 * to land in the same task as the thread on a cold open (GRE-8208).
 */
export function AfterThreadPaint({ children }: { children: ReactNode }) {
  const painted = useIssueDetailContentPainted();
  if (!painted) return <SidePanelSkeleton />;
  return <Suspense fallback={<SidePanelSkeleton />}>{children}</Suspense>;
}
