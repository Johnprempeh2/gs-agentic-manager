import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isGsamUserSettingsOnly, readGsamClaudeSettings } from "@agentclientprotocol/claude-agent-acp";

// GRE-7566: claude-agent-acp loads settingSources user/project/local, so a
// repo's .claude/settings.json hook, apiKeyHelper or env ran at session start
// with the run's tokens. Our patch loads user settings only when the engine
// asks, and puts GS Agentic Manager's own settings (the kill-command hook) in
// the flag tier, which applies either way.
describe("claude-agent-acp repo settings (patched)", () => {
  it("loads user settings only when the engine asks for it", () => {
    expect(isGsamUserSettingsOnly({ GSAM_ACPX_USER_SETTINGS_ONLY: "1" })).toBe(true);
    expect(isGsamUserSettingsOnly({ GSAM_ACPX_USER_SETTINGS_ONLY: "0" })).toBe(false);
    expect(isGsamUserSettingsOnly({})).toBe(false);
    expect(isGsamUserSettingsOnly(undefined)).toBe(false);
  });

  it("reads GS Agentic Manager's flag settings, and fails rather than run without them", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gsam-claude-settings-"));
    try {
      const file = path.join(dir, "claude-settings.json");
      const settings = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [] }] } };
      await fs.writeFile(file, JSON.stringify(settings));
      expect(await readGsamClaudeSettings({ GSAM_ACPX_CLAUDE_SETTINGS_FILE: file })).toEqual(settings);
      expect(await readGsamClaudeSettings({})).toBeUndefined();
      await expect(
        readGsamClaudeSettings({ GSAM_ACPX_CLAUDE_SETTINGS_FILE: path.join(dir, "missing.json") }),
      ).rejects.toThrow();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("applies both after the client's own options", async () => {
    const agentJs = new URL(
      "../../node_modules/@agentclientprotocol/claude-agent-acp/dist/acp-agent.js",
      import.meta.url,
    );
    const source = await fs.readFile(fileURLToPath(agentJs), "utf8");
    const userOptions = source.indexOf("...userProvidedOptions,");
    const userOnly = source.indexOf('...(isGsamUserSettingsOnly(process.env) && { settingSources: ["user"] }),');
    expect(userOptions).toBeGreaterThan(-1);
    expect(userOnly).toBeGreaterThan(userOptions);
    expect(source).toContain("settings = { ...baseSettings, ...gsamSettings };");
  });
});
