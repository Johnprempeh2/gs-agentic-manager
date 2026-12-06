// Tests for scripts/sandbox-wait.sh (GRE-7523). A stub HTTP server stands in
// for the sandbox; no real sandbox is started.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const script = new URL("./sandbox-wait.sh", import.meta.url).pathname;

function run(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn("bash", [script, ...args], {
      env: { PATH: process.env.PATH, GSAM_SANDBOX_WAIT_INTERVAL_S: "1", ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function withDir(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "gs-sandbox-wait-"));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

function healthServer(status = 200) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.statusCode = req.url === "/api/health" ? status : 404;
      res.end("{}");
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

// The lines dev:once prints once the server listens, colour codes included.
function startLog(port) {
  return [
    "[gsam] building the server",
    `\x1b[32mINFO\x1b[39m: \x1b[36mServer listener bound on 127.0.0.1:${port}; startup recovery in progress\x1b[39m`,
    `\x1b[2mAPI             \x1b[0m http://127.0.0.1:${port}/api \x1b[2m(health: http://127.0.0.1:${port}/api/health)\x1b[0m`,
    "",
  ].join("\n");
}

test("the helper is executable and --help prints usage", async () => {
  accessSync(script, constants.X_OK);
  const { code, stdout } = await run(["--help"]);
  assert.equal(code, 0);
  assert.match(stdout, /^usage: scripts\/sandbox-wait\.sh <data-dir>/);
  assert.match(stdout, /--timeout-seconds N/);
});

test("usage errors exit 2", async () => {
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["./tmp/sandbox", "--timeout-seconds", "0"])).code, 2);
  assert.equal((await run(["./tmp/sandbox", "--bogus"])).code, 2);
});

test("ready: exits 0 and prints the URL read from the start log", withDir(async (dir) => {
  const server = await healthServer();
  try {
    const { port } = server.address();
    writeFileSync(join(dir, "sandbox.log"), startLog(port));
    writeFileSync(join(dir, "sandbox.pid"), `${process.pid}\n`);
    const { code, stdout } = await run([join(dir, "sandbox"), "--timeout-seconds", "10"]);
    assert.equal(code, 0, stdout);
    assert.match(stdout, /is up after \d+s/);
    assert.equal(stdout.trim().split("\n").at(-1), `http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
}));

test("ready: waits while the port is not in the log yet, then exits 0", withDir(async (dir) => {
  const server = await healthServer();
  try {
    const { port } = server.address();
    writeFileSync(join(dir, "sandbox.log"), "[gsam] building the server\n");
    const pending = run([join(dir, "sandbox"), "--timeout-seconds", "20"]);
    setTimeout(() => writeFileSync(join(dir, "sandbox.log"), startLog(port)), 1500);
    const { code, stdout } = await pending;
    assert.equal(code, 0, stdout);
    assert.match(stdout, /wait: \d+s of 20s: starting \(\[gsam\] building the server\)/);
  } finally {
    server.close();
  }
}));

test("timeout: exits 1 with a clear message and the log tail", withDir(async (dir) => {
  const server = await healthServer(503);
  try {
    const { port } = server.address();
    writeFileSync(join(dir, "sandbox.log"), `${startLog(port)}still migrating\n`);
    const { code, stderr } = await run([join(dir, "sandbox"), "--timeout-seconds", "2"]);
    assert.equal(code, 1);
    assert.match(stderr, new RegExp(`did not answer http://127\\.0\\.0\\.1:${port} within the timeout of 2 seconds`));
    assert.match(stderr, /last 25 lines of .*sandbox\.log/);
    assert.match(stderr, /still migrating/);
  } finally {
    server.close();
  }
}));

test("dead process: exits 1 at once with the last 25 log lines", withDir(async (dir) => {
  const lines = Array.from({ length: 40 }, (_, i) => `log line ${i + 1}`);
  lines.push("Error: embedded PostgreSQL failed to start");
  writeFileSync(join(dir, "sandbox.log"), `${lines.join("\n")}\n`);
  const dead = spawn("true");
  await new Promise((resolve) => dead.on("close", resolve));
  const began = Date.now();
  const { code, stderr } = await run([join(dir, "sandbox"), "--pid", String(dead.pid), "--timeout-seconds", "60"]);
  assert.equal(code, 1);
  assert.ok(Date.now() - began < 10_000, "did not wait for the timeout");
  assert.match(stderr, new RegExp(`start process ${dead.pid} ended`));
  assert.match(stderr, /embedded PostgreSQL failed to start/);
  assert.match(stderr, /log line 17\n/);
  assert.doesNotMatch(stderr, /log line 16\n/);
}));
