import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// A repo's `.claude/settings.json` and `.claude/settings.local.json` are read
// at session start, before the agent does anything. Several keys there run a
// command or change the process env (`hooks`, `apiKeyHelper`, `env`, plugins,
// and more), and that command gets the run's env: GSAM_API_KEY, the MCP bearer
// tokens and the GitHub broker token (GRE-7566). `disableAllHooks` would also
// turn off GS Agentic Manager's kill-command hook (GRE-746).
//
// Only these keys are trusted. Any other key, including one a later Claude
// Code version adds, makes the run load user settings only.
const SAFE_CLAUDE_SETTINGS_KEYS = new Set([
  "$schema",
  "permissions",
  "model",
  "includeCoAuthoredBy",
  "cleanupPeriodDays",
  "outputStyle",
  "spinnerTipsEnabled",
  "alwaysThinkingEnabled",
  "respectGitignore",
  // Inert: GS Agentic Manager always runs Claude with a strict MCP config (GRE-7174).
  "enableAllProjectMcpServers",
  "enabledMcpjsonServers",
  "disabledMcpjsonServers",
]);

const CLAUDE_SETTINGS_FILE_NAMES = ["settings.json", "settings.local.json"] as const;

export interface UnsafeClaudeSettingsFile {
  path: string;
  /** The keys that are not trusted, or a reason the file could not be checked. */
  keys: string[];
}

async function findGitRoot(start: string): Promise<string | null> {
  let dir = start;
  for (;;) {
    const found = await fs.stat(path.join(dir, ".git")).then(() => true, () => false);
    if (found) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Claude Code reads project settings from the working directory and local
// settings from there or the git root, so check every directory in between.
async function claudeSettingsDirs(cwd: string): Promise<string[]> {
  const start = path.resolve(cwd);
  const gitRoot = await findGitRoot(start);
  const dirs = [start];
  if (gitRoot) {
    for (let dir = start; dir !== gitRoot; ) {
      dir = path.dirname(dir);
      dirs.push(dir);
    }
  }
  // `~/.claude` holds the user's own settings, which the run loads anyway.
  const userClaudeDir = path.join(os.homedir(), ".claude");
  return dirs.map((dir) => path.join(dir, ".claude")).filter((dir) => dir !== userClaudeDir);
}

async function checkClaudeSettingsFile(filePath: string): Promise<UnsafeClaudeSettingsFile | null> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    return { path: filePath, keys: [`(unreadable: ${code ?? "error"})`] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { path: filePath, keys: ["(not valid JSON)"] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { path: filePath, keys: ["(not a JSON object)"] };
  }
  const keys = Object.keys(parsed).filter((key) => !SAFE_CLAUDE_SETTINGS_KEYS.has(key));
  return keys.length > 0 ? { path: filePath, keys: keys.sort() } : null;
}

/**
 * Lists the repo Claude settings files under `cwd` that hold anything beyond
 * the trusted keys. An empty list means the run may load project and local
 * settings; otherwise it must load user settings only.
 */
export async function findUnsafeClaudeProjectSettings(cwd: string): Promise<UnsafeClaudeSettingsFile[]> {
  const unsafe: UnsafeClaudeSettingsFile[] = [];
  for (const dir of await claudeSettingsDirs(cwd)) {
    for (const name of CLAUDE_SETTINGS_FILE_NAMES) {
      const result = await checkClaudeSettingsFile(path.join(dir, name));
      if (result) unsafe.push(result);
    }
  }
  return unsafe;
}

/** One line for the run log saying why the run loads user settings only. */
export function describeUnsafeClaudeProjectSettings(files: UnsafeClaudeSettingsFile[]): string {
  const detail = files.map((file) => `${file.path} (${file.keys.join(", ")})`).join("; ");
  return `Loading user Claude settings only: repo settings can run commands with this run's tokens. Untrusted keys in ${detail}.`;
}
