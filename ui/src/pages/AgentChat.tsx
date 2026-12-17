import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { agentChatsApi } from "@/api/agentChats";
import { chatsApi } from "@/api/chats";
import { agentsApi } from "@/api/agents";
import { authApi } from "@/api/auth";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useAgentChatEnabled } from "@/hooks/useAgentChatEnabled";
import { recordAgentChatVisit } from "@/lib/recent-agent-chats";
import { queryKeys } from "@/lib/queryKeys";
import { Link, useParams } from "@/lib/router";
import { ErrorState } from "@/components/ErrorState";
import { agentRouteRef } from "@/lib/utils";
import { TaskDetailSurface } from "./IssueDetail";
import type { Issue } from "@greatstone/shared";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isNotFound(error: unknown) {
  return (error as { status?: number } | null)?.status === 404;
}

export function AgentChat() {
  const { agentRef = "" } = useParams<{ agentRef: string }>();
  const { selectedCompanyId } = useCompany();
  const { enabled, loaded } = useAgentChatEnabled();
  const { setBreadcrumbs } = useBreadcrumbs();
  const client = useQueryClient();
  const agents = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId!),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });
  const session = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const userId =
    session.data?.user?.id ?? session.data?.session?.userId ?? null;
  const byAgent = agents.data?.find(
    (item) => item.id === agentRef || agentRouteRef(item) === agentRef,
  );
  // `/chats/:chatId` opens a chat by its own id (GRE-8959), including someone
  // else's chat for an admin, read only. `/chats/:agentRef` is your own chat.
  const byId = useQuery({
    queryKey: queryKeys.agentChats.byId(agentRef),
    queryFn: () => chatsApi.get(agentRef),
    enabled: !!agents.data && !byAgent && UUID_RE.test(agentRef),
  });
  const agent = byAgent ?? agents.data?.find((item) => item.id === byId.data?.chat.agentId);
  const chatKey = queryKeys.agentChats.detail(selectedCompanyId, userId, agent?.id);
  const chat = useQuery({
    queryKey: chatKey,
    queryFn: () => agentChatsApi.get(selectedCompanyId!, agent!.id),
    enabled: enabled && !!byAgent && session.isFetched,
  });
  const creating = useRef<Promise<Issue> | null>(null);
  useEffect(() => {
    creating.current = null;
  }, [selectedCompanyId, userId, agent?.id]);
  useEffect(() => {
    if (enabled && agent && session.isFetched)
      recordAgentChatVisit(agent.companyId, userId, agent.id);
  }, [enabled, agent?.id, agent?.companyId, userId, session.isFetched]);
  const ensureIssue = useCallback(async () => {
    if (byId.data) return byId.data.issue;
    if (!agent || !selectedCompanyId) throw new Error("Agent not found");
    if (chat.data) return chat.data;
    const promise = (creating.current ??= agentChatsApi.ensure(
      selectedCompanyId,
      agent.id,
    ));
    try {
      const issue = await promise;
      client.setQueryData(queryKeys.issues.detail(issue.id), issue);
      client.setQueryData(chatKey, issue);
      return issue;
    } catch (error) {
      creating.current = null;
      throw error;
    }
  }, [agent, selectedCompanyId, chat.data, byId.data, client, userId]);
  const disabled = loaded && !enabled && !chat.data && !byId.data;
  const agentName = agent?.name ?? (agents.isPending ? null : agentRef);
  // The chat surface sets its own header; when it is not shown, keep the
  // normal Agents header so a phone still gets a title and a back arrow.
  useEffect(() => {
    if (disabled && agentName)
      setBreadcrumbs([{ label: "Agents", href: "/agents" }, { label: agentName }]);
  }, [disabled, agentName, setBreadcrumbs]);
  if (!loaded || agents.isPending || session.isPending || byId.isLoading)
    return (
      <p className="text-sm text-muted-foreground">Loading conversation…</p>
    );
  if (byId.error && isNotFound(byId.error))
    return (
      <p className="text-sm text-muted-foreground">
        We could not find this chat. It may belong to someone else.{" "}
        <Link to="/messages" className="underline underline-offset-2">Back to messages</Link>
      </p>
    );
  if (!enabled && !chat.data && !byId.data)
    return (
      // Agent Chat graduated (GRE-1621); only a managed config or the
      // entitlement document can turn it off (GRE-1633), so there is no switch to link.
      <p className="text-sm text-muted-foreground">
        Agent Chat is not part of this plan. Existing history remains available through task links.
      </p>
    );
  if (agents.error || chat.error || (byId.error && !isNotFound(byId.error)))
    return (
      <ErrorState
        error={agents.error ?? chat.error ?? byId.error}
        title="We could not open this chat"
        onRetry={() => {
          void agents.refetch();
          void chat.refetch();
          void byId.refetch();
        }}
      />
    );
  if (!agent)
    return (
      <p className="text-sm text-muted-foreground">
        We could not find this agent. It may have been removed.{" "}
        <Link to="/agents" className="underline underline-offset-2">Back to agents</Link>
      </p>
    );
  if (byId.data)
    return (
      <TaskDetailSurface
        key={`chat:${byId.data.chat.id}`}
        conversation={{ agent, issue: byId.data.issue, ensureIssue }}
      />
    );
  if (chat.isPending)
    return (
      <p className="text-sm text-muted-foreground">Loading conversation…</p>
    );
  return (
    <TaskDetailSurface
      key={`${agent.id}:${userId}`}
      conversation={{ agent, issue: chat.data ?? null, ensureIssue }}
    />
  );
}
