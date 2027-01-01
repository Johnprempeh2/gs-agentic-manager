// Tests for scripts/upstream-pending.sh: the commit walk and its lists.
// Fixtures in upstream-pending.fixture.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SCRIPT, BASE_ENV, git, fixture, run, runEnv, stubGh, advisory } from "./upstream-pending.fixture.mjs";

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

// GRE-10430: in a shallow clone merge-base fails, and the line read "Synced to: "
// with a raw "fatal:" from git.
test("names the sync point unknown when merge-base fails, with no git error", () => {
  const { dir, base } = fixture();
  const shallow = `${dir}-shallow`;
  try {
    const full = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8", env: BASE_ENV });
    assert.match(full.stdout, new RegExp(`^Synced to: ${base.slice(0, 7)}$`, "m"));

    git(dir, "clone", "--quiet", "--depth", "1", "-b", "main", `file://${dir}`, shallow);
    git(shallow, "fetch", "--quiet", "--depth", "1", "origin", "refs/upstream/master:refs/upstream/master");
    assert.equal(git(shallow, "rev-parse", "--is-shallow-repository"), "true");
    const tip = git(shallow, "rev-parse", "main");
    const r = spawnSync("bash", [SCRIPT, "--base", tip, "--main", "main"], { cwd: shallow, encoding: "utf8", env: BASE_ENV });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Synced to: unknown \(shallow clone: run git fetch --unshallow\)$/m);
    assert.match(r.stdout, /^Upstream commits: 1\. Pending: 1\. Partial: 0\.$/m);
    assert.doesNotMatch(r.stdout + r.stderr, /fatal:/);

    // A full clone where main and upstream share no commit.
    git(dir, "checkout", "--quiet", "--orphan", "alone");
    git(dir, "commit", "--quiet", "-m", "no shared history");
    git(dir, "update-ref", "refs/upstream/master", "alone");
    git(dir, "checkout", "--quiet", "main");
    const lone = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], { cwd: dir, encoding: "utf8", env: BASE_ENV });
    assert.equal(lone.status, 0, lone.stderr);
    assert.match(lone.stdout, /^Synced to: unknown \(no common ancestor\)$/m);
    assert.doesNotMatch(lone.stdout + lone.stderr, /fatal:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(shallow, { recursive: true, force: true });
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
      return out
        .replace(/^(<\w+>) \d{4}-\d{2}-\d{2} /gm, "$1 D ")
        // The fixture's port has today's date, so its age against --today moves.
        .replace(/^(Partial undecided: 1, oldest) -?\d+ days/m, "$1 N days").replace(/(partial since) \d{4}-\d{2}-\d{2}/g, "$1 D")
        .replace(/^(Upstream) \S+ vs .*$|^(Synced to:) .*$/gm, "$1$2 ...");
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
        "Partial undecided: 1, oldest N days.",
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
        "<partial> D fix(agents): partly taken (#2)  partial since D  [clean]",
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

// GRE-10153: one `git rev-parse` per skip, taken and trailer row took over 2
// minutes on ~1,800 rows. One `git cat-file --batch-check` per list resolves
// them; only a row it does not find falls back to rev-parse, with the warning.
test("resolves the skip, taken and trailer shas in one git call per list", () => {
  const { dir, base, up } = fixture();
  try {
    writeFileSync(join(dir, "doc/upstream-skipped.txt"), `${up.skipped.slice(0, 9)} upstream release notes\nfeedbee12 gone\n`);
    git(dir, "commit", "--quiet", "-am", "docs: a skip row with no commit");
    const want = run(dir, "--base", base, "--main", "main");
    const bin = join(dir, ".git-log");
    mkdirSync(bin);
    // The real binary, not a PATH shim that would find this wrapper again.
    const real = join(spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim(), "git");
    writeFileSync(join(bin, "git"), `#!/usr/bin/env bash\necho "$*" >> "${bin}/calls.txt"\nexec "${real}" "$@"\n`);
    spawnSync("chmod", ["+x", join(bin, "git")]);
    const { BASH_ENV: _, ...env } = process.env;
    delete env.GSAM_API_URL;
    delete env.GSAM_API_KEY;
    const r = spawnSync("bash", [SCRIPT, "--base", base, "--main", "main"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...env, PATH: `${bin}:${process.env.PATH}` },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want, "same list as before the batch lookup");
    assert.match(r.stderr, /warning: doc\/upstream-skipped\.txt names feedbee12, which is not a commit here/);
    const calls = readFileSync(join(bin, "calls.txt"), "utf8").split("\n");
    const verify = calls.filter((c) => /^rev-parse -q --verify [0-9a-f]{7,39}\^\{commit\}$/.test(c));
    assert.deepEqual(verify, ["rev-parse -q --verify feedbee12^{commit}"], "rev-parse only for the row cat-file did not find");
    assert.equal(calls.filter((c) => c.startsWith("cat-file --batch-check")).length, 3, "one cat-file per list");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
