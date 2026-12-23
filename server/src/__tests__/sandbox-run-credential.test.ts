import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@greatstone/db";
import { actorMiddleware } from "../middleware/auth.js";
import { createLocalAgentProcessBoundary } from "../middleware/local-agent-process-boundary.js";
import {
  SANDBOX_RUN_TOKEN_FILE,
  SANDBOX_RUN_TOKEN_HEADER,
  createSandboxRunCredential,
  type SandboxRunCredential,
} from "../middleware/sandbox-run-credential.js";
import { assertBoard } from "../routes/authz.js";

// GRE-9592: a sandbox a run started trusts that run as its board; nothing else changes.

const supported = process.platform === "linux" || process.platform === "darwin";
const RUN_ID = "44444444-4444-4444-8444-444444444444";
const AGENT_ID = "55555555-5555-4555-8555-555555555555";

const roots: string[] = [];
function freshDataDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gsam-sandbox-token-"));
  roots.push(dir);
  return dir;
}

function sandboxEnv(dataDir: string): NodeJS.ProcessEnv {
  return { GSAM_RUN_ID: RUN_ID, GSAM_HOME: dataDir, GSAM_DEV_DATA_DIR: dataDir };
}

function instanceRoot(dataDir: string): string {
  return path.join(dataDir, "instances", "default");
}

afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

describe("createSandboxRunCredential", () => {
  it("writes an owner-only token in a sandbox started inside a run", () => {
    const dataDir = freshDataDir();
    const credential = createSandboxRunCredential({ instanceRoot: instanceRoot(dataDir), env: sandboxEnv(dataDir) });
    expect(credential?.tokenPath).toBe(path.join(instanceRoot(dataDir), SANDBOX_RUN_TOKEN_FILE));
    const token = readFileSync(credential!.tokenPath, "utf8").trim();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(credential!.tokenPath).mode & 0o777).toBe(0o600);
    expect(credential!.matches({ [SANDBOX_RUN_TOKEN_HEADER]: token })).toBe(true);
    expect(credential!.matches({ [SANDBOX_RUN_TOKEN_HEADER]: token.replace(/.$/, "x") })).toBe(false);
    expect(credential!.matches({})).toBe(false);
  });

  it("writes a new token on every start", () => {
    const dataDir = freshDataDir();
    const first = createSandboxRunCredential({ instanceRoot: instanceRoot(dataDir), env: sandboxEnv(dataDir) })!;
    const oldToken = readFileSync(first.tokenPath, "utf8").trim();
    const second = createSandboxRunCredential({ instanceRoot: instanceRoot(dataDir), env: sandboxEnv(dataDir) })!;
    expect(second.matches({ [SANDBOX_RUN_TOKEN_HEADER]: oldToken })).toBe(false);
  });

  it("writes no token for a server started outside a run, and removes a stale one", () => {
    const dataDir = freshDataDir();
    const stale = createSandboxRunCredential({ instanceRoot: instanceRoot(dataDir), env: sandboxEnv(dataDir) })!;
    const { GSAM_RUN_ID: _run, ...outsideRun } = sandboxEnv(dataDir);
    expect(createSandboxRunCredential({ instanceRoot: instanceRoot(dataDir), env: outsideRun })).toBeNull();
    expect(existsSync(stale.tokenPath)).toBe(false);
  });

  it("writes no token for a run-started server that is not a dev-runner sandbox", () => {
    const dataDir = freshDataDir();
    // e.g. the live app started from a run shell: run marker present, no --data-dir sandbox marker.
    expect(createSandboxRunCredential({
      instanceRoot: instanceRoot(dataDir),
      env: { GSAM_RUN_ID: RUN_ID, GSAM_HOME: dataDir },
    })).toBeNull();
    expect(createSandboxRunCredential({
      instanceRoot: instanceRoot(dataDir),
      env: { ...sandboxEnv(dataDir), GSAM_HOME: freshDataDir() },
    })).toBeNull();
    expect(existsSync(path.join(instanceRoot(dataDir), SANDBOX_RUN_TOKEN_FILE))).toBe(false);
  });
});

