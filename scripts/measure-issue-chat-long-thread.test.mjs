// GRE-8172 (register row 530): the long-thread perf harness must not measure
// the live app by default or borrow another origin's board token.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolvePerfTarget, selectBoardToken } from "./measure-issue-chat-long-thread-lib.mjs";

const scriptPath = fileURLToPath(new URL("./measure-issue-chat-long-thread.mjs", import.meta.url));

function runScript(env, args = []) {
  const home = mkdtempSync(path.join(os.tmpdir(), "perf-long-thread-"));
  try {
    const cleanEnv = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ...env };
    return spawnSync(process.execPath, [scriptPath, ...args], { env: cleanEnv, encoding: "utf8", timeout: 20_000 });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("refuses to run without GSAM_PERF_BASE_URL", () => {
  assert.match(resolvePerfTarget({ env: {}, argv: [] }).error, /GSAM_PERF_BASE_URL is not set/);
  assert.match(resolvePerfTarget({ env: { GSAM_PERF_BASE_URL: "  " }, argv: [] }).error, /GSAM_PERF_BASE_URL/);
});

test("the script exits non-zero before starting a browser when the variable is missing", () => {
  const result = runScript({});
  assert.equal(result.status, 2);
  assert.match(result.stderr, /GSAM_PERF_BASE_URL is not set/);
  assert.equal(result.stdout, "");
});

test("refuses port 3100 without --allow-live", () => {
  for (const base of ["http://localhost:3100", "http://127.0.0.1:3100/", "http://localhost:3100/GRE"]) {
    assert.match(resolvePerfTarget({ env: { GSAM_PERF_BASE_URL: base }, argv: [] }).error, /port 3100/);
  }
  const result = runScript({ GSAM_PERF_BASE_URL: "http://localhost:3100" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /port 3100.*--allow-live/s);
});

test("allows port 3100 with --allow-live, and any other port without it", () => {
  const live = resolvePerfTarget({ env: { GSAM_PERF_BASE_URL: "http://localhost:3100/" }, argv: ["--allow-live"] });
  assert.equal(live.url, "http://localhost:3100/tests/perf/long-thread");
  const sandbox = resolvePerfTarget({
    env: { GSAM_PERF_BASE_URL: "http://127.0.0.1:41234", GSAM_PERF_COMPANY_PREFIX: "GRE" },
    argv: [],
  });
  assert.equal(sandbox.url, "http://127.0.0.1:41234/GRE/tests/perf/long-thread");
  assert.equal(sandbox.origin, "http://127.0.0.1:41234");
});

test("rejects a base URL that is not a URL", () => {
  assert.match(resolvePerfTarget({ env: { GSAM_PERF_BASE_URL: "localhost" }, argv: [] }).error, /not a valid URL/);
});

test("uses only a token stored for the same origin", () => {
  const auth = {
    credentials: {
      live: { apiBase: "http://localhost:3100/api", token: "live-token" },
      sandbox: { apiBase: "http://127.0.0.1:41234/api", token: "sandbox-token" },
    },
  };
  assert.equal(selectBoardToken(auth, "http://127.0.0.1:41234"), "sandbox-token");
  assert.equal(selectBoardToken(auth, "http://127.0.0.1:55555"), null);
  assert.equal(selectBoardToken({ credentials: { x: { token: "no-api-base" } } }, "http://127.0.0.1:55555"), null);
  assert.equal(selectBoardToken({ credentials: { x: { apiBase: "bad", token: "t" } } }, "http://127.0.0.1:55555"), null);
  assert.equal(selectBoardToken(null, "http://127.0.0.1:55555"), null);
});
