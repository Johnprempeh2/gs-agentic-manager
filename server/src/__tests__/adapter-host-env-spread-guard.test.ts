import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// GRE-7175: a local adapter that builds child env from `{ ...process.env, ...env }`
// hands the agent (and every tool and MCP server it starts) the server's own
// secrets. Child env must come from mergeAgentHostEnv / runChildProcess.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const ROOTS = [
  path.join(repoRoot, "packages", "adapters"),
  path.join(repoRoot, "server", "src", "adapters"),
];

// In-process reads only: these values never become a child process env.
const ALLOWED = new Set([
  // Seeds the managed CODEX_HOME by reading host config files.
  "packages/adapters/codex-local/src/server/execute.ts:...process.env, CODEX_HOME",
  // Predicts the billing type from host keys; nothing is spawned with it.
  "packages/adapters/codex-local/src/server/acp.ts:...(considerHostEnv ? process.env : {})",
]);

const SPREAD = /\.\.\.(?:\([^)]*\?\s*)?process\.env\b|sanitizeInheritedPaperclipEnv\(process\.env\)/g;

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("adapter child env", () => {
  it("never spreads the server process.env into env an adapter builds", () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of listSourceFiles(root)) {
        const rel = path.relative(repoRoot, file).split(path.sep).join("/");
        const lines = readFileSync(file, "utf8").split("\n");
        lines.forEach((line, index) => {
          for (const match of line.matchAll(SPREAD)) {
            const allowed = [...ALLOWED].some(
              (entry) => entry.startsWith(`${rel}:`) && line.includes(entry.slice(rel.length + 1)),
            );
            if (!allowed) offenders.push(`${rel}:${index + 1}: ${match[0]}`);
          }
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
