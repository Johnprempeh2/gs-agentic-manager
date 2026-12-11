import { AgentAvatar } from "@/components/AgentAvatar";
import { AGENT_FILTER_TABS, type AgentFilterTab } from "../lib/agent-filter-tabs";
import { useAgentChatEnabled } from "../hooks/useAgentChatEnabled";
import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { Link, useNavigate, useLocation } from "@/lib/router";
import { useQuery } from "@tanstack/react-query";
import { agentsApi, type OrgNode } from "../api/agents";
import { builtInAgentsApi, type BuiltInAgentState } from "../api/builtInAgents";
import { environmentsApi } from "../api/environments";
import { heartbeatsApi } from "../api/heartbeats";
import { instanceSettingsApi } from "../api/instanceSettings";
import { useCompany } from "../context/CompanyContext";
import { useDialogActions } from "../context/DialogContext";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { queryKeys } from "../lib/queryKeys";
import { isPlatformManagedEnvironment } from "../lib/managed-sandbox-environment";
import { AgentStatusBadge, AgentStatusCapsule } from "../components/StatusBadge";
import { MembershipAction } from "../components/MembershipAction";
import { StarToggle } from "../components/StarToggle";
import { EntityRow } from "../components/EntityRow";
import { BuiltInLifecycleChip } from "../components/BuiltInAgentBadges";
import { EmptyState } from "../components/EmptyState";
import { PageSkeleton } from "../components/PageSkeleton";
import { OrgChart } from "./OrgChart";
import { relativeTime, cn, agentRouteRef, agentUrl } from "../lib/utils";
import { costsApi } from "../api/costs";
import { agentTeamsApi } from "../api/agentTeams";
import { AgentTeamsDialog, TeamColorDot } from "../components/AgentTeamsDialog";
import { filterAgentsByTeam, NO_TEAM_FILTER, teamsByAgent } from "../lib/agent-teams";
import { agentsSheet, agentsUpdateText, budgetUseLabel } from "../lib/agents-export";
import { useCopyAction } from "../lib/use-copy-action";
import { EmptyTimerRunsBanner } from "../components/EmptyTimerRunsBanner";
import { downloadBytes, exportFileName, localToday, sheetsToXlsx } from "../lib/spreadsheet-export";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AgentTeam, ApiEquivalentAgentRow } from "@greatstone/shared";
import { PageTabBar } from "../components/PageTabBar";
import { Tabs } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Bot, Check, ClipboardList, Clock, Download, Plus, List, Network, Users } from "lucide-react";
import { AGENT_ROLE_LABELS, type Agent, type Environment, type EnvironmentCapabilities } from "@greatstone/shared";
import {
  isStarred,
  resourceMembershipState,
  useResourceMembershipMutation,
  useResourceMemberships,
} from "../hooks/useResourceMemberships";
import { usePublishSharedQueryData, useSharedPollingQuery } from "../hooks/useSharedPolling";

import { getAdapterLabel } from "../adapters/adapter-display-registry";
import { ErrorState } from "../components/ErrorState";
import { CopyActionLabel } from "@/components/CopyActionLabel";

const roleLabels = AGENT_ROLE_LABELS as Record<string, string>;

// Lazy-loaded so the roster page doesn't statically pull in the full
// AgentConfigForm module graph (the modal reuses its adapter/model pickers).
const ConfigureBuiltInAgentModal = lazy(() =>
  import("../components/ConfigureBuiltInAgentModal").then((m) => ({
    default: m.ConfigureBuiltInAgentModal,
  })),
);

// The tabs live in lib/agent-filter-tabs so the router need not load this page; re-exported for callers.
export { AGENT_FILTER_TABS };
type FilterTab = AgentFilterTab;

const AGENT_FILTER_TAB_ITEMS: { value: FilterTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "error", label: "Needs attention" },
  { value: "builtin", label: "Built-in" },
];

function isFilterTab(value: string): value is FilterTab {
  return (AGENT_FILTER_TABS as readonly string[]).includes(value);
}

interface EnvironmentDescriptor {
  label: string;
  detail: string;
  title: string;
}

const localEnvironmentDescriptor: EnvironmentDescriptor = {
  label: "Local",
  detail: "GS Agentic Manager host",
  title: "Local - GS Agentic Manager host",
};

const loadingEnvironmentDescriptor: EnvironmentDescriptor = {
  label: "Loading…",
  detail: "Loading environment",
  title: "Loading environment",
};

// Agents in these states never appear in the agents list — `terminated` is
// hidden like an archived company, and `pending_approval` is a hiring gate that
// lives in the task thread, not an agent run state (PAP-75).
const HIDDEN_AGENT_STATUSES = new Set(["terminated", "pending_approval"]);

