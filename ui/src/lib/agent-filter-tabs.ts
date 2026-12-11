/**
 * The Agents page's filter tabs, each a route (`/agents/:tab`). Kept apart from
 * the page so the router can list the routes without loading the page's code
 * at boot (GRE-8208).
 */
export const AGENT_FILTER_TABS = ["all", "active", "paused", "error", "builtin"] as const;

export type AgentFilterTab = (typeof AGENT_FILTER_TABS)[number];
