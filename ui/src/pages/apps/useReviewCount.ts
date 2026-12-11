import { useQuery } from "@tanstack/react-query";
import { useCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";
import { shellLaneQueryFn, useShellSettled } from "@/lib/shell-boot";
import { toolsApi } from "@/api/tools";

/**
 * Live count of Ask-first requests waiting for the user's OK (PAP-12371,
 * Finding B). This is the "decisions waiting on you" signal — deliberately
 * separate from the health "Needs attention" count so an approval is never
 * hidden behind an error-triage label. Backs the sidebar "Review" badge and
 * the persistent review affordance on /apps.
 *
 * A badge query: it starts after the first page has settled (GRE-8197).
 */
export function useReviewCount(): number {
  const { selectedCompanyId } = useCompany();
  const ready = useShellSettled();
  const query = useQuery({
    queryKey: queryKeys.tools.actionRequests(selectedCompanyId ?? "__none__", "pending"),
    queryFn: shellLaneQueryFn(() => toolsApi.listActionRequests(selectedCompanyId!, "pending")),
    enabled: !!selectedCompanyId && ready,
    refetchInterval: 20_000,
  });
  return query.data?.actionRequests.length ?? 0;
}
