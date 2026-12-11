import type { AgentWatch } from "@greatstone/shared";
import { api } from "./client";

/** What an agent is keeping an eye on ("tell me when"), and a way to stop it. */
export const agentWatchesApi = {
  list: (agentId: string) => api.get<AgentWatch[]>(`/agents/${encodeURIComponent(agentId)}/watches`),
  cancel: (agentId: string, watchId: string) =>
    api.post<AgentWatch>(`/agents/${encodeURIComponent(agentId)}/watches/${encodeURIComponent(watchId)}/cancel`, {}),
};
