import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdapterExecutionContext } from "@greatstone/adapter-utils";

// Same execution-target mock shape as execute.test.ts: `state.isRemote`
// switches the remote lane on, and the command-check mocks record the env
// each check receives.
const mocks = vi.hoisted(() => {
  const state: { isRemote: boolean } = { isRemote: false };
  return {
    state,
    ensureRuntimeInstalledMock: vi.fn(async () => {}),
    ensureCommandMock: vi.fn(async () => {}),
    resolveCommandForLogsMock: vi.fn(async () => "grok"),
    runProcessMock: vi.fn(),
    prepareRuntimeMock: vi.fn(async () => ({
      workspaceRemoteDir: "/remote/workspace",
      assetDirs: {},
      restoreWorkspace: async () => {},
    })),
  };
});

const {
  ensureRuntimeInstalledMock,
  ensureCommandMock,
  resolveCommandForLogsMock,
  runProcessMock,
  prepareRuntimeMock,
} = mocks;

vi.mock("@greatstone/adapter-utils/execution-target", () => ({
  adapterExecutionTargetIsRemote: () => mocks.state.isRemote,
  adapterExecutionTargetRemoteCwd: (_target: unknown, cwd: string) =>
    mocks.state.isRemote ? "/remote/workspace" : cwd,
  overrideAdapterExecutionTargetRemoteCwd: (target: unknown, _cwd: string) => target,
  adapterExecutionTargetSessionIdentity: () => ({ kind: mocks.state.isRemote ? "remote" : "local" }),
  adapterExecutionTargetSessionMatches: () => true,
  describeAdapterExecutionTarget: () => (mocks.state.isRemote ? "remote" : "local"),
  ensureAdapterExecutionTargetCommandResolvable: (...args: unknown[]) =>
    (mocks.ensureCommandMock as (...args: unknown[]) => unknown)(...args),
  ensureAdapterExecutionTargetRuntimeCommandInstalled: (...args: unknown[]) =>
    (mocks.ensureRuntimeInstalledMock as (...args: unknown[]) => unknown)(...args),
  prepareAdapterExecutionTargetRuntime: (...args: unknown[]) =>
    (mocks.prepareRuntimeMock as (...args: unknown[]) => unknown)(...args),
  readAdapterExecutionTarget: (input: { executionTarget?: unknown }) => input.executionTarget ??
    (mocks.state.isRemote ? { kind: "remote", transport: "ssh" } : { kind: "local" }),
  resolveAdapterExecutionTargetCommandForLogs: (...args: unknown[]) =>
    (mocks.resolveCommandForLogsMock as (...args: unknown[]) => unknown)(...args),
  resolveAdapterExecutionTargetTimeoutSec: (_target: unknown, timeoutSec: number) => timeoutSec,
  runAdapterExecutionTargetProcess: (...args: unknown[]) =>
    (mocks.runProcessMock as (...args: unknown[]) => unknown)(...args),
}));

import { execute } from "./execute.js";

const tempRoots: string[] = [];

async function makeTempRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-grok-remote-env-"));
  tempRoots.push(root);
  return root;
}

function makeSuccessfulRunResult() {
  return {
    pid: null,
    startedAt: new Date().toISOString(),
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: JSON.stringify({
      type: "end",
      stopReason: "EndTurn",
      sessionId: "sess-1",
      requestId: "req-1",
    }),
    stderr: "",
  };
}

function makeCtx(runId: string, cwd: string): AdapterExecutionContext {
  return {
    runId,
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "Grok Agent",
      adapterType: "grok_local",
      adapterConfig: {},
    },
    runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
    config: { cwd, env: { XAI_API_KEY: "run-xai-key" } },
    context: {},
    authToken: "run-token",
    onLog: async () => {},
  };
}

// Upstream #25479 (GRE-8800): the server's provider keys must not reach the
// install and command checks that run on an SSH or sandbox target. Local runs
// keep the server's keys.
describe("grok_local remote command env (upstream #25479)", () => {
  beforeEach(async () => {
    mocks.state.isRemote = false;
    ensureRuntimeInstalledMock.mockClear();
    ensureCommandMock.mockClear();
    resolveCommandForLogsMock.mockClear();
    prepareRuntimeMock.mockClear();
    runProcessMock.mockReset();
    runProcessMock.mockResolvedValue(makeSuccessfulRunResult());
    // Keep the managed Grok home under a private tmp root.
    vi.stubEnv("GSAM_HOME", await makeTempRoot());
    vi.stubEnv("ANTHROPIC_API_KEY", "server-anthropic-key");
    vi.stubEnv("OPENAI_API_KEY", "server-openai-key");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("keeps server provider keys off the remote target command checks", async () => {
    mocks.state.isRemote = true;

    await execute(makeCtx("run-remote-env", await makeTempRoot()));

    expect(ensureCommandMock).toHaveBeenCalled();
    expect(resolveCommandForLogsMock).toHaveBeenCalled();
    expect(ensureRuntimeInstalledMock).toHaveBeenCalled();
    const sent = JSON.stringify([
      ensureCommandMock.mock.calls,
      resolveCommandForLogsMock.mock.calls,
      ensureRuntimeInstalledMock.mock.calls,
      runProcessMock.mock.calls,
    ]);
    expect(sent).not.toContain("server-anthropic-key");
    expect(sent).not.toContain("server-openai-key");
    expect(sent).toContain("run-xai-key");
  });

  it("keeps server provider keys off the sandbox target command checks", async () => {
    mocks.state.isRemote = true;
    const ctx = makeCtx("run-sandbox-env", await makeTempRoot());
    ctx.executionTarget = {
      kind: "remote",
      transport: "sandbox",
      providerKey: "kubernetes",
      remoteCwd: "/remote/workspace",
      runner: { execute: vi.fn(async () => makeSuccessfulRunResult()) },
    };

    await execute(ctx);

    expect(ensureCommandMock).toHaveBeenCalled();
    const sent = JSON.stringify([
      ensureCommandMock.mock.calls,
      resolveCommandForLogsMock.mock.calls,
      ensureRuntimeInstalledMock.mock.calls,
    ]);
    expect(sent).not.toContain("server-anthropic-key");
    expect(sent).not.toContain("server-openai-key");
    expect(sent).toContain("run-xai-key");
  });

  it("still passes server provider keys to local command checks", async () => {
    await execute(makeCtx("run-local-env", await makeTempRoot()));

    expect(ensureCommandMock).toHaveBeenCalled();
    const sent = JSON.stringify(ensureCommandMock.mock.calls);
    expect(sent).toContain("server-anthropic-key");
    expect(sent).toContain("run-xai-key");
  });
});
