#!/usr/bin/env node
/**
 * native-install-smoke.mjs
 *
 * Starts GSAM the way an installed copy does (`pnpm dev:once --data-dir <dir>`,
 * exactly what the Mac app's background service runs), on a fresh data folder:
 *
 *   1. waits for /api/health (embedded PostgreSQL initialised and started),
 *   2. checks the UI answers on /,
 *   3. creates a company and an agent through the API,
 *   4. stops the whole process tree and checks nothing is left on the port,
 *   5. starts again on the same data folder and reads the company back
 *      (the database survived the stop and PostgreSQL started again),
 *   6. stops again.
 *
 * On Windows the stop is the one `gsam.ps1 stop` gives: the whole tree is
 * forced to end at once (see doc/plans/2026-11-25-gsam-for-windows.md), with
 * what it forks while it ends (scripts/windows/stop-tree.mjs), so step 5 also
 * proves PostgreSQL recovers from it. Elsewhere it is SIGTERM to the dev
 * runner, which stops its server and PostgreSQL in order.
 *
 * Used by .github/workflows/windows-ci.yml; runs on any OS:
 *   node scripts/native-install-smoke.mjs [--port 3197] [--data-dir <dir>]
 */

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { stopTree } from "./windows/stop-tree.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const { values } = parseArgs({
  options: {
    port: { type: "string", default: "3197" },
    "data-dir": { type: "string" },
    "start-timeout-sec": { type: "string", default: "900" },
  },
});
const port = Number(values.port);
const base = `http://127.0.0.1:${port}`;
const ownDataDir = !values["data-dir"];
const dataDir = values["data-dir"] ?? mkdtempSync(path.join(os.tmpdir(), "gsam-smoke-"));
const startTimeoutMs = Number(values["start-timeout-sec"]) * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[smoke] ${message}`);

async function get(pathname) {
  try {
    const response = await fetch(`${base}${pathname}`, { signal: AbortSignal.timeout(5000) });
    return response;
  } catch {
    return null;
  }
}

async function api(method, pathname, body) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${pathname} -> ${response.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

function start() {
  log(`starting: pnpm dev:once --data-dir ${dataDir} (port ${port})`);
  // pnpm is a .cmd shim on Windows, which Node only runs through a shell; a
  // single command line (not an argument list) is what a shell takes.
  const child = isWindows
    ? spawn(`pnpm dev:once --data-dir "${dataDir}"`, { cwd: repoRoot, stdio: "inherit", shell: true, env: smokeEnv() })
    : spawn("pnpm", ["dev:once", "--data-dir", dataDir], { cwd: repoRoot, stdio: "inherit", env: smokeEnv() });
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  return { child, exited };
}

function smokeEnv() {
  return {
    ...process.env,
    PORT: String(port),
    GSAM_TELEMETRY_DISABLED: "1",
    GSAM_OPEN_ON_LISTEN: "false",
  };
}

async function waitHealthy(server) {
  const deadline = Date.now() + startTimeoutMs;
  let early = null;
  server.exited.then((exit) => { early = exit; });
  while (Date.now() < deadline) {
    if (early) throw new Error(`server exited before it was healthy: ${JSON.stringify(early)}`);
    const response = await get("/api/health");
    if (response?.ok) return response.json();
    await sleep(2000);
  }
  if (isWindows) {
    // What is still running, and so what the start is stuck on.
    spawnSync(
      "powershell",
      ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'node|postgres|pnpm|cargo|cmd' } | Format-Table -AutoSize -Wrap ProcessId,ParentProcessId,CommandLine | Out-String -Width 400"],
      { stdio: "inherit" },
    );
  }
  throw new Error(`no healthy /api/health within ${startTimeoutMs / 1000}s`);
}

// The embedded PostgreSQL under the smoke data folder, from its postmaster.pid
// (line 1 the postmaster's PID, line 2 its data directory, line 4 its port).
// Read before the stop: a forced stop leaves the file behind, but read after
// it a fresh start may already have rewritten it.
function embeddedPostgres() {
  let files = [];
  try {
    files = readdirSync(dataDir, { recursive: true }).filter((name) => path.basename(name) === "postmaster.pid");
  } catch {
    return null;
  }
  for (const name of files) {
    try {
      const lines = readFileSync(path.join(dataDir, name), "utf8").split(/\r?\n/);
      const pid = Number(lines[0]);
      const pgPort = Number(lines[3]);
      if (pid > 0 && pgPort > 0) return { pid, port: pgPort, dataDir: lines[1]?.trim() || path.dirname(path.join(dataDir, name)) };
    } catch {
      // Unreadable (mid-write): try the next one.
    }
  }
  return null;
}

function portFree(target) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: target });
    socket.setTimeout(2000);
    socket.once("connect", () => { socket.destroy(); resolve(false); });
    socket.once("timeout", () => { socket.destroy(); resolve(false); });
    socket.once("error", () => resolve(true));
  });
}

// postgres.exe processes left from this instance: the postmaster, any child it
// started (Windows does not re-parent orphans, so they still name it), and any
// whose command line names the smoke data folder. Any of them can still hold
// the shared memory block the next start needs.
function leftoverPostgres(pg) {
  const result = spawnSync(
    "powershell",
    ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='postgres.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.CommandLine)\" }"],
    { encoding: "utf8" },
  );
  const norm = (value) => value.replace(/\\/g, "/").toLowerCase();
  const folders = [dataDir, pg?.dataDir].filter(Boolean).map(norm);
  return (result.stdout ?? "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, parent, ...rest] = line.split("\t");
      return { pid: Number(pid), parent: Number(parent), commandLine: rest.join("\t") };
    })
    .filter((row) =>
      (pg && (row.pid === pg.pid || row.parent === pg.pid)) ||
      folders.some((folder) => norm(row.commandLine).includes(folder)));
}

// Windows only: the forced tree stop does not wait for PostgreSQL, and a start
// while an old postgres.exe still holds the shared memory fails with
// "pre-existing shared memory block is still in use" (CI run 48855533663).
async function waitPostgresGone(pg) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const portBusy = pg ? !(await portFree(pg.port)) : false;
    const left = leftoverPostgres(pg);
    if (!portBusy && left.length === 0) {
      log(`embedded PostgreSQL is gone${pg ? ` (port ${pg.port} free)` : ""}`);
      return;
    }
    if (Date.now() > deadline) {
      const named = left.map((row) => `pid ${row.pid} (parent ${row.parent}): ${row.commandLine}`).join("; ");
      throw new Error(
        `embedded PostgreSQL still running 30s after the stop: ${portBusy ? `port ${pg.port} still accepts connections; ` : ""}${named || "no postgres.exe process found"}`,
      );
    }
    await sleep(500);
  }
}

async function stop(server) {
  const { child, exited } = server;
  const pg = isWindows ? embeddedPostgres() : null;
  if (child.exitCode !== null || child.signalCode !== null) {
    // Already gone; nothing to stop.
  } else if (isWindows) {
    // No POSIX signals on Windows: end the whole tree (pnpm, tsx, the server,
    // embedded PostgreSQL) as gsam.ps1 stop does. Not taskkill /T /F: it misses
    // a postgres child forked while the tree ends (GRE-10588).
    const { left } = await stopTree(child.pid);
    if (left.length > 0) log(`still running after the stop: pids ${left.join(", ")}`);
  } else {
    child.kill("SIGTERM");
  }
  const result = await Promise.race([exited, sleep(60_000).then(() => "timeout")]);
  if (result === "timeout") throw new Error("server did not exit within 60s of the stop");
  // The port must be free again: nothing of the tree may linger.
  const deadline = Date.now() + 30_000;
  while (await get("/api/health")) {
    if (Date.now() > deadline) throw new Error(`port ${port} still answers after the stop`);
    await sleep(1000);
  }
  if (isWindows) await waitPostgresGone(pg);
  log(`stopped (${JSON.stringify(result)}), port ${port} is free`);
}

// On failure: the end of every log the instance wrote, since the server logs
// to files under the data folder as well as to the console.
function printLogTails() {
  let files = [];
  try {
    files = readdirSync(dataDir, { recursive: true }).filter((name) => /\.log$/i.test(name));
  } catch {
    return;
  }
  for (const name of files) {
    try {
      const lines = readFileSync(path.join(dataDir, name), "utf8").trimEnd().split(/\r?\n/);
      console.error(`[smoke] ---- ${name} (last 80 of ${lines.length} lines) ----`);
      console.error(lines.slice(-80).join("\n"));
    } catch {
      // A log that cannot be read (still locked) is skipped.
    }
  }
}

let server = null;
try {
  server = start();
  const health = await waitHealthy(server);
  log(`healthy: ${JSON.stringify({ status: health.status, deploymentMode: health.deploymentMode, version: health.version })}`);

  const ui = await get("/");
  if (!ui?.ok) throw new Error(`UI did not answer on /: ${ui?.status}`);
  log(`UI answers on / (${ui.status})`);

  const company = await api("POST", "/api/companies", { name: `Windows smoke ${Date.now()}` });
  log(`created company ${company.id} (${company.issuePrefix})`);
  const agent = await api("POST", `/api/companies/${company.id}/agents`, {
    name: "Smoke agent",
    adapterType: "process",
    adapterConfig: { command: process.execPath, args: ["-e", ""], graceSec: 1 },
    runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: false } },
  });
  log(`created agent ${agent.id}`);

  await stop(server);
  server = null;

  server = start();
  await waitHealthy(server);
  const companies = await api("GET", "/api/companies");
  if (!companies.some((row) => row.id === company.id)) throw new Error("company missing after restart");
  const agents = await api("GET", `/api/companies/${company.id}/agents`);
  if (!agents.some((row) => row.id === agent.id)) throw new Error("agent missing after restart");
  log("restart on the same data folder kept the company and agent");

  await stop(server);
  server = null;
  log("PASS");
} catch (error) {
  console.error(`[smoke] FAIL: ${error instanceof Error ? error.stack : String(error)}`);
  if (server) await stop(server).catch(() => undefined);
  printLogTails();
  process.exitCode = 1;
} finally {
  if (ownDataDir && process.exitCode !== 1) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
}
