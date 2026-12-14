import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Trash2 } from "lucide-react";
import {
  ALERT_ACTION_GROUP_LABELS,
  ALERT_ACTION_GROUPS,
  type AlertActionGroup,
  type AlertRuleSummary,
} from "@greatstone/shared";
import { alertRulesApi } from "@/api/alertRules";
import type { CompanyMember } from "@/api/access";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useConfirm } from "@/context/ConfirmContext";
import { relativeTime } from "@/lib/utils";

export const alertRulesKey = (companyId: string) => ["alert-rules", companyId] as const;

const DEFAULT_GROUPS: AlertActionGroup[] = [...ALERT_ACTION_GROUPS];

/** One plain line on a rule: off, nothing yet, last sent, waiting, or its last problem. */
export function alertRuleStatusLine(rule: AlertRuleSummary) {
  if (!rule.enabled) return "Turned off. Nothing is sent until you turn it back on.";
  if (rule.lastError) return `Last message failed: ${rule.lastError}`;
  const waiting = rule.pendingCount > 0 ? ` ${rule.pendingCount} more waiting to go out together.` : "";
  if (!rule.lastNotifiedAt) return `Nothing sent yet.${waiting}`;
  return `Last sent ${relativeTime(rule.lastNotifiedAt)}.${waiting}`;
}

function personName(members: CompanyMember[], userId: string) {
  const member = members.find((row) => row.principalId === userId);
  return member?.user?.name || member?.user?.email || "Someone no longer in the organisation";
}

/**
 * Alerts (GRE-8627) on Organisation members: "message me when this person
 * does something big". The server checks each action as it happens, so no
 * agent runs and nothing is polled.
 */
export function AlertRulesSection({ companyId, members }: { companyId: string; members: CompanyMember[] }) {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const rules = useQuery({ queryKey: alertRulesKey(companyId), queryFn: () => alertRulesApi.list(companyId) });
  const people = members
    .filter((member) => member.status === "active" && member.principalType === "user")
    .sort((a, b) => personName(members, a.principalId).localeCompare(personName(members, b.principalId)));
  const [watchedUserId, setWatchedUserId] = useState("");
  const [notifyUserId, setNotifyUserId] = useState("");
  const [name, setName] = useState("");
  const [groups, setGroups] = useState<AlertActionGroup[]>(DEFAULT_GROUPS);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: alertRulesKey(companyId) });

  const create = useMutation({
    mutationFn: () =>
      alertRulesApi.create(companyId, {
        name: name.trim() || `${personName(members, watchedUserId)}'s big actions`,
        watchedUserId,
        notifyUserId,
        actionGroups: groups,
      }),
    onSuccess: () => {
      setWatchedUserId("");
      setName("");
      setGroups(DEFAULT_GROUPS);
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: (input: { id: string; enabled: boolean }) => alertRulesApi.update(companyId, input.id, { enabled: input.enabled }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => alertRulesApi.remove(companyId, id),
    onSuccess: refresh,
  });
  const error = create.error ?? toggle.error ?? remove.error ?? rules.error;
  const toggleGroup = (group: AlertActionGroup, checked: boolean) =>
    setGroups((current) => (checked ? [...new Set([...current, group])] : current.filter((item) => item !== group)));
  const canCreate = Boolean(watchedUserId && notifyUserId && groups.length > 0);

  return (
    <section className="max-w-2xl space-y-4 text-sm">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <BellRing className="h-4 w-4 text-muted-foreground" />
          Alerts
        </h2>
        <p className="text-muted-foreground">
          Get a message the moment a person does something big, such as answering an approval or touching money. The
          message goes to your chat and phone. If several things happen close together, they arrive as one message.
        </p>
      </div>

      {rules.isLoading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : (rules.data ?? []).length > 0 ? (
        <ul className="space-y-2" aria-label="Alert rules">
          {rules.data!.map((rule) => (
            <li key={rule.id} className="space-y-1 rounded-md border border-border p-3" data-testid={`alert-rule-${rule.id}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{rule.name}</p>
                <ToggleSwitch
                  checked={rule.enabled}
                  disabled={toggle.isPending}
                  onCheckedChange={(enabled) => toggle.mutate({ id: rule.id, enabled })}
                  aria-label={`Send alerts for ${rule.name}`}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                When {personName(members, rule.watchedUserId)}:{" "}
                {rule.actionGroups.map((group) => ALERT_ACTION_GROUP_LABELS[group].toLowerCase()).join("; ")}.
              </p>
              <p className="text-xs text-muted-foreground">Tell {personName(members, rule.notifyUserId)}, at most once every {rule.throttleMinutes} minutes.</p>
              <p className={rule.lastError && rule.enabled ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                {alertRuleStatusLine(rule)}
              </p>
              <div className="pt-1">
                <Button type="button" size="sm" variant="ghost" disabled={remove.isPending} aria-label={`Delete ${rule.name}`} onClick={async () => {
                  const ok = await confirm({
                    title: `Delete ${rule.name}?`,
                    description: "These alerts stop. This cannot be undone.",
                    confirmLabel: "Delete",
                    tone: "destructive",
                  });
                  if (ok) remove.mutate(rule.id);
                }}>
                  <Trash2 />
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No alerts yet. Add one below.</p>
      )}

      <form
        className="space-y-3 border-t border-border pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) create.mutate();
        }}
      >
        <p className="font-medium">Add an alert</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="alert-watched">When this person</Label>
            <NativeSelect id="alert-watched" value={watchedUserId} onChange={(event) => setWatchedUserId(event.target.value)}>
              <option value="">Choose a person</option>
              {people.map((member) => (
                <option key={member.principalId} value={member.principalId}>{personName(members, member.principalId)}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="alert-notify">Tell</Label>
            <NativeSelect id="alert-notify" value={notifyUserId} onChange={(event) => setNotifyUserId(event.target.value)}>
              <option value="">Choose a person</option>
              {people.map((member) => (
                <option key={member.principalId} value={member.principalId}>{personName(members, member.principalId)}</option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Does any of these</legend>
          {ALERT_ACTION_GROUPS.map((group) => (
            <label key={group} className="flex items-center gap-2">
              <Checkbox checked={groups.includes(group)} onCheckedChange={(checked) => toggleGroup(group, checked === true)} />
              {ALERT_ACTION_GROUP_LABELS[group]}
            </label>
          ))}
        </fieldset>
        <div className="space-y-1">
          <Label htmlFor="alert-name">Name (optional)</Label>
          <Input id="alert-name" value={name} placeholder="Ben's big actions" onChange={(event) => setName(event.target.value)} />
        </div>
        <Button type="submit" disabled={!canCreate || create.isPending}>
          {create.isPending ? "Adding…" : "Add alert"}
        </Button>
      </form>
      {error ? <p className="text-sm text-destructive" role="alert">That did not work. Please try again in a moment. ({(error as Error).message})</p> : null}
    </section>
  );
}
