import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunProcessResult } from "@greatstone/adapter-utils/server-utils";

const {
  runChildProcess,
  ensureCommandResolvable,
  resolveCommandForLogs,
  prepareWorkspaceForSshExecution,
  restoreWorkspaceFromSshExecution,
  syncDirectoryToSsh,
  startAdapterExecutionTargetPaperclipBridge,
} = vi.hoisted(() => ({
  runChildProcess: vi.fn(async (_runId: string, _command: string, args: string[], _opts?: unknown): Promise<RunProcessResult> => ({
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: args.includes("--version")
      ? "2.1.280 (Claude Code)\n"
      : [
          JSON.stringify({ type: "system", subtype: "init", session_id: "claude-session-1", model: "claude-sonnet" }),
          JSON.stringify({ type: "assistant", session_id: "claude-session-1", message: { content: [{ type: "text", text: "hello" }] } }),
          JSON.stringify({ type: "result", session_id: "claude-session-1", result: "hello", usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 } }),
        ].join("\n"),
    stderr: "",
    pid: 123,
    startedAt: new Date().toISOString(),
  })),
  ensureCommandResolvable: vi.fn(async () => undefined),
  resolveCommandForLogs: vi.fn(async () => "ssh://fixture@127.0.0.1:2222/remote/workspace :: claude"),
  prepareWorkspaceForSshExecution: vi.fn(async () => ({ gitBacked: false })),
  restoreWorkspaceFromSshExecution: vi.fn(async () => undefined),
  syncDirectoryToSsh: vi.fn(async () => undefined),
  startAdapterExecutionTargetPaperclipBridge: vi.fn(async () => ({
    env: {
      GSAM_API_URL: "http://127.0.0.1:4310",
      GSAM_API_KEY: "bridge-token",
      GSAM_API_BRIDGE_MODE: "queue_v1",
    },
    stop: async () => {},
  })),
}));

vi.mock("@greatstone/adapter-utils/server-utils", async () => {
  const actual = await vi.importActual<typeof import("@greatstone/adapter-utils/server-utils")>(
    "@greatstone/adapter-utils/server-utils",
  );
  return {
    ...actual,
    ensureCommandResolvable,
    resolveCommandForLogs,
    runChildProcess,
  };
});

vi.mock("@greatstone/adapter-utils/ssh", async () => {
  const actual = await vi.importActual<typeof import("@greatstone/adapter-utils/ssh")>(
    "@greatstone/adapter-utils/ssh",
  );
  return {
    ...actual,
    prepareWorkspaceForSshExecution,
    restoreWorkspaceFromSshExecution,
    syncDirectoryToSsh,
  };
});

vi.mock("@greatstone/adapter-utils/execution-target", async () => {
  const actual = await vi.importActual<typeof import("@greatstone/adapter-utils/execution-target")>(
    "@greatstone/adapter-utils/execution-target",
  );
  return {
    ...actual,
    startAdapterExecutionTargetPaperclipBridge,
  };
});

import { execute } from "./execute.js";
import { resetClaudeCliCapabilitiesCacheForTests } from "./cli-capabilities.js";

// The default model needs a minimum Claude Code version, so a `--version`
// probe precedes the run itself; assertions here are about the run.
function claudeRunCalls() {
  return runChildProcess.mock.calls.filter((call) => !(call[2] as string[]).includes("--version"));
}

