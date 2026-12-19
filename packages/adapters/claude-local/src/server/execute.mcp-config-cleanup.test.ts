import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runProcess } = vi.hoisted(() => ({ runProcess: vi.fn() }));
vi.mock("@greatstone/adapter-utils/execution-target", async () => {
  const actual = await vi.importActual<typeof import("@greatstone/adapter-utils/execution-target")>("@greatstone/adapter-utils/execution-target");
  return { ...actual,
    ensureAdapterExecutionTargetCommandResolvable: vi.fn(async () => {}),
    ensureAdapterExecutionTargetRuntimeCommandInstalled: vi.fn(async () => {}),
    resolveAdapterExecutionTargetCommandForLogs: vi.fn(async () => process.execPath),
    runAdapterExecutionTargetProcess: runProcess,
  };
});
import { execute } from "./execute.js";

// GRE-7176: the per-run MCP config holds the run's API token as a bearer, so
// it must not outlive the run.
describe("claude per-run MCP config", () => {
  let home: string;
  beforeEach(async () => {
    vi.clearAllMocks();
    home = await fs.mkdtemp(path.join(os.tmpdir(), "claude-mcp-config-cleanup-"));
    vi.stubEnv("GSAM_HOME", home);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(home, { recursive: true, force: true });
  });

  it.each([
    ["the run finishes", false],
    ["the run throws", true],
  ])("is deleted when %s", async (_label, throws) => {
    let configPath = "";
    let existedDuringRun = false;
    runProcess.mockImplementation(async (_runId, _target, _command, args: string[]) => {
      if (args.includes("--version")) return { exitCode: 0, signal: null, timedOut: false, stdout: "2.1.284 (Claude Code)\n", stderr: "" };
      configPath = args[args.indexOf("--mcp-config") + 1]!;
      existedDuringRun = await fs.access(configPath).then(() => true, () => false);
      if (throws) throw new Error("provider crashed");
      return { exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "" };
    });
    const run = execute({
      runId: "mcp-config-cleanup-run",
      agent: { id: "mcp-config-agent", companyId: "mcp-config-company", name: "Worker", adapterType: "claude_local", adapterConfig: {} },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
      config: { cwd: home, engine: "cli", outputInactivityTimeoutMs: null },
      context: {}, onLog: async () => {},
    } as never);
    if (throws) await expect(run).rejects.toThrow("provider crashed");
    else await run;
    expect(configPath).toContain(path.join("runs", "mcp-config-cleanup-run", "mcp"));
    expect(existedDuringRun).toBe(true);
    await expect(fs.access(configPath)).rejects.toThrow();
  });
});
