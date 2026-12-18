import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdapterExecutionContext } from "@greatstone/adapter-utils";

const ensureRuntimeInstalledMock = vi.hoisted(() => vi.fn(async () => {}));
const ensureCommandMock = vi.hoisted(() => vi.fn(async () => {}));
const prepareRuntimeMock = vi.hoisted(() => vi.fn(async () => ({
  workspaceRemoteDir: "/remote/workspace",
  runtimeRootDir: null,
  assetDirs: {},
  restoreWorkspace: async () => {},
})));
const resolveCommandForLogsMock = vi.hoisted(() => vi.fn(async () => "kimi"));
const runProcessMock = vi.hoisted(() => vi.fn());

vi.mock("@greatstone/adapter-utils/execution-target", () => ({
  adapterExecutionTargetIsRemote: (target: { kind?: string } | null | undefined) => target?.kind === "remote",
  adapterExecutionTargetRemoteCwd: (_target: unknown, cwd: string) => cwd,
  overrideAdapterExecutionTargetRemoteCwd: (target: unknown, _cwd: string) => target,
  adapterExecutionTargetSessionIdentity: () => ({ kind: "local" }),
  adapterExecutionTargetSessionMatches: () => true,
  adapterExecutionTargetUsesManagedHome: () => false,
  adapterExecutionTargetUsesPaperclipBridge: () => false,
  describeAdapterExecutionTarget: () => "sandbox",
  ensureAdapterExecutionTargetCommandResolvable: ensureCommandMock,
  ensureAdapterExecutionTargetRuntimeCommandInstalled: ensureRuntimeInstalledMock,
  prepareAdapterExecutionTargetRuntime: prepareRuntimeMock,
  readAdapterExecutionTarget: ({ executionTarget }: { executionTarget?: unknown }) => executionTarget ?? { kind: "local" },
  readAdapterExecutionTargetHomeDir: async () => null,
  resolveAdapterExecutionTargetCommandForLogs: resolveCommandForLogsMock,
  resolveAdapterExecutionTargetTimeoutSec: (_target: unknown, timeoutSec: number) => timeoutSec,
  runAdapterExecutionTargetProcess: runProcessMock,
  runAdapterExecutionTargetShellCommand: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
  startAdapterExecutionTargetPaperclipBridge: async () => null,
}));

import { execute } from "./execute.js";

const tempRoots: string[] = [];

async function makeTempRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-kimi-remote-env-"));
  tempRoots.push(root);
  return root;
}

function makeContext(root: string, overrides: Partial<AdapterExecutionContext> = {}): AdapterExecutionContext {
  return {
    runId: "run-1",
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "Kimi Agent",
      adapterType: "kimi_local",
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
      cwd: root,
      env: { OPENROUTER_API_KEY: "run-openrouter-key" },
    },
    context: {},
    authToken: "run-token",
    onLog: async () => {},
    ...overrides,
  };
}

const KIMI_STDOUT = [
  JSON.stringify({ role: "assistant", content: "done" }),
  JSON.stringify({
    role: "meta",
    type: "session.resume_hint",
    session_id: "session_abc-123",
    command: "kimi -r session_abc-123",
  }),
].join("\n");

// Upstream #25479 (GRE-8800): the server's provider keys must not reach the
// install and command checks that run on a sandbox target. Local runs keep them.
describe("remote command env (upstream #25479)", () => {
  beforeEach(() => {
    ensureRuntimeInstalledMock.mockClear();
    ensureCommandMock.mockClear();
    prepareRuntimeMock.mockClear();
    resolveCommandForLogsMock.mockClear();
    runProcessMock.mockReset();
    runProcessMock.mockImplementation(async () => ({
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdout: KIMI_STDOUT,
      stderr: "",
    }));
    vi.stubEnv("ANTHROPIC_API_KEY", "server-anthropic-key");
    vi.stubEnv("OPENAI_API_KEY", "server-openai-key");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("keeps server provider keys off the sandbox target", async () => {
    const root = await makeTempRoot();
    const onMeta = vi.fn(async () => {});

    await execute(makeContext(root, {
      onMeta,
      executionTarget: {
        kind: "remote",
        transport: "sandbox",
        providerKey: "kubernetes",
        remoteCwd: "/remote/workspace",
      },
    }));

    expect(ensureRuntimeInstalledMock).toHaveBeenCalledTimes(1);
    expect(ensureCommandMock).toHaveBeenCalledTimes(1);
    expect(resolveCommandForLogsMock).toHaveBeenCalledTimes(1);
    expect(runProcessMock).toHaveBeenCalled();
    const sent = JSON.stringify([
      ensureRuntimeInstalledMock.mock.calls,
      ensureCommandMock.mock.calls,
      resolveCommandForLogsMock.mock.calls,
      runProcessMock.mock.calls,
      onMeta.mock.calls,
    ]);
    expect(sent).not.toContain("server-anthropic-key");
    expect(sent).not.toContain("server-openai-key");
    expect(sent).toContain("run-openrouter-key");
  });

  it("keeps server provider keys on the local command check", async () => {
    const root = await makeTempRoot();

    await execute(makeContext(root));

    expect(ensureCommandMock).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(ensureCommandMock.mock.calls);
    expect(sent).toContain("server-anthropic-key");
    expect(sent).toContain("run-openrouter-key");
  });
});
