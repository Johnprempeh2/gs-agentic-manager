import { describe, expect, it } from "vitest";
import { canOpenDefaultChat, resolveDefaultChatAgent, resolveLeadAgent } from "./default-chat-agent.js";

// Greatstone's shape on 16 Dec: no `ceo` role, Everest leads 22 agents, and
// the on-demand Hermes agent sits at the top of the chart with no reports.
const team = [
  { id: "hermes", role: "general", status: "idle", reportsTo: null },
  { id: "everest", role: "general", status: "idle", reportsTo: null },
  { id: "keystone", role: "engineer", status: "idle", reportsTo: "everest" },
  { id: "mica", role: "engineer", status: "idle", reportsTo: "everest" },
  { id: "harbor", role: "pm", status: "idle", reportsTo: "everest" },
  { id: "memory-link", role: "general", status: "paused", reportsTo: null },
];

describe("resolveDefaultChatAgent (GRE-8806)", () => {
  it("opens the lead, not the first agent in the list, when nothing is set", () => {
    expect(resolveDefaultChatAgent(team, null)).toEqual({ agent: team[1], source: "lead" });
  });

  it("opens the board's chosen agent", () => {
    expect(resolveDefaultChatAgent(team, "keystone")).toEqual({ agent: team[2], source: "setting" });
  });

  it("falls back to the lead when the chosen agent is paused, removed or unknown", () => {
    expect(resolveDefaultChatAgent(team, "memory-link")?.agent.id).toBe("everest");
    const removed = team.map((agent) => (agent.id === "keystone" ? { ...agent, status: "terminated" } : agent));
    expect(resolveDefaultChatAgent(removed, "keystone")?.agent.id).toBe("everest");
    expect(resolveDefaultChatAgent(team, "not-an-agent")?.source).toBe("lead");
  });

  it("returns null when no agent can lead", () => {
    expect(resolveDefaultChatAgent([{ id: "solo", role: "general", status: "idle", reportsTo: null }], null)).toBeNull();
  });
});

describe("resolveLeadAgent", () => {
  it("prefers a ceo, and never picks a paused or terminated one", () => {
    expect(resolveLeadAgent([...team, { id: "boss", role: "ceo", status: "idle", reportsTo: null }])?.id).toBe("boss");
    expect(resolveLeadAgent([...team, { id: "boss", role: "ceo", status: "paused", reportsTo: null }])?.id).toBe("everest");
    expect(resolveLeadAgent([...team, { id: "boss", role: "ceo", status: "terminated", reportsTo: null }])?.id).toBe("everest");
  });

  it("skips a paused top agent for the next one with reports", () => {
    const pausedEverest = team.map((agent) => (agent.id === "everest" ? { ...agent, status: "paused" } : agent));
    expect(resolveLeadAgent([...pausedEverest, { id: "scout", role: "researcher", status: "idle", reportsTo: "hermes" }])?.id).toBe("hermes");
    expect(resolveLeadAgent(pausedEverest)).toBeNull();
  });
});

describe("canOpenDefaultChat", () => {
  it("allows working agents and refuses paused, removed and unapproved ones", () => {
    for (const status of ["idle", "active", "running", "error"]) expect(canOpenDefaultChat({ status })).toBe(true);
    for (const status of ["paused", "terminated", "pending_approval"]) expect(canOpenDefaultChat({ status })).toBe(false);
  });
});