function startServer(sandboxRunCredential: SandboxRunCredential | null): Promise<{ server: Server; url: string }> {
  const app = express();
  app.use(actorMiddleware({} as Db, {
    deploymentMode: "local_trusted",
    // The sandbox keeps the run id but drops the run's agent id, as the agent-run scrub does.
    localAgentProcessBoundary: createLocalAgentProcessBoundary({ serverEnvironment: { GSAM_RUN_ID: RUN_ID } }),
    localOperatorCredential: null,
    sandboxRunCredential,
  }));
  // Stands in for any board-only route.
  app.post("/api/board-only", (req, res) => {
    try {
      assertBoard(req);
      res.json({ ok: true, type: req.actor.type, source: req.actor.source ?? null });
    } catch (err) {
      res.status((err as { status?: number }).status ?? 500).json({ ok: false, type: req.actor.type });
    }
  });
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${port}/api/board-only` });
    });
  });
}

// The checking run: reads the token file of the sandbox it started, if given, and calls the route.
const runCallScript = [
  "const fs = require('node:fs');",
  "const [url, tokenPath] = process.argv.slice(1);",
  "const headers = tokenPath ? { [process.env.HEADER]: fs.readFileSync(tokenPath, 'utf8').trim() } : {};",
  "fetch(url, { method: 'POST', headers })",
  "  .then(async (r) => process.stdout.write(JSON.stringify({ status: r.status, ...(await r.json()) })));",
].join("\n");

function callFromRun(url: string, tokenPath?: string): Promise<{ status: number; ok: boolean; type: string }> {
  const env = { ...process.env, GSAM_RUN_ID: RUN_ID, GSAM_AGENT_ID: AGENT_ID, HEADER: SANDBOX_RUN_TOKEN_HEADER };
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["-e", runCallScript, url, ...(tokenPath ? [tokenPath] : [])], { env, timeout: 20_000 },
      (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout))));
  });
}

describe.skipIf(!supported)("board-only calls from the run that started a sandbox", () => {
  let sandboxDir: string;
  let sandbox: { server: Server; url: string };
  let otherSandbox: { server: Server; url: string };
  let live: { server: Server; url: string };
  let sandboxCredential: SandboxRunCredential;

  beforeAll(async () => {
    sandboxDir = freshDataDir();
    sandboxCredential = createSandboxRunCredential({ instanceRoot: instanceRoot(sandboxDir), env: sandboxEnv(sandboxDir) })!;
    sandbox = await startServer(sandboxCredential);
    const otherDir = freshDataDir();
    otherSandbox = await startServer(
      createSandboxRunCredential({ instanceRoot: instanceRoot(otherDir), env: sandboxEnv(otherDir) }),
    );
    const liveDir = freshDataDir();
    live = await startServer(createSandboxRunCredential({ instanceRoot: instanceRoot(liveDir), env: { GSAM_HOME: liveDir } }));
  });

  afterAll(async () => {
    for (const { server } of [sandbox, otherSandbox, live]) {
      if (server) await new Promise((resolve) => server.close(resolve));
    }
  });

  it("accepts a board-only call from the run with the sandbox's token", async () => {
    await expect(callFromRun(sandbox.url, sandboxCredential.tokenPath))
      .resolves.toEqual({ status: 200, ok: true, type: "board", source: "local_implicit" });
  });

  it("still refuses the run on its sandbox without the token", async () => {
    await expect(callFromRun(sandbox.url)).resolves.toMatchObject({ status: 403, ok: false, type: "none" });
  });

  it("refuses the same call on a server with another data folder", async () => {
    await expect(callFromRun(otherSandbox.url, sandboxCredential.tokenPath))
      .resolves.toMatchObject({ status: 403, ok: false, type: "none" });
  });

  it("refuses the same call on a live server, which has no sandbox token", async () => {
    await expect(callFromRun(live.url, sandboxCredential.tokenPath))
      .resolves.toMatchObject({ status: 403, ok: false, type: "none" });
  });

  it("refuses a forged token on the sandbox", async () => {
    const forged = path.join(freshDataDir(), "forged");
    writeFileSync(forged, "0".repeat(64));
    await expect(callFromRun(sandbox.url, forged)).resolves.toMatchObject({ status: 403, ok: false, type: "none" });
  });
});
