import type { AgentDecision, AgentDecisionLessons } from "@greatstone/shared";
import { api } from "./client";

/** An agent's decision journal: decisions it logged for people, how they turned out, and the lessons. */
export const agentDecisionsApi = {
  journal: (agentId: string) =>
    api.get<{ decisions: AgentDecision[]; lessons: AgentDecisionLessons }>(`/agents/${encodeURIComponent(agentId)}/decisions`),
};
