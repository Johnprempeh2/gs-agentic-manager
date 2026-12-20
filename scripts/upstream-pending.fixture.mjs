// Shared fixtures for the scripts/upstream-pending*.test.mjs files. The repository
// is a fake in a temp folder: a fork point, an "upstream" branch and a "main"
// that took some of it. The tests are split over several files so node --test
// runs them in parallel processes (GRE-8445); one file took over 3 minutes.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

// UPSTREAM_PENDING_SCRIPT runs the tests against another copy, for example the
// script before a rewrite, to show both give the same output.
export const SCRIPT = process.env.UPSTREAM_PENDING_SCRIPT || new URL("./upstream-pending.sh", import.meta.url).pathname;

export const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

// upstream: taken (trailer), partial (trailer), skipped (skip file), backfilled
// (taken file), cherry-picked as-is, one security fix and one plain fix.
export function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "gs-upstream-pending-"));
  git(dir, "init", "--quiet", "-b", "main");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  // The advisory scan reads a hex word as a sha only when it has a digit and a
  // letter (upstream-pending.sh, ADVISORY_JS), and shas follow the clock, so
  // about 1 run in 110 gave an all-digit 10-character sha the tests could not
  // name.
  // Re-commit with another file body until the short sha has both (GRE-9315).
  const commit = (file, message) => {
    let sha = "";
    for (let n = 0; !(/[0-9]/.test(sha.slice(0, 7)) && /[a-f]/.test(sha.slice(0, 7))); n++) {
      writeFileSync(join(dir, file), n ? `${file}\n${n}\n` : `${file}\n`);
      git(dir, "add", file);
      git(dir, "commit", "--quiet", ...(n ? ["--amend", "--no-edit"] : ["-m", message]));
      sha = git(dir, "rev-parse", "HEAD");
    }
    return sha;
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
export const BASE_ENV = { ...process.env };
delete BASE_ENV.GSAM_API_URL;
delete BASE_ENV.GSAM_API_KEY;

export function run(dir, ...args) {
  return runEnv(dir, BASE_ENV, ...args);
}

export function runEnv(dir, env, ...args) {
  const r = spawnSync("bash", [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// A fake `gh` on PATH that prints the given advisories for `gh api`.
export function stubGh(dir, advisories) {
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

export const advisory = (id, updatedAt, summary, description = "") => ({
  ghsa_id: id,
  severity: "high",
  updated_at: updatedAt,
  summary,
  description,
});

// A fake `curl` on PATH that answers GET /api/issues/<task> with the given
// statuses ({ "GRE-1": "done" }); an unknown task fails like a 404.
export function stubCurl(dir, statuses) {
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

export function readArgs(dir) {
  return execFileSync("cat", [join(dir, ".bin/args.txt")], { encoding: "utf8" });
}

// Upstream merges two PRs we ported while they were open: new squash shas.
export function mergeUpstreamPrs(dir) {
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

// Upstream edits c after the skipped commit that added it, so the edit does not apply on main.
export function fixtureWithSkipDependent() {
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