function matchesFilter(status: string, tab: FilterTab): boolean {
  if (tab === "all") return true;
  if (tab === "active") return status === "active" || status === "running" || status === "idle";
  if (tab === "paused") return status === "paused";
  if (tab === "error") return status === "error";
  return true;
}

function filterAgents(agents: Agent[], tab: FilterTab, builtInAgentIds: Set<string>): Agent[] {
  return agents
    .filter((a) => {
      if (HIDDEN_AGENT_STATUSES.has(a.status)) return false;
      // The `builtin` filter keys on the built-in marker, not agent status.
      if (tab === "builtin") return builtInAgentIds.has(a.id);
      return matchesFilter(a.status, tab);
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function getConfiguredModel(agent: Agent): string | null {
  const value = agent.adapterConfig?.model;
  if (typeof value !== "string") return null;
  const model = value.trim();
  return model.length > 0 ? model : null;
}

function formatEnvironmentDriver(driver: Environment["driver"]): string {
  if (driver === "ssh") return "SSH";
  return driver.charAt(0).toUpperCase() + driver.slice(1);
}

function getSandboxProviderLabel(
  environment: Environment,
  capabilities?: EnvironmentCapabilities | null,
): string {
  const provider = typeof environment.config.provider === "string"
    ? environment.config.provider.trim()
    : "";
  if (!provider) return "Sandbox";
  return capabilities?.sandboxProviders?.[provider]?.displayName ?? provider;
}

function describeEnvironment(
  environment: Environment,
  capabilities?: EnvironmentCapabilities | null,
): EnvironmentDescriptor {
  const detail = isPlatformManagedEnvironment(environment)
    ? "Managed by GS Agentic Manager"
    : environment.driver === "sandbox"
      ? `${getSandboxProviderLabel(environment, capabilities)} sandbox provider`
      : environment.driver === "local"
        ? "GS Agentic Manager host"
        : formatEnvironmentDriver(environment.driver);

  return {
    label: environment.name,
    detail,
    title: `${environment.name} - ${detail}`,
  };
}

function describeMissingEnvironment(environmentId: string): EnvironmentDescriptor {
  return {
    label: "Unknown environment",
    detail: environmentId.slice(0, 8),
    title: `Unknown environment - ${environmentId}`,
  };
}

function resolveAgentEnvironment(
  agent: Agent,
  environmentsById: Map<string, Environment>,
  instanceDefaultEnvironmentId: string | null,
  capabilities?: EnvironmentCapabilities | null,
): EnvironmentDescriptor {
  const environmentId = agent.defaultEnvironmentId ?? instanceDefaultEnvironmentId;
  if (!environmentId) return localEnvironmentDescriptor;
  const environment = environmentsById.get(environmentId);
  return environment
    ? describeEnvironment(environment, capabilities)
    : describeMissingEnvironment(environmentId);
}

function filterOrgTree(nodes: OrgNode[], tab: FilterTab, builtInAgentIds: Set<string>): OrgNode[] {
  return nodes
    .reduce<OrgNode[]>((acc, node) => {
      const filteredReports = filterOrgTree(node.reports, tab, builtInAgentIds);
      // Hidden agents (terminated / pending_approval) never render as a row, but
      // any visible reports are promoted so the tree doesn't lose live agents.
      if (HIDDEN_AGENT_STATUSES.has(node.status)) {
        acc.push(...filteredReports);
        return acc;
      }
      const nodeMatches = tab === "builtin"
        ? builtInAgentIds.has(node.id)
        : matchesFilter(node.status, tab);
      if (nodeMatches || filteredReports.length > 0) {
        acc.push({ ...node, reports: filteredReports });
      }
      return acc;
    }, [])
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type AgentsView = "list" | "org";

export function Agents({ initialView = "list" }: { initialView?: AgentsView } = {}) {
  const agentChat = useAgentChatEnabled();
  const { selectedCompanyId, selectedCompany } = useCompany();
  const teamCopy = useCopyAction();
  const { openNewAgent } = useDialogActions();
  const { setBreadcrumbs } = useBreadcrumbs();
  const navigate = useNavigate();
  const location = useLocation();
  const pathSegment = location.pathname.split("/").pop() ?? "all";
  const requestedTab: FilterTab = isFilterTab(pathSegment) ? pathSegment : "all";
  const [view, setView] = useState<AgentsView>(initialView);

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  const { data: instanceSettings } = useQuery({
    queryKey: queryKeys.instance.settings,
    queryFn: () => instanceSettingsApi.get(),
    enabled: !!selectedCompanyId,
  });
  const builtInAgentsEnabled = instanceSettings?.experimental.enableBuiltInAgents === true;
  const tab: FilterTab = requestedTab === "builtin" && !builtInAgentsEnabled ? "all" : requestedTab;
  const visibleTabItems = useMemo(
    () => AGENT_FILTER_TAB_ITEMS.filter((item) => item.value !== "builtin" || builtInAgentsEnabled),
    [builtInAgentsEnabled],
  );

  const { data: builtInAgents } = useQuery({
    queryKey: queryKeys.builtInAgents.list(selectedCompanyId!),
    queryFn: () => builtInAgentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId && builtInAgentsEnabled,
  });
  const builtInByAgentId = useMemo(() => {
    const map = new Map<string, BuiltInAgentState>();
    if (!builtInAgentsEnabled) return map;
    for (const entry of builtInAgents ?? []) {
      if (entry.agentId) map.set(entry.agentId, entry);
    }
    return map;
  }, [builtInAgents, builtInAgentsEnabled]);
  const builtInAgentIds = useMemo(() => new Set(builtInByAgentId.keys()), [builtInByAgentId]);
  const [configureState, setConfigureState] = useState<BuiltInAgentState | null>(null);

  // What each agent's last seven days of work would cost on the API: the
  // owner's "is this agent earning its keep" number. Hour-rounded so the key
  // stays stable while the page is open.
  const weekFrom = useMemo(() => {
    const from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    from.setMinutes(0, 0, 0);
    return from.toISOString();
  }, []);
  const { data: weekValue } = useQuery({
    queryKey: queryKeys.apiEquivalent(selectedCompanyId!, weekFrom),
    queryFn: () => costsApi.apiEquivalent(selectedCompanyId!, weekFrom),
    enabled: !!selectedCompanyId,
  });
  const weekValueByAgent = useMemo(
    () => new Map((weekValue?.byAgent ?? []).map((row) => [row.agentId, row])),
    [weekValue],
  );

  const { data: agents, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId!),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });

  // Teams (GRE-436): manage them here and filter the list by team.
  const { data: teams } = useQuery({
    queryKey: queryKeys.agentTeams.list(selectedCompanyId!),
    queryFn: () => agentTeamsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });
  const teamsForAgent = useMemo(() => teamsByAgent(teams ?? []), [teams]);
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [teamsDialogOpen, setTeamsDialogOpen] = useState(false);

  const { data: orgTree, error: orgTreeError, refetch: refetchOrgTree, isFetching: orgTreeFetching } = useQuery({
    queryKey: queryKeys.org(selectedCompanyId!),
    queryFn: () => agentsApi.org(selectedCompanyId!),
    enabled: !!selectedCompanyId && view === "org",
  });

  const environmentsEnabled = instanceSettings?.experimental.enableEnvironments === true;

  const { data: environments } = useQuery({
    queryKey: queryKeys.environments.list(selectedCompanyId!),
    queryFn: () => environmentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId && environmentsEnabled,
  });

  const { data: environmentCapabilities } = useQuery({
    queryKey: queryKeys.environments.capabilities(selectedCompanyId!),
    queryFn: () => environmentsApi.capabilities(selectedCompanyId!),
    enabled: !!selectedCompanyId && environmentsEnabled,
  });

  const runsQueryKey = [...queryKeys.liveRuns(selectedCompanyId!), "agents-page"] as const;
  const sharedRuns = useSharedPollingQuery({
    companyId: selectedCompanyId,
    resourceKey: "live-runs:agents-page",
    queryKey: runsQueryKey,
    enabled: !!selectedCompanyId,
    refetchInterval: 15_000,
    leaderOnly: true,
  });
  const { data: runs, dataUpdatedAt: runsUpdatedAt } = useQuery({
    queryKey: runsQueryKey,
    queryFn: () => heartbeatsApi.liveRunsForCompany(selectedCompanyId!),
    enabled: sharedRuns.enabled,
    refetchInterval: sharedRuns.refetchInterval,
  });
  usePublishSharedQueryData(sharedRuns, runs, runsUpdatedAt);
  const membershipsQuery = useResourceMemberships(selectedCompanyId);
  const membershipMutation = useResourceMembershipMutation(selectedCompanyId);

  // Map agentId -> the run to open + running and queued counts (GRE-2246: a
  // queued run waits for a slot and must not read as live work).
  const liveRunByAgent = useMemo(() => {
    const map = new Map<string, LiveRunSummary>();
    for (const r of runs ?? []) {
      if (r.status !== "running" && r.status !== "queued") continue;
      const entry = map.get(r.agentId) ?? { runId: r.id, runningCount: 0, queuedCount: 0 };
      if (r.status === "running") {
        if (entry.runningCount === 0) entry.runId = r.id;
        entry.runningCount += 1;
      } else {
        entry.queuedCount += 1;
      }
      map.set(r.agentId, entry);
    }
    return map;
  }, [runs]);

  const environmentsById = useMemo(() => {
    const map = new Map<string, Environment>();
    for (const environment of environments ?? []) map.set(environment.id, environment);
    return map;
  }, [environments]);

  const environmentByAgentId = useMemo(() => {
    const map = new Map<string, EnvironmentDescriptor>();
    for (const agent of agents ?? []) {
      map.set(
        agent.id,
        resolveAgentEnvironment(
          agent,
          environmentsById,
          instanceSettings?.defaultEnvironmentId ?? null,
          environmentCapabilities,
        ),
      );
    }
    return map;
  }, [agents, environmentsById, environmentCapabilities, instanceSettings?.defaultEnvironmentId]);

  useEffect(() => {
    setBreadcrumbs([{ label: "Agents" }]);
  }, [setBreadcrumbs]);

  useEffect(() => {
    if (selectedCompanyId && requestedTab === "builtin" && instanceSettings && !builtInAgentsEnabled) {
      navigate("/agents/all", { replace: true });
    }
  }, [builtInAgentsEnabled, instanceSettings, navigate, requestedTab, selectedCompanyId]);

  if (!selectedCompanyId) {
    return <EmptyState icon={Bot} message="Choose an organisation to view agents." />;
  }

  if (isLoading) {
    return <PageSkeleton variant="list" />;
  }

  if (error && !agents) {
    return <ErrorState error={error} onRetry={() => void refetch()} />;
  }

  const filtered = filterAgentsByTeam(filterAgents(agents ?? [], tab, builtInAgentIds), teams ?? [], teamFilter);
  const filteredOrg = filterOrgTree(orgTree ?? [], tab, builtInAgentIds);
  const environmentDataLoading = environmentsEnabled && environments === undefined;
  const showEnvironmentColumn = environmentsEnabled && (environments === undefined || environments.length > 1);
  const resolveRenderedEnvironment = (agentId: string) => (
    environmentDataLoading
      ? loadingEnvironmentDescriptor
      : environmentByAgentId.get(agentId) ?? localEnvironmentDescriptor
  );

  const renderAgentRow = (agent: Agent) => {
    const hasInvalidOrgChain = agent.orgChainHealth?.status === "invalid_org_chain";
    const agentPending =
      membershipMutation.isPending &&
      membershipMutation.variables?.resourceType === "agent" &&
      membershipMutation.variables.resourceId === agent.id;
    const agentStarPending = agentPending && membershipMutation.variables?.starred !== undefined;
    const agentJoinLeavePending = agentPending && membershipMutation.variables?.starred === undefined;
    const agentStarred = isStarred(membershipsQuery.data, "agent", agent.id);
    const builtInState = builtInByAgentId.get(agent.id);
    const showBuiltInLifecycle = builtInState?.status === "needs_setup" || builtInState?.status === "pending_approval";
    // Keep lifecycle controls with the metadata only when the content area
    // has enough room; the sidebar can leave less space than the viewport suggests.
    const builtInCluster = builtInState && showBuiltInLifecycle ? (
      <>
        <BuiltInLifecycleChip status={builtInState.status} />
        {builtInState.status === "needs_setup" && (
          <span
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <Button
              size="xs"
              variant="outline"
              onClick={() => setConfigureState(builtInState)}
            >
              Set up
            </Button>
          </span>
        )}
      </>
    ) : null;
    return (
      <EntityRow
        key={agent.id}
        title={agent.name}
        titleClassName="flex-1 @5xl:flex-none @5xl:w-56"
        titleTextClassName="truncate"
        subtitleClassName="truncate"
        subtitle={`${roleLabels[agent.role] ?? agent.role}${agent.title ? ` - ${agent.title}` : ""}`}
        to={agentUrl(agent)}
        className={cn(
          "group py-3",
          resourceMembershipState(membershipsQuery.data, "agent", agent.id) === "left" ? "sm:text-muted-foreground" : "",
        )}
        leading={hasInvalidOrgChain ? (
          <AlertTriangle className="h-3.5 w-3.5 text-amber-500" aria-label="Invalid reporting chain" />
        ) : (
          <AgentAvatar agent={agent} size={32} />
        )}
        secondaryRow={
          <div className="@5xl:hidden flex flex-wrap items-center gap-1.5">
            <AgentTeamChips teams={teamsForAgent.get(agent.id)} />
            {builtInCluster}
            {weekValue && (
              <span className="text-xs text-muted-foreground">{agentWeekLine(weekValueByAgent.get(agent.id))}</span>
            )}
          </div>
        }
        meta={
          <div className="flex items-center gap-3">
            <div className="hidden @5xl:flex items-center gap-1.5">
              <AgentTeamChips teams={teamsForAgent.get(agent.id)} />
            </div>
            {builtInCluster && (
              <div className="hidden @5xl:flex items-center gap-1.5">
                {builtInCluster}
              </div>
            )}
            <div className="hidden @5xl:flex items-center gap-3">
              <AgentMetaColumns
                agent={agent}
                environment={resolveRenderedEnvironment(agent.id)}
                showEnvironment={showEnvironmentColumn}
                week={weekValue ? weekValueByAgent.get(agent.id) ?? null : undefined}
              />
            </div>
          </div>
        }
        metaSpacerClassName="hidden @5xl:block"
        trailing={
          <div className="flex items-center gap-3">
            {agentChat.enabled && <Button variant="ghost" size="sm" onClick={event => { event.preventDefault(); event.stopPropagation(); navigate(`/chats/${agentRouteRef(agent)}`); }}>Chat</Button>}
            <div className="hidden sm:flex items-center gap-3">
              {liveRunByAgent.has(agent.id) && (
                <LiveRunIndicator
                  agentRef={agentRouteRef(agent)}
                  agentName={agent.name}
                  summary={liveRunByAgent.get(agent.id)!}
                />
              )}
              {(() => {
                const budgetUse = budgetUseLabel(agent);
                return budgetUse ? (
                  <span
                    className={cn("whitespace-nowrap text-xs font-medium", budgetUse.tone === "danger" ? "text-status-danger" : "text-status-warning")}
                    title="How much of this month's budget the agent has spent"
                  >
                    {budgetUse.text}
                  </span>
                ) : null;
              })()}
              <span className="w-20 flex justify-end">
                <AgentStatusBadge status={agent.status} />
              </span>
              <StarToggle
                size="row"
                starred={agentStarred}
                pending={agentStarPending}
                resourceName={agent.name}
                onToggle={(next) => membershipMutation.mutate({
                  resourceType: "agent",
                  resourceId: agent.id,
                  resourceName: agent.name,
                  starred: next,
                })}
              />
            </div>
            <MembershipAction
              state={resourceMembershipState(membershipsQuery.data, "agent", agent.id)}
              pending={agentJoinLeavePending}
              pendingState={agentJoinLeavePending ? membershipMutation.variables?.state ?? null : null}
              resourceName={agent.name}
              onJoin={() => membershipMutation.mutate({
                resourceType: "agent",
                resourceId: agent.id,
                resourceName: agent.name,
                state: "joined",
              })}
              onLeave={() => membershipMutation.mutate({
                resourceType: "agent",
                resourceId: agent.id,
                resourceName: agent.name,
                state: "left",
              })}
            />
          </div>
        }
      />
    );
  };

  return (
    <div className={cn(
      "@container",
      view === "org"
        ? "flex h-full min-h-0 flex-col gap-4"
        : "space-y-4",
    )}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(v) => navigate(`/agents/${v}`)}>
          <PageTabBar
            items={visibleTabItems}
            value={tab}
            onValueChange={(v) => navigate(`/agents/${v}`)}
          />
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          <div className="gs-toolbar-cluster flex items-center gap-0.5" role="group" aria-label="Agent view">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="rounded-md"
                onClick={() => setView("list")}
                title="List view"
                aria-label="List view"
                aria-pressed={view === "list"}
              >
                <List className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="rounded-md"
                onClick={() => setView("org")}
                title="Org chart view"
                aria-label="Org chart view"
                aria-pressed={view === "org"}
              >
                <Network className="h-3.5 w-3.5" />
              </Button>
          </div>
          {(teams?.length ?? 0) > 0 && (
            <Select
              value={teamFilter ?? "all"}
              onValueChange={(value) => setTeamFilter(value === "all" ? null : value)}
            >
              <SelectTrigger size="sm" aria-label="Filter by team" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All teams</SelectItem>
                {(teams ?? []).map((team) => (
                  <SelectItem key={team.id} value={team.id}>
                    <TeamColorDot color={team.color} />
                    {team.name}
                  </SelectItem>
                ))}
                <SelectItem value={NO_TEAM_FILTER}>No team</SelectItem>
              </SelectContent>
            </Select>
          )}
          {filtered.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              title="Copy how each agent on screen is doing, ready to paste"
              onClick={() => void teamCopy.copy(agentsUpdateText(filtered, (at) => relativeTime(at)))}
            >
              {teamCopy.copied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <ClipboardList className="h-3.5 w-3.5 mr-1.5" />}
              <CopyActionLabel copy={teamCopy}>Copy as an update</CopyActionLabel>
            </Button>
          )}
          {filtered.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              title="Download the agents on screen as an Excel file"
              onClick={() =>
                downloadBytes(
                  exportFileName(selectedCompany?.issuePrefix, "agents", localToday(), "xlsx"),
                  sheetsToXlsx([agentsSheet(filtered, teamsForAgent)]),
                )
              }
            >
              {/* Icon only until the page is wide enough for tabs and tools on one row. */}
              <Download className="h-3.5 w-3.5 @7xl:mr-1.5" />
              <span className="hidden @7xl:inline">Download as spreadsheet</span>
              <span className="sr-only @7xl:hidden">Download as spreadsheet</span>
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setTeamsDialogOpen(true)}>
            <Users className="h-3.5 w-3.5 mr-1.5" />
            Teams
          </Button>
          <Button size="sm" variant="outline" onClick={openNewAgent}>
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            New Agent
          </Button>
        </div>
      </div>

      {filtered.length > 0 && (
        <p className="text-xs text-muted-foreground">{filtered.length} agent{filtered.length !== 1 ? "s" : ""}</p>
      )}

      {error && <ErrorState error={error} onRetry={() => void refetch()} compact />}

      {agents && selectedCompanyId ? <EmptyTimerRunsBanner companyId={selectedCompanyId} agents={agents} /> : null}

      {agents && agents.length === 0 && (
        <EmptyState
          icon={Bot}
          message="Create your first agent to get started."
          description="An agent is an AI teammate with a job, such as a researcher or a writer. Give it tasks and it works on them."
          action="New agent"
          onAction={openNewAgent}
        />
      )}

      {/* List view */}
      {view === "list" && filtered.length > 0 && (
        <div>
          {filtered.map(renderAgentRow)}
        </div>
      )}

      {view === "list" && agents && agents.length > 0 && filtered.length === 0 && (
        <div className="space-y-2 py-8 text-center text-sm text-muted-foreground">
          <p>{teamFilter ? "No agents match the selected status and team." : "No agents match the selected status."}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setTeamFilter(null);
              navigate("/agents/all");
            }}
          >
            Show all agents
          </Button>
        </div>
      )}

      {/* Org chart view */}
      {view === "org" && filteredOrg.length > 0 && (
        <OrgChart embedded orgTree={filteredOrg} agents={agents ?? []} />
      )}

      {view === "org" && orgTree && orgTree.length > 0 && filteredOrg.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No agents match the selected status.
        </p>
      )}

      {view === "org" && orgTreeError && !orgTree && (
        <ErrorState
          compact
          error={orgTreeError}
          title="Reporting lines did not load"
          onRetry={() => void refetchOrgTree()}
          retrying={orgTreeFetching}
        />
      )}

      {view === "org" && orgTree && orgTree.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No reporting lines yet. Set who each agent reports to on their page.
        </p>
      )}
      {teamsDialogOpen && (
        <AgentTeamsDialog
          companyId={selectedCompanyId}
          teams={teams ?? []}
          agents={(agents ?? []).filter((agent) => !HIDDEN_AGENT_STATUSES.has(agent.status))}
          onClose={() => setTeamsDialogOpen(false)}
        />
      )}
      {configureState && selectedCompanyId && (
        <Suspense fallback={null}>
          <ConfigureBuiltInAgentModal
            companyId={selectedCompanyId}
            state={configureState}
            open={configureState !== null}
            onOpenChange={(open) => {
              if (!open) setConfigureState(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function AgentTeamChips({ teams }: { teams: AgentTeam[] | undefined }) {
  if (!teams || teams.length === 0) return null;
  return (
    <>
      {teams.map((team) => (
        <span
          key={team.id}
          className="inline-flex max-w-32 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground"
          title={`Team: ${team.name}`}
        >
          <TeamColorDot color={team.color} className="h-2 w-2" />
          <span className="truncate">{team.name}</span>
        </span>
      ))}
    </>
  );
}

function OrgTreeNode({
  node,
  depth,
  agentMap,
  liveRunByAgent,
  environmentByAgentId,
  environmentDataLoading,
  showEnvironment,
  tab,
  memberships,
  membershipMutation,
  builtInByAgentId,
  onConfigureBuiltIn,
}: {
  node: OrgNode;
  depth: number;
  agentMap: Map<string, Agent>;
  liveRunByAgent: Map<string, LiveRunSummary>;
  environmentByAgentId: Map<string, EnvironmentDescriptor>;
  environmentDataLoading: boolean;
  showEnvironment: boolean;
  tab: FilterTab;
  memberships: ReturnType<typeof useResourceMemberships>["data"];
  membershipMutation: ReturnType<typeof useResourceMembershipMutation>;
  builtInByAgentId: Map<string, BuiltInAgentState>;
  onConfigureBuiltIn: (state: BuiltInAgentState) => void;
}) {
  const agent = agentMap.get(node.id);
  const builtInState = builtInByAgentId.get(node.id);
  const showBuiltInLifecycle = builtInState?.status === "needs_setup" || builtInState?.status === "pending_approval";
  const hasInvalidOrgChain = Boolean(agent && agent.orgChainHealth?.status === "invalid_org_chain");
  const membershipState = resourceMembershipState(memberships, "agent", node.id);
  const pending = membershipMutation.isPending &&
    membershipMutation.variables?.resourceType === "agent" &&
    membershipMutation.variables.resourceId === node.id;
  const starPending = pending && membershipMutation.variables?.starred !== undefined;
  const joinLeavePending = pending && membershipMutation.variables?.starred === undefined;
  const starred = isStarred(memberships, "agent", node.id);

  return (
    <div style={{ paddingLeft: depth * 24 }}>
      <Link
        to={agent ? agentUrl(agent) : `/agents/${node.id}`}
        className={cn(
          "group flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-accent/50 transition-colors w-full text-left no-underline text-inherit",
          // Paused rows read quieter through a text token, never a fade (a fade fails contrast).
          agent?.pausedAt && tab !== "paused" && "text-muted-foreground",
          membershipState === "left" && "sm:text-muted-foreground",
        )}
      >
        {hasInvalidOrgChain ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label="Invalid reporting chain" />
        ) : (
          <AgentAvatar agent={agent ?? node} size={24} />
        )}
        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
          {/* Name floor + `truncate` keeps the primary identifier readable; the
              cluster wraps to a second line under pressure instead of starving
              the name at narrow widths. */}
          <div className="min-w-(--sz-7rem) truncate">
            <span className="text-sm font-medium">{node.name}</span>
            <span className="text-xs text-muted-foreground ml-2">
              {roleLabels[node.role] ?? node.role}
              {agent?.title ? ` - ${agent.title}` : ""}
            </span>
          </div>
          {builtInState && showBuiltInLifecycle && (
            <div className="flex items-center gap-1.5 shrink-0">
              <BuiltInLifecycleChip status={builtInState.status} />
              {builtInState.status === "needs_setup" && (
                <span
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                >
                  <Button size="xs" variant="outline" onClick={() => onConfigureBuiltIn(builtInState)}>
                    Set up
                  </Button>
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="sm:hidden">
            {liveRunByAgent.has(node.id) ? (
              <LiveRunIndicator
                agentRef={agent ? agentRouteRef(agent) : node.id}
                agentName={node.name}
                summary={liveRunByAgent.get(node.id)!}
              />
            ) : (
              <AgentStatusBadge status={node.status} />
            )}
          </span>
          <div className="hidden sm:flex items-center gap-3">
            {liveRunByAgent.has(node.id) && (
              <LiveRunIndicator
                agentRef={agent ? agentRouteRef(agent) : node.id}
                agentName={node.name}
                summary={liveRunByAgent.get(node.id)!}
              />
            )}
            {agent && (
              <div className="hidden xl:flex items-center gap-3">
                <AgentMetaColumns
                  agent={agent}
                  environment={
                    environmentDataLoading
                      ? loadingEnvironmentDescriptor
                      : environmentByAgentId.get(agent.id) ?? localEnvironmentDescriptor
                  }
                  showEnvironment={showEnvironment}
                />
              </div>
            )}
            <span className="w-20 flex justify-end">
              <AgentStatusBadge status={node.status} />
            </span>
          </div>
          <MembershipAction
            state={membershipState}
            pending={joinLeavePending}
            pendingState={joinLeavePending ? membershipMutation.variables?.state : null}
            resourceName={node.name}
            onJoin={() => membershipMutation.mutate({
              resourceType: "agent",
              resourceId: node.id,
              resourceName: node.name,
              state: "joined",
            })}
            onLeave={() => membershipMutation.mutate({
              resourceType: "agent",
              resourceId: node.id,
              resourceName: node.name,
              state: "left",
            })}
          />
          <div className="hidden sm:flex items-center gap-3">
            <StarToggle
              size="row"
              starred={starred}
              pending={starPending}
              resourceName={node.name}
              onToggle={(next) => membershipMutation.mutate({
                resourceType: "agent",
                resourceId: node.id,
                resourceName: node.name,
                starred: next,
              })}
            />
          </div>
        </div>
      </Link>
      {node.reports && node.reports.length > 0 && (
        <div className="border-l border-border ml-4">
          {node.reports.map((child) => (
            <OrgTreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              agentMap={agentMap}
              liveRunByAgent={liveRunByAgent}
              environmentByAgentId={environmentByAgentId}
              environmentDataLoading={environmentDataLoading}
              showEnvironment={showEnvironment}
              tab={tab}
              memberships={memberships}
              membershipMutation={membershipMutation}
              builtInByAgentId={builtInByAgentId}
              onConfigureBuiltIn={onConfigureBuiltIn}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Provider/model + heartbeat columns shared by the list and org views. The
 * model and adapter label share one fixed-width cell, each line truncating with
 * an ellipsis so a long model id can never overlap the heartbeat column. The
 * heartbeat is single-line (`whitespace-nowrap`) and wide enough for a full
 * date like "Apr 30, 2026".
 */
/** Whole dollars: the row is a glance, the Costs page has the cents. */
function formatWorkValue(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-GB")}`;
}

/** "$123 of work · Worked 41 times this week", or that it did no work. */
export function agentWeekLine(row: ApiEquivalentAgentRow | undefined): string {
  if (!row || row.runCount === 0) return "No work this week";
  const runs = `Worked ${row.runCount} ${row.runCount === 1 ? "time" : "times"} this week`;
  return row.apiEquivalentCents > 0 ? `${formatWorkValue(row.apiEquivalentCents)} of work · ${runs}` : runs;
}

function AgentMetaColumns({
  agent,
  environment,
  showEnvironment,
  week,
}: {
  agent: Agent;
  environment: EnvironmentDescriptor;
  showEnvironment: boolean;
  /** undefined while loading; null when the agent did not run this week. */
  week?: ApiEquivalentAgentRow | null;
}) {
  const model = getConfiguredModel(agent);
  const adapterLabel = getAdapterLabel(agent.adapterType);
  return (
    <>
      {week !== undefined && (
        <div className="w-28 min-w-0 text-right leading-tight" title="What this agent's work in the last 7 days would cost if it were paid for task by task">
          <div className="truncate text-xs font-medium tabular-nums text-foreground">
            {week && week.apiEquivalentCents > 0 ? formatWorkValue(week.apiEquivalentCents) : "$0"}
          </div>
          <div className="truncate text-(length:--text-micro) tabular-nums text-subtle-foreground">
            {week?.runCount ? `Worked ${week.runCount} ${week.runCount === 1 ? "time" : "times"} this week` : "No work this week"}
          </div>
        </div>
      )}
      <div className="w-44 min-w-0 leading-tight">
        <div
          className="truncate text-xs text-muted-foreground"
          title={model ?? "The model its AI connection uses by default"}
        >
          {model ?? "Default model"}
        </div>
        <div className="truncate text-(length:--text-micro) text-subtle-foreground" title={adapterLabel}>
          {adapterLabel}
        </div>
      </div>
      {showEnvironment && (
        <div className="w-44 min-w-0 leading-tight">
          <div className="truncate text-xs text-muted-foreground" title={environment.title}>
            {environment.label}
          </div>
          <div className="truncate text-(length:--text-micro) text-subtle-foreground">
            {environment.detail}
          </div>
        </div>
      )}
      <span
        className="w-28 whitespace-nowrap text-right text-xs text-muted-foreground"
        title="When this agent last checked in for work"
      >
        {agent.lastHeartbeatAt ? `Active ${relativeTime(agent.lastHeartbeatAt)}` : "Not started yet"}
      </span>
    </>
  );
}

interface LiveRunSummary {
  /** The run the indicator opens: the oldest running one, else the first queued. */
  runId: string;
  runningCount: number;
  queuedCount: number;
}

// Rendered inside the agent row link, so it is a button that navigates rather
// than a nested <a> (invalid markup and a hydration error, GRE-1664).
function LiveRunIndicator({
  agentRef,
  agentName,
  summary,
}: {
  agentRef: string;
  agentName: string;
  summary: LiveRunSummary;
}) {
  const navigate = useNavigate();
  const { runId, runningCount, queuedCount } = summary;
  const working = runningCount > 0;
  const queuedText = `${queuedCount} queued`;
  return (
    <button
      type="button"
      aria-label={
        working
          ? `Open live run for ${agentName}${queuedCount > 0 ? `; ${queuedText}` : ""}`
          : `Open queued run for ${agentName}`
      }
      className={cn(
        "flex items-center gap-1.5 px-2 py-0.5 rounded-full transition-colors",
        working ? "bg-blue-500/10 hover:bg-blue-500/20" : "border border-border hover:bg-accent",
      )}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigate(`/agents/${agentRef}/runs/${runId}`);
      }}
    >
      {working ? (
        <span className="relative flex h-2 w-2">
          <span className="animate-pulse absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500" />
        </span>
      ) : (
        <Clock className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
      )}
      {working ? (
        <span className="text-(length:--text-micro) font-medium text-blue-700 dark:text-blue-400">
          Live{runningCount > 1 ? ` (${runningCount})` : ""}
          {queuedCount > 0 ? <span className="font-normal text-muted-foreground"> · {queuedText}</span> : null}
        </span>
      ) : (
        <span className="text-(length:--text-micro) font-medium text-muted-foreground">{queuedText}</span>
      )}
    </button>
  );
}
