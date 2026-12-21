import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const installer = new URL("../git-hooks/install.sh", import.meta.url).pathname;

const cleanupDirs = [];

test.after(() => {
  for (const dir of cleanupDirs) fs.rmSync(dir, { recursive: true, force: true });
});

// Strip every GSAM_* and GIT_* variable so the run's own workspace cannot leak
// into the repo under test.
function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GSAM_") && !key.startsWith("GIT_")) env[key] = value;
  }
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    HOME: os.tmpdir(),
    ...extra,
  };
}

function git(cwd, args, env = cleanEnv()) {
  const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  return spawnSync("git", [...identity, ...args], { cwd, env, encoding: "utf8" });
}

/** A repo with the guard installed plus a second worktree on branch "other". */
function makeRepo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gsam-pre-commit-")));
  cleanupDirs.push(root);
  const main = path.join(root, "main");
  fs.mkdirSync(main);
  assert.equal(git(main, ["init", "-q", "-b", "run-branch"]).status, 0);
  assert.equal(git(main, ["commit", "-q", "--allow-empty", "-m", "init"]).status, 0);
  const other = path.join(root, "other");
  assert.equal(git(main, ["worktree", "add", "-q", "-b", "other", other]).status, 0);
  const install = spawnSync("bash", [installer, main], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(install.status, 0, install.stderr);
  return { main, other };
}

function commit(cwd, env) {
  return git(cwd, ["commit", "-q", "--allow-empty", "-m", "work"], cleanEnv(env));
}

test("same branch and worktree: commit allowed", () => {
  const { main } = makeRepo();
  const result = commit(main, { GSAM_WORKSPACE_BRANCH: "run-branch", GSAM_WORKSPACE_WORKTREE_PATH: main });
  assert.equal(result.status, 0, result.stderr);
});

test("other branch: commit refused with a message naming both branches", () => {
  const { main } = makeRepo();
  assert.equal(git(main, ["checkout", "-q", "-b", "someone-else"]).status, 0);
  const result = commit(main, { GSAM_WORKSPACE_BRANCH: "run-branch", GSAM_WORKSPACE_WORKTREE_PATH: main });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /'run-branch'.*'someone-else'/);
  assert.equal(result.stderr.split("\n").filter((line) => line.startsWith("pre-commit:")).length, 1);
});

test("other worktree: commit refused", () => {
  const { main, other } = makeRepo();
  const result = commit(other, { GSAM_WORKSPACE_BRANCH: "other", GSAM_WORKSPACE_WORKTREE_PATH: main });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /worktree is '.*main' but the commit is in '.*other'/);
});

