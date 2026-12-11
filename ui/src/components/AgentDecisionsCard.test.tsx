// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentDecision, AgentDecisionLessons } from "@greatstone/shared";
import { describe, expect, it } from "vitest";
import { AgentDecisionsCard } from "./AgentDecisionsCard";
import { queryKeys } from "../lib/queryKeys";

function render(decisions: AgentDecision[], lessons: Partial<AgentDecisionLessons>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const full: AgentDecisionLessons = {
    logged: decisions.length, reviewed: 0, good: 0, mixed: 0, bad: 0, sure: { reviewed: 0, good: 0 }, unsure: { reviewed: 0, good: 0 },
    byCategory: [], lessons: [], advice: [], ...lessons,
  };
  client.setQueryData(queryKeys.agents.decisions("agent-1"), { decisions, lessons: full });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AgentDecisionsCard agentId="agent-1" />
    </QueryClientProvider>,
  );
}

const base: AgentDecision = {
  id: "d1", companyId: "c", agentId: "agent-1", userId: "u", title: "Price the AI audit at £4,500", reasoning: "Two clients paid £4k",
  expected: null, confidence: 80, category: "pricing", approvalId: null, issueId: null, decidedAt: new Date().toISOString(),
  reviewStage: 0, nextReviewAt: null, outcome: null, outcomeNote: null, reviewedAt: null, lastAskedAt: null,
};

describe("AgentDecisionsCard", () => {
  it("shows decisions, how they went and the lessons", () => {
    const html = render(
      [base, { ...base, id: "d2", title: "Hire a second designer", outcome: "bad", outcomeNote: "Hired too fast" }],
      { reviewed: 3, good: 2, advice: ["2 of 3 reviewed decisions went well."] },
    );
    expect(html).toContain("Decision journal");
    expect(html).toContain("2 of 3 went well");
    expect(html).toContain("2 of 3 reviewed decisions went well.");
    expect(html).toContain("Price the AI audit at £4,500");
    expect(html).toContain("Went badly");
    expect(html).toContain("Hired too fast");
  });

  it("stays hidden on agents that have logged none", () => {
    expect(render([], {})).toBe("");
  });
});
