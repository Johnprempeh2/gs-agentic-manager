import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentWatch } from "@greatstone/shared";
import { agentWatchesApi } from "../api/agentWatches";
import { queryKeys } from "../lib/queryKeys";
import { relativeTime } from "../lib/utils";
import { Button } from "@/components/ui/button";

const KIND_LABEL: Record<AgentWatch["kind"], string> = {
  page: "Web page",
  task: "Task",
  deal: "Deal",
  attention: "Things that need a person",
};

function watchLine(watch: AgentWatch): string {
  const target = watch.target as Record<string, unknown>;
  const parts = [KIND_LABEL[watch.kind]];
  if (watch.kind === "page" && typeof target.contains === "string") parts.push(`until it says "${target.contains}"`);
  if (watch.kind === "attention") parts.push("as it happens");
  else parts.push(`every ${watch.everyMinutes < 60 ? `${watch.everyMinutes} min` : `${Math.round(watch.everyMinutes / 60)} h`}`);
  if (watch.lastFiredAt) parts.push(`last changed ${relativeTime(watch.lastFiredAt)}`);
  else if (watch.lastCheckedAt) parts.push(`checked ${relativeTime(watch.lastCheckedAt)}`);
  return parts.join(" · ");
}

/**
 * "Keeping an eye on": the watches an agent set for people ("tell me when Ben
 * replies"). Checks cost no AI; the agent is woken only when something changes.
 */
export function AgentWatchesCard({ agentId }: { agentId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: queryKeys.agents.watches(agentId),
    queryFn: () => agentWatchesApi.list(agentId),
  });
  const stop = useMutation({
    mutationFn: (watchId: string) => agentWatchesApi.cancel(agentId, watchId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.agents.watches(agentId) }),
  });
  const watches = data ?? [];

  return (
    <section className="gs-glass-card rounded-xl border p-4" aria-labelledby="agent-watches-heading">
      <h3 id="agent-watches-heading" className="mb-3 text-sm font-medium">Keeping an eye on</h3>
      {error ? (
        <p className="text-sm text-status-danger">Could not load what this agent is watching.</p>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : watches.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet. Ask it to "tell me when" something changes and it will watch it here.</p>
      ) : (
        <ul className="space-y-3" data-testid="agent-watches-list">
          {watches.map((watch) => (
            <li key={watch.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm">{watch.label}</p>
                <p className="text-xs text-muted-foreground">
                  {watch.status === "failing" ? `Can't check it: ${watch.lastError ?? "unknown error"}` : watchLine(watch)}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={stop.isPending}
                onClick={() => stop.mutate(watch.id)}
                aria-label={`Stop watching ${watch.label}`}
              >
                Stop
              </Button>
            </li>
          ))}
        </ul>
      )}
      {stop.error ? <p className="mt-2 text-xs text-status-danger">Could not stop that watch. Try again.</p> : null}
    </section>
  );
}
