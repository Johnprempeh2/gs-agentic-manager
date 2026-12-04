import { useQuery } from "@tanstack/react-query";
import { accessApi } from "@/api/access";
import { canBoardRelease } from "@/hooks/useReleases";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Whether the viewer runs this organisation (an owner or admin, an instance
 * admin, or the implicit local board). Members who only do the work (operators
 * and viewers) get a simpler sidebar and settings: the builder and system pages
 * are for the people who run GSAM. Until the answer arrives this says yes, so
 * an admin's sidebar never jumps; the server is the real gate either way.
 */
export function useIsCompanyAdmin(companyId: string | null | undefined): boolean {
  const boardAccess = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
  });
  if (!boardAccess.data) return true;
  return canBoardRelease(companyId, boardAccess.data);
}