test("detached HEAD: commit refused", () => {
  const { main } = makeRepo();
  assert.equal(git(main, ["checkout", "-q", "--detach"]).status, 0);
  const result = commit(main, { GSAM_WORKSPACE_BRANCH: "run-branch" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /detached HEAD/);
});

test("variable unset: commit allowed on any branch", () => {
  const { other } = makeRepo();
  const result = commit(other, {});
  assert.equal(result.status, 0, result.stderr);
});

test("installer is idempotent and leaves a foreign pre-commit hook alone", () => {
  const { main } = makeRepo();
  const again = spawnSync("bash", [installer, main], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, "");

  const hook = path.join(main, ".git", "hooks", "pre-commit");
  fs.writeFileSync(hook, "#!/bin/sh\nexit 0\n");
  const foreign = spawnSync("bash", [installer, main], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(foreign.status, 0);
  assert.match(foreign.stderr, /not the Greatstone guard/);
  assert.equal(fs.readFileSync(hook, "utf8"), "#!/bin/sh\nexit 0\n");
});

test("installer also installs the pre-push guard and leaves a foreign one alone", () => {
  const { main } = makeRepo();
  const hook = path.join(main, ".git", "hooks", "pre-push");
  const source = new URL("../git-hooks/pre-push", import.meta.url).pathname;
  assert.equal(fs.readFileSync(hook, "utf8"), fs.readFileSync(source, "utf8"));
  assert.ok(fs.statSync(hook).mode & 0o100);

  fs.writeFileSync(hook, "#!/bin/sh\nexit 0\n");
  const foreign = spawnSync("bash", [installer, main], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(foreign.status, 0);
  assert.match(foreign.stderr, /pre-push exists and is not the Greatstone guard/);
  assert.equal(fs.readFileSync(hook, "utf8"), "#!/bin/sh\nexit 0\n");
});

test("pre-push guard refuses main, tags and deletes but allows a branch push", () => {
  const { main } = makeRepo();
  const remote = path.join(path.dirname(main), "remote.git");
  assert.equal(git(main, ["init", "-q", "--bare", remote]).status, 0);
  assert.equal(git(main, ["remote", "add", "origin", remote]).status, 0);
  const push = (args, env = {}) => git(main, ["push", "-q", "origin", ...args], cleanEnv(env));

  const branch = push(["HEAD:refs/heads/feature"]);
  assert.equal(branch.status, 0, branch.stderr);

  const toMain = push(["HEAD:refs/heads/main"]);
  assert.notEqual(toMain.status, 0);
  assert.match(toMain.stderr, /main only changes through a merged pull request/);

  assert.equal(git(main, ["tag", "v1"]).status, 0);
  const tag = push(["refs/tags/v1"]);
  assert.notEqual(tag.status, 0);
  assert.match(tag.stderr, /tags are created by scripts\/greatstone-release\.sh only/);
  assert.equal(push(["refs/tags/v1"], { GSAM_RELEASE: "1" }).status, 0);

  const del = push([":refs/heads/feature"]);
  assert.notEqual(del.status, 0);
  assert.match(del.stderr, /deleting refs\/heads\/feature is not allowed/);
});

test("pre-push rebrand check: agent push stops on an old name, clean or --no-verify push goes through", () => {
  const { main } = makeRepo();
  fs.mkdirSync(path.join(main, "scripts"));
  fs.copyFileSync(new URL("../greatstone-rebrand.mjs", import.meta.url).pathname, path.join(main, "scripts", "greatstone-rebrand.mjs"));
  assert.equal(git(main, ["add", "."]).status, 0);
  assert.equal(git(main, ["commit", "-q", "-m", "add check"]).status, 0);
  const remote = path.join(path.dirname(main), "remote.git");
  assert.equal(git(main, ["init", "-q", "--bare", remote]).status, 0);
  assert.equal(git(main, ["remote", "add", "origin", remote]).status, 0);
  const agent = { GSAM_WORKSPACE_BRANCH: "run-branch", GSAM_WORKSPACE_WORKTREE_PATH: main };
  const push = (branch, env, extra = []) => git(main, ["push", "-q", ...extra, "origin", `HEAD:refs/heads/${branch}`], cleanEnv(env));

  const started = Date.now();
  const clean = push("clean", agent);
  assert.equal(clean.status, 0, clean.stderr);
  assert.ok(Date.now() - started < 5000, "the hook takes under 5 s");

  // Built at run time so this file is no hit itself.
  fs.writeFileSync(path.join(main, "env.ts"), `const port = process.env.${"PAPER" + "CLIP_"}PORT;\n`);
  assert.equal(git(main, ["add", "."]).status, 0);
  assert.equal(commit(main, agent).status, 0);

  const hit = push("hit", agent);
  assert.notEqual(hit.status, 0);
  assert.match(hit.stderr, /greatstone-rebrand: 1 file\(s\) still need rebranding/);
  assert.match(hit.stderr, /^ {2}env\.ts$/m);
  assert.match(hit.stderr, /pre-push: old product names found.*\n.*node scripts\/greatstone-rebrand\.mjs/);
  assert.notEqual(git(main, ["--git-dir", remote, "rev-parse", "--verify", "-q", "refs/heads/hit"]).status, 0);

  const skipped = push("hit", agent, ["--no-verify"]);
  assert.equal(skipped.status, 0, skipped.stderr);
  const person = push("person", {});
  assert.equal(person.status, 0, `people at a terminal are not checked: ${person.stderr}`);
});

test("hygiene check runs only when greatstone.hygieneCheck is set", () => {
  const { main } = makeRepo();
  const scripts = new URL("../", import.meta.url).pathname;
  fs.mkdirSync(path.join(main, "scripts", "repo-hygiene"), { recursive: true });
  for (const file of ["check-repo-hygiene.mjs", "repo-hygiene/blocklist.sha256", "repo-hygiene/allow.json"]) {
    fs.copyFileSync(path.join(scripts, file), path.join(main, "scripts", file));
  }
  // Built at run time so this file holds no token itself.
  fs.writeFileSync(path.join(main, "config.ts"), `const t = "${"gh" + "p_" + "Zq8rT2vLm4Xk9Wn3Bc7Hy5Jd1Fs6Gp0Qa2Re"}";\n`);
  assert.equal(git(main, ["add", "."]).status, 0);

  assert.equal(git(main, ["config", "greatstone.hygieneCheck", "true"]).status, 0);
  const refused = git(main, ["commit", "-q", "-m", "work"], cleanEnv());
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /config\.ts:1: a possible secret \(github-token\)/);

  assert.equal(git(main, ["config", "--unset", "greatstone.hygieneCheck"]).status, 0);
  const allowed = git(main, ["commit", "-q", "-m", "work"], cleanEnv());
  assert.equal(allowed.status, 0, allowed.stderr);
});

test("installer also installs the reference-transaction guard and leaves a foreign one alone", () => {
  const { main } = makeRepo();
  const hook = path.join(main, ".git", "hooks", "reference-transaction");
  const source = new URL("../git-hooks/reference-transaction", import.meta.url).pathname;
  assert.equal(fs.readFileSync(hook, "utf8"), fs.readFileSync(source, "utf8"));
  assert.ok(fs.statSync(hook).mode & 0o100);

  fs.writeFileSync(hook, "#!/bin/sh\nexit 0\n");
  const foreign = spawnSync("bash", [installer, main], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(foreign.status, 0);
  assert.match(foreign.stderr, /reference-transaction exists and is not the Greatstone guard/);
  assert.equal(fs.readFileSync(hook, "utf8"), "#!/bin/sh\nexit 0\n");
});

test("reference-transaction guard refuses live-* and rc-* tag deletes unless GSAM_ALLOW_TAG_DELETE=1 (GRE-9404)", () => {
  const { main, other } = makeRepo();
  const allow = { GSAM_ALLOW_TAG_DELETE: "1" };
  const tagExists = (name) => git(main, ["rev-parse", "--verify", "-q", `refs/tags/${name}`]).status === 0;
  for (const name of ["live-x", "rc-x", "rc-y", "other-tag"]) assert.equal(git(main, ["tag", name]).status, 0, `create ${name}`);
  assert.equal(git(main, ["tag", "-a", "live-annotated", "-m", "notes"]).status, 0);

  // Refused from any worktree, for loose tags and after `git gc` packs them.
  const live = git(other, ["tag", "-d", "live-x"]);
  assert.notEqual(live.status, 0);
  assert.match(live.stderr, /refusing to delete live-x: live-\* and rc-\* tags are shared by every worktree/);
  assert.notEqual(git(main, ["update-ref", "-d", "refs/tags/rc-y"]).status, 0);
  const gc = git(main, ["gc", "-q"]);
  assert.equal(gc.status, 0, gc.stderr);
  assert.ok(!fs.existsSync(path.join(main, ".git", "refs", "tags", "live-x")), "gc packed the loose tags");
  assert.notEqual(git(main, ["tag", "-d", "live-x"]).status, 0);
  assert.notEqual(git(main, ["tag", "-d", "live-annotated"]).status, 0);
  assert.notEqual(git(main, ["update-ref", "-d", "refs/tags/rc-x"]).status, 0);
  // A push-style delete: receive-pack in this repo runs the same guard.
  const pushDelete = git(main, ["push", "--no-verify", "-q", main, ":refs/tags/rc-x"]);
  assert.notEqual(pushDelete.status, 0);
  assert.ok(tagExists("live-x") && tagExists("live-annotated") && tagExists("rc-x"));

  assert.equal(git(main, ["tag", "-d", "other-tag"]).status, 0);
  assert.equal(git(main, ["tag", "-d", "live-x"], cleanEnv(allow)).status, 0);
  assert.equal(git(main, ["update-ref", "-d", "refs/tags/rc-x"], cleanEnv(allow)).status, 0);
  assert.equal(git(main, ["push", "--no-verify", "-q", main, ":refs/tags/rc-y"], cleanEnv(allow)).status, 0);
  assert.ok(!tagExists("live-x") && !tagExists("rc-x") && !tagExists("rc-y") && !tagExists("other-tag"));

  // Creating, moving and fetching tags still work.
  assert.equal(git(main, ["tag", "rc-new"]).status, 0);
  assert.equal(git(main, ["commit", "-q", "--allow-empty", "-m", "next"]).status, 0);
  assert.equal(git(main, ["tag", "-f", "rc-new"]).status, 0);
  const remote = path.join(path.dirname(main), "upstream");
  assert.equal(git(main, ["clone", "-q", main, remote]).status, 0);
  assert.equal(git(remote, ["tag", "live-fetched"]).status, 0);
  const fetched = git(main, ["fetch", "-q", remote, "refs/tags/*:refs/tags/*"]);
  assert.equal(fetched.status, 0, fetched.stderr);
  assert.ok(tagExists("live-fetched"));
});

const hookNames = ["pre-commit", "pre-push", "reference-transaction"];
const hooksSourceDir = path.dirname(installer);

/**
 * A checkout that tracks scripts/git-hooks like the real repo, with
 * origin/main pointing at that commit: what a fresh agent worktree looks like.
 */
function makeCheckout() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gsam-hooks-checkout-")));
  cleanupDirs.push(root);
  const target = path.join(root, "scripts", "git-hooks");
  fs.mkdirSync(target, { recursive: true });
  for (const name of [...hookNames, "install.sh", "postinstall.mjs"]) {
    fs.copyFileSync(path.join(hooksSourceDir, name), path.join(target, name));
  }
  assert.equal(git(root, ["init", "-q", "-b", "run-branch"]).status, 0);
  assert.equal(git(root, ["add", "scripts"]).status, 0);
  assert.equal(git(root, ["commit", "-q", "-m", "init"]).status, 0);
  assert.equal(git(root, ["update-ref", "refs/remotes/origin/main", "HEAD"]).status, 0);
  return { root, hooksDir: path.join(root, ".git", "hooks"), tracked: target };
}

function runInstaller(cwd, args, env = {}) {
  return spawnSync("bash", [path.join(cwd, "scripts", "git-hooks", "install.sh"), ...args], {
    env: cleanEnv(env),
    encoding: "utf8",
  });
}

function runPostinstall(cwd, env) {
  return spawnSync(process.execPath, [path.join(cwd, "scripts", "git-hooks", "postinstall.mjs")], {
    cwd,
    env: cleanEnv(env),
    encoding: "utf8",
  });
}

// Only the guard's own lines: an agent run's git launcher may add notices.
function hookLines(result) {
  return `${result.stdout}${result.stderr}`.split("\n").filter((line) => line.startsWith("git-hooks:"));
}

function assertHooksMatchTracked({ hooksDir, tracked }) {
  for (const name of hookNames) {
    const cmp = spawnSync("cmp", [path.join(tracked, name), path.join(hooksDir, name)], { encoding: "utf8" });
    assert.equal(cmp.status, 0, `${name}: ${cmp.stdout}${cmp.stderr}`);
  }
}

test("drift check is silent when every guard matches and warns when one is stale or missing (GRE-9473)", () => {
  const checkout = makeCheckout();
  assert.equal(runInstaller(checkout.root, [checkout.root]).status, 0);

  const clean = runInstaller(checkout.root, ["--check", checkout.root]);
  assert.equal(clean.status, 0);
  assert.deepEqual(hookLines(clean), []);

  const prePush = path.join(checkout.hooksDir, "pre-push");
  const stale = "#!/bin/sh\n# Local guard for the Greatstone repo (old copy).\nexit 0\n";
  fs.writeFileSync(prePush, stale);
  fs.rmSync(path.join(checkout.hooksDir, "reference-transaction"));
  const drift = runInstaller(checkout.root, ["--check", checkout.root]);
  assert.equal(drift.status, 0, "the check only warns");
  assert.match(drift.stderr, /warning: .*pre-push differs from origin\/main \(stale guard\)/);
  assert.match(drift.stderr, /warning: reference-transaction guard is not installed/);
  assert.doesNotMatch(drift.stderr, /pre-commit/);
  assert.equal(fs.readFileSync(prePush, "utf8"), stale, "the check changes nothing");

  // A hook that is not ours is the installer's business, not drift.
  fs.writeFileSync(prePush, "#!/bin/sh\nexit 0\n");
  assert.equal(runInstaller(checkout.root, [checkout.root]).status, 0);
  const foreign = runInstaller(checkout.root, ["--check", checkout.root]);
  assert.deepEqual(hookLines(foreign), []);
});

test("installer takes the guards from origin/main, so an older or unmerged branch cannot roll them back (GRE-9473)", () => {
  const checkout = makeCheckout();
  // The branch carries a different pre-push than origin/main.
  const branchCopy = path.join(checkout.tracked, "pre-push");
  fs.appendFileSync(branchCopy, "# branch-only edit\n");
  assert.equal(git(checkout.root, ["commit", "-q", "-am", "branch edit"]).status, 0);

  const install = runInstaller(checkout.root, [checkout.root]);
  assert.equal(install.status, 0, install.stderr);
  const mainCopy = git(checkout.root, ["show", "origin/main:scripts/git-hooks/pre-push"]).stdout;
  assert.equal(fs.readFileSync(path.join(checkout.hooksDir, "pre-push"), "utf8"), mainCopy);

  // An empty GSAM_GIT_HOOKS_REF uses the files next to the script.
  const local = runInstaller(checkout.root, [checkout.root], { GSAM_GIT_HOOKS_REF: "" });
  assert.equal(local.status, 0, local.stderr);
  assert.equal(fs.readFileSync(path.join(checkout.hooksDir, "pre-push"), "utf8"), fs.readFileSync(branchCopy, "utf8"));
});

test("postinstall refreshes stale shared guards for the run's own worktree only (GRE-9473)", () => {
  const checkout = makeCheckout();
  fs.mkdirSync(checkout.hooksDir, { recursive: true });
  const prePush = path.join(checkout.hooksDir, "pre-push");
  fs.writeFileSync(prePush, "#!/bin/sh\n# Local guard for the Greatstone repo (old copy).\nexit 0\n");

  // Not an agent provision (CI, Docker, a person at a terminal): nothing happens.
  const untouched = runPostinstall(checkout.root, {});
  assert.equal(untouched.status, 0, untouched.stderr);
  assert.deepEqual(hookLines(untouched), []);
  assert.ok(!fs.existsSync(path.join(checkout.hooksDir, "reference-transaction")));

  // Another worktree's provision: still nothing.
  const elsewhere = runPostinstall(checkout.root, { GSAM_WORKSPACE_WORKTREE_PATH: os.tmpdir() });
  assert.deepEqual(hookLines(elsewhere), []);

  const provision = runPostinstall(checkout.root, { GSAM_WORKSPACE_WORKTREE_PATH: checkout.root });
  assert.equal(provision.status, 0, provision.stderr);
  assert.match(provision.stderr, /installed pre-push guard/);
  assert.match(provision.stderr, /installed reference-transaction guard/);
  assert.doesNotMatch(provision.stderr, /warning/);
  assertHooksMatchTracked(checkout);
});

test("postinstall never fails the install: it prints why the refresh failed and warns about the missing guards (GRE-9473)", () => {
  const checkout = makeCheckout();
  fs.rmSync(checkout.hooksDir, { recursive: true, force: true });
  fs.writeFileSync(checkout.hooksDir, "not a directory\n");

  const provision = runPostinstall(checkout.root, { GSAM_WORKSPACE_WORKTREE_PATH: checkout.root });
  assert.equal(provision.status, 0);
  // The mkdir message differs by platform (macOS names the path, the CI runner does not).
  assert.match(provision.stderr, /mkdir: /);
  assert.match(provision.stderr, /git-hooks: guard install failed \(exit 1\); continuing\./);
  assert.match(provision.stderr, /warning: pre-push guard is not installed/);
});
