import { projectInheritedExecutionEnv } from "@greatstone/adapter-utils/inherited-env";

/** Closed host context plus credentials explicitly authorized for this operation. */
export function workspaceProcessEnv(
  explicit: NodeJS.ProcessEnv = {},
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return { ...projectInheritedExecutionEnv(inherited), ...explicit };
}

// GSAM: the provision script and `worktree reseed` find this instance's data
// folder through these keys. They hold paths, not credentials, so they pass by
// name; without them a new worktree seeds from the legacy default home instead.
export const WORKSPACE_INSTANCE_LOCATION_ENV_KEYS = [
  "GSAM_HOME",
  "GSAM_INSTANCE_ID",
  "GSAM_CONFIG",
  "GSAM_WORKTREES_DIR",
] as const;

/** The named keys that are set in `inherited`, and nothing else. */
export function pickInheritedEnv(
  keys: readonly string[],
  inherited: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const picked: NodeJS.ProcessEnv = {};
  for (const key of keys) {
    const value = inherited[key];
    if (typeof value === "string") picked[key] = value;
  }
  return picked;
}
