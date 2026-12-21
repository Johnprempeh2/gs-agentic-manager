#!/usr/bin/env node

// Refresh the Greatstone git guards when an agent worktree is provisioned.
//
// Invoked from the root postinstall. The GS Agentic Manager platform project
// provisions worktrees with `pnpm install`, not scripts/provision-worktree.sh,
// so this is the step that runs on every provision (GRE-9473). It acts only
// when this checkout is the run's own worktree (GSAM_WORKSPACE_WORKTREE_PATH),
// so CI, Docker builds, release installs and people at a terminal are left
// alone. It never fails the install: a failed refresh prints its reason, then
// the drift check warns about any guard that is missing or stale.

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..", "..");
const installer = resolve(scriptDir, "install.sh");

function canonical(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
}

function run(args) {
  return spawnSync("bash", [installer, ...args], { cwd: repoRoot, encoding: "utf8" });
}

function main() {
  const worktree = process.env.GSAM_WORKSPACE_WORKTREE_PATH?.trim();
  if (!worktree || canonical(worktree) !== canonical(repoRoot)) return;

  const install = run([repoRoot]);
  if (install.stdout) process.stderr.write(install.stdout);
  if (install.stderr) process.stderr.write(install.stderr);
  if (install.status !== 0) {
    const reason = install.error?.message ?? `exit ${install.status ?? install.signal}`;
    console.error(`git-hooks: guard install failed (${reason}); continuing.`);
  }

  const check = run(["--check", repoRoot]);
  if (check.stderr) process.stderr.write(check.stderr);
}

try {
  main();
} catch (error) {
  console.error(`git-hooks: guard install failed (${error instanceof Error ? error.message : String(error)}); continuing.`);
}
