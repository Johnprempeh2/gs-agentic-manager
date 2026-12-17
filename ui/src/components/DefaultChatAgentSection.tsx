import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { canOpenDefaultChat, resolveLeadAgent, type Company } from "@greatstone/shared";
import { agentsApi } from "../api/agents";
import { companiesApi } from "../api/companies";
import { useOptionalToastActions } from "../context/ToastContext";
import { queryKeys } from "../lib/queryKeys";
import { NativeSelect } from "@/components/ui/native-select";
import { Field, ToggleField } from "./agent-config-primitives";

const LEAD_VALUE = "";

/**
 * Company settings: the agent a new chat opens with (GRE-8806). "Ask …" in
 * the sidebar and the phone header, the top of Messages and the phone app all
 * use it. Empty means the team's lead.
 */
export function DefaultChatAgentSection({ company }: {
  company: Pick<Company, "id" | "defaultChatAgentId"> & Partial<Pick<Company, "agentChatOversight">>;
}) {
  const queryClient = useQueryClient();
  const toastActions = useOptionalToastActions();
  const agents = useQuery({
    queryKey: queryKeys.agents.list(company.id),
    queryFn: () => agentsApi.list(company.id),
  });
  const choices = (agents.data ?? [])
    .filter(canOpenDefaultChat)
    .sort((a, b) => a.name.localeCompare(b.name));
  const lead = agents.data ? resolveLeadAgent(agents.data) : null;
  const saved = company.defaultChatAgentId ?? null;
  // A saved agent that is now paused or removed is still shown, so the board sees why it is not used.
  const savedMissing = saved && !choices.some((agent) => agent.id === saved)
    ? agents.data?.find((agent) => agent.id === saved) ?? { id: saved, name: "An agent that was removed" }
    : null;

  const mutation = useMutation({
    mutationFn: (defaultChatAgentId: string | null) => companiesApi.update(company.id, { defaultChatAgentId }),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      const name = updated.defaultChatAgentId
        ? choices.find((agent) => agent.id === updated.defaultChatAgentId)?.name
        : lead?.name;
      toastActions?.pushToast({
        title: name ? `New chats now open with ${name}` : "Default chat agent saved",
        tone: "success",
      });
    },
    onError: (error) => {
      toastActions?.pushToast({
        title: "Your change was not saved",
        body: error instanceof Error ? error.message : "Try again in a moment.",
        tone: "error",
      });
    },
  });

  // Each person's chat is private to them unless the board turns this on (GRE-8949).
  const oversight = useMutation({
    mutationFn: (agentChatOversight: boolean) => companiesApi.update(company.id, { agentChatOversight }),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      toastActions?.pushToast({
        title: updated.agentChatOversight
          ? "Owners and admins can now read other people's chats"
          : "Each chat is now private to its owner",
        tone: "success",
      });
    },
    onError: (error) => {
      toastActions?.pushToast({
        title: "Your change was not saved",
        body: error instanceof Error ? error.message : "Try again in a moment.",
        tone: "error",
      });
    },
  });

  return (
    <div className="gs-glass-card max-w-2xl space-y-4 rounded-xl border p-5" data-testid="company-settings-default-chat-agent">
      <div className="gs-prop-heading text-xs font-medium text-muted-foreground uppercase tracking-wide">
        Chat
      </div>
      <Field
        label="Default chat agent"
        hint="The agent a new chat opens with, on the web and on your phone. Paused agents cannot be chosen."
      >
        <NativeSelect
          id="default-chat-agent"
          aria-label="Default chat agent"
          value={saved ?? LEAD_VALUE}
          disabled={agents.isPending || mutation.isPending}
          onChange={(event) => mutation.mutate(event.target.value === LEAD_VALUE ? null : event.target.value)}
        >
          <option value={LEAD_VALUE}>{lead ? `Team lead (${lead.name})` : "Team lead"}</option>
          {savedMissing ? (
            <option value={savedMissing.id} disabled>
              {savedMissing.name} (cannot chat now)
            </option>
          ) : null}
          {choices.map((agent) => (
            <option key={agent.id} value={agent.id}>{agent.name}</option>
          ))}
        </NativeSelect>
        {savedMissing ? (
          <p className="mt-1 text-xs text-muted-foreground">
            {savedMissing.name} cannot chat now, so new chats open with {lead?.name ?? "the team lead"}. Choose another agent.
          </p>
        ) : null}
        {agents.error ? (
          <p className="mt-1 text-xs text-destructive">We could not load your agents. Reload the page to try again.</p>
        ) : null}
      </Field>
      <ToggleField
        label="Owners and admins can read other people's chats"
        hint="Off: each person's chat with an agent is private to them. On: owners and admins can read it. Only the person it belongs to can ever write in it."
        checked={oversight.isPending ? oversight.variables : !!company.agentChatOversight}
        onChange={(value) => oversight.mutate(value)}
        toggleTestId="company-settings-agent-chat-oversight"
      />
    </div>
  );
}
