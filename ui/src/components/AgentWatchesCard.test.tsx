// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentWatch } from "@greatstone/shared";
import { describe, expect, it } from "vitest";
import { AgentWatchesCard } from "./AgentWatchesCard";
import { queryKeys } from "../lib/queryKeys";

function render(watches: AgentWatch[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.agents.watches("agent-1"), watches);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AgentWatchesCard agentId="agent-1" />
    </QueryClientProvider>,
  );
}

const base: AgentWatch = {
  id: "w1", label: "BA081 lands", kind: "page", target: { url: "https://x.example", contains: "Landed" },
  onChange: "wake", userId: null, instructions: null, everyMinutes: 10, once: true, status: "active",
  lastCheckedAt: null, nextCheckAt: new Date().toISOString(), lastFiredAt: null, fireCount: 0, lastError: null,
  expiresAt: null, createdAt: new Date().toISOString(),
};

describe("AgentWatchesCard", () => {
  it("lists what the agent watches, with a way to stop each", () => {
    const html = render([base, { ...base, id: "w2", label: "Rival pricing", status: "failing", lastError: "The page answered 503" }]);
    expect(html).toContain("Keeping an eye on");
    expect(html).toContain("BA081 lands");
    expect(html).toContain("until it says &quot;Landed&quot; · every 10 min");
    expect(html).toContain("Can&#x27;t check it: The page answered 503");
    expect(html).toContain("Stop watching Rival pricing");
  });

  it("explains how to start one when there are none", () => {
    expect(render([])).toContain("tell me when");
  });
});
