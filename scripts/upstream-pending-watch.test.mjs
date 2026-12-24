// Tests for scripts/upstream-pending.sh: watched upstream PRs (--watch).
// Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SCRIPT, git, fixture, run, runEnv, readArgs } from "./upstream-pending.fixture.mjs";

test("moves a pending commit whose PR is watched to Security-looking with its reason", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    // #7 is the plain fix; #70 must not match it, and #3 is skipped.
    writeFileSync(
      join(dir, "doc/upstream-watch.txt"),
      "# comment\n#70 2026-11-29 other PR\n#7 2026-11-30 pickers accept a mismatched projectId\n#3 2026-11-30 skipped one\n",
    );
    const out = run(dir, "--base", base, "--main", "main");
    assert.match(out, /## Security-looking \(2\)\n/);
    assert.match(out, new RegExp(`^${short(up.plain)} .*\\(#7\\)  \\[watch: pickers accept a mismatched projectId\\]$`, "m"));
    assert.match(out, /## Other \(0\)\n/);
    assert.match(out, /Pending: 2\./);
    assert.ok(!out.includes("other PR") && !out.includes("skipped one"), out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--watch lists watched PRs not merged yet and changes nothing", () => {
  const { dir } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-watch.txt"),
      "# comment\n#23161 2026-11-29 own sandbox settings\n#23169 2026-11-30 mismatched projectId\n#5 2026-11-01 merged one\n",
    );
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: watch list");
    const bin = join(dir, ".bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "pr-23161.txt"), "OPEN 2026-11-28T14:27:57Z fix(agents): keep agents from changing their own settings\n");
    writeFileSync(join(bin, "pr-23169.txt"), "OPEN 2026-11-30T09:00:00Z fix(tool-gateway): reject mismatched projectId\n");
    writeFileSync(join(bin, "pr-5.txt"), "MERGED 2026-10-01T00:00:00Z fix: plain cherry-pick\n");
    // `gh pr view <N> ...`: print the state and title for PR N.
    writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\necho "$*" >> "${bin}/args.txt"\ncat "${bin}/pr-$3.txt"\n`);
    chmodSync(join(bin, "gh"), 0o755);
    const { BASH_ENV: _, ...env } = process.env;
    const before = git(dir, "status", "--porcelain");
    const refsBefore = git(dir, "show-ref");
    // No upstream ref needed.
    const out = runEnv(dir, { ...env, PATH: `${bin}:${process.env.PATH}` }, "--upstream", "refs/upstream/nope", "--watch", "--today", "2026-12-07");
    assert.equal(
      out,
      [
        "## Watch (2 not merged)",
        "#23161 OPEN opened 2026-11-28 9d 2026-11-29 own sandbox settings -- fix(agents): keep agents from changing their own settings  [to Beacon]",
        "#23169 OPEN opened 2026-11-30 7d 2026-11-30 mismatched projectId -- fix(tool-gateway): reject mismatched projectId",
        "MERGED #5 2026-11-01 merged one -- in the pending list; remove the line when taken or skipped",
        "Watch closed: 0",
        "Watch over 7 days: 1, oldest 9 days",
        "To Beacon (no decision yet): #23161",
        "",
      ].join("\n"),
    );
    assert.ok(readArgs(dir).split("\n").some((l) => l.startsWith("pr view 23161 --repo paperclipai/paperclip ")));
    assert.equal(git(dir, "status", "--porcelain"), before, "working tree unchanged");
    assert.equal(git(dir, "show-ref"), refsBefore, "refs unchanged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--watch-diff names a watch line on the GRE-82 branch that the checkout dropped", () => {
  const { dir } = fixture();
  try {
    const lines = ["# comment", "#101 2026-12-01 kept", "decided #101 2026-12-08 wait GRE-1 kept too"];
    writeFileSync(join(dir, "doc/upstream-watch.txt"), `${lines.join("\n")}\n`);
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: watch list");
    git(dir, "branch", "log");
    const diff = (...args) => spawnSync("bash", [SCRIPT, "--upstream", "refs/upstream/nope", "--watch-diff", "log", ...args], { cwd: dir, encoding: "utf8" });
    // Identical files (spacing differs here only).
    writeFileSync(join(dir, "doc/upstream-watch.txt"), `#101  2026-12-01 kept\n${lines[2]}\n`);
    let r = diff();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "Watch lines missing: 0\n");
    // The GRE-82 branch gets one more watch line; the checkout does not.
    git(dir, "checkout", "--quiet", "log");
    writeFileSync(join(dir, "doc/upstream-watch.txt"), `${lines.join("\n")}\n#102 2026-12-14 only on the log branch\n`);
    git(dir, "commit", "--quiet", "-am", "docs: watch #102");
    git(dir, "checkout", "--quiet", "main");
    r = diff();
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "#102 2026-12-14 only on the log branch\nWatch lines missing: 1\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--watch-diff keys decided lines by PR number: a later decision here replaces the GRE-82 line", () => {
  const { dir } = fixture();
  try {
    // The GRE-82 branch keeps the old decision; main has Beacon's later one (PR #1564, 18 Dec).
    const old = "decided #23284 2026-12-08 wait GRE-7784 old answer";
    writeFileSync(join(dir, "doc/upstream-watch.txt"), `#23284 2026-12-01 watched\n${old}\ndecided #23300 2026-12-10 port GRE-2 later\n`);
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: watch list");
    git(dir, "branch", "log");
    const diff = () => spawnSync("bash", [SCRIPT, "--upstream", "refs/upstream/nope", "--watch-diff", "log"], { cwd: dir, encoding: "utf8" });
    // Here: a later decision for #23284, an earlier one for #23300, and the #23284 watch line with a new reason.
    writeFileSync(
      join(dir, "doc/upstream-watch.txt"),
      "#23284 2026-12-01 reason changed\ndecided #23284 2026-12-16 not-ours GRE-7784 new answer\ndecided #23300 2026-12-09 wait GRE-2 earlier\n",
    );
    let r = diff();
    assert.equal(r.status, 2, r.stderr);
    assert.equal(
      r.stdout,
      "#23284 2026-12-01 watched\ndecided #23300 2026-12-10 port GRE-2 later\nWatch lines missing: 2\n",
    );
    // The same date with a different decision counts as present; a PR with no decided line here does not.
    writeFileSync(
      join(dir, "doc/upstream-watch.txt"),
      "#23284 2026-12-01 watched\ndecided #23284 2026-12-16 not-ours GRE-7784 new answer\ndecided #23300 2026-12-10 wait GRE-2 same day\n",
    );
    r = diff();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "Watch lines missing: 0\n");
    writeFileSync(join(dir, "doc/upstream-watch.txt"), "#23284 2026-12-01 watched\ndecided #23300 2026-12-10 port GRE-2 later\n");
    r = diff();
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, `${old}\nWatch lines missing: 1\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A branch from main with the watch file set to `body`, committed at `date`,
// published as refs/remotes/origin/<name> (as after git fetch origin). The date
// is written into the commit object: some git wrappers drop GIT_COMMITTER_DATE.
function checkBranch(dir, name, date, body) {
  git(dir, "checkout", "--quiet", "-b", name, "main");
  writeFileSync(join(dir, "doc/upstream-watch.txt"), body);
  git(dir, "commit", "--quiet", "-am", `docs: daily check ${date}`);
  const stamp = `${Date.parse(`${date}T07:05:00Z`) / 1000} +0000`;
  const dated = git(dir, "cat-file", "commit", "HEAD").replace(/^((?:author|committer) .*>) \d+ [+-]\d{4}$/gm, `$1 ${stamp}`);
  const sha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], { cwd: dir, input: `${dated}\n`, encoding: "utf8" }).trim();
  git(dir, "update-ref", `refs/remotes/origin/${name}`, sha);
  git(dir, "checkout", "--quiet", "main");
}

test("--watch-diff names a line found only on a recent upstream-check branch (GRE-9698)", () => {
  const { dir } = fixture();
  try {
    // #150 was on main and was dropped on purpose; #101 has a later decision on main.
    writeFileSync(join(dir, "doc/upstream-watch.txt"), "#101 2026-12-01 kept\n#150 2026-12-01 closed upstream\n");
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: watch list");
    checkBranch(
      dir,
      "GRE-1-upstream-check",
      "2026-12-20",
      "#101 2026-12-01 kept\n#150 2026-12-01 closed upstream\ndecided #101 2026-12-10 wait GRE-1 old\n#26277 2026-12-20 only on the check branch\n",
    );
    writeFileSync(join(dir, "doc/upstream-watch.txt"), "#101 2026-12-01 kept\ndecided #101 2026-12-16 port GRE-2 newer\n");
    git(dir, "commit", "--quiet", "-am", "docs: drop #150, decide #101");
    git(dir, "branch", "log");
    const diff = () =>
      spawnSync("bash", [SCRIPT, "--upstream", "refs/upstream/nope", "--watch-diff", "log", "--main", "main", "--today", "2026-12-23"], {
        cwd: dir,
        encoding: "utf8",
      });
    let r = diff();
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "#26277 2026-12-20 only on the check branch  [only on origin/GRE-1-upstream-check]\nWatch lines missing: 1\n");
    // The sync branch takes the line: nothing missing.
    writeFileSync(join(dir, "doc/upstream-watch.txt"), "#101 2026-12-01 kept\ndecided #101 2026-12-16 port GRE-2 newer\n#26277 2026-12-20 only on the check branch\n");
    r = diff();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "Watch lines missing: 0\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--watch-diff does not read an upstream-check branch with no commit in the last 14 days", () => {
  const { dir } = fixture();
  try {
    writeFileSync(join(dir, "doc/upstream-watch.txt"), "#101 2026-12-01 kept\n");
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: watch list");
    git(dir, "branch", "log");
    checkBranch(dir, "GRE-2-upstream-check", "2026-12-08", "#101 2026-12-01 kept\n#202 2026-12-08 old check branch\n");
    const diff = (today) =>
      spawnSync("bash", [SCRIPT, "--upstream", "refs/upstream/nope", "--watch-diff", "log", "--main", "main", "--today", today], {
        cwd: dir,
        encoding: "utf8",
      });
    // 15 days old: not read.
    let r = diff("2026-12-23");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "Watch lines missing: 0\n");
    // 14 days old: read.
    r = diff("2026-12-22");
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "#202 2026-12-08 old check branch  [only on origin/GRE-2-upstream-check]\nWatch lines missing: 1\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--watch counts open PRs over 7 days, lists CLOSED ones apart, and does not send a decided one to Beacon again", () => {
  const { dir } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-watch.txt"),
      [
        "#101 2026-11-20 decided long ago",
        "#102 2026-11-20 not decided",
        "#103 2026-12-01 young",
        "#104 2026-11-20 closed upstream",
        "decided #101 2026-12-01 port GRE-1 first answer",
        "decided #101 2026-12-05 wait GRE-2 later answer wins",
        "decided #102 2026-12-05 maybe GRE-3 not a decision",
        "",
      ].join("\n"),
    );
    const bin = join(dir, ".bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "pr-101.txt"), "OPEN 2026-11-08T23:59:00Z fix: decided long ago\n");
    writeFileSync(join(bin, "pr-102.txt"), "OPEN 2026-11-30T00:00:00Z fix: not decided\n");
    writeFileSync(join(bin, "pr-103.txt"), "OPEN 2026-12-01T00:00:00Z fix: young\n");
    writeFileSync(join(bin, "pr-104.txt"), "CLOSED 2026-11-01T00:00:00Z fix: closed upstream\n");
    writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash\ncat "${bin}/pr-$3.txt"\n`);
    chmodSync(join(bin, "gh"), 0o755);
    const { BASH_ENV: _, ...env } = process.env;
    const r = spawnSync("bash", [SCRIPT, "--upstream", "refs/upstream/nope", "--watch", "--today", "2026-12-08"], {
      cwd: dir,
      env: { ...env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /bad decided line: decided #102 2026-12-05 maybe/);
    assert.equal(
      r.stdout,
      [
        "## Watch (3 not merged)",
        "#101 OPEN opened 2026-11-08 30d 2026-11-20 decided long ago -- fix: decided long ago  [decided: wait 2026-12-05 GRE-2]",
        "#102 OPEN opened 2026-11-30 8d 2026-11-20 not decided -- fix: not decided  [to Beacon]",
        "#103 OPEN opened 2026-12-01 7d 2026-12-01 young -- fix: young",
        "CLOSED #104 -- remove the line",
        "Watch closed: 1",
        "Watch over 7 days: 2, oldest 30 days",
        "To Beacon (no decision yet): #102",
        "",
      ].join("\n"),
    );
    // Nothing over 7 days: the note line says 0 and no Beacon line.
    const none = spawnSync("bash", [SCRIPT, "--watch", "--today", "2026-11-09"], {
      cwd: dir,
      env: { ...env, PATH: `${bin}:${process.env.PATH}` },
      encoding: "utf8",
    });
    assert.match(none.stdout, /\nWatch over 7 days: 0\n$/);
    assert.match(none.stdout, /^## Watch \(3 not merged\)\n/);
    assert.match(none.stdout, /\nCLOSED #104 -- remove the line\nWatch closed: 1\n/);
    assert.doesNotMatch(none.stdout, /To Beacon/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
