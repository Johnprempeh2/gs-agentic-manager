import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tscBin = path.join(path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");

// GRE-10084: a failed step throws with its exit status, signal, stdout and
// stderr, so a CI failure shows why instead of only "Command failed".
function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.error || result.status !== 0) {
    throw new Error(
      [
        `${command} ${args.join(" ")} failed in ${cwd}`,
        `status: ${result.status} signal: ${result.signal}${result.error ? ` error: ${result.error.message}` : ""}`,
        `stdout:\n${result.stdout ?? ""}`,
        `stderr:\n${result.stderr ?? ""}`,
      ].join("\n"),
    );
  }
  return result.stdout;
}

function readPackMetadata(packageDir: string) {
  const output = run("npm", ["pack", "--dry-run", "--json"], packageDir);
  const metadata = JSON.parse(output);
  if (!Array.isArray(metadata) || metadata.length === 0 || typeof metadata[0]?.filename !== "string") {
    throw new Error(`Unexpected npm pack output from ${packageDir}: ${output}`);
  }
  return metadata[0] as { filename: string; files: Array<{ path: string }> };
}

describe("skills catalog package artifacts", () => {
  const cleanup: string[] = [];

  afterEach(async () => {
    await Promise.all(cleanup.map((entry) => rm(entry, { force: true, recursive: true })));
    cleanup.length = 0;
  });

  // GRE-10084: the package is compiled and packed in a temporary copy, so the
  // test never writes the package's own dist/ or generated/catalog.json and
  // does not depend on whether another step already built dist/.
  it("packs dist manifest and catalog files for npm artifact consumers", () => {
    const stage = mkdtempSync(path.join(tmpdir(), "paperclip-skills-catalog-pack-"));
    cleanup.push(stage);

    run(process.execPath, [tscBin, "-p", path.join(packageRoot, "tsconfig.json"), "--outDir", path.join(stage, "dist")], packageRoot);
    for (const entry of ["package.json", "catalog", "generated"]) {
      cpSync(path.join(packageRoot, entry), path.join(stage, entry), { recursive: true });
    }

    const paths = readPackMetadata(stage).files.map((entry) => entry.path);

    expect(paths).toContain("dist/generated/catalog.json");
    expect(paths).toContain("dist/src/index.js");
    expect(paths).toContain("generated/catalog.json");
    expect(paths).toContain("catalog/bundled/software-development/github-pr-workflow/SKILL.md");
    expect(paths).toContain("catalog/optional/browser/agent-browser/SKILL.md");
    expect(paths).toContain("package.json");
  }, 120_000);
});
