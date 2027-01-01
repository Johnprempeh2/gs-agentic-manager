// Tests for scripts/upstream-pending.sh: the age of partial ports and the
// 2-Monday mark (GRE-10621). Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fixture, git, run } from "./upstream-pending.fixture.mjs";

// The fixture's own partial port has today's date, so it is skipped here and
// each test makes its ports with fixed dates. Mondays: 7, 14, 21 and 28 Dec 2026.
function partialFixture() {
  const f = fixture();
  const { dir, base, up } = f;
  const append = (file, line) => writeFileSync(join(dir, "doc", file), `${line}\n`, { flag: "a" });
  append("upstream-skipped.txt", `${up.partial.slice(0, 9)} rest not in our tree`);
  // Gives HEAD the date ${day}, written into the commit object: some git
  // wrappers drop GIT_COMMITTER_DATE.
  const redate = (day) => {
    const time = Date.parse(`${day}T12:00:00Z`) / 1000;
    const body = git(dir, "cat-file", "commit", "HEAD").replace(/^(author|committer) (.*>) .*$/gm, `$1 $2 ${time} +0000`);
    const sha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: dir, input: `${body}\n`, encoding: "utf8" }).trim();
    git(dir, "reset", "--quiet", "--soft", sha);
    return sha;
  };
  const port = (day, ...lines) => {
    git(dir, "commit", "--quiet", "--allow-empty", "-m", `fix: port\n\n${lines.join("\n")}`);
    return redate(day);
  };
  const list = (today, ...args) => run(dir, "--base", base, "--main", "main", "--today", today, ...args);
  const line = (out, sha) => out.split("\n").find((l) => l.startsWith(sha.slice(0, 7)) && l.includes("partial since"));
  return { ...f, append, redate, port, list, line, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a partial port is due once 2 Monday syncs passed, and a security one is marked", () => {
  const f = partialFixture();
  try {
    // plain landed on a Monday: that sync is not a missed one.
    f.port("2026-12-11", `Upstream-Commit: ${f.up.security.slice(0, 9)} partial`);
    f.port("2026-12-14", `Upstream-Commit: ${f.up.plain.slice(0, 9)} partial`);
    // Monday 21 Dec: the sync of the day itself is not missed yet.
    let out = f.list("2026-12-21");
    assert.match(out, /^Partial undecided: 2, oldest 10 days\.$/m);
    assert.match(f.line(out, f.up.security), /\(#6\)  partial since 2026-12-11  \[security\]$/);
    assert.match(f.line(out, f.up.plain), /\(#7\)  partial since 2026-12-14$/);
    out = f.list("2026-12-22");
    assert.match(f.line(out, f.up.security), /  partial since 2026-12-11  \[due for a decision\]  \[security\]$/);
    assert.match(f.line(out, f.up.plain), /  partial since 2026-12-14$/);
    assert.match(f.line(f.list("2026-12-28"), f.up.plain), /  partial since 2026-12-14$/);
    assert.match(f.line(f.list("2026-12-29"), f.up.plain), /  partial since 2026-12-14  \[due for a decision\]$/);
    // The marks change no count.
    assert.match(out, /Pending: 0\. Partial: 2\./);
    assert.equal(f.list("2026-12-22", "--count"), "0\n");
  } finally {
    f.done();
  }
});

test("a skip line or a later taken line closes an old partial port", () => {
  const f = partialFixture();
  try {
    f.port("2026-12-01", `Upstream-Commit: ${f.up.security} partial`, `Upstream-Commit: ${f.up.plain} partial`);
    assert.match(f.list("2026-12-22"), /^Partial undecided: 2, oldest 21 days\.$/m);
    f.append("upstream-skipped.txt", `${f.up.plain.slice(0, 9)} rest not in our tree`);
    let out = f.list("2026-12-22");
    assert.match(out, /^Partial undecided: 1, oldest 21 days\.$/m);
    assert.equal(f.line(out, f.up.plain), undefined);
    f.port("2026-12-21", `Upstream-Commit: ${f.up.security} taken`);
    out = f.list("2026-12-22");
    assert.match(out, /^Partial undecided: 0\.$/m);
    assert.doesNotMatch(out, /partial since|due for a decision/);
  } finally {
    f.done();
  }
});

test("the newest port counts, by sha, by upstream PR or by a doc/upstream-taken.txt row", () => {
  const f = partialFixture();
  try {
    const row = f.port("2026-12-02", "No trailer here");
    f.append("upstream-taken.txt", `${f.up.security.slice(0, 9)} partial ${row.slice(0, 9)} PR #10: checks only`);
    f.append("upstream-taken.txt", `#7 partial ${row.slice(0, 9)} PR #10: pickers`);
    let out = f.list("2026-12-22");
    assert.match(out, /^Partial undecided: 2, oldest 20 days\.$/m);
    assert.match(f.line(out, f.up.security), /  partial since 2026-12-02  \[due for a decision\]  \[security\]$/);
    assert.match(f.line(out, f.up.plain), /  partial since 2026-12-02  \[due for a decision\]$/);
    f.port("2026-12-17", `Upstream-Commit: ${f.up.security} partial`, "Upstream-PR: #7 partial");
    out = f.list("2026-12-22");
    assert.match(out, /^Partial undecided: 2, oldest 5 days\.$/m);
    assert.match(f.line(out, f.up.security), /  partial since 2026-12-17  \[security\]$/);
    assert.match(f.line(out, f.up.plain), /  partial since 2026-12-17$/);
  } finally {
    f.done();
  }
});

test("the age counts from the merge into main, not from the branch commit", () => {
  const f = partialFixture();
  try {
    git(f.dir, "checkout", "--quiet", "-b", "port");
    f.port("2026-12-04", `Upstream-Commit: ${f.up.plain} partial`);
    git(f.dir, "checkout", "--quiet", "main");
    f.port("2026-12-08", "Another change lands first");
    git(f.dir, "merge", "--quiet", "--no-ff", "-m", "Merge port", "port");
    f.redate("2026-12-16");
    f.port("2026-12-18", "A later change");
    assert.match(f.line(f.list("2026-12-22"), f.up.plain), /  partial since 2026-12-16$/);
  } finally {
    f.done();
  }
});

test("a partial port with an adapt line is decided: dated, not counted, not due", () => {
  const f = partialFixture();
  try {
    f.port("2026-12-01", `Upstream-Commit: ${f.up.plain} partial`);
    f.append("upstream-adapt.txt", `${f.up.plain.slice(0, 9)} 2026-12-15 GRE-1 port the rest by hand`);
    const out = f.list("2026-12-22");
    assert.match(out, /^Partial undecided: 0\.$/m);
    assert.match(f.line(out, f.up.plain), /  adapt \(since 2026-12-15\) GRE-1  partial since 2026-12-01$/);
  } finally {
    f.done();
  }
});

test("a shallow clone says that its partial list is not complete", () => {
  const f = partialFixture();
  try {
    f.port("2026-12-01", `Upstream-Commit: ${f.up.plain} partial`);
    assert.doesNotMatch(f.list("2026-12-22"), /^Not complete:/m);
    assert.equal(f.list("2026-12-22", "--count"), "1\n");
    writeFileSync(join(f.dir, ".git", "shallow"), `${git(f.dir, "rev-parse", "main~1").trim()}\n`);
    assert.match(f.list("2026-12-22"), /^Not complete: this shallow clone hides older ports/m);
    // The cut hides the port that took the others; --count stays a bare number.
    assert.equal(f.list("2026-12-22", "--count"), "3\n");
  } finally {
    f.done();
  }
});
