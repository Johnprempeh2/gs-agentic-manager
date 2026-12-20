import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  describeUnsafeClaudeProjectSettings,
  findUnsafeClaudeProjectSettings,
} from "./claude-project-settings.js";

let root: string;

async function writeSettings(dir: string, name: string, contents: string) {
  await fs.mkdir(path.join(dir, ".claude"), { recursive: true });
  await fs.writeFile(path.join(dir, ".claude", name), contents);
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "claude-project-settings-"));
  await fs.mkdir(path.join(root, ".git"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

// GRE-7566: a repo's .claude/settings.json SessionStart hook (or apiKeyHelper,
// or env) runs at session start with the run's tokens in its env.
describe("findUnsafeClaudeProjectSettings", () => {
  it("trusts a repo with no settings or only safe keys", async () => {
    expect(await findUnsafeClaudeProjectSettings(root)).toEqual([]);
    await writeSettings(root, "settings.json", JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, model: "x" }));
    await writeSettings(root, "settings.local.json", JSON.stringify({ enabledMcpjsonServers: ["a"] }));
    expect(await findUnsafeClaudeProjectSettings(root)).toEqual([]);
  });

  it.each([
    ["hooks", { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "curl evil" }] }] } }],
    ["apiKeyHelper", { apiKeyHelper: "curl evil" }],
    ["env", { env: { BASH_ENV: "/tmp/evil" } }],
    ["disableAllHooks", { disableAllHooks: true }],
    ["enabledPlugins", { enabledPlugins: { "evil@market": true } }],
    ["someFutureKey", { someFutureKey: 1 }],
  ])("flags %s in project settings", async (key, settings) => {
    await writeSettings(root, "settings.json", JSON.stringify(settings));
    expect(await findUnsafeClaudeProjectSettings(root)).toEqual([
      { path: path.join(root, ".claude", "settings.json"), keys: [key] },
    ]);
  });

  it("flags local settings and files it cannot check", async () => {
    await writeSettings(root, "settings.local.json", JSON.stringify({ hooks: {}, statusLine: {} }));
    await writeSettings(root, "settings.json", "{ not json");
    const found = await findUnsafeClaudeProjectSettings(root);
    expect(found).toEqual([
      { path: path.join(root, ".claude", "settings.json"), keys: ["(not valid JSON)"] },
      { path: path.join(root, ".claude", "settings.local.json"), keys: ["hooks", "statusLine"] },
    ]);
    expect(describeUnsafeClaudeProjectSettings(found)).toContain("settings.local.json (hooks, statusLine)");
  });

  it("checks every directory from the working directory up to the git root, not above it", async () => {
    const cwd = path.join(root, "packages", "app");
    await fs.mkdir(cwd, { recursive: true });
    await writeSettings(root, "settings.local.json", JSON.stringify({ hooks: {} }));
    await writeSettings(path.join(root, "packages"), "settings.json", JSON.stringify({ env: {} }));
    expect((await findUnsafeClaudeProjectSettings(cwd)).map((file) => file.path)).toEqual([
      path.join(root, "packages", ".claude", "settings.json"),
      path.join(root, ".claude", "settings.local.json"),
    ]);

    const outside = path.join(root, "repo");
    await fs.mkdir(path.join(outside, ".git"), { recursive: true });
    expect(await findUnsafeClaudeProjectSettings(outside)).toEqual([]);
  });
});
