import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { approvalsApi } from "@/api/approvals";
import { ApprovalCard } from "@/components/ApprovalCard";
import { useCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";

/**
 * An approval an executive agent sent in a chat (John, 7 Dec 2026): the person
 * approves or rejects it right there, without leaving Messages.
 */
export function TaskChatApprovalCard({ approvalId }: { approvalId: string }) {
  const queryClient = useQueryClient();
  const { selectedCompanyId } = useCompany();
  const [error, setError] = useState<string | null>(null);
  const { data: approval, isLoading } = useQuery({
    queryKey: queryKeys.approvals.detail(approvalId),
    queryFn: () => approvalsApi.get(approvalId),
  });
  const decide = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      action === "approve" ? approvalsApi.approve(approvalId) : approvalsApi.reject(approvalId),
    onSuccess: (updated) => {
      setError(null);
      queryClient.setQueryData(queryKeys.approvals.detail(approvalId), updated);
      if (selectedCompanyId) queryClient.invalidateQueries({ queryKey: ["approvals", selectedCompanyId] });
      // A mission plan just set up (or declined) changes the Missions strip.
      if (selectedCompanyId && updated.type === "mission_plan") queryClient.invalidateQueries({ queryKey: queryKeys.missions.list(selectedCompanyId) });
    },
    onError: (err) => setError(`That did not go through. Please try again. (${err instanceof Error ? err.message : "no details"})`),
  });
  if (isLoading) {
    return <div className="mx-1 h-16 w-(--sz-calc-7) animate-pulse rounded-lg bg-muted/40" data-testid="task-chat-approval-loading" />;
  }
  if (!approval) return null;
  return (
    <div className="mx-1 w-(--sz-calc-7)" data-testid="task-chat-approval">
      <ApprovalCard
        approval={approval}
        requesterAgent={null}
        onApprove={() => decide.mutate("approve")}
        onReject={() => decide.mutate("reject")}
        detailLink={`/approvals/${approval.id}`}
        isPending={decide.isPending}
        pendingAction={decide.isPending ? decide.variables ?? null : null}
      />
      {error ? <p className="mt-1 px-1 text-xs text-status-danger">{error}</p> : null}
    </div>
  );
}
