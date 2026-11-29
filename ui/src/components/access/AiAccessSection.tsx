import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, Users } from "lucide-react";
import {
  AI_CONNECTION_CAPABILITIES,
  type MemberAiAccessEntry,
  type MemberAiAccessRow,
  type MemberTeam,
} from "@greatstone/shared";
import { memberTeamQueryKeys, memberTeamsApi } from "@/api/memberTeams";
import { ApiError } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useConfirm } from "@/context/ConfirmContext";
import { useToast } from "@/context/ToastContext";
import { ErrorState } from "@/components/ErrorState";
import { Link } from "@/lib/router";
import { CompanyAiKeyButtons } from "@/components/access/CompanyAiKeyLinks";

function personName(row: { name: string | null; email: string | null; userId: string }) {
  return row.name || row.email || row.userId;
}

function errorText(error: unknown) {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

/** One cell: which AI account this person's agent runs use for a provider. */
export function AccessCell({ entry }: { entry: MemberAiAccessEntry }) {
  if (entry.source === "none") {
    return <span className="text-status-warning-foreground">No key. Agent runs stop and ask them to connect one.</span>;
  }
  const how =
    entry.source === "personal" ? "Their own key"
      : entry.source === "named" ? "Shared with them by name"
        : entry.source === "team" ? `Through ${entry.teamName ?? "a team"}`
          : "Shared with everyone";
  return (
    <div className="min-w-0">
      <div className="truncate font-medium">{entry.accountName}</div>
      <div className="text-xs text-muted-foreground">
        {how}{entry.selectedAgentsOnly ? ". Selected agents only" : ""}
      </div>
    </div>
  );
}

function TeamDialog({
  open,
  onOpenChange,
  team,
  people,
  onSave,
  pending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  team: MemberTeam | null;
  people: MemberAiAccessRow[];
  onSave: (value: { name: string; memberUserIds: string[] }) => void;
  pending: boolean;
}) {
  const [name, setName] = useState(team?.name ?? "");
  const [selected, setSelected] = useState<string[]>(team?.memberUserIds ?? []);
  const toggle = (userId: string, on: boolean) =>
    setSelected((current) => (on ? [...new Set([...current, userId])] : current.filter((id) => id !== userId)));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{team ? "Edit team" : "New team"}</DialogTitle>
          <DialogDescription>
            Share a company AI key with this team in Connectors, and everyone in it can prompt agents with that key.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Name</span>
            <Input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="For example, Sales" />
          </label>
          <div className="space-y-2">
            <div className="text-sm font-medium">People</div>
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
              {people.map((person) => (
                <label key={person.userId} className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent/50">
                  <Checkbox
                    checked={selected.includes(person.userId)}
                    onCheckedChange={(checked) => toggle(person.userId, checked === true)}
                  />
                  <span className="min-w-0 truncate">{personName(person)}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!name.trim() || pending} onClick={() => onSave({ name: name.trim(), memberUserIds: selected })}>
            {team ? "Save team" : "Create team"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Teams of people and, for each person, the AI key their agent runs use.
 * Admins share company keys with people or teams in Connectors; this view shows the
 * result so nobody has to be sent a key by hand.
 */
export function AiAccessSection({ companyId }: { companyId: string }) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<MemberTeam | "new" | null>(null);
  const query = useQuery({
    queryKey: memberTeamQueryKeys.aiAccess(companyId),
    queryFn: () => memberTeamsApi.aiAccess(companyId),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: memberTeamQueryKeys.aiAccess(companyId) });
  const save = useMutation({
    mutationFn: (value: { name: string; memberUserIds: string[] }) =>
      editing && editing !== "new"
        ? memberTeamsApi.update(companyId, editing.id, value)
        : memberTeamsApi.create(companyId, value),
    onSuccess: async () => { setEditing(null); await refresh(); },
    onError: (error) => pushToast({ title: "Team not saved", body: errorText(error), tone: "error" }),
  });
  const remove = useMutation({
    mutationFn: (teamId: string) => memberTeamsApi.remove(companyId, teamId),
    onSuccess: refresh,
    onError: (error) => pushToast({ title: "Team not deleted", body: errorText(error), tone: "error" }),
  });

  if (query.isError) return <ErrorState title="AI access could not be loaded" error={query.error} onRetry={() => query.refetch()} />;
  if (!query.data) return <div className="text-sm text-muted-foreground">Loading AI access...</div>;
  const { members, teams } = query.data;
  const providers = members[0]?.access.map((entry) => entry.provider) ?? [];
  const nameOf = (userId: string) => {
    const person = members.find((member) => member.userId === userId);
    return person ? personName(person) : "Former member";
  };

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Who uses which AI key</h3>
          <p className="text-sm text-muted-foreground">
            A person's agent runs use their own key first. Without one, they use a company key shared with them by name,
            then one shared with their team, then one shared with everyone. Add a company key below, then choose who
            it is shared with in{" "}
            <Link to="/apps" className="underline underline-offset-2">Connectors</Link>. Nobody ever sees a company key.
          </p>
        </div>
        <CompanyAiKeyButtons />
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-160 text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Person</th>
                <th className="px-3 py-2 font-medium">Teams</th>
                {providers.map((provider) => (
                  <th key={provider} className="px-3 py-2 font-medium">{AI_CONNECTION_CAPABILITIES[provider].name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.userId} className="border-t border-border align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium">{personName(member)}</div>
                    {member.name && member.email ? <div className="text-xs text-muted-foreground">{member.email}</div> : null}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {member.teams.length ? member.teams.map((team) => <Badge key={team.id} variant="outline">{team.name}</Badge>) : <span className="text-muted-foreground">None</span>}
                    </div>
                  </td>
                  {member.access.map((entry) => (
                    <td key={entry.provider} className="px-3 py-2"><AccessCell entry={entry} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Teams</h3>
            <p className="text-sm text-muted-foreground">Group people so you can share a company key with all of them at once.</p>
          </div>
          <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New team</Button>
        </div>
        {teams.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            <Users className="mx-auto mb-2 h-5 w-5" />
            No teams yet.
          </div>
        ) : (
          <div className="rounded-lg border border-border">
            {teams.map((team) => (
              <div key={team.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 last:border-b-0">
                <div className="min-w-0">
                  <div className="font-medium">{team.name}</div>
                  <div className="truncate text-sm text-muted-foreground">
                    {team.memberUserIds.length ? team.memberUserIds.map(nameOf).join(", ") : "No people yet"}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(team)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={async () => {
                      const confirmed = await confirm({
                        title: `Delete ${team.name}?`,
                        description: "Its people lose any company key shared only with this team.",
                        confirmLabel: "Delete team",
                        tone: "destructive",
                      });
                      if (confirmed) remove.mutate(team.id);
                    }}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" />Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editing ? (
        <TeamDialog
          key={editing === "new" ? "new" : editing.id}
          open
          onOpenChange={(open) => !open && setEditing(null)}
          team={editing === "new" ? null : editing}
          people={members}
          onSave={(value) => save.mutate(value)}
          pending={save.isPending}
        />
      ) : null}
    </div>
  );
}
