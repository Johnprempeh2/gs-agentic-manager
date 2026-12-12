// Tests for scripts/upstream-pending.sh. The repository is a fake in a temp
// folder: a fork point, an "upstream" branch and a "main" that took some of it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// UPSTREAM_PENDING_SCRIPT runs the tests against another copy, for example the
// script before a rewrite, to show both give the same output.
const SCRIPT = process.env.UPSTREAM_PENDING_SCRIPT || new URL("./upstream-pending.sh", import.meta.url).pathname;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

// upstream: taken (trailer), partial (trailer), skipped (skip file), backfilled
// (taken file), cherry-picked as-is, one security fix and one plain fix.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "gs-upstream-pending-"));
  git(dir, "init", "--quiet", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  const commit = (file, message) => {
    writeFileSync(join(dir, file), `${file}\n`);
    git(dir, "add", file);
    git(dir, "commit", "--quiet", "-m", message);
    return git(dir, "rev-parse", "HEAD");
  };
  const base = commit("base", "fork point");
  git(dir, "checkout", "--quiet", "-b", "upstream");
  const up = {
    taken: commit("a", "fix: taken by trailer (#1)"),
    partial: commit("b", "fix(agents): partly taken (#2)"),
    skipped: commit("c", "docs: upstream release notes (#3)"),
    backfilled: commit("d", "fix: taken before the rule (#4)"),
    picked: commit("e", "fix: plain cherry-pick (#5)"),
    security: commit("f", "fix(tool-access): enforce stored grant restrictions (#6)"),
    plain: commit("g", "fix(ui): keep pickers in view (#7)"),
  };
  git(dir, "update-ref", "refs/upstream/master", "upstream");
  git(dir, "checkout", "--quiet", "main");
  git(dir, "cherry-pick", up.picked);
  commit("ours-a", `fix: port a\n\nUpstream-Commit: ${up.taken.slice(0, 9)} taken`);
  commit("ours-b", `fix: port part of b\n\nCo-Authored-By: x <x@example.com>\nUpstream-Commit: ${up.partial} partial`);
  mkdirSync(join(dir, "doc"));
  writeFileSync(join(dir, "doc/upstream-skipped.txt"), `# comment\n\n${up.skipped.slice(0, 9)} upstream release notes\n`);
  writeFileSync(join(dir, "doc/upstream-taken.txt"), `# comment\n${up.backfilled.slice(0, 9)} taken abc1234 PR #9\n`);
  git(dir, "add", "doc");
  git(dir, "commit", "--quiet", "-m", "docs: upstream lists");
  return { dir, base, up };
}

// No GSAM API by default: the agent runtime sets one, and the tests must not call it.
const { GSAM_API_URL: _url, GSAM_API_KEY: _key, ...BASE_ENV } = process.env;

function run(dir, ...args) {
  return runEnv(dir, BASE_ENV, ...args);
}

