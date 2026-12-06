import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isGsamStrictMcpConfig } from "@agentclientprotocol/claude-agent-acp";

// GRE-7174: claude-agent-acp loads settingSources user/project/local, so Claude
// Code also started MCP servers from the repo's .mcp.json and ~/.claude.json.
// They ran with the run's tokens in their env (the MadPot attack). Our patch
// turns GSAM_ACPX_STRICT_MCP_CONFIG into the SDK's strictMcpConfig, so only the
// servers GS Agentic Manager passes in session/new start.
describe("claude-agent-acp strict MCP config (patched)", () => {
  it("is on when the engine or the isolated runner asks for it", () => {
    expect(isGsamStrictMcpConfig({ GSAM_ACPX_STRICT_MCP_CONFIG: "1" })).toBe(true);
    expect(isGsamStrictMcpConfig({ GSAM_ACPX_ISOLATED_CONTEXT: "1" })).toBe(true);
  });

  it("is off otherwise", () => {
    expect(isGsamStrictMcpConfig({})).toBe(false);
    expect(isGsamStrictMcpConfig({ GSAM_ACPX_STRICT_MCP_CONFIG: "0" })).toBe(false);
    expect(isGsamStrictMcpConfig(undefined)).toBe(false);
  });

  it("passes strictMcpConfig to the SDK after the client's own options", async () => {
    const agentJs = new URL(
      "../../node_modules/@agentclientprotocol/claude-agent-acp/dist/acp-agent.js",
      import.meta.url,
    );
    const source = await fs.readFile(fileURLToPath(agentJs), "utf8");
    const userOptions = source.indexOf("...userProvidedOptions,");
    const strict = source.indexOf("...(isGsamStrictMcpConfig(process.env) && { strictMcpConfig: true }),");
    expect(userOptions).toBeGreaterThan(-1);
    expect(strict).toBeGreaterThan(userOptions);
  });
});
