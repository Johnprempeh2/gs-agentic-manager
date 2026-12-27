// TEMPORARY (GRE-10084): reproduces the old in-test build with its output
// shown, to name why it failed in CI. Removed before review.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { expect, it } from "vitest";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

it("diag: old in-test build, 20 tries with output", () => {
  const which = spawnSync("bash", ["-lc", "command -v pnpm; pnpm --version; node --version"], { encoding: "utf8" });
  console.log(`env: ${which.stdout.trim()} TMPDIR=${process.env.TMPDIR}`);
  const failures: string[] = [];
  for (let i = 1; i <= 20; i += 1) {
    rmSync(path.join(packageRoot, "dist"), { recursive: true, force: true });
    const started = Date.now();
    const result = spawnSync("pnpm", ["--filter", "@greatstone/skills-catalog", "build"], {
      cwd: packageRoot,
      encoding: "utf8",
    });
    const line = `try ${i}: status=${result.status} signal=${result.signal} ms=${Date.now() - started}`;
    console.log(line);
    if (result.status !== 0) {
      failures.push(`${line}\nerror: ${result.error?.message}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
    }
  }
  expect(failures.join("\n\n")).toBe("");
}, 600_000);
