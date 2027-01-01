// Tests for scripts/pr-scratch-checkout.mjs (GRE-8852). The guards run through
// main() with a `run` that records every command, and once through the real
// CLI for the exit code. git and gh are mocked; nothing is fetched or installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { USAGE, main, prNumber, resolveRef, worktreeInstanceId, writeScratchEnv } from "./pr-scratch-checkout.mjs";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(SCRIPTS, "pr-scratch-checkout.mjs");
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

test("resolves a pull request number to its head commit and checks it out detached, then installs and builds plugin-sdk", withDirs(({ scratch, home, env }) => {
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
      "pnpm --filter @greatstone/plugin-sdk ensure-build-deps",
    ],
  );
  assert.equal(calls.at(-2).cwd, result.dest);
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

test("a branch or tag is fetched from origin; --no-install skips pnpm install and the build", withDirs(({ scratch, home, env }) => {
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

function readEnv(path) {
  const entries = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line);
    if (match) entries[match[1]] = match[2].startsWith('"') ? JSON.parse(match[2]) : match[2];
  }
  return entries;
}

const under = (child, parent) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

test("writes <dest>/.gsam/.env with an isolated instance kept inside <dest> (GRE-9401)", withDirs(({ scratch, home, env }) => {
  const { run } = recorder({ "gh pr view 1600": HEAD, "git rev-parse FETCH_HEAD": HEAD });
  const lines = [];
  const result = main(["1600", join(scratch, "pr-1600"), "--no-install"], { env, home, run, log: (l) => lines.push(l) });
  assert.equal(result.envPath, join(result.dest, ".gsam", ".env"));
  assert.equal(statSync(result.envPath).mode & 0o777, 0o600);
  const written = readEnv(result.envPath);
  assert.equal(written.GSAM_IN_WORKTREE, "true");
  assert.equal(written.GSAM_DB_BACKUP_ENABLED, "false");
  assert.equal(written.GSAM_INSTANCE_ID, worktreeInstanceId(result.dest));
  assert.notEqual(written.GSAM_INSTANCE_ID, "default");
  for (const key of ["GSAM_HOME", "GSAM_CONFIG", "GSAM_CONTEXT"]) {
    assert.ok(under(written[key], result.dest), `${key} ${written[key]} is inside the checkout`);
    assert.ok(!under(written[key], join(home, "GSAM")), `${key} is not under ~/GSAM`);
  }
  assert.ok(under(written.GSAM_CONFIG, join(written.GSAM_HOME, "instances", written.GSAM_INSTANCE_ID)));
  assert.match(lines.join("\n"), /env +.*\.gsam\/\.env$/m);
}));

test("keeps an existing <dest>/.gsam/.env as it is", withDirs(({ scratch }) => {
  const dest = join(scratch, "check");
  mkdirSync(join(dest, ".gsam"), { recursive: true });
  writeFileSync(join(dest, ".gsam", ".env"), "GSAM_INSTANCE_ID=mine\n");
  assert.deepEqual(writeScratchEnv(dest), { envPath: join(dest, ".gsam", ".env"), written: false });
  assert.equal(readFileSync(join(dest, ".gsam", ".env"), "utf8"), "GSAM_INSTANCE_ID=mine\n");
}));

test("main keeps an .env the checked-out tree already has and says so", withDirs(({ scratch, home, env }) => {
  const dest = join(scratch, "check");
  const { run } = recorder({ "git rev-parse FETCH_HEAD": HEAD });
  const seeding = (cmd, args, opts) => {
    if (cmd === "git" && args[0] === "worktree") {
      mkdirSync(join(dest, ".gsam"), { recursive: true });
      writeFileSync(join(dest, ".gsam", ".env"), "GSAM_INSTANCE_ID=mine\n");
    }
    return run(cmd, args, opts);
  };
  const lines = [];
  main(["main", dest, "--no-install"], { env, home, run: seeding, log: (l) => lines.push(l) });
  assert.equal(readFileSync(join(dest, ".gsam", ".env"), "utf8"), "GSAM_INSTANCE_ID=mine\n");
  assert.match(lines.join("\n"), /kept, already there/);
}));

test("the instance id follows the task worktree rule in provision-worktree.sh", withDirs(({ scratch }) => {
  const sh = readFileSync(join(SCRIPTS, "provision-worktree.sh"), "utf8");
  const snippet = /worktree_instance_id="\$\(WORKTREE_CWD="\$worktree_cwd" node <<'EOF'\n([\s\S]*?)\nEOF/.exec(sh)?.[1];
  assert.ok(snippet, "provision-worktree.sh still derives the instance id inline");
  for (const dir of [join(scratch, "pr-1600"), join(scratch, "Weird Name!!"), join(scratch, "-_-")]) {
    const fromSh = spawnSync(process.execPath, ["-e", snippet], { encoding: "utf8", env: { ...process.env, WORKTREE_CWD: dir } });
    assert.equal(fromSh.status, 0, fromSh.stderr);
    assert.equal(worktreeInstanceId(dir), fromSh.stdout);
  }
}));
