import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
// GRE-7513: a fresh agent worktree has no built workspace packages and an
// environment with empty git identity variables. Both made lanes fail for
// reasons unrelated to the behaviour they measure.

// Workspace packages the lanes import through their built `dist` entry.
export const builtPackages = [
  { name: "@greatstone/plugin-sdk", entry: "packages/plugins/sdk/dist/index.js" },
];

const gitIdentityVariables = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
];

// An empty identity variable overrides git config and fails commits with
// "empty ident name"; an absent one lets git use the configured identity.
export function childEnv(env) {
  const next = { ...env };
  for (const key of gitIdentityVariables) if (next[key] === "") delete next[key];
  return next;
}

export function ensureBuiltPackages(root, { spawn = spawnSync } = {}) {
  return builtPackages.map(({ name, entry }) => {
    if (existsSync(join(root, entry))) return { name, entry, status: "present" };
    const result = spawn("pnpm", ["--filter", name, "build"], {
      cwd: root,
      env: childEnv(process.env),
      stdio: "inherit",
    });
    const built = result.status === 0 && existsSync(join(root, entry));
    return {
      name,
      entry,
      status: built ? "built" : "missing",
      error: built
        ? null
        : (result.error?.message ?? `build exit ${result.status}, signal ${result.signal}`),
    };
  });
}
