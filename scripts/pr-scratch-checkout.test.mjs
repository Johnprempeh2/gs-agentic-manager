// Tests for scripts/pr-scratch-checkout.mjs (GRE-8852). The guards run through
// main() with a `run` that records every command, and once through the real
// CLI for the exit code. git and gh are mocked; nothing is fetched or installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { USAGE, main, prNumber, resolveRef } from "./pr-scratch-checkout.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "pr-scratch-checkout.mjs");
const HEAD = "a".repeat(40);
const quiet = () => {};

function withDirs(fn) {
  return async () => {
    const root = mkdtempSync(join(tmpdir(), "gs-pr-scratch-"));
    const scratch = join(root, "scratch");
    const home = join(root, "home");
    mkdirSync(scratch);
    mkdirSync(home);
    try {
      await fn({ root, scratch, home, env: { GSAM_RUN_SCRATCH_DIR: scratch } });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
}

function recorder(answers = {}) {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd ?? null });
    const key = `${cmd} ${args.join(" ")}`;
    for (const [prefix, answer] of Object.entries(answers)) {
      if (key.startsWith(prefix)) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
    }
    return "";
  };
  return { calls, run };
}

test("--help says what it does and runs nothing", () => {
  const lines = [];
  const { calls, run } = recorder();
  assert.equal(main(["--help"], { env: {}, run, log: (l) => lines.push(l) }), null);
  assert.match(lines.join("\n"), /detached checkout of <ref>/);
  assert.match(lines.join("\n"), /pnpm install --frozen-lockfile/);
  assert.equal(calls.length, 0);
  const cli = spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout.trim(), USAGE);
});

test("refuses a dest outside the scratch folder: no command, nothing created", withDirs(({ root, home, env }) => {
  const dest = join(root, "elsewhere", "check");
  const { calls, run } = recorder();
  assert.throws(() => main(["1530", dest], { env, home, run, log: quiet }), /refusing: .* not inside the scratch folder/);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(join(root, "elsewhere")), false);
}));

test("refuses the scratch folder itself and a path that climbs out of it", withDirs(({ scratch, home, env }) => {
  const { calls, run } = recorder();
  assert.throws(() => main(["main", scratch], { env, home, run, log: quiet }), /not inside the scratch folder/);
  assert.throws(() => main(["main", join(scratch, "..", "out")], { env, home, run, log: quiet }), /not inside the scratch folder/);
  assert.equal(calls.length, 0);
}));

test("refuses a symlink in the scratch folder that points outside it", withDirs(({ root, scratch, home, env }) => {
  mkdirSync(join(root, "outside"));
  symlinkSync(join(root, "outside"), join(scratch, "link"));
  const { calls, run } = recorder();
  assert.throws(() => main(["main", join(scratch, "link", "check")], { env, home, run, log: quiet }), /not inside the scratch folder/);
  assert.equal(calls.length, 0);
}));

test("refuses a dest under .gsam/worktrees/, even inside the scratch folder", withDirs(({ root, scratch, home, env }) => {
  const { calls, run } = recorder();
  for (const dest of [join(root, "repo", ".gsam", "worktrees", "GRE-1-x"), join(scratch, ".gsam", "worktrees", "check")]) {
    assert.throws(() => main(["1530", dest], { env, home, run, log: quiet }), /under \.gsam\/worktrees/);
  }
  assert.equal(calls.length, 0);
  assert.equal(existsSync(join(scratch, ".gsam")), false);
}));

test("refuses a dest under ~/GSAM, even when the scratch folder is there", withDirs(({ home }) => {
  const scratch = join(home, "GSAM", "scratch");
  mkdirSync(scratch, { recursive: true });
  const { calls, run } = recorder();
  assert.throws(
    () => main(["1530", join(scratch, "check")], { env: { GSAM_SCRATCH_DIR: scratch }, home, run, log: quiet }),
    /the live app/,
  );
  assert.equal(calls.length, 0);
}));

test("refuses when no scratch folder is set", withDirs(({ scratch, home }) => {
  const { calls, run } = recorder();
  assert.throws(() => main(["1530", join(scratch, "check")], { env: {}, home, run, log: quiet }), /GSAM_RUN_SCRATCH_DIR/);
  assert.equal(calls.length, 0);
}));