function runEnv(dir, env, ...args) {
  const r = spawnSync("bash", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("drops taken, partial, skipped, backfilled and cherry-picked commits; security first", () => {
  const { dir, base, up } = fixture();
  try {
    const before = git(dir, "status", "--porcelain");
    const refsBefore = git(dir, "show-ref");
    const out = run(dir, "--base", base, "--main", "main");
    const short = (sha) => sha.slice(0, 7);
    // Skip the header: it names the upstream tip, which is up.plain.
    const lists = out.slice(out.indexOf("## "));
    const pendingPart = lists.split("## Partial")[0];
    for (const key of ["taken", "partial", "skipped", "backfilled", "picked"]) {
      assert.ok(!pendingPart.includes(short(up[key])), `${key} should not be pending:\n${out}`);
    }
    assert.match(out, /Upstream commits: 7\. Pending: 2\. Partial: 1\./);
    assert.ok(pendingPart.includes(short(up.plain)), out);
    assert.ok(pendingPart.indexOf(short(up.security)) < pendingPart.indexOf(short(up.plain)), "security first");
    assert.match(out, /## Security-looking \(1\)\n\S+ \S+ fix\(tool-access\)/);
    assert.match(out, new RegExp(`## Partial[^\\n]*\\(1\\)\\n${short(up.partial)}`));
    assert.equal(run(dir, "--base", base, "--main", "main", "--count").trim(), "2");
    assert.equal(git(dir, "status", "--porcelain"), before, "working tree unchanged");
    assert.equal(git(dir, "show-ref"), refsBefore, "refs unchanged");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a later taken line closes a partial", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(join(dir, "z"), "z\n");
    git(dir, "add", "z");
    git(dir, "commit", "--quiet", "-m", `fix: rest of b\n\nUpstream-Commit: ${up.partial.slice(0, 12)} taken`);
    assert.match(run(dir, "--base", base, "--main", "main"), /Pending: 2\. Partial: 0\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("drops upstream commits that a sync merge brought into main and names the sync point", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    assert.match(run(dir, "--base", base, "--main", "main"), new RegExp(`^Synced to: ${short(base)}$`, "m"));
    // A sync merge takes upstream up to the security fix; only up.plain is left.
    git(dir, "merge", "--quiet", "--no-edit", up.security);
    const out = run(dir, "--base", base, "--main", "main");
    assert.match(out, new RegExp(`^Synced to: ${short(up.security)}$`, "m"));
    assert.match(out, /Upstream commits: 7\. Pending: 1\. Partial: 0\./);
    const lists = out.slice(out.indexOf("## "));
    for (const key of ["taken", "partial", "skipped", "backfilled", "picked", "security"]) {
      assert.ok(!lists.includes(short(up[key])), `${key} is in main and should not be listed:\n${out}`);
    }
    assert.match(out, new RegExp(`## Other \\(1\\)\\n${short(up.plain)} `));
    assert.equal(run(dir, "--base", base, "--main", "main", "--count").trim(), "1");
    const clashOut = run(dir, "--base", base, "--main", "main", "--clash");
    assert.match(clashOut, /Pending: 1\./);
    assert.ok(!clashOut.includes(short(up.security) + " "), clashOut);
    // An advisory naming the merged fix does not bring it back.
    const env = stubGh(dir, [advisory("GHSA-ffff-ffff-ffff", "2026-04-16T00:00:00Z", "Grants", "Fixed by #6")]);
    const advOut = runEnv(dir, env, "--base", base, "--main", "main", "--advisories");
    assert.match(advOut, /## Security-looking \(0\)\n/);
    assert.ok(!advOut.includes(short(up.security) + " "), advOut);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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

test("fails with the fetch command when the upstream ref is missing", () => {
  const { dir, base } = fixture();
  try {
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--upstream", "refs/upstream/nope"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /git fetch https:\/\/github\.com\/paperclipai\/paperclip\.git master:refs\/upstream\/nope/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A fake `gh` on PATH that prints the given advisories for `gh api`.
function stubGh(dir, advisories) {
  const bin = join(dir, ".bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "advisories.json"), JSON.stringify(advisories));
  writeFileSync(join(bin, "args.txt"), "");
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash\necho "$*" >> "${bin}/args.txt"\ncat "${bin}/advisories.json"\n`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  // BASH_ENV can put another gh first on PATH (the agent runtime does).
  const { BASH_ENV: _, ...env } = process.env;
  return { ...env, PATH: `${bin}:${process.env.PATH}` };
}

const advisory = (id, updatedAt, summary, description = "") => ({
  ghsa_id: id,
  severity: "high",
  updated_at: updatedAt,
  summary,
  description,
});

test("--advisories prints NEW, CHANGED and OPEN and lists named commits as security", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-advisories.txt"),
      [
        "# comment",
        "GHSA-aaaa-aaaa-aaaa high 2026-04-16T00:00:00Z in-base patched in 2026.416.0",
        "GHSA-bbbb-bbbb-bbbb high 2026-04-16T00:00:00Z n/a: we have no such route",
        "GHSA-cccc-cccc-cccc high 2026-04-16T00:00:00Z check may be exposed",
        "",
      ].join("\n"),
    );
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: advisories");
    const env = stubGh(dir, [
      advisory("GHSA-aaaa-aaaa-aaaa", "2026-04-16T00:00:00Z", "Same as before"),
      advisory("GHSA-bbbb-bbbb-bbbb", "2026-07-01T00:00:00Z", "Moved", `Fixed in ${up.plain.slice(0, 10)}.`),
      advisory("GHSA-cccc-cccc-cccc", "2026-04-16T00:00:00Z", "Still open"),
      advisory("GHSA-dddd-dddd-dddd", "2026-10-01T00:00:00Z", "Brand new", "See github.com/paperclipai/paperclip/pull/5 and #3."),
    ]);
    const plainOut = runEnv(dir, env, "--base", base, "--main", "main");
    assert.ok(!/Advisories/.test(plainOut), "no advisories without the flag");
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--advisories"], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout;
    assert.match(out, /^## Advisories \(4 upstream: 1 new, 1 changed, 1 open\)$/m);
    assert.match(out, /^NEW GHSA-dddd-dddd-dddd high 2026-10-01T00:00:00Z Brand new$/m);
    assert.match(out, /^CHANGED GHSA-bbbb-bbbb-bbbb high 2026-07-01T00:00:00Z \(was 2026-04-16T00:00:00Z\) Moved$/m);
    assert.match(out, /^OPEN GHSA-cccc-cccc-cccc high 2026-04-16T00:00:00Z Still open$/m);
    assert.ok(!/GHSA-aaaa/.test(out), out);
    // up.plain is named by sha; it now leads the security list with its GHSA id.
    const short = (sha) => sha.slice(0, 7);
    assert.match(out, /## Security-looking \(2\)\n/);
    assert.match(out, new RegExp(`^${short(up.plain)} .*\\(#7\\)  \\[GHSA-bbbb-bbbb-bbbb\\]$`, "m"));
    // #3 is skipped and #5 cherry-picked, so the PR numbers match no pending commit.
    assert.match(out, /Pending: 2\./);
    assert.match(readArgs(dir), /^api repos\/paperclipai\/paperclip\/security-advisories/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--advisories matches a pending commit by its PR number and flags a bad verdict", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(join(dir, "doc/upstream-advisories.txt"), "GHSA-eeee-eeee-eeee low 2026-04-16T00:00:00Z maybe\n");
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: advisories");
    const env = stubGh(dir, [
      advisory("GHSA-eeee-eeee-eeee", "2026-04-16T00:00:00Z", "Pickers", "Fixed by https://github.com/paperclipai/paperclip/pull/7"),
    ]);
    const out = runEnv(dir, env, "--base", base, "--main", "main", "--advisories");
    assert.match(out, new RegExp(`^${up.plain.slice(0, 7)} .*\\(#7\\)  \\[GHSA-eeee-eeee-eeee\\]$`, "m"));
    assert.match(out, /^BAD GHSA-eeee-eeee-eeee has verdict "maybe"$/m);
    assert.equal(runEnv(dir, env, "--base", base, "--main", "main", "--advisories", "--count").trim(), "2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--advisories-only prints the report and named shas / PRs without the commit walk", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(join(dir, "doc/upstream-advisories.txt"), "GHSA-cccc-cccc-cccc high 2026-04-16T00:00:00Z check may be exposed\n");
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: advisories");
    const env = stubGh(dir, [
      advisory("GHSA-cccc-cccc-cccc", "2026-04-16T00:00:00Z", "Still open"),
      advisory("GHSA-dddd-dddd-dddd", "2026-10-01T00:00:00Z", "Brand new", `Fixed in ${up.plain.slice(0, 10)}, see #7.`),
    ]);
    const full = runEnv(dir, env, "--base", base, "--main", "main", "--advisories");
    // No upstream ref needed: the missing ref would stop the full report.
    const out = runEnv(dir, env, "--upstream", "refs/upstream/nope", "--advisories-only", "--count");
    assert.equal(
      out,
      [
        "## Advisories (2 upstream: 1 new, 0 changed, 1 open)",
        "OPEN GHSA-cccc-cccc-cccc high 2026-04-16T00:00:00Z Still open",
        "NEW GHSA-dddd-dddd-dddd high 2026-10-01T00:00:00Z Brand new",
        `NAMES GHSA-dddd-dddd-dddd ${up.plain.slice(0, 10)} #7`,
        "",
      ].join("\n"),
    );
    assert.ok(!/Pending|## Security-looking/.test(out), out);
    // Same report lines as the full mode.
    for (const line of out.split("\n").filter((l) => l && !l.startsWith("NAMES "))) {
      assert.ok(full.includes(`${line}\n`), `${line} missing from --advisories:\n${full}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A fake `curl` on PATH that answers GET /api/issues/<task> with the given
// statuses ({ "GRE-1": "done" }); an unknown task fails like a 404.
function stubCurl(dir, statuses) {
  const bin = join(dir, ".curl");
  mkdirSync(bin);
  writeFileSync(join(bin, "statuses.json"), JSON.stringify(statuses));
  writeFileSync(
    join(bin, "curl"),
    `#!/usr/bin/env bash\nurl="\${@: -1}"\necho "$url" >> "${bin}/urls.txt"\n` +
      `node -e 'const s=require("${bin}/statuses.json")[process.argv[1]];if(!s)process.exit(22);console.log(JSON.stringify({status:s,assignee:{status:"active"}}))' "\${url##*/}"\n`,
  );
  chmodSync(join(bin, "curl"), 0o755);
  const { BASH_ENV: _, ...env } = BASE_ENV;
  return { ...env, PATH: `${bin}:${process.env.PATH}`, GSAM_API_URL: "http://gsam.test/api", GSAM_API_KEY: "k" };
}

test("--adapt-only reports rows whose task is done or cancelled, nothing when all are open", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-adapt.txt"),
      `${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 a\n` +
        `${up.security.slice(0, 9)} 2026-11-16 GRE-5527 b\n` +
        `${up.partial.slice(0, 9)} 2026-11-20 GRE-6000 c\n` +
        `${up.taken.slice(0, 9)} 2026-11-30 GRE-7000 d\n`,
    );
    const args = ["--base", base, "--main", "main", "--today", "2026-12-07", "--adapt-only"];
    // up.taken is ported already: its task (GRE-7000) is not looked up.
    const open = run(dir, ...args);
    const env = stubCurl(dir, { "GRE-5527": "in_progress", "GRE-6000": "todo" });
    assert.equal(runEnv(dir, env, ...args), open, "all open: nothing extra");
    assert.equal(
      execFileSync("sort", [join(dir, ".curl/urls.txt")], { encoding: "utf8" }),
      "http://gsam.test/api/issues/GRE-5527\nhttp://gsam.test/api/issues/GRE-6000\n",
      "one GET per task, /api not doubled",
    );
    writeFileSync(join(dir, ".curl/statuses.json"), JSON.stringify({ "GRE-5527": "done", "GRE-6000": "cancelled" }));
    const closed = runEnv(dir, env, ...args).split("\n");
    assert.equal(closed[0], "Carried adapt: 3, oldest 21 days.");
    assert.equal(closed[1], "orphan adapt: 3 rows on a closed task (GRE-5527, GRE-6000)");
    assert.deepEqual(closed.slice(2), open.split("\n").slice(1));
    writeFileSync(join(dir, ".curl/statuses.json"), JSON.stringify({ "GRE-5527": "done", "GRE-6000": "blocked" }));
    assert.match(runEnv(dir, env, ...args), /^orphan adapt: 2 rows on a closed task \(GRE-5527\)$/m);
    // A failed lookup warns and does not count the rows.
    writeFileSync(join(dir, ".curl/statuses.json"), JSON.stringify({ "GRE-6000": "done" }));
    const r = spawnSync("bash", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env });
    assert.match(r.stdout, /^orphan adapt: 1 rows on a closed task \(GRE-6000\)$/m);
    assert.match(r.stderr, /no status for task GRE-5527/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function readArgs(dir) {
  return execFileSync("cat", [join(dir, ".bin/args.txt")], { encoding: "utf8" });
}

test("marks decided-adapt commits and counts them; --adapt-only skips the walk", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    // up.taken is in the file too: a landed port drops out of the carried list.
    writeFileSync(
      join(dir, "doc/upstream-adapt.txt"),
      `# comment\n${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n` +
        `${up.security.slice(0, 9)} 2026-11-30 GRE-6000 checks only\n` +
        `${up.taken.slice(0, 9)} 2026-11-01 GRE-1 already ported\n` +
        `${up.skipped.slice(0, 9)} 16-11-2026 GRE-2 bad date\n`,
    );
    const out = run(dir, "--base", base, "--main", "main", "--today", "2026-12-03");
    assert.match(out, /^Carried adapt: 2, oldest 17 days\.$/m);
    assert.match(out, new RegExp(`^${short(up.plain)} .*  adapt \\(since 2026-11-16\\) GRE-5527$`, "m"));
    assert.match(out, new RegExp(`^${short(up.security)} .*  adapt \\(since 2026-11-30\\) GRE-6000$`, "m"));
    assert.match(out, /Pending: 2\./, "adapt commits stay pending");
    const only = run(dir, "--base", base, "--main", "main", "--today", "2026-12-03", "--adapt-only");
    assert.equal(
      only.replace(/^(\S+) \S+ .*?  adapt/gm, "$1 adapt"),
      `Carried adapt: 2, oldest 17 days.\n` +
        `${short(up.plain)} adapt (since 2026-11-16) GRE-5527\n` +
        `${short(up.security)} adapt (since 2026-11-30) GRE-6000\n`,
    );
    // Once a sync merge brings them into main, nothing is carried.
    git(dir, "merge", "--quiet", "--no-edit", up.plain);
    assert.equal(run(dir, "--base", base, "--main", "main", "--adapt-only"), "Carried adapt: 0.\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check flags an adapt line whose commit is skipped or taken, else passes", () => {
  const { dir, base, up } = fixture();
  try {
    const check = () => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    const adapt = (lines) => writeFileSync(join(dir, "doc/upstream-adapt.txt"), `# comment\n${lines}`);
    adapt(`${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n${up.skipped} 2026-11-16 GRE-5527 later skipped\n`);
    let r = check();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `in adapt and skipped/taken: ${up.skipped}\n`);
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8" });
    assert.match(full.stderr, new RegExp(`^warning: in adapt and skipped/taken: ${up.skipped}$`, "m"));
    // Clean, and no upstream ref needed.
    adapt(`${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n`);
    git(dir, "update-ref", "-d", "refs/upstream/master");
    r = check();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "ok: no adapt line is skipped, taken or ported; no Upstream line lacks taken|partial; no port lacks a trailer.\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Upstream merges two PRs we ported while they were open: new squash shas.
function mergeUpstreamPrs(dir) {
  git(dir, "checkout", "--quiet", "upstream");
  const squash = (file, subject) => {
    writeFileSync(join(dir, file), `${file}\n`);
    git(dir, "add", file);
    git(dir, "commit", "--quiet", "-m", subject);
    return git(dir, "rev-parse", "HEAD");
  };
  const fromBody = squash("h", "fix(security): redact tokens in run output (#30)");
  const fromFile = squash("i", "fix(auth): keep secrets out of logs (#31)");
  git(dir, "update-ref", "refs/upstream/master", "upstream");
  git(dir, "checkout", "--quiet", "main");
  return { fromBody, fromFile };
}

test("counts an Upstream-PR line or a #<PR> taken-file row against the upstream commit ending in (#<PR>)", () => {
  const { dir, base } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    const { fromBody, fromFile } = mergeUpstreamPrs(dir);
    let out = run(dir, "--base", base, "--main", "main");
    assert.match(out, /Upstream commits: 9\. Pending: 4\. Partial: 1\./);
    assert.ok(out.includes(short(fromBody)) && out.includes(short(fromFile)), out);
    writeFileSync(join(dir, "ours-h"), "ours-h\n");
    git(dir, "add", "ours-h");
    git(dir, "commit", "--quiet", "-m", "Security sync: redact tokens\n\nUpstream-PR: #30 taken\nCo-Authored-By: x <x@example.com>");
    writeFileSync(join(dir, "doc/upstream-taken.txt"), `# comment\n#31 partial abc1234 PR #31: only the log part\n`, { flag: "a" });
    out = run(dir, "--base", base, "--main", "main");
    assert.match(out, /Upstream commits: 9\. Pending: 2\. Partial: 2\./);
    const pendingPart = out.slice(out.indexOf("## ")).split("## Partial")[0];
    assert.ok(!pendingPart.includes(short(fromBody)) && !pendingPart.includes(short(fromFile)), out);
    assert.match(out.split("## Partial")[1], new RegExp(`\\n${short(fromFile)} `));
    assert.ok(!out.includes(short(fromBody)), out);
    assert.equal(run(dir, "--base", base, "--main", "main", "--count").trim(), "2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check warns on an Upstream-Commit or Upstream-PR line with no taken|partial word until the taken file covers it", () => {
  const { dir, base, up } = fixture();
  try {
    const check = () => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    writeFileSync(join(dir, "ours-h"), "ours-h\n");
    git(dir, "add", "ours-h");
    git(dir, "commit", "--quiet", "-m", `Security sync: port\n\nUpstream-Commit: ${up.security.slice(0, 10)}\nUpstream-Commit: ${up.plain.slice(0, 9)} adapted\nUpstream-PR: #40`);
    const ours = git(dir, "rev-parse", "--short=10", "HEAD");
    const r = check();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(
      r.stdout,
      [
        `no taken|partial word: ${git(dir, "rev-parse", "--short", "HEAD")} Upstream-Commit: ${up.security.slice(0, 10)}`,
        `no taken|partial word: ${git(dir, "rev-parse", "--short", "HEAD")} Upstream-Commit: ${up.plain.slice(0, 9)} adapted`,
        `no taken|partial word: ${git(dir, "rev-parse", "--short", "HEAD")} Upstream-PR: #40`,
        "",
      ].join("\n"),
    );
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8" });
    assert.equal(full.status, 0, full.stderr);
    assert.match(full.stderr, /^warning: no taken\|partial word: \S+ Upstream-PR: #40$/m);
    // The bare lines do not count: both commits are still pending.
    assert.match(full.stdout, /Pending: 2\./);
    // A taken-file row naming our commit covers its lines; no history rewrite.
    writeFileSync(join(dir, "doc/upstream-taken.txt"), `#40 taken ${ours} PR #40: port\n`, { flag: "a" });
    const ok = check();
    assert.equal(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /^ok: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check lists a port that names an upstream PR URL with no Upstream line until the taken file covers it", () => {
  const { dir, base } = fixture();
  try {
    const check = () => spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    const commit = (file, message) => {
      writeFileSync(join(dir, file), `${file}\n`);
      git(dir, "add", file);
      git(dir, "commit", "--quiet", "-m", message);
      return git(dir, "rev-parse", "HEAD");
    };
    const bare = commit("ours-u", "fix: port upstream #50\n\nUpstream: https://github.com/paperclipai/paperclip/pull/50\nRefs GRE-1");
    commit("ours-v", "fix: port upstream #51\n\nUpstream: https://github.com/paperclipai/paperclip/pull/51\nUpstream-PR: #51 partial");
    // A cherry-picked upstream message that links other PRs in prose.
    commit("ours-w", "fix: upstream change (#52)\n\nSee [#53](https://github.com/paperclipai/paperclip/pull/53) for the rest.");
    const r = check();
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `port with no trailer: ${git(dir, "rev-parse", "--short", bare)} #50\n`);
    writeFileSync(join(dir, "doc/upstream-taken.txt"), `#50 partial ${bare.slice(0, 10)} PR #50: port\n`, { flag: "a" });
    const ok = check();
    assert.equal(ok.status, 0, ok.stdout);
    assert.match(ok.stdout, /^ok: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("warns 'ported but still listed' when a main subject names the adapt sha as upstream <sha>", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(
      join(dir, "doc/upstream-adapt.txt"),
      `# comment\n${up.plain.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n${up.security.slice(0, 9)} 2026-11-16 GRE-5527 port by hand\n`,
    );
    writeFileSync(join(dir, "ours-g"), "ours-g\n");
    git(dir, "add", "ours-g");
    // A port with the sha in the subject and no Upstream-Commit line.
    git(dir, "commit", "--quiet", "-m", `Keep pickers in view (upstream ${up.plain.slice(0, 9)}, GRE-5527)`);
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8" });
    assert.equal(full.status, 0, full.stderr);
    assert.match(full.stderr, new RegExp(`^warning: ported but still listed: ${up.plain.slice(0, 9)}$`, "m"));
    assert.ok(!full.stderr.includes(up.security.slice(0, 9)), full.stderr);
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--check"], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, `ported but still listed: ${up.plain.slice(0, 9)}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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

test("--watch counts open PRs over 7 days and does not send a decided one to Beacon again", () => {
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
        "## Watch (4 not merged)",
        "#101 OPEN opened 2026-11-08 30d 2026-11-20 decided long ago -- fix: decided long ago  [decided: wait 2026-12-05 GRE-2]",
        "#102 OPEN opened 2026-11-30 8d 2026-11-20 not decided -- fix: not decided  [to Beacon]",
        "#103 OPEN opened 2026-12-01 7d 2026-12-01 young -- fix: young",
        "#104 CLOSED opened 2026-11-01 37d 2026-11-20 closed upstream -- fix: closed upstream",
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
    assert.doesNotMatch(none.stdout, /To Beacon/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Upstream edits c after the skipped commit that added it, so the edit does not apply on main.
function fixtureWithSkipDependent() {
  const f = fixture();
  const { dir } = f;
  git(dir, "checkout", "--quiet", "upstream");
  writeFileSync(join(dir, "c"), "c\nfix\n");
  git(dir, "add", "c");
  git(dir, "commit", "--quiet", "-m", "fix: correct the release notes (#11)");
  f.up.dependent = git(dir, "rev-parse", "HEAD");
  git(dir, "update-ref", "refs/upstream/master", "upstream");
  git(dir, "checkout", "--quiet", "main");
  return f;
}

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

test("--revisit lists the revisit skip lines and the pending commits that share their files", () => {
  const { dir, base, up } = fixtureWithSkipDependent();
  try {
    const skipShort = up.skipped.slice(0, 9);
    writeFileSync(
      join(dir, "doc/upstream-skipped.txt"),
      `# comment\n${skipShort} upstream release notes (revisit if later fixes depend on it)\n` +
        `${up.security.slice(0, 9)} grants we do not have\n`,
    );
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: skip list");
    const out = run(dir, "--base", base, "--main", "main", "--revisit");
    assert.equal(
      out.replace(/^(  \S+) \S+ /gm, "$1 "),
      `## Revisit (1)\n${skipShort} upstream release notes (revisit if later fixes depend on it)\n` +
        `  ${up.dependent.slice(0, 7)} fix: correct the release notes (#11)  [shares: c]\n`,
    );
    // A revisit line whose files no pending commit touches says so.
    git(dir, "merge", "--quiet", "--no-edit", up.dependent);
    assert.match(run(dir, "--base", base, "--main", "main", "--revisit"), /^  no pending commit touches its files$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--sorted marks sorted commits, counts unsorted ones and warns on a malformed line", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => sha.slice(0, 7);
    const file = join(dir, "sort.txt");
    writeFileSync(
      file,
      `# upstream-sort\n${up.plain.slice(0, 9)} 2026-12-02 skip ui we replaced\n` +
        `${up.plain.slice(0, 9)} 2026-12-03 take keep pickers in view\n` +
        `${up.security.slice(0, 9)} 2026-12-03 maybe not a verdict\n`,
    );
    const plainOut = run(dir, "--base", base, "--main", "main");
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--sorted", file], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /sort\.txt:4 is not '<sha> <YYYY-MM-DD> take\|adapt\|skip <reason>'/);
    assert.match(r.stdout, /^Unsorted: 1\.$/m);
    assert.match(r.stdout, new RegExp(`^${short(up.plain)} .*\\(#7\\)  \\[sorted: take 2026-12-03 keep pickers in view\\]$`, "m"));
    assert.match(r.stdout, new RegExp(`^${short(up.security)} .*\\(#6\\)$`, "m"), "malformed line leaves the commit unsorted");
    // Without the flag the output is unchanged.
    assert.equal(r.stdout.replace(/^Unsorted: 1\.\n/m, "").replace(/  \[sorted: [^\]]*\]/g, ""), plainOut);
    assert.ok(!plainOut.includes("Unsorted") && !plainOut.includes("[sorted:"), plainOut);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--sorted counts commits at or before a sorted-through line as sorted; a verdict line wins", () => {
  const { dir, base, up } = fixture();
  try {
    const short = (sha) => git(dir, "rev-parse", "--short", sha);
    const sortedRun = (text) => {
      const file = join(dir, "sort.txt");
      writeFileSync(file, text);
      const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main", "--sorted", file], { cwd: dir, encoding: "utf8", env: BASE_ENV });
      assert.equal(r.status, 0, r.stderr);
      return r;
    };
    // Without the line, both pending commits are unsorted.
    const without = sortedRun("# upstream-sort\n");
    assert.match(without.stdout, /^Unsorted: 2\.$/m);
    assert.ok(!without.stdout.includes("Sorted through") && !without.stdout.includes("[sorted:"), without.stdout);

    // up.security is at the baseline; up.plain comes after it.
    const through = `sorted-through ${up.security.slice(0, 9)} 2026-12-01 GRE-82 daily notes before this file\n`;
    const withLine = sortedRun(`# upstream-sort\n${through}`);
    assert.match(withLine.stdout, /^Unsorted: 1\.$/m);
    assert.match(withLine.stdout, new RegExp(`^Sorted through: ${short(up.security)} \\(2026-12-01, GRE-82\\)\\.$`, "m"));
    assert.match(withLine.stdout, new RegExp(`^${short(up.security)} .*\\(#6\\)  \\[sorted: through ${short(up.security)} 2026-12-01 GRE-82\\]$`, "m"));
    assert.match(withLine.stdout, new RegExp(`^${short(up.plain)} .*\\(#7\\)$`, "m"), "a commit after the baseline stays unsorted");
    assert.equal(withLine.stderr, "");

    // A verdict line for a baseline commit wins over the baseline mark.
    const both = sortedRun(`${through}${up.security.slice(0, 9)} 2026-12-08 take taken in sync PR #9\n`);
    assert.match(both.stdout, /^Unsorted: 1\.$/m);
    assert.match(both.stdout, new RegExp(`^${short(up.security)} .*\\(#6\\)  \\[sorted: take 2026-12-08 taken in sync PR #9\\]$`, "m"));

    // A malformed baseline line warns and counts nothing.
    const bad = sortedRun(`sorted-through ${up.security.slice(0, 9)} 1 Dec GRE-82\n`);
    assert.match(bad.stderr, /sort\.txt:1 is not 'sorted-through <sha> <YYYY-MM-DD> <task> \[note\]'/);
    assert.match(bad.stdout, /^Unsorted: 2\.$/m);
    assert.ok(!bad.stdout.includes("Sorted through"), bad.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The whole list at once, with every tag. GRE-7365 rewrote the commit walk as
// one `git log` pass; this output is the one the script gave before it.
test("full list and --count give the same output as before the one-pass walk", () => {
  const { dir, base, up } = fixture();
  try {
    const mig = "packages/db/src/migrations";
    const add = (files, message) => {
      for (const [file, body] of Object.entries(files)) {
        mkdirSync(join(dir, file, ".."), { recursive: true });
        writeFileSync(join(dir, file), body);
        git(dir, "add", file);
      }
      git(dir, "commit", "--quiet", "-m", message);
      return git(dir, "rev-parse", "HEAD");
    };
    add({ [`${mig}/0003_ours.sql`]: "ours\n", g: "ours\n" }, "feat: our migration and our g");
    git(dir, "checkout", "--quiet", "upstream");
    up.cve = add({ h: "h\n" }, "chore: bump a dependency (#12)\n\nFixes CVE-2026-12345 in a library.");
    up.mig = add({ [`${mig}/0004_b.sql`]: "b\n", [`${mig}/0003_a.sql`]: "a\n", [`${mig}/meta/0003.json`]: "{}\n" }, "feat: two migrations (#13)");
    up.watched = add({ i: "i\n" }, "fix(ui): watched pull request (#14)");
    up.named = add({ j: "j\n" }, "feat: named by an advisory (#15)");
    git(dir, "mv", "h", "k");
    git(dir, "commit", "--quiet", "-m", "refactor: move h (no PR)");
    up.moved = git(dir, "rev-parse", "HEAD");
    git(dir, "update-ref", "refs/upstream/master", "upstream");
    git(dir, "checkout", "--quiet", "main");
    writeFileSync(join(dir, "doc/upstream-watch.txt"), "#14 2026-12-01 watched for a fix\n");
    writeFileSync(join(dir, "doc/upstream-adapt.txt"), `${up.named.slice(0, 9)} 2026-11-20 GRE-9 port by hand\n`);
    writeFileSync(join(dir, "doc/upstream-advisories.txt"), "GHSA-gggg-gggg-gggg high 2026-04-16T00:00:00Z check\n");
    git(dir, "add", "doc");
    git(dir, "commit", "--quiet", "-m", "docs: lists");
    const sorted = join(dir, "sort.txt");
    writeFileSync(sorted, `${up.plain.slice(0, 9)} 2026-12-03 take keep pickers\n${up.cve.slice(0, 9)} 2026-12-03 skip not ours\n`);
    const env = stubGh(dir, [advisory("GHSA-gggg-gggg-gggg", "2026-04-16T00:00:00Z", "Named", "Fixed by #15.")]);

    const names = Object.entries(up).map(([key, sha]) => [sha.slice(0, 7), key]);
    const tidy = (out) => {
      for (const [short, key] of names) out = out.replaceAll(short, `<${key}>`);
      return out.replace(/^(<\w+>) \d{4}-\d{2}-\d{2} /gm, "$1 D ").replace(/^(Upstream) \S+ vs .*$|^(Synced to:) .*$/gm, "$1$2 ...");
    };
    const args = ["--base", base, "--main", "main", "--today", "2026-12-05"];
    const out = runEnv(dir, env, ...args, "--clash", "--advisories", "--sorted", sorted);
    assert.equal(
      tidy(out),
      [
        "Upstream ...",
        "Synced to: ...",
        "Upstream commits: 12. Pending: 7. Partial: 1.",
        "Unsorted: 5.",
        "Carried adapt: 1, oldest 15 days.",
        "",
        "## Security-looking (4)",
        "<security> D fix(tool-access): enforce stored grant restrictions (#6)  [clean]",
        "<cve> D chore: bump a dependency (#12)  [clean]  [sorted: skip 2026-12-03 not ours]",
        "<watched> D fix(ui): watched pull request (#14)  [clean]  [watch: watched for a fix]",
        "<named> D feat: named by an advisory (#15)  adapt (since 2026-11-20) GRE-9  [clean]  [GHSA-gggg-gggg-gggg]",
        "",
        "## Other (3)",
        "<plain> D fix(ui): keep pickers in view (#7)  [conflict: g]  [sorted: take 2026-12-03 keep pickers]",
        "<mig> D feat: two migrations (#13)  [migration: 0003 clash, 0004 free]  [clean]",
        "<moved> D refactor: move h (no PR)  [conflict: k]",
        "",
        "## Partial (rest not yet taken or skipped) (1)",
        "<partial> D fix(agents): partly taken (#2)  [clean]",
        "",
        "## Advisories (1 upstream: 0 new, 0 changed, 1 open)",
        "OPEN GHSA-gggg-gggg-gggg high 2026-04-16T00:00:00Z Named",
        "",
      ].join("\n"),
    );
    assert.equal(runEnv(dir, env, ...args, "--count").trim(), "7");
    assert.equal(runEnv(dir, env, ...args, "--count", "--clash", "--advisories").trim(), "7");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--not-live lists merged security syncs the newest live tag lacks; no tag gives a clear line", () => {
  const { dir, base } = fixture();
  try {
    const merge = (n, title) => {
      git(dir, "checkout", "--quiet", "-b", `pr-${n}`, "main");
      writeFileSync(join(dir, `pr-${n}`), "x\n");
      git(dir, "add", `pr-${n}`);
      git(dir, "commit", "--quiet", "-m", title);
      git(dir, "checkout", "--quiet", "main");
      git(dir, "merge", "--quiet", "--no-ff", `pr-${n}`, "-m", `Merge pull request #${n} from x/pr-${n}\n\n${title}`);
      return Number(git(dir, "log", "-1", "--format=%ct"));
    };
    // Hours count from the merge time to --now (GIT_COMMITTER_DATE is not
    // honoured by every git wrapper, so the merge keeps its real time).
    const args = (now = 0) => ["--not-live", "--base", base, "--main", "main", "--now", String(now)];
    const when = (ct) => {
      const d = new Date(ct * 1000);
      const p2 = (n) => String(n).padStart(2, "0");
      const mon = d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
      return `${d.getUTCDate()} ${mon} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} UTC`;
    };

    assert.equal(run(dir, ...args()), "Security not live: unknown, no live-* tag here (fetch tags: git fetch origin --tags).\n");

    merge(1300, "Security sync: older fix (upstream abc1234)");
    git(dir, "tag", "live-2026-12-04.1");
    assert.equal(run(dir, ...args()), "Security not live: 0\n");

    merge(1305, "Plain sync");
    git(dir, "tag", "-a", "-m", "live", "live-2026-12-05.1");
    const ct = merge(1306, "Security sync: upstream #23621 low-trust quarantine (GRE-7322)");
    merge(1307, "Not a security change");
    const before = git(dir, "show-ref");
    assert.equal(run(dir, ...args(ct + 20 * 3600 + 59)), `Security not live: #1306 (merged ${when(ct)}, 20 h)\n`);
    assert.equal(git(dir, "show-ref"), before, "read-only");

    // A newer tag that contains it clears the line; .10 sorts after .9.
    git(dir, "tag", "live-2026-12-05.9", "pr-1305");
    git(dir, "tag", "live-2026-12-05.10", "main");
    assert.equal(run(dir, ...args()), "Security not live: 0\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
