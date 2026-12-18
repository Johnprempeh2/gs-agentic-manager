import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChatPins } from "@greatstone/shared";
import { agentChatsApi } from "@/api/agentChats";
import { agentsApi } from "@/api/agents";
import { authApi } from "@/api/auth";
import { chatPinsApi } from "@/api/chatPins";
import { teamChatsApi } from "@/api/teamChats";
import { resolveDefaultChatAgent } from "@greatstone/shared";
import { leadChatHref } from "@/components/MobileEverestButton";
import { useCompany } from "@/context/CompanyContext";
import { useOptionalToastActions } from "@/context/ToastContext";
import { shellLaneQueryFn } from "@/lib/shell-boot";
import {
  agentConversationKey,
  buildConversations,
  orderConversations,
  totalUnread,
  type Conversation,
} from "@/lib/conversations";
import { queryKeys } from "@/lib/queryKeys";
import { useAgentChatEnabled } from "./useAgentChatEnabled";
import { useCompanyLiveRuns } from "./useLiveAgents";
import { useTeamChatEnabled } from "./useTeamChatEnabled";

/**
 * Every conversation the reader has, for Messages, the sidebar and the orb:
 * agent chats and team chats from their existing APIs, ordered pins first,
 * then the newest message. Pins come from the server (GRE-9170), so they follow
 * the reader across devices; Everest is pinned until the reader unpins it.
 */
export function useConversations() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const companyId = selectedCompanyId ?? "";
  const session = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession() });
  const userId = session.data?.user?.id ?? session.data?.session?.userId ?? null;
  const agentChat = useAgentChatEnabled();
  const teamChat = useTeamChatEnabled();
  const agents = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: !!selectedCompanyId,
  });
  const agentChats = useQuery({
    queryKey: queryKeys.teamChats.agentList(companyId),
    // Sidebar data: through the shell lane; the chat list is heavy on the server
    // (100 ms+), so it goes after the light badges, alone (GRE-8220).
    queryFn: shellLaneQueryFn(() => agentChatsApi.list(companyId), { heavy: true }),
    enabled: !!selectedCompanyId && agentChat.enabled,
  });
  const teamChats = useQuery({
    queryKey: queryKeys.teamChats.list(companyId),
    queryFn: shellLaneQueryFn(() => teamChatsApi.list(companyId)),
    enabled: !!selectedCompanyId && teamChat.enabled,
  });
  const liveRuns = useCompanyLiveRuns(selectedCompanyId);
  const client = useQueryClient();
  const toasts = useOptionalToastActions();
  const pinsKey = queryKeys.chatPins.mine(companyId);
  const pins = useQuery({
    queryKey: pinsKey,
    queryFn: () => chatPinsApi.mine(companyId),
    enabled: !!selectedCompanyId,
  });

  // The default chat agent heads the list (GRE-8806); the lead when none is set.
  const defaultChatAgentId = selectedCompany?.defaultChatAgentId ?? null;
  const lead = useMemo(
    () => (agents.data ? resolveDefaultChatAgent(agents.data, defaultChatAgentId)?.agent ?? null : null),
    [agents.data, defaultChatAgentId],
  );
  const leadKey = lead ? agentConversationKey(lead.id) : null;
  // Until the pins load, keep Everest on top as the server will.
  const pinnedKeys = useMemo(
    () => pins.data?.pinnedKeys ?? (leadKey ? [leadKey] : []),
    [pins.data, leadKey],
  );
  const pinnedAgentIds = useMemo(
    () => pinnedKeys.filter((key) => key.startsWith("agent:")).map((key) => key.slice("agent:".length)),
    [pinnedKeys],
  );
  const rows = useMemo(() => {
    const live = new Map<string, (string | null)[]>();
    for (const run of liveRuns.data ?? []) {
      if (run.status !== "running") continue;
      live.set(run.agentId, [...(live.get(run.agentId) ?? []), run.issueId ?? null]);
    }
    const built = buildConversations({
      agents: agentChat.enabled ? agents.data ?? [] : [],
      agentChats: agentChats.data ?? [],
      teamChats: teamChats.data ?? [],
      liveRuns: live,
      currentUserId: userId,
      leadId: lead?.id ?? null,
      alwaysShowAgentIds: pinnedAgentIds,
      agentHref: leadChatHref,
    });
    return orderConversations(built, pinnedKeys);
  }, [agentChat.enabled, agents.data, agentChats.data, teamChats.data, liveRuns.data, userId, lead, pinnedAgentIds, pinnedKeys]);

  const isPinned = useCallback((row: Pick<Conversation, "key">) => pinnedKeys.includes(row.key), [pinnedKeys]);
  const pinMutation = useMutation({
    mutationFn: ({ key, pinned }: { key: string; pinned: boolean }) => chatPinsApi.set(companyId, key, pinned),
    // The row moves at once; the server's answer (or a refetch on failure) settles it.
    onMutate: async ({ key, pinned }) => {
      await client.cancelQueries({ queryKey: pinsKey });
      const previous = client.getQueryData<ChatPins>(pinsKey);
      const current = previous?.pinnedKeys ?? pinnedKeys;
      const next = pinned ? [...current.filter((item) => item !== key), key] : current.filter((item) => item !== key);
      client.setQueryData<ChatPins>(pinsKey, { pinnedKeys: next, defaultKey: previous?.defaultKey ?? leadKey });
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(pinsKey, context.previous);
      void client.invalidateQueries({ queryKey: pinsKey });
      toasts?.pushToast({ title: "Could not change that pin", body: "Try again in a moment.", tone: "error" });
    },
    onSuccess: (next) => {
      client.setQueryData(pinsKey, next);
      // Pins are stored as agent stars and in the saved sidebar layout: refresh both copies.
      void client.invalidateQueries({ queryKey: queryKeys.resourceMemberships.mine(companyId) });
      void client.invalidateQueries({ queryKey: ["sidebar-preferences", "layout"] });
    },
  });
  const togglePin = useCallback(
    (row: Pick<Conversation, "key">) => pinMutation.mutate({ key: row.key, pinned: !pinnedKeys.includes(row.key) }),
    [pinMutation, pinnedKeys],
  );

  const error = agents.error ?? agentChats.error ?? teamChats.error ?? null;
  return {
    rows,
    agents: agents.data ?? [],
    userId,
    lead,
    leadKey,
    unread: totalUnread(rows),
    isPinned,
    togglePin,
    loading: agents.isPending && !!selectedCompanyId,
    error,
    refetch: () => {
      void agents.refetch();
      void agentChats.refetch();
      void teamChats.refetch();
    },
    agentChatEnabled: agentChat.enabled,
    teamChatEnabled: teamChat.enabled,
  };
}
