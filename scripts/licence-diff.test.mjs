// Tests for scripts/licence-diff.mjs (GRE-624), on two fixed
// `pnpm licenses ls --json` samples.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { classify, diff } from "./licence-diff.mjs";

const SCRIPT = new URL("./licence-diff.mjs", import.meta.url).pathname;
const pkg = (name, versions, license) => ({ name, versions, paths: [], license, author: "x" });

const BASE = {
  MIT: [pkg("left-pad", ["1.0.0"], "MIT"), pkg("relicensed", ["1.0.0"], "MIT")],
  ISC: [pkg("bumped", ["1.0.0"], "ISC")],
};
const HEAD = {
  MIT: [pkg("left-pad", ["1.0.0"], "MIT"), pkg("brand-new", ["2.1.0"], "MIT")],
  ISC: [pkg("bumped", ["1.1.0"], "ISC")],
  "GPL-3.0": [pkg("relicensed", ["2.0.0"], "GPL-3.0")],
  Unknown: [pkg("no-licence", ["0.1.0"], undefined)],
};

test("new MIT is ok, licence change to GPL-3.0 and no licence are check", () => {
  const rows = diff(BASE, HEAD);
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.deepEqual(Object.keys(by).sort(), ["brand-new", "no-licence", "relicensed"]);
  assert.equal(by["brand-new"].mark, "ok");
  assert.equal(by["brand-new"].change, "new");
  assert.equal(by.relicensed.mark, "check");
  assert.equal(by.relicensed.change, "changed, was MIT");
  assert.equal(by["no-licence"].mark, "check");
  // Unchanged and same-licence version bumps are not listed; check lines come first.
  assert.deepEqual(rows.map((r) => r.mark), ["check", "check", "ok"]);
});

test("classify reads SPDX expressions", () => {
  for (const id of ["MIT", "ISC", "BSD-3-Clause", "Apache-2.0", "0BSD", "(MIT OR GPL-3.0)", "(MIT AND Zlib)", "Apache-2.0 WITH LLVM-exception"]) {
    assert.equal(classify(id), "ok", id);
  }
  for (const id of ["GPL-3.0", "AGPL-3.0-only", "LGPL-2.1", "SSPL-1.0", "BUSL-1.1", "Unknown", "", undefined, "SEE LICENSE IN LICENSE.md", "(MIT AND GPL-2.0)", "CC-BY-NC-4.0"]) {
    assert.equal(classify(id), "check", String(id));
  }
});

test("CLI prints the report and exits 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "gs-licence-diff-"));
  try {
    writeFileSync(join(dir, "base.json"), JSON.stringify(BASE));
    writeFileSync(join(dir, "head.json"), JSON.stringify(HEAD));
    const r = spawnSync("node", [SCRIPT, join(dir, "base.json"), join(dir, "head.json"), "a", "b"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(
      r.stdout,
      [
        "Licence diff a -> b: 3 new or changed, 2 to check.",
        "check  no-licence@0.1.0  Unknown  (new)",
        "check  relicensed@2.0.0  GPL-3.0  (changed, was MIT)",
        "ok     brand-new@2.1.0  MIT  (new)",
        "",
      ].join("\n"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// GRE-7023: Fork CI runs the diff with --fail-on-check, so a `check` line fails the step.
test("--fail-on-check exits 3 on a check line and 0 when every line is ok", () => {
  const dir = mkdtempSync(join(tmpdir(), "gs-licence-diff-"));
  try {
    writeFileSync(join(dir, "base.json"), JSON.stringify(BASE));
    writeFileSync(join(dir, "head.json"), JSON.stringify(HEAD));
    writeFileSync(join(dir, "ok.json"), JSON.stringify({ ...BASE, MIT: [...BASE.MIT, pkg("brand-new", ["2.1.0"], "MIT")] }));
    const run = (head) =>
      spawnSync("node", [SCRIPT, join(dir, "base.json"), join(dir, head), "a", "b", "--fail-on-check"], { encoding: "utf8" });

    const failing = run("head.json");
    assert.equal(failing.status, 3, failing.stderr);
    assert.match(failing.stdout, /^Licence diff a -> b: 3 new or changed, 2 to check\.$/m);
    assert.match(failing.stdout, /^check  relicensed@2\.0\.0  GPL-3\.0/m);

    const passing = run("ok.json");
    assert.equal(passing.status, 0, passing.stderr);
    assert.equal(passing.stdout, "Licence diff a -> b: 1 new or changed, 0 to check.\nok     brand-new@2.1.0  MIT  (new)\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// GRE-8007: an npm repo (package-lock.json only, like greatstone-website and
// indago-portal) read with --repo; no install, the licences come from the lockfile.
test("licence-diff.sh --repo lists ok and check lines from a package-lock.json diff", () => {
  const SH = new URL("./licence-diff.sh", import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), "gs-licence-diff-npm-"));
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const lock = (packages) => JSON.stringify({
    name: "site", lockfileVersion: 3, requires: true,
    packages: { "": { name: "site", version: "1.0.0" }, ...packages },
  });
  const entry = (version, license) => ({ version, resolved: "https://registry.npmjs.org/x.tgz", license });
  try {
    git("init", "-q", "-b", "main");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "site", version: "1.0.0" }));
    writeFileSync(join(dir, "package-lock.json"), lock({ "node_modules/left-pad": entry("1.0.0", "MIT") }));
    git("add", "."); git("commit", "-qm", "base");
    writeFileSync(join(dir, "package-lock.json"), lock({
      "node_modules/left-pad": entry("1.1.0", "MIT"),
      "node_modules/@scope/brand-new": entry("2.0.0", "MIT"),
      "node_modules/left-pad/node_modules/copyleft": entry("3.0.0", "GPL-3.0"),
      "packages/local": { name: "local", version: "0.0.0" },
      "node_modules/local": { resolved: "packages/local", link: true },
    }));
    git("add", "."); git("commit", "-qm", "head");

    const run = (...extra) => spawnSync("bash", [SH, "HEAD^1", "HEAD", "--repo", dir, ...extra], { encoding: "utf8" });
    const r = run();
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split("\n");
    assert.match(lines[0], /^Licence diff HEAD\^1 \([0-9a-f]+\) -> HEAD \([0-9a-f]+\): 2 new or changed, 1 to check\.$/);
    assert.deepEqual(lines.slice(1), [
      "check  copyleft@3.0.0  GPL-3.0  (new)",
      "ok     @scope/brand-new@2.0.0  MIT  (new)",
    ]);
    assert.equal(run("--fail-on-check").status, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
