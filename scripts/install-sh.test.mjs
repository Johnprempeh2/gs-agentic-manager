// GRE-7370: the Mac installer and its docs must name the Aura release, not
// releases/latest (the daily live-* release, which has no Aura bundle).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = new URL("..", import.meta.url).pathname;
const installer = path.join(root, "scripts/install.sh");
const bundle = "gsam-aura-macos-arm64.tar.gz";
const auraTag = fs.readFileSync(installer, "utf8").match(/^AURA_RELEASE_TAG="([^"]+)"$/m)?.[1];

const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), "gsam-install-sh-"));
test.after(() => fs.rmSync(fakeBin, { recursive: true, force: true }));

// Pretend to be an Apple silicon Mac so the dry run gets past the OS check.
fs.writeFileSync(
  path.join(fakeBin, "uname"),
  '#!/bin/sh\ncase "$1" in -s) echo Darwin ;; -m) echo arm64 ;; *) echo Darwin ;; esac\n',
  { mode: 0o755 },
);

function dryRun(...args) {
  const result = spawnSync("bash", [installer, "--dry-run", ...args], {
    encoding: "utf8",
    // No BASH_ENV: a startup file could put the real uname back on PATH.
    env: { ...process.env, BASH_ENV: "", PATH: `${fakeBin}:${process.env.PATH}` },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("install.sh names an Aura release tag", () => {
  assert.match(auraTag ?? "", /^v\d+\.\d+\.\d+-aura$/);
});

test("dry run with no --version downloads from the Aura release", () => {
  const out = dryRun();
  assert.ok(
    out.includes(`https://github.com/Johnprempeh2/gs-agentic-manager/releases/download/${auraTag}/${bundle}`),
    out,
  );
  assert.doesNotMatch(out, /releases\/latest/);
});

test("dry run with --version uses that tag", () => {
  assert.ok(dryRun("--version", "v9.9.9-aura").includes(`/releases/download/v9.9.9-aura/${bundle}`));
});

test("install docs and help do not send the Aura install to releases/latest", () => {
  for (const file of ["README.md", "doc/INSTALLING.md", "doc/AURA-MAC-INSTALL.md", "scripts/install.sh"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.doesNotMatch(text, /releases\/latest\/download\/(install\.sh|gsam-aura)/, file);
    assert.doesNotMatch(text, /\]\(https:\/\/github\.com\/[^)]*\/releases\/latest\)/, file);
  }
  for (const file of ["README.md", "doc/INSTALLING.md"]) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(text.includes(`/releases/download/${auraTag}/install.sh`), `${file} names ${auraTag}`);
  }
});