describe("claude remote execution", () => {
  const cleanupDirs: string[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetClaudeCliCapabilitiesCacheForTests();
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop();
      if (!dir) continue;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("prepares the workspace, syncs Claude runtime assets, and restores workspace changes for remote SSH execution", async () => {
    vi.stubEnv("CLAUDE_CODE_USE_BEDROCK", "1");
    vi.stubEnv("ANTHROPIC_MODEL", "host-only-model");
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-remote-"));
    cleanupDirs.push(rootDir);
    const workspaceDir = path.join(rootDir, "workspace");
    const alternateWorkspaceDir = path.join(rootDir, "workspace-other");
    const instructionsPath = path.join(rootDir, "instructions.md");
    const managedRemoteWorkspace = "/remote/workspace/.paperclip-runtime/runs/run-1/workspace";
    await mkdir(workspaceDir, { recursive: true });
    await mkdir(alternateWorkspaceDir, { recursive: true });
    await writeFile(instructionsPath, "Use the remote workspace.\n", "utf8");

    await execute({
      runId: "run-1",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "Claude Coder",
        adapterType: "claude_local",
        adapterConfig: {},
      },
      runtime: {
        sessionId: null,
        sessionParams: null,
        sessionDisplayId: null,
        taskKey: null,
      },
      config: {
        engine: "cli",
        command: "claude",
        instructionsFilePath: instructionsPath,
        env: {
          QA_PROJECT_WORKSPACE_CWD: workspaceDir,
          RANDOM_WORKSPACE_CWD: workspaceDir,
          OTHER_ENV: workspaceDir,
        },
      },
      context: {
        paperclipWorkspace: {
          cwd: workspaceDir,
          source: "project_primary",
          strategy: "git_worktree",
          workspaceId: "workspace-1",
          repoUrl: "https://github.com/paperclipai/paperclip.git",
          repoRef: "main",
          branchName: "feature/remote-claude",
          worktreePath: workspaceDir,
        },
        paperclipWorkspaces: [
          {
            workspaceId: "workspace-1",
            cwd: workspaceDir,
            repoUrl: "https://github.com/paperclipai/paperclip.git",
            repoRef: "main",
          },
          {
            workspaceId: "workspace-2",
            cwd: alternateWorkspaceDir,
            repoUrl: "https://github.com/paperclipai/paperclip.git",
            repoRef: "feature/other",
          },
        ],
      },
      executionTransport: {
        remoteExecution: {
          host: "127.0.0.1",
          port: 2222,
          username: "fixture",
          remoteWorkspacePath: "/remote/workspace",
          remoteCwd: "/remote/workspace",
          privateKey: "PRIVATE KEY",
          knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
          strictHostKeyChecking: true,
        },
      },
      onLog: async () => {},
    });

    expect(prepareWorkspaceForSshExecution).toHaveBeenCalledTimes(1);
    expect(prepareWorkspaceForSshExecution).toHaveBeenCalledWith(expect.objectContaining({
      localDir: workspaceDir,
      remoteDir: managedRemoteWorkspace,
    }));
    // One sync per registered runtime asset: skills and mcp-config.
    expect(syncDirectoryToSsh).toHaveBeenCalledTimes(2);
    expect(syncDirectoryToSsh).toHaveBeenCalledWith(expect.objectContaining({
      remoteDir: `${managedRemoteWorkspace}/.paperclip-runtime/claude/skills`,
      followSymlinks: true,
    }));
    expect(syncDirectoryToSsh).toHaveBeenCalledWith(expect.objectContaining({
      remoteDir: `${managedRemoteWorkspace}/.paperclip-runtime/claude/mcp-config`,
      followSymlinks: true,
    }));
    expect(claudeRunCalls()).toHaveLength(1);
    const call = claudeRunCalls()[0] as unknown as
      | [string, string, string[], { env: Record<string, string>; remoteExecution?: { remoteCwd: string } | null }]
      | undefined;
    expect(call?.[2]).toEqual(expect.arrayContaining(["--model", "claude-opus-5-5"]));
    expect(call?.[2]).toContain("--dangerously-skip-permissions");
    expect(call?.[2]).not.toContain("--allowedTools");
    expect(call?.[2]).toContain("--append-system-prompt-file");
    expect(call?.[2]).toContain(
      `${managedRemoteWorkspace}/.paperclip-runtime/claude/skills/agent-instructions.md`,
    );
    expect(call?.[2]).toContain("--add-dir");
    expect(call?.[2]).toContain(`${managedRemoteWorkspace}/.paperclip-runtime/claude/skills`);
    expect(call?.[3].env.GSAM_WORKSPACE_CWD).toBe(managedRemoteWorkspace);
    expect(call?.[3].env.GSAM_WORKSPACE_WORKTREE_PATH).toBeUndefined();
    expect(JSON.parse(call?.[3].env.GSAM_WORKSPACES_JSON ?? "[]")).toEqual([
      {
        workspaceId: "workspace-1",
        cwd: managedRemoteWorkspace,
        repoUrl: "https://github.com/paperclipai/paperclip.git",
        repoRef: "main",
      },
      {
        workspaceId: "workspace-2",
        repoUrl: "https://github.com/paperclipai/paperclip.git",
        repoRef: "feature/other",
      },
    ]);
    expect(call?.[3].env.GSAM_API_URL).toBe("http://127.0.0.1:4310");
    expect(call?.[3].env.GSAM_API_BRIDGE_MODE).toBe("queue_v1");
    expect(call?.[3].env.QA_PROJECT_WORKSPACE_CWD).toBe(managedRemoteWorkspace);
    expect(call?.[3].env.RANDOM_WORKSPACE_CWD).toBe(managedRemoteWorkspace);
    expect(call?.[3].env.OTHER_ENV).toBe(workspaceDir);
    expect(call?.[3].remoteExecution?.remoteCwd).toBe(managedRemoteWorkspace);
    expect(startAdapterExecutionTargetPaperclipBridge).toHaveBeenCalledTimes(1);
    expect(restoreWorkspaceFromSshExecution).toHaveBeenCalledTimes(1);
    expect(restoreWorkspaceFromSshExecution).toHaveBeenCalledWith(expect.objectContaining({
      localDir: workspaceDir,
      remoteDir: managedRemoteWorkspace,
    }));
  });

  it("does not resume saved Claude sessions for remote SSH execution without a matching remote identity", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-remote-resume-"));
    cleanupDirs.push(rootDir);
    const workspaceDir = path.join(rootDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });

    await execute({
      runId: "run-ssh-no-resume",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "Claude Coder",
        adapterType: "claude_local",
        adapterConfig: {},
      },
      runtime: {
        sessionId: "12345678-1234-4abc-9def-123456789012",
        sessionParams: {
          sessionId: "12345678-1234-4abc-9def-123456789012",
          cwd: "/remote/workspace",
        },
        sessionDisplayId: "12345678-1234-4abc-9def-123456789012",
        taskKey: null,
      },
      config: {
        engine: "cli",
        command: "claude",
      },
      context: {
        paperclipWorkspace: {
          cwd: workspaceDir,
          source: "project_primary",
        },
      },
      executionTransport: {
        remoteExecution: {
          host: "127.0.0.1",
          port: 2222,
          username: "fixture",
          remoteWorkspacePath: "/remote/workspace",
          remoteCwd: "/remote/workspace",
          privateKey: "PRIVATE KEY",
          knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
          strictHostKeyChecking: true,
        },
      },
      onLog: async () => {},
    });

    expect(claudeRunCalls()).toHaveLength(1);
    const call = claudeRunCalls()[0] as unknown as [string, string, string[]] | undefined;
    expect(call?.[2]).not.toContain("--resume");
  });

  it("resumes saved Claude sessions for remote SSH execution when the remote identity matches", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-remote-resume-match-"));
    cleanupDirs.push(rootDir);
    const workspaceDir = path.join(rootDir, "workspace");
    const managedRemoteWorkspace = "/remote/workspace/.paperclip-runtime/runs/run-ssh-resume/workspace";
    await mkdir(workspaceDir, { recursive: true });

    await execute({
      runId: "run-ssh-resume",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "Claude Coder",
        adapterType: "claude_local",
        adapterConfig: {},
      },
      runtime: {
        sessionId: "12345678-1234-4abc-9def-123456789012",
        sessionParams: {
          sessionId: "12345678-1234-4abc-9def-123456789012",
          cwd: managedRemoteWorkspace,
          remoteExecution: {
            transport: "ssh",
            host: "127.0.0.1",
            port: 2222,
            username: "fixture",
            remoteCwd: managedRemoteWorkspace,
          },
        },
        sessionDisplayId: "12345678-1234-4abc-9def-123456789012",
        taskKey: null,
      },
      config: {
        engine: "cli",
        command: "claude",
      },
      context: {
        paperclipWorkspace: {
          cwd: workspaceDir,
          source: "project_primary",
        },
      },
      executionTransport: {
        remoteExecution: {
          host: "127.0.0.1",
          port: 2222,
          username: "fixture",
          remoteWorkspacePath: "/remote/workspace",
          remoteCwd: "/remote/workspace",
          privateKey: "PRIVATE KEY",
          knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
          strictHostKeyChecking: true,
        },
      },
      onLog: async () => {},
    });

    expect(claudeRunCalls()).toHaveLength(1);
    const call = claudeRunCalls()[0] as unknown as [string, string, string[]] | undefined;
    expect(call?.[2]).toContain("--resume");
    expect(call?.[2]).toContain("12345678-1234-4abc-9def-123456789012");
  });

  it.each([
    [{}, "2.1.200 (Claude Code)\n", "claude-opus-5", undefined],
    [{}, "2.1.283 (Claude Code)\n", "claude-opus-5-5", undefined],
    [{ model: "claude-opus-5-5" }, "2.1.200 (Claude Code)\n", null, "claude_cli_version_incompatible"],
  ])("resolves config %j on Claude Code %j to %s", async (modelConfig, versionOutput, expectedModel, expectedErrorCode) => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-default-fallback-"));
    cleanupDirs.push(rootDir);
    const workspaceDir = path.join(rootDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });
    runChildProcess.mockResolvedValueOnce({
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdout: versionOutput,
      stderr: "",
      pid: 123,
      startedAt: new Date().toISOString(),
    });
    const logs: string[] = [];

    const result = await execute({
      runId: "run-default-model-fallback",
      agent: { id: "agent-1", companyId: "company-1", name: "Claude Coder", adapterType: "claude_local", adapterConfig: {} },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
      config: { engine: "cli", command: "claude", ...modelConfig },
      context: { paperclipWorkspace: { cwd: workspaceDir, source: "project_primary" } },
      onLog: async (_stream: string, chunk: string) => { logs.push(chunk); },
    } as never);

    expect(result.errorCode ?? undefined).toBe(expectedErrorCode);
    const run = claudeRunCalls()[0] as unknown as [string, string, string[]] | undefined;
    if (expectedModel) {
      expect(run?.[2]).toEqual(expect.arrayContaining(["--model", expectedModel]));
    } else {
      expect(run).toBeUndefined();
    }
    expect(logs.some((line) => line.includes("using claude-opus-5 for this run"))).toBe(expectedModel === "claude-opus-5");
  });

  it("forwards the duplex_channel_lost transport code on the unparsed Claude result path", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-remote-duplex-"));
    cleanupDirs.push(rootDir);
    const workspaceDir = path.join(rootDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });

    // The run-disposition seam sets `errorCode: "duplex_channel_lost"` on the
    // process result, and the CLI stdout has no parsed Claude result. This
    // drives `toAdapterResult` into the unparsed branch, which must forward the
    // transport code rather than drop it to a provider classification.
    runChildProcess.mockResolvedValueOnce({
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdout: "2.1.280 (Claude Code)\n",
      stderr: "",
      pid: 123,
      startedAt: new Date().toISOString(),
    });
    runChildProcess.mockResolvedValueOnce({
      exitCode: 1,
      signal: null,
      timedOut: false,
      stdout: "not a Claude JSON result\n",
      stderr:
        "[gsam] The sandbox duplex control channel was lost (provider_exit) before the run completed.\n",
      pid: 123,
      startedAt: new Date().toISOString(),
      errorCode: "duplex_channel_lost",
    });

    const result = await execute({
      runId: "run-ssh-duplex-lost",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "Claude Coder",
        adapterType: "claude_local",
        adapterConfig: {},
      },
      runtime: {
        sessionId: null,
        sessionParams: null,
        sessionDisplayId: null,
        taskKey: null,
      },
      config: {
        engine: "cli",
        command: "claude",
      },
      context: {
        paperclipWorkspace: {
          cwd: workspaceDir,
          source: "project_primary",
        },
      },
      executionTransport: {
        remoteExecution: {
          host: "127.0.0.1",
          port: 2222,
          username: "fixture",
          remoteWorkspacePath: "/remote/workspace",
          remoteCwd: "/remote/workspace",
          privateKey: "PRIVATE KEY",
          knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
          strictHostKeyChecking: true,
        },
      },
      onLog: async () => {},
    });

    expect(result.errorCode).toBe("duplex_channel_lost");
  });

  // GRE-250: a local run writes its output to files and saves what is needed
  // to rebuild its result; a remote run keeps pipes.
  describe("output capture", () => {
    const sshTransport = {
      remoteExecution: {
        host: "127.0.0.1",
        port: 2222,
        username: "fixture",
        remoteWorkspacePath: "/remote/workspace",
        remoteCwd: "/remote/workspace",
        privateKey: "PRIVATE KEY",
        knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
        strictHostKeyChecking: true,
      },
    };

    async function runWithCapture(remote: boolean) {
      const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-capture-"));
      cleanupDirs.push(rootDir);
      const workspaceDir = path.join(rootDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      vi.stubEnv("GSAM_HOME", path.join(rootDir, "home"));
      const defaultImpl = runChildProcess.getMockImplementation()!;
      runChildProcess.mockImplementation(async (runId, command, args, opts) => {
        const options = opts as unknown as {
          outputCapture?: { dir: string } | null;
          onSpawn?: (meta: Record<string, unknown>) => Promise<void>;
        };
        if (!(args as string[]).includes("--version") && options.outputCapture) {
          await options.onSpawn?.({
            pid: 4242,
            processGroupId: 4242,
            startedAt: new Date().toISOString(),
            outputCapture: {
              stdoutPath: path.join(options.outputCapture.dir, "r.stdout"),
              stderrPath: path.join(options.outputCapture.dir, "r.stderr"),
            },
          });
        }
        return defaultImpl(runId, command, args as string[]);
      });
      const spawns: Array<Record<string, unknown>> = [];
      await execute({
        runId: "run-capture",
        agent: {
          id: "agent-1",
          companyId: "company-1",
          name: "Claude Coder",
          adapterType: "claude_local",
          adapterConfig: {},
        },
        runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
        config: { engine: "cli", command: "claude", model: "claude-opus-5-5" },
        context: { paperclipWorkspace: { cwd: workspaceDir, source: "project_primary" } },
        ...(remote ? { executionTransport: sshTransport } : {}),
        outputCapture: { dir: path.join(rootDir, "run-output") },
        onSpawn: async (meta) => {
          spawns.push(meta as unknown as Record<string, unknown>);
        },
        onLog: async () => {},
      });
      runChildProcess.mockImplementation(defaultImpl);
      const runCall = claudeRunCalls()[0] as unknown as [string, string, string[], Record<string, unknown>];
      return { runOptions: runCall[3], spawns, rootDir };
    }

    it("passes the capture dir to a local run and saves the recovery context at spawn", async () => {
      const { runOptions, spawns, rootDir } = await runWithCapture(false);
      expect(runOptions.outputCapture).toEqual({ dir: path.join(rootDir, "run-output") });
      expect(spawns[0]?.outputCapture).toBeTruthy();
      expect(spawns[0]?.recoveryContext).toMatchObject({
        kind: "claude_local_result_v1",
        model: "claude-opus-5-5",
        fallbackSessionId: null,
      });
    });

    it("keeps pipes for a remote run", async () => {
      const { runOptions, spawns } = await runWithCapture(true);
      expect(runOptions.outputCapture ?? null).toBeNull();
      expect(spawns.every((meta) => !meta.recoveryContext)).toBe(true);
    });
  });

  describe("CLI-lane model pass-through", () => {
    async function executeWithModel(prefix: string, config: Record<string, unknown>) {
      const rootDir = await mkdtemp(path.join(os.tmpdir(), prefix));
      cleanupDirs.push(rootDir);
      const workspaceDir = path.join(rootDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });

      const result = await execute({
        runId: "run-model-passthrough",
        agent: {
          id: "agent-1",
          companyId: "company-1",
          name: "Claude Coder",
          adapterType: "claude_local",
          adapterConfig: {},
        },
        runtime: {
          sessionId: null,
          sessionParams: null,
          sessionDisplayId: null,
          taskKey: null,
        },
        config: {
        engine: "cli",
          command: "claude",
          ...config,
        },
        context: {
          paperclipWorkspace: {
            cwd: workspaceDir,
            source: "project_primary",
          },
        },
        executionTransport: {
          remoteExecution: {
            host: "127.0.0.1",
            port: 2222,
            username: "fixture",
            remoteWorkspacePath: "/remote/workspace",
            remoteCwd: "/remote/workspace",
            privateKey: "PRIVATE KEY",
            knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
            strictHostKeyChecking: true,
          },
        },
        onLog: async () => {},
      });

      const call = runChildProcess.mock.calls.find((candidate) =>
        (candidate[2] as string[]).includes("--print"),
      ) as unknown as [string, string, string[]] | undefined;
      return { args: call?.[2] ?? [], result };
    }

    it.each(["claude-fable-5-1", "claude-opus-5-5"])("passes %s as --model on the CLI lane", async (model) => {
      const { args } = await executeWithModel("paperclip-claude-model-direct-", {
        model,
      });

      const modelFlag = args.indexOf("--model");
      expect(modelFlag).toBeGreaterThanOrEqual(0);
      expect(args[modelFlag + 1]).toBe(model);
    });

    it("passes the Bedrock-native Fable 5.1 ID as --model under Bedrock auth", async () => {
      const { args } = await executeWithModel("paperclip-claude-model-bedrock-", {
        model: "us.anthropic.claude-fable-5-1",
        env: { CLAUDE_CODE_USE_BEDROCK: "1" },
      });

      const modelFlag = args.indexOf("--model");
      expect(modelFlag).toBeGreaterThanOrEqual(0);
      expect(args[modelFlag + 1]).toBe("us.anthropic.claude-fable-5-1");
    });

    it("skips --model for a direct Anthropic ID under Bedrock auth", async () => {
      const { args } = await executeWithModel("paperclip-claude-model-bedrock-skip-", {
        model: "claude-fable-5-1",
        env: { CLAUDE_CODE_USE_BEDROCK: "1" },
      });

      expect(args).not.toContain("--model");
    });

    it.each([
      ["claude-fable-5-1", "2.1.251", "2.1.247"],
      ["claude-opus-5-5", "2.1.280", "2.1.279"],
    ])("rejects %s before launch below CLI %s", async (model, minimumVersion, detectedVersion) => {
      runChildProcess.mockResolvedValueOnce({
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdout: `${detectedVersion} (Claude Code)\n`,
        stderr: "",
        pid: 123,
        startedAt: new Date().toISOString(),
      });

      const { args, result } = await executeWithModel("paperclip-claude-model-old-cli-", {
        model,
      });

      expect(args).toEqual([]);
      expect(result.errorCode).toBe("claude_cli_version_incompatible");
      expect(result.errorMessage).toContain(`${model} requires Claude Code ${minimumVersion} or newer`);
      expect(result.resultJson).toMatchObject({
        requiredClaudeCodeVersion: minimumVersion,
        detectedClaudeCodeVersion: detectedVersion,
      });
    });

    it("leaves Fable compatibility to explicitly configured custom CLI wrappers", async () => {
      const { args, result } = await executeWithModel("paperclip-claude-model-wrapper-", {
        command: "/opt/paperclip/claude-wrapper",
        model: "claude-fable-5-1",
      });

      expect(args).toContain("--model");
      expect(args).toContain("claude-fable-5-1");
      expect(result.errorCode).not.toBe("claude_cli_version_incompatible");
      expect(runChildProcess.mock.calls.some((call) =>
        (call[2] as string[]).includes("--version"),
      )).toBe(false);
    });
  });

  // Upstream #25479 (GRE-8800): the server's provider keys must not reach the
  // install and command checks that run on an SSH target; local runs keep them.
  describe("remote command env (upstream #25479)", () => {
    function stubServerProviderKeys() {
      vi.stubEnv("ANTHROPIC_API_KEY", "server-anthropic-key");
      vi.stubEnv("OPENAI_API_KEY", "server-openai-key");
    }

    async function baseInput(runId: string) {
      const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-remote-env-"));
      cleanupDirs.push(rootDir);
      const workspaceDir = path.join(rootDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      vi.stubEnv("GSAM_HOME", path.join(rootDir, "home"));
      return {
        runId,
        agent: {
          id: "agent-1",
          companyId: "company-1",
          name: "Claude Coder",
          adapterType: "claude_local",
          adapterConfig: {},
        },
        runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
        config: {
          engine: "cli",
          command: "claude",
          model: "claude-opus-5-5",
          env: { ANTHROPIC_AUTH_TOKEN: "run-claude-key" },
        },
        context: { paperclipWorkspace: { cwd: workspaceDir, source: "project_primary" } },
        onLog: async () => {},
      };
    }

    it("keeps server provider keys off the ssh target command checks", async () => {
      stubServerProviderKeys();

      await execute({
        ...(await baseInput("run-ssh-env")),
        executionTransport: {
          remoteExecution: {
            host: "127.0.0.1",
            port: 2222,
            username: "fixture",
            remoteWorkspacePath: "/remote/workspace",
            remoteCwd: "/remote/workspace",
            privateKey: "PRIVATE KEY",
            knownHosts: "[127.0.0.1]:2222 ssh-ed25519 AAAA",
            strictHostKeyChecking: true,
          },
        },
      });

      expect(ensureCommandResolvable).toHaveBeenCalled();
      expect(resolveCommandForLogs).toHaveBeenCalled();
      expect(claudeRunCalls()).toHaveLength(1);
      const sent = JSON.stringify([
        ensureCommandResolvable.mock.calls,
        resolveCommandForLogs.mock.calls,
        runChildProcess.mock.calls,
      ]);
      expect(sent).not.toContain("server-anthropic-key");
      expect(sent).not.toContain("server-openai-key");
      expect(sent).toContain("run-claude-key");
    });

    it("keeps server provider keys in the local command check env", async () => {
      stubServerProviderKeys();

      await execute(await baseInput("run-local-env"));

      expect(ensureCommandResolvable).toHaveBeenCalled();
      const checkEnv = (ensureCommandResolvable.mock.calls[0] as unknown as [string, string, Record<string, string>])[2];
      expect(checkEnv.ANTHROPIC_API_KEY).toBe("server-anthropic-key");
      expect(checkEnv.ANTHROPIC_AUTH_TOKEN).toBe("run-claude-key");
    });
  });
});
