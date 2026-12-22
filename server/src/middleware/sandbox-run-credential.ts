import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import path from "node:path";
import { AGENT_RUN_ID_ENV_KEYS, DEV_DATA_DIR_ENV_KEY } from "@greatstone/shared/agent-run-env";
import { logger } from "./logger.js";

/**
 * A sandbox started inside an agent run trusts that run as its local board (GRE-9592).
 *
 * The local boundary (local-agent-process-boundary.ts) refuses board access to
 * any process from an agent run. That is right for the live app, but a sandbox
 * the run started (`pnpm dev:once --data-dir ./tmp/sandbox`) refused the same
 * run too: the sandbox drops the run's GSAM_AGENT_ID at start, so the run's
 * curl looked like a foreign agent, and a checker could not call board routes
 * on its own throwaway server.
 *
 * A server that the dev runner started with `--data-dir` (GSAM_DEV_DATA_DIR is
 * its GSAM_HOME) and that carries a run marker (GSAM_RUN_ID, kept by the
 * agent-run scrub) writes a fresh random token to `sandbox-run-token` in its own data
 * folder, readable by its owner only. A no-credential request that sends the
 * token in `X-GSAM-Sandbox-Token` is the local board. The match is on the
 * sandbox's own data folder, not on the caller's run id: another server has
 * another token, and a server started any other way (live, previews, client
 * instances) writes none and accepts no token.
 */
export const SANDBOX_RUN_TOKEN_HEADER = "x-gsam-sandbox-token";
export const SANDBOX_RUN_TOKEN_FILE = "sandbox-run-token";

export interface SandboxRunCredential {
  tokenPath: string;
  matches(headers: IncomingHttpHeaders): boolean;
}

function isSandboxStartedInsideRun(env: NodeJS.ProcessEnv): boolean {
  const dataDir = env[DEV_DATA_DIR_ENV_KEY]?.trim();
  const home = env.GSAM_HOME?.trim();
  if (!dataDir || !home || path.resolve(dataDir) !== path.resolve(home)) return false;
  return AGENT_RUN_ID_ENV_KEYS.some((key) => Boolean(env[key]?.trim()));
}

export function createSandboxRunCredential(options: {
  instanceRoot: string;
  env?: NodeJS.ProcessEnv;
}): SandboxRunCredential | null {
  const tokenPath = path.join(options.instanceRoot, SANDBOX_RUN_TOKEN_FILE);
  if (!isSandboxStartedInsideRun(options.env ?? process.env)) {
    // A token left by an earlier start of this folder inside a run is no longer accepted; remove it.
    rmSync(tokenPath, { force: true });
    return null;
  }
  const token = randomBytes(32).toString("hex");
  const expected = Buffer.from(token);
  mkdirSync(options.instanceRoot, { recursive: true });
  const staging = `${tokenPath}.${process.pid}.tmp`;
  writeFileSync(staging, `${token}\n`, { mode: 0o600 });
  renameSync(staging, tokenPath);
  return {
    tokenPath,
    matches(headers) {
      const sent = headers[SANDBOX_RUN_TOKEN_HEADER];
      if (typeof sent !== "string") return false;
      const actual = Buffer.from(sent.trim());
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    },
  };
}

let shared: SandboxRunCredential | null = null;

/** Called once at startup, before the server listens. */
export function initSandboxRunCredential(instanceRoot: string): SandboxRunCredential | null {
  try {
    shared = createSandboxRunCredential({ instanceRoot });
  } catch (err) {
    logger.warn({ err }, "Could not write the sandbox run token; the run that started this server keeps today's local access");
    shared = null;
  }
  if (shared) logger.info(`Sandbox started inside an agent run; board token for that run at ${shared.tokenPath}`);
  return shared;
}

export function sandboxRunCredential(): SandboxRunCredential | null {
  return shared;
}
