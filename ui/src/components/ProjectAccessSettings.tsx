import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ProjectAccess, ProjectAccessMode } from "@greatstone/shared";
import { Button } from "@/components/ui/button";
import { accessApi } from "@/api/access";
import { agentsApi } from "@/api/agents";
import { memberTeamsApi } from "@/api/memberTeams";
import { queryKeys } from "@/lib/queryKeys";
import { projectsApi } from "@/api/projects";
import { ErrorState } from "./ErrorState";

/**
 * Who can see a project (John, 2 Jan 2027). Owners and admins choose between
 * everyone in the organisation and a chosen list of people and teams. Owners
 * and admins always see every project. Everyone else sees a read-only note.
 */
export function ProjectAccessSettings({ companyId, projectId }: { companyId: string; projectId: string }) {
  const queryClient = useQueryClient();
  const accessKey = ["projects", "access", companyId, projectId] as const;
  const access = useQuery({
    queryKey: accessKey,
    queryFn: () => projectsApi.access(projectId, companyId),
    retry: false,
  });
  const canManage = access.data?.canManage === true;
  const members = useQuery({
    queryKey: ["access", "members", companyId],
    queryFn: () => accessApi.listMembers(companyId),
    enabled: canManage,
    retry: false,
  });
  const teams = useQuery({
    queryKey: ["member-teams", companyId],
    queryFn: () => memberTeamsApi.list(companyId),
    enabled: canManage,
    retry: false,
  });

  const agents = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: canManage,
    retry: false,
  });

  const [mode, setMode] = useState<ProjectAccessMode>("everyone");
  const [userIds, setUserIds] = useState<string[]>([]);
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!access.data) return;
    setMode(access.data.mode);
    setUserIds(access.data.entries.filter((entry) => entry.principalType === "user").map((entry) => entry.principalId));
    setTeamIds(access.data.entries.filter((entry) => entry.principalType === "team").map((entry) => entry.principalId));
    setAgentIds(access.data.entries.filter((entry) => entry.principalType === "agent").map((entry) => entry.principalId));
  }, [access.data]);

  const save = useMutation({
    mutationFn: () => projectsApi.setAccess(projectId, companyId, {
      mode,
      userIds: mode === "restricted" ? userIds : [],
      teamIds: mode === "restricted" ? teamIds : [],
      agentIds: mode === "restricted" ? agentIds : [],
    }),
    onSuccess: (saved: ProjectAccess) => {
      queryClient.setQueryData(accessKey, saved);
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      setSaveError(null);
    },
    onError: (error) => setSaveError(error instanceof Error ? error.message : "Try again."),
  });

  const people = useMemo(() => (members.data?.members ?? [])
    .filter((member) => member.status === "active" && member.membershipRole !== "owner" && member.membershipRole !== "admin")
    .map((member) => ({ id: member.principalId, label: member.user?.name || member.user?.email || "Unnamed member", role: member.membershipRole }))
    .sort((a, b) => a.label.localeCompare(b.label)), [members.data]);

  const dirty = access.data ? (
    mode !== access.data.mode
    || (mode === "restricted" && (
      [...userIds].sort().join(",") !== access.data.entries.filter((e) => e.principalType === "user").map((e) => e.principalId).sort().join(",")
      || [...teamIds].sort().join(",") !== access.data.entries.filter((e) => e.principalType === "team").map((e) => e.principalId).sort().join(",")
      || [...agentIds].sort().join(",") !== access.data.entries.filter((e) => e.principalType === "agent").map((e) => e.principalId).sort().join(",")
    ))
  ) : false;

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);

  return <section aria-label="Who can see this project" className="space-y-3 border-t border-border pt-6">
    <div className="space-y-1">
      <h2 className="text-sm font-semibold">Who can see this project</h2>
      <p className="text-sm text-muted-foreground">
        Owners and admins always see every project. A restricted project, its tasks and their files are hidden from everyone else
        who is not on its list, in lists, search and links. Agents follow the same rule: in someone's chat they see what that person
        sees, in a group chat what everyone there can see, and on their own only projects they work on.
      </p>
    </div>

    {access.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading who can see this project…</p>
      : access.isError ? <ErrorState compact title="Project access did not load" error={access.error} onRetry={() => void access.refetch()} retrying={access.isFetching} />
      : access.data && !canManage ? <p className="text-sm">
        {access.data.mode === "everyone"
          ? "Everyone in the organisation can see this project."
          : "This project is restricted. Only the people and teams leadership chose, plus owners and admins, can see it."}
      </p>
      : access.data ? <div className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="sr-only">Visibility</legend>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name={`project-access-${projectId}`} className="mt-1 accent-primary" checked={mode === "everyone"}
              disabled={save.isPending} onChange={() => setMode("everyone")} />
            <span><span className="font-medium">Everyone in the organisation</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name={`project-access-${projectId}`} className="mt-1 accent-primary" checked={mode === "restricted"}
              disabled={save.isPending} onChange={() => setMode("restricted")} />
            <span><span className="font-medium">Only people and teams I choose</span></span>
          </label>
        </fieldset>

        {mode === "restricted" && <div className="space-y-4">
          {members.isError || teams.isError ? <ErrorState compact title="People and teams did not load" error={members.error ?? teams.error}
            onRetry={() => { void members.refetch(); void teams.refetch(); }} retrying={members.isFetching || teams.isFetching} /> : null}
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Teams</h3>
            {teams.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading teams…</p>
              : (teams.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No teams yet. Create them under Settings, Members, Teams and AI access.</p>
              : <ul className="space-y-1">
                {(teams.data ?? []).map((team) => <li key={team.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="accent-primary" checked={teamIds.includes(team.id)} disabled={save.isPending}
                      onChange={() => setTeamIds((current) => toggle(current, team.id))} />
                    <span>{team.name}</span>
                    <span className="text-muted-foreground">{team.memberUserIds.length === 1 ? "1 person" : `${team.memberUserIds.length} people`}</span>
                  </label>
                </li>)}
              </ul>}
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">People</h3>
            {members.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading people…</p>
              : people.length === 0 ? <p className="text-sm text-muted-foreground">Everyone else here is an owner or admin, so they already see this project.</p>
              : <ul className="space-y-1">
                {people.map((person) => <li key={person.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="accent-primary" checked={userIds.includes(person.id)} disabled={save.isPending}
                      onChange={() => setUserIds((current) => toggle(current, person.id))} />
                    <span>{person.label}</span>
                    {person.role === "viewer" ? <span className="text-muted-foreground">Viewer</span> : null}
                  </label>
                </li>)}
              </ul>}
          </div>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Agents</h3>
            <p className="text-sm text-muted-foreground">The project lead and agents with tasks here are included already. Add others, such as your chief of staff, so their routines and summaries include this work.</p>
            {agents.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading agents…</p>
              : agents.isError ? <ErrorState compact title="Agents did not load" error={agents.error} onRetry={() => void agents.refetch()} retrying={agents.isFetching} />
              : <ul className="space-y-1">
                {(agents.data ?? []).filter((agent) => agent.status !== "terminated").map((agent) => <li key={agent.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="accent-primary" checked={agentIds.includes(agent.id)} disabled={save.isPending}
                      onChange={() => setAgentIds((current) => toggle(current, agent.id))} />
                    <span>{agent.name}</span>
                  </label>
                </li>)}
              </ul>}
          </div>
          {userIds.length === 0 && teamIds.length === 0 ? <p className="text-sm text-muted-foreground">Nobody chosen yet: only owners and admins will see this project.</p> : null}
        </div>}

        <Button type="button" disabled={!dirty || save.isPending} onClick={() => { setSaveError(null); save.mutate(); }}>
          {save.isPending ? "Saving…" : "Save who can see this"}
        </Button>
        {saveError && <p role="alert" className="text-sm text-destructive">Access was not changed. {saveError}</p>}
      </div> : null}
  </section>;
}
