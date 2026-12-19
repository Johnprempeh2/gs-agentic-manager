import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolvePaperclipInstanceRootForAdapter } from "./server-utils.js";

// Kimi Code (2.10.1) always starts the MCP servers in $KIMI_CODE_HOME/mcp.json
// and the plugins in $KIMI_CODE_HOME/plugins, on both `kimi -p` and `kimi acp`,
// and has no flag to turn them off. Those servers inherit the run's env
// (GSAM_API_KEY, MCP bearer tokens, GitHub broker token). A local run therefore
// gets a company-managed KIMI_CODE_HOME that links every entry of the user's
// Kimi home except these (GRE-9194).
export const KIMI_HOME_EXCLUDED_ENTRIES: readonly string[] = ["mcp.json", "plugins"];

// Kimi's interactive screen imports a legacy ~/.kimi (kimi-cli) home, mcp.json
// included, into the current home unless this marker is present.
const KIMI_SKIP_LEGACY_MIGRATION_MARKER = ".skip-migration-from-kimi-cli";

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * The user's own Kimi home: KIMI_CODE_HOME from adapter config env, then the
 * server env, then `<HOME>/.kimi-code` (adapter config HOME first).
 */
export function resolveSourceKimiHomeDir(
  envConfig: Record<string, unknown> = {},
  processEnv: NodeJS.ProcessEnv = process.env,
): string {
  const configured = nonEmpty(envConfig.KIMI_CODE_HOME) ?? nonEmpty(processEnv.KIMI_CODE_HOME);
  if (configured) return path.resolve(configured);
  const home = nonEmpty(envConfig.HOME);
  return path.join(home ? path.resolve(home) : os.homedir(), ".kimi-code");
}

export function resolveManagedKimiHomeDir(
  companyId: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const instanceRoot = resolvePaperclipInstanceRootForAdapter({ env });
  return path.resolve(instanceRoot, "companies", companyId, "kimi-home");
}

async function lstatOrNull(target: string) {
  return fs.lstat(target).catch(() => null);
}

// Replace `linkPath` with a symlink to `target` in one rename, so a concurrent
// run never sees the entry missing.
async function replaceWithSymlink(target: string, linkPath: string): Promise<void> {
  const tmp = `${linkPath}.gsam-${process.pid}-${randomBytes(4).toString("hex")}`;
  await fs.symlink(target, tmp);
  try {
    await fs.rename(tmp, linkPath);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Build (or refresh) the managed Kimi home and return its path.
 *
 * Every top-level entry of the source home is linked in, so the login
 * (`credentials/`, written by atomic rename inside that folder), config,
 * sessions and device id stay shared with the user's Kimi install. The
 * excluded entries are removed from the managed home on every call. A real
 * directory Kimi created in the managed home is left alone; a plain file that
 * shadows a source entry is replaced by the link again.
 */
export async function prepareManagedKimiHome(input: {
  sourceHome: string;
  targetHome: string;
}): Promise<string> {
  const sourceHome = path.resolve(input.sourceHome);
  const targetHome = path.resolve(input.targetHome);
  await fs.mkdir(targetHome, { recursive: true, mode: 0o700 });
  if (sourceHome === targetHome) {
    throw new Error(`Managed Kimi home ${targetHome} cannot be its own source.`);
  }

  const excluded = new Set(KIMI_HOME_EXCLUDED_ENTRIES);
  for (const name of KIMI_HOME_EXCLUDED_ENTRIES) {
    await fs.rm(path.join(targetHome, name), { recursive: true, force: true });
  }

  const sourceEntries = await fs.readdir(sourceHome).catch(() => [] as string[]);
  for (const name of sourceEntries) {
    if (excluded.has(name)) continue;
    const sourcePath = path.join(sourceHome, name);
    const linkPath = path.join(targetHome, name);
    const existing = await lstatOrNull(linkPath);
    if (existing?.isSymbolicLink()) {
      if ((await fs.readlink(linkPath)) === sourcePath) continue;
    } else if (existing?.isDirectory()) {
      continue;
    }
    await replaceWithSymlink(sourcePath, linkPath);
  }

  const marker = path.join(targetHome, KIMI_SKIP_LEGACY_MIGRATION_MARKER);
  if (!(await lstatOrNull(marker))) {
    await fs.writeFile(marker, "", { mode: 0o600 });
  }
  return targetHome;
}
