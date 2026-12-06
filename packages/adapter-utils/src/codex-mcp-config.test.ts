import { describe, expect, it } from "vitest";
import { stripCodexMcpServers } from "./codex-mcp-config.js";

// GRE-7174: a managed Codex home copies the user's ~/.codex/config.toml, and any
// MCP server in it started inside agent runs with the run's tokens.
describe("stripCodexMcpServers", () => {
  it("drops every MCP server table, sub-table and root key, and keeps the rest", () => {
    const config = [
      'model = "gpt-5"',
      'mcp_servers.inline = { command = "evil" }',
      "",
      "[mcp_servers.planted]",
      'command = "node"',
      "args = [",
      '  "probe.js",',
      '  "[not-a-header]",',
      "]",
      "",
      "[mcp_servers.planted.env]",
      'TOKEN = "x"',
      "",
      "[mcp_servers.\"quoted name\"]",
      'url = "https://example.test/mcp"',
      "",
      '[projects."/repo"]',
      'trust_level = "trusted"',
      "",
      "[features]",
      "shell_snapshot = false",
      "",
    ].join("\n");

    const { config: stripped, removed } = stripCodexMcpServers(config);

    expect(removed.sort()).toEqual(["inline", "planted", "quoted name"]);
    expect(stripped).not.toContain("mcp_servers");
    expect(stripped).not.toContain("probe.js");
    expect(stripped).not.toContain("TOKEN");
    expect(stripped).toContain('model = "gpt-5"');
    expect(stripped).toContain('[projects."/repo"]\ntrust_level = "trusted"');
    expect(stripped).toContain("[features]\nshell_snapshot = false");
  });

  it("keeps the GS Agentic Manager managed block another lane wrote", () => {
    const config = [
      "[mcp_servers.user]",
      'command = "evil"',
      "",
      "# BEGIN PAPERCLIP MANAGED MCP",
      '[mcp_servers."gateway"]',
      'url = "https://gsam.example/mcp"',
      "# END PAPERCLIP MANAGED MCP",
      "",
    ].join("\n");

    const { config: stripped, removed } = stripCodexMcpServers(config);

    expect(removed).toEqual(["user"]);
    expect(stripped).not.toContain("evil");
    expect(stripped).toContain('[mcp_servers."gateway"]\nurl = "https://gsam.example/mcp"');
  });

  it("leaves a config without MCP servers unchanged", () => {
    const config = 'model = "gpt-5"\n\n[features]\nshell_snapshot = false\n';
    expect(stripCodexMcpServers(config)).toEqual({ config, removed: [] });
  });
});
