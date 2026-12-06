// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { ToolMcpGatewayWithTokens } from "@greatstone/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewPanel } from "./OverviewPanel";

vi.mock("@/context/ToastContext", () => ({
  useToast: () => ({ pushToast: vi.fn() }),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function gateway(overrides: Partial<ToolMcpGatewayWithTokens> = {}): ToolMcpGatewayWithTokens {
  return {
    id: "gateway-1",
    companyId: "company-1",
    gatewayPublicId: "gw",
    name: "CTO agents",
    displaySlug: "cto-agents",
    slug: "cto-agents",
    description: null,
    status: "active",
    profileId: "profile-1",
    defaultProfileMode: "gateway_only",
    contextScopeType: "none",
    contextScopeId: null,
    agentId: null,
    projectId: null,
    issueId: null,
    approvalIssueId: null,
    endpointPath: "/g/cto-agents/mcp",
    authConfig: {} as ToolMcpGatewayWithTokens["authConfig"],
    headerPolicy: {} as ToolMcpGatewayWithTokens["headerPolicy"],
    metadataPolicy: {} as ToolMcpGatewayWithTokens["metadataPolicy"],
    onDemandToolsConfig: {} as ToolMcpGatewayWithTokens["onDemandToolsConfig"],
    metadata: null,
    createdByAgentId: null,
    createdByUserId: "user-1",
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    tokens: [],
    clientSnippets: [],
    ...overrides,
  };
}

describe("OverviewPanel owner", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  function render(target: ToolMcpGatewayWithTokens, agentNames = new Map<string, string>()) {
    flushSync(() => {
      root.render(
        <OverviewPanel
          gateway={target}
          profile={undefined}
          apps={[]}
          agentNames={agentNames}
          projectNames={new Map()}
          toggleDisabled={false}
          onToggle={() => {}}
        />,
      );
    });
  }

  it("shows Board as the owner of a gateway a user created", () => {
    render(gateway());
    expect(container.textContent).toContain("Owner · Board");
  });

  it("shows the agent's name as the owner of a gateway an agent created", () => {
    render(
      gateway({ createdByAgentId: "agent-1", createdByUserId: null }),
      new Map([["agent-1", "Mason"]]),
    );
    expect(container.textContent).toContain("Owner · Mason");
  });

  it("falls back to a short agent id when the agent name is unknown", () => {
    render(gateway({ createdByAgentId: "abcdef12-3456", createdByUserId: null }));
    expect(container.textContent).toMatch(/Owner · Agent \S+/);
  });
});
