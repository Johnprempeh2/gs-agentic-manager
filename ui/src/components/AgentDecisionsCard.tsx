import { useQuery } from "@tanstack/react-query";
import type { AgentDecision } from "@greatstone/shared";
import { agentDecisionsApi } from "../api/agentDecisions";
import { queryKeys } from "../lib/queryKeys";
import { relativeTime } from "../lib/utils";

const OUTCOME: Record<NonNullable<AgentDecision["outcome"]>, { label: string; className: string }> = {
  good: { label: "Went well", className: "text-status-success" },
  mixed: { label: "Mixed", className: "text-status-warning" },
  bad: { label: "Went badly", className: "text-status-danger" },
};

function statusLine(decision: AgentDecision): { label: string; className: string } {
  if (decision.outcome) return OUTCOME[decision.outcome];
  if (decision.lastAskedAt) return { label: `Asked how it went ${relativeTime(decision.lastAskedAt)}`, className: "text-muted-foreground" };
  return { label: `Decided ${relativeTime(decision.decidedAt)}`, className: "text-muted-foreground" };
}

/**
 * Decision journal: the real decisions an agent logged for people, what came
 * of them (it asks at 30 and 90 days), and what that says about their judgement.
 * Hidden until the agent has logged one, so it only shows on agents that use it.
 */
export function AgentDecisionsCard({ agentId }: { agentId: string }) {
  const { data, error } = useQuery({
    queryKey: queryKeys.agents.decisions(agentId),
    queryFn: () => agentDecisionsApi.journal(agentId),
  });
  if (error || !data || data.lessons.logged === 0) return null;
  const { decisions, lessons } = data;

  return (
    <section className="gs-glass-card rounded-xl border p-4" aria-labelledby="agent-decisions-heading">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 id="agent-decisions-heading" className="text-sm font-medium">Decision journal</h3>
        <p className="text-xs text-muted-foreground">
          {lessons.reviewed > 0 ? `${lessons.good} of ${lessons.reviewed} went well` : `${lessons.logged} logged`}
        </p>
      </div>
      {lessons.reviewed >= 3 ? (
        <ul className="mb-3 space-y-1" data-testid="agent-decisions-advice">
          {lessons.advice.slice(0, 3).map((line) => (
            <li key={line} className="text-sm">{line}</li>
          ))}
        </ul>
      ) : null}
      <ul className="space-y-3" data-testid="agent-decisions-list">
        {decisions.slice(0, 6).map((decision) => {
          const status = statusLine(decision);
          return (
            <li key={decision.id} className="min-w-0">
              <p className="truncate text-sm">{decision.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                <span className={status.className}>{status.label}</span>
                {decision.outcomeNote ? ` · ${decision.outcomeNote}` : ` · ${decision.reasoning}`}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
