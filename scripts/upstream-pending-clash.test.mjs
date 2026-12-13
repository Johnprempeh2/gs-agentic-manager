// Tests for scripts/upstream-pending.sh: --clash and migration tags.
// Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { git, fixture, run, fixtureWithSkipDependent } from "./upstream-pending.fixture.mjs";

test("--clash marks each pending commit clean or conflict and writes nothing", () => {
  const { dir, base, up } = fixture();
  try {
    // main writes its own g, so upstream's g clashes; f touches nothing of ours.
    writeFileSync(join(dir, "g"), "ours\n");
    git(dir, "add", "g");
    git(dir, "commit", "--quiet", "-m", "feat: our own g");
    const plainOut = run(dir, "--base", base, "--main", "main");
    assert.ok(!/clean|conflict/.test(plainOut), `no marks without --clash:\n${plainOut}`);
    const before = git(dir, "status", "--porcelain");
    const refsBefore = git(dir, "show-ref");
    const out = run(dir, "--base", base, "--main", "main", "--clash");
    const short = (sha) => sha.slice(0, 7);
    assert.match(out, new RegExp(`^${short(up.security)} .*  \\[clean\\]$`, "m"));
    assert.match(out, new RegExp(`^${short(up.plain)} .*  \\[conflict: g\\]$`, "m"));
    assert.equal(out.replace(/  \[[^\]]*\]$/gm, ""), plainOut, "same lines as without --clash");
    assert.equal(run(dir, "--base", base, "--main", "main", "--count", "--clash").trim(), "2");
    assert.equal(git(dir, "status", "--porcelain"), before, "working tree unchanged");
    assert.equal(git(dir, "show-ref"), refsBefore, "refs unchanged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tags commits that add a migration with clash or free numbers", () => {
  const { dir, base } = fixture();
  try {
    const mig = "packages/db/src/migrations";
    const addFiles = (files, message) => {
      for (const [file, body] of Object.entries(files)) {
        mkdirSync(join(dir, file, ".."), { recursive: true });
        writeFileSync(join(dir, file), body);
        git(dir, "add", file);
      }
      git(dir, "commit", "--quiet", "-m", message);
      return git(dir, "rev-parse", "--short=7", "HEAD");
    };
    // Both sides used 0001 after the fork; upstream also adds 0002, which we do not have.
    addFiles({ [`${mig}/0001_ours.sql`]: "ours\n" }, "feat: our migration");
    git(dir, "checkout", "--quiet", "upstream");
    const clashing = addFiles(
      { [`${mig}/0001_theirs.sql`]: "a\n", [`${mig}/meta/0001_snapshot.json`]: "{}\n" },
      "fix(gateway): bound discovery memory (#8)",
    );
    const mixed = addFiles({ [`${mig}/0001_more.sql`]: "b\n", [`${mig}/0002_next.sql`]: "c\n" }, "feat: two migrations (#9)");
    const touchOnly = addFiles({ [`${mig}/0001_theirs.sql`]: "a2\n" }, "fix: edit a migration (#10)");
    git(dir, "update-ref", "refs/upstream/master", "upstream");
    git(dir, "checkout", "--quiet", "main");

    const out = run(dir, "--base", base, "--main", "main");
    assert.match(out, new RegExp(`^${clashing} .*\\(#8\\)  \\[migration: 0001 clash\\]$`, "m"));
    assert.match(out, new RegExp(`^${mixed} .*\\(#9\\)  \\[migration: 0001 clash, 0002 free\\]$`, "m"));
    assert.match(out, new RegExp(`^${touchOnly} .*\\(#10\\)$`, "m"), "an edit is not an added migration");
    assert.match(out, /fix\(ui\): keep pickers in view \(#7\)$/m, "no tag without a migration");
    const clashOut = run(dir, "--base", base, "--main", "main", "--clash");
    assert.match(clashOut, new RegExp(`^${clashing} .*  \\[migration: 0001 clash\\]  \\[clean\\]$`, "m"));
    assert.equal(run(dir, "--base", base, "--main", "main", "--count").trim(), "5");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--clash names the skipped commit that touched a conflicting file", () => {
  const { dir, base, up } = fixtureWithSkipDependent();
  try {
    writeFileSync(join(dir, "g"), "ours\n");
    git(dir, "add", "g");
    git(dir, "commit", "--quiet", "-m", "feat: our own g");
    const out = run(dir, "--base", base, "--main", "main", "--clash");
    const short = (sha) => sha.slice(0, 7);
    assert.match(out, new RegExp(`^${short(up.dependent)} .*\\(#11\\)  \\[conflict: c \\(skipped ${up.skipped.slice(0, 9)}\\)\\]$`, "m"));
    assert.match(out, new RegExp(`^${short(up.plain)} .*  \\[conflict: g\\]$`, "m"), "no note when no skipped commit touched the file");
    assert.match(out, new RegExp(`^${short(up.security)} .*  \\[clean\\]$`, "m"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