test("refuses a dest that already holds files", withDirs(({ scratch, home, env }) => {
  mkdirSync(join(scratch, "check"));
  writeFileSync(join(scratch, "check", "x"), "");
  const { calls, run } = recorder();
  assert.throws(() => main(["1530", join(scratch, "check")], { env, home, run, log: quiet }), /already holds files/);
  assert.equal(calls.length, 0);
}));

test("the CLI exits non-zero on a refused dest and creates nothing", withDirs(({ root, scratch }) => {
  const dest = join(root, "elsewhere");
  const cli = spawnSync(process.execPath, [SCRIPT, "1530", dest, "--no-install"], {
    encoding: "utf8",
    env: { ...process.env, GSAM_RUN_SCRATCH_DIR: scratch, GSAM_SCRATCH_DIR: scratch },
  });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /refusing/);
  assert.equal(existsSync(dest), false);
}));

test("prNumber reads 1530 and #1530, and nothing else", () => {
  assert.equal(prNumber("1530"), 1530);
  assert.equal(prNumber("#1530"), 1530);
  assert.equal(prNumber("v1.2.3"), null);
  assert.equal(prNumber("GRE-8852-branch"), null);
  assert.equal(prNumber(HEAD), null);
});

test("resolves a pull request number to its head commit and checks it out detached, then installs", withDirs(({ scratch, home, env }) => {
  const dest = join(scratch, "check");
  const { calls, run } = recorder({
    "gh pr view 1530": HEAD,
    "git rev-parse FETCH_HEAD": HEAD,
  });
  const lines = [];
  const result = main(["#1530", dest], { env, home, run, log: (l) => lines.push(l) });
  assert.deepEqual(result.commit, HEAD);
  assert.deepEqual(
    calls.map((c) => `${c.cmd} ${c.args.join(" ")}`),
    [
      "gh pr view 1530 --json headRefOid --jq .headRefOid",
      "git fetch --quiet origin refs/pull/1530/head",
      "git rev-parse FETCH_HEAD^{commit}",
      `git worktree add --detach ${result.dest} ${HEAD}`,
      "pnpm install --frozen-lockfile",
    ],
  );
  assert.equal(calls.at(-1).cwd, result.dest);
  const out = lines.join("\n");
  assert.match(out, new RegExp(`path +${result.dest.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(out, new RegExp(`commit +${HEAD}`));
  assert.match(out, /git worktree remove --force/);
}));

test("refuses when the fetched pull request head differs from gh", () => {
  const { run } = recorder({ "gh pr view": HEAD, "git rev-parse FETCH_HEAD": "b".repeat(40) });
  assert.throws(() => resolveRef("1530", run), /head moved/);
});

test("refuses when gh gives no commit", () => {
  const { run } = recorder({ "gh pr view": "" });
  assert.throws(() => resolveRef("1530", run), /no head commit/);
});

test("a branch or tag is fetched from origin; --no-install skips pnpm", withDirs(({ scratch, home, env }) => {
  const { calls, run } = recorder({ "git rev-parse FETCH_HEAD": HEAD });
  main(["v2026.12.1", join(scratch, "tag"), "--no-install"], { env, home, run, log: quiet });
  assert.deepEqual(calls.map((c) => c.cmd), ["git", "git", "git"]);
  assert.deepEqual(calls[0].args, ["fetch", "--quiet", "origin", "v2026.12.1"]);
}));

test("a commit origin will not fetch by name falls back to the local object", () => {
  const { calls, run } = recorder({ "git fetch": new Error("not our ref"), "git rev-parse --verify": HEAD });
  assert.deepEqual(resolveRef(HEAD, run), { commit: HEAD, label: HEAD });
  assert.equal(calls.length, 2);
});

test("an unknown ref reports the fetch error", () => {
  const { run } = recorder({ "git fetch": new Error("couldn't find remote ref nope"), "git rev-parse": new Error("bad") });
  assert.throws(() => resolveRef("nope", run), /couldn't find remote ref nope/);
});
