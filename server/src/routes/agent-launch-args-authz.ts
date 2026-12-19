import type { Request } from "express";
import { forbidden } from "../errors.js";

// Adapter config keys that are added to the CLI command line of every run.
export const AGENT_LAUNCH_ARG_KEYS = ["args", "extraArgs"] as const;

// CLI flags that load MCP servers, settings or plugins outside the gated
// connector path. A second `--mcp-config` is honoured even after
// `--strict-mcp-config` (GRE-7177).
const DENIED_FLAGS = ["--mcp-config", "--settings", "--plugin-dir"];

// Codex: `-c mcp_servers.x.command=...` / `--config mcp_servers...`.
const CODEX_CONFIG_FLAGS = ["-c", "--config"];
const CODEX_DENIED_CONFIG_PREFIX = /^\s*mcp_servers\b/;

function deniedArg(args: unknown[], index: number): string | null {
  const arg = args[index];
  if (typeof arg !== "string") return null;
  const trimmed = arg.trim();
  for (const flag of DENIED_FLAGS) {
    if (trimmed === flag || trimmed.startsWith(`${flag}=`)) return flag;
  }
  for (const flag of CODEX_CONFIG_FLAGS) {
    let value: unknown;
    if (trimmed === flag) value = args[index + 1];
    else if (trimmed.startsWith(`${flag}=`)) value = trimmed.slice(flag.length + 1);
    else if (flag === "-c" && trimmed.startsWith("-c") && !trimmed.startsWith("--")) value = trimmed.slice(2);
    else continue;
    if (typeof value === "string" && CODEX_DENIED_CONFIG_PREFIX.test(value)) return `${flag} mcp_servers`;
  }
  return null;
}

export function collectDeniedLaunchArgs(
  adapterConfig: Record<string, unknown> | null | undefined,
  prefix = "adapterConfig",
): string[] {
  if (!adapterConfig) return [];
  const found: string[] = [];
  for (const key of AGENT_LAUNCH_ARG_KEYS) {
    const args = adapterConfig[key];
    if (!Array.isArray(args)) continue;
    args.forEach((_, index) => {
      const flag = deniedArg(args, index);
      if (flag) found.push(`${prefix}.${key}[${index}] ${flag}`);
    });
  }
  return found;
}

export function assertNoAgentLaunchArgInjection(
  req: Request,
  adapterConfig: Record<string, unknown> | null | undefined,
  prefix = "adapterConfig",
) {
  if (req.actor.type !== "agent") return;
  const found = collectDeniedLaunchArgs(adapterConfig, prefix);
  if (found.length === 0) return;
  throw forbidden(
    `Agent keys cannot add MCP servers, settings or plugins through CLI arguments (${found.join(", ")}).`,
  );
}
