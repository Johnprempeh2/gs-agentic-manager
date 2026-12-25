// Tests for scripts/greatstone-installer-check.sh. gh is a fake on PATH that
// answers from files in a temp folder and logs each call, so the test can
// check that the script only reads. The expected files come from the real
// .github/workflows/release-assets.yml.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const SCRIPT = new URL("./greatstone-installer-check.sh", import.meta.url).pathname;
const ASSETS = [
  "GSAM-Installer.dmg",
  "GSAM-Setup.exe",
  "SHA256SUMS",
  "paperclip-runnerd-macos-arm64",
  "paperclip-runnerd-macos-x64",
  "paperclip-runnerd-windows-x64.exe",
];

// run: the newest run as gh's --jq line, "id status conclusion" ("" for none);
// release: asset names, or null for no release; ghFails: every gh call fails like a network error.
function check({ run = "101 completed success", release = ASSETS, ghFails = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gs-installer-check-"));
  try {
    const bin = join(dir, "bin");
    const log = join(dir, "calls.log");
    mkdirSync(bin);
    writeFileSync(join(dir, "run"), run ? `${run}\n` : "");
    if (release) writeFileSync(join(dir, "assets"), release.map((n) => `${n}\n`).join(""));
    writeFileSync(
      join(bin, "gh"),
      `#!/usr/bin/env bash
printf '%s\\n' "gh $*" >> "${log}"
${ghFails ? 'echo "error connecting to api.github.com" >&2; exit 1' : ""}
case "$1 $2" in
  "run list") cat "${join(dir, "run")}" ;;
  "release view") [ -f "${join(dir, "assets")}" ] || { echo "release not found" >&2; exit 1; }; cat "${join(dir, "assets")}" ;;
  *) exit 9 ;;
esac
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    const r = runScript(bin);
    let calls = [];
    try { calls = readFileSync(log, "utf8").trim().split("\n"); } catch {}
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// BASH_ENV off: an agent run's BASH_ENV puts its own gh ahead of the fakes.
const runScript = (bin) =>
  spawnSync("bash", [SCRIPT, "live-2026-12-24.2"], {
    encoding: "utf8",
    env: { ...process.env, BASH_ENV: "", PATH: `${bin}:${process.env.PATH}` },
  });

function readOnly(calls) {
  for (const c of calls) assert.match(c, /^gh (run list|release view) /, `unexpected gh call: ${c}`);
}

test("pass: newest run succeeded and all six files are on the release", () => {
  const r = check();
  assert.equal(r.stdout, "pass\n");
  assert.equal(r.status, 0);
  assert.match(r.calls[0], /run list -R Johnprempeh2\/gs-agentic-manager -w Release assets --branch live-2026-12-24\.2 --limit 1/);
  assert.match(r.calls[1], /release view live-2026-12-24\.2/);
  readOnly(r.calls);
});

test("fail: the newest run failed", () => {
  const r = check({ run: "202 completed failure" });
  assert.equal(r.stdout, "fail: Release assets run 202 failure\n");
  assert.equal(r.status, 1);
  assert.equal(r.calls.length, 1, "no release read after a failed run");
  readOnly(r.calls);
});

test("fail: the newest run is still running", () => {
  const r = check({ run: "303 in_progress " });
  assert.equal(r.stdout, "fail: Release assets run 303 still in_progress\n");
  assert.equal(r.status, 1);
});

test("fail: no run for the tag", () => {
  const r = check({ run: "" });
  assert.equal(r.stdout, "fail: no Release assets run for live-2026-12-24.2\n");
  assert.equal(r.status, 1);
});

test("fail: no release for the tag", () => {
  const r = check({ release: null });
  assert.equal(r.stdout, "fail: no release for live-2026-12-24.2\n");
  assert.equal(r.status, 1);
  readOnly(r.calls);
});

test("fail: fewer files than the workflow uploads, naming the missing ones", () => {
  const r = check({ release: ASSETS.filter((n) => n !== "GSAM-Setup.exe" && n !== "SHA256SUMS").concat("extra.txt") });
  assert.equal(r.stdout, "fail: 4 of 6 assets (missing: GSAM-Setup.exe, SHA256SUMS)\n");
  assert.equal(r.status, 1);
});

test("gh error: exit 2, nothing on stdout", () => {
  const r = check({ ghFails: true });
  assert.equal(r.stdout, "");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /installer-check: gh run list: error connecting/);
});

test("gh error on the release read is not reported as a missing release", () => {
  const dir = mkdtempSync(join(tmpdir(), "gs-installer-check-"));
  try {
    writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash
case "$1 $2" in
  "run list") echo "1 completed success" ;;
  *) echo "HTTP 502: Bad Gateway" >&2; exit 1 ;;
esac
`);
    chmodSync(join(dir, "gh"), 0o755);
    const r = runScript(dir);
    assert.equal(r.stdout, "");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /gh release view: HTTP 502/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no tag: usage on stderr, exit 2", () => {
  const r = spawnSync("bash", [SCRIPT], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});
