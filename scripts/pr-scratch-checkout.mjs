#!/usr/bin/env node
// Makes a throwaway checkout of a pull request, branch, tag or commit for a
// big-change or ready check (GRE-8852), so Flint and Keystone stop building one
// by hand on every check. It fetches the ref from origin, adds a detached
// checkout at <dest> and runs `pnpm install --frozen-lockfile` there, then
// builds @greatstone/shared and @greatstone/plugin-sdk, whose dist/ is not in
// git, so vitest can resolve them (GRE-10562).
//
//   pnpm pr:scratch-checkout <ref> <dest> [--no-install]
//
// <ref> is a pull request number (`1530` or `#1530`), a branch, a tag or a
// commit. <dest> must sit inside the run's scratch folder ($GSAM_RUN_SCRATCH_DIR,
// else $GSAM_SCRATCH_DIR), which is deleted when the run ends. Before running
// any git command it refuses a <dest> outside that folder, under
// .gsam/worktrees/ or under ~/GSAM (live), and a <dest> that already holds
// files. It writes <dest>/.gsam/.env when missing, so `pnpm dev:once --data-dir
// ./tmp/sandbox` starts there (GRE-9401). It prints the path, the commit and the
// command that removes it.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const USAGE = `usage: pnpm pr:scratch-checkout <ref> <dest> [--no-install]

Makes a detached checkout of <ref> at <dest> for a throwaway check, then runs
pnpm install --frozen-lockfile in it and builds @greatstone/shared and
@greatstone/plugin-sdk (their dist/ is not in git; vitest needs it).

  <ref>         pull request number (1530 or #1530), branch, tag or commit
  <dest>        new or empty folder inside $GSAM_RUN_SCRATCH_DIR
                (or $GSAM_SCRATCH_DIR); never under .gsam/worktrees/ or ~/GSAM
  --no-install  skip pnpm install and the package build
  --help        show this text

Writes <dest>/.gsam/.env (an isolated instance kept inside <dest>) when it is
missing, so pnpm dev:once --data-dir ./tmp/sandbox starts there.

Prints the path and the commit. Remove the checkout before the run ends with
  git worktree remove --force <dest>`;

export function parseArgs(argv) {
  const args = { install: true, help: false, positional: [] };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--no-install") args.install = false;
    else if (arg.startsWith("--")) throw new Error(`unknown argument ${arg}\n${USAGE}`);
    else args.positional.push(arg);
  }
  if (args.help) return args;
  if (args.positional.length !== 2) throw new Error(`expected <ref> and <dest>\n${USAGE}`);
  [args.ref, args.dest] = args.positional;
  return args;
}

/** Resolves symlinks in the deepest part of `path` that exists, so a link cannot leave the scratch folder. */
function realpathOfNearest(path) {
  let head = path;
  const tail = [];
  while (!existsSync(head)) {
    const parent = dirname(head);
    if (parent === head) break;
    tail.unshift(head.slice(parent.length).replace(/^[\\/]+/, ""));
    head = parent;
  }
  return resolve(existsSync(head) ? realpathSync(head) : head, ...tail);
}

function isInside(child, parent) {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Returns the absolute <dest>, or throws when it is not a fresh folder inside the scratch folder. */
export function checkDest(dest, { env = process.env, home = homedir() } = {}) {
  const scratchRaw = env.GSAM_RUN_SCRATCH_DIR || env.GSAM_SCRATCH_DIR;
  if (!scratchRaw) {
    throw new Error("refusing: neither GSAM_RUN_SCRATCH_DIR nor GSAM_SCRATCH_DIR is set; run this inside a GSAM run");
  }
  const target = realpathOfNearest(resolve(dest));
  const scratch = realpathOfNearest(resolve(scratchRaw));
  const segments = target.split(sep);
  const worktreesAt = segments.findIndex((s, i) => s === ".gsam" && segments[i + 1] === "worktrees");
  if (worktreesAt !== -1) {
    throw new Error(`refusing: ${target} is under .gsam/worktrees/; task worktrees are made by GSAM only`);
  }
  for (const live of new Set([resolve(home, "GSAM"), realpathOfNearest(resolve(home, "GSAM"))])) {
    if (target === live || isInside(target, live)) {
      throw new Error(`refusing: ${target} is under ${live}, the live app`);
    }
  }
  if (!isInside(target, scratch)) {
    throw new Error(`refusing: ${target} is not inside the scratch folder ${scratch}`);
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new Error(`refusing: ${target} already holds files; pick a new folder`);
  }
  return target;
}

/** `1530` or `#1530` is a pull request number; anything else is a branch, tag or commit. */
export function prNumber(ref) {
  const match = /^#?(\d+)$/.exec(ref);
  return match ? Number(match[1]) : null;
}

/**
 * The instance id a task worktree at `dir` gets from scripts/provision-worktree.sh:
 * the folder name, cleaned, then the first 12 hex of the sha256 of the path.
 */
export function worktreeInstanceId(dir) {
  const resolved = resolve(dir);
  const normalized = basename(resolved)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
  const prefix = (normalized || "worktree").slice(0, 48);
  return `${prefix}-${createHash("sha256").update(resolved).digest("hex").slice(0, 12)}`;
}

/**
 * Writes `<dest>/.gsam/.env` the way provision-worktree.sh does for a task
 * worktree, but with GSAM_HOME inside <dest>, so the instance is never the live
 * one and goes when the checkout is removed. An existing file is kept as it is.
 */
export function writeScratchEnv(dest, { name } = {}) {
  const envPath = join(dest, ".gsam", ".env");
  if (existsSync(envPath)) return { envPath, written: false };
  const home = join(dest, ".gsam", "home");
  const instanceId = worktreeInstanceId(dest);
  const lines = [
    "GSAM_HOME=" + JSON.stringify(home),
    "GSAM_INSTANCE_ID=" + JSON.stringify(instanceId),
    "GSAM_CONFIG=" + JSON.stringify(join(home, "instances", instanceId, "config.json")),
    "GSAM_CONTEXT=" + JSON.stringify(join(home, "context.json")),
    "GSAM_IN_WORKTREE=true",
    "GSAM_DB_BACKUP_ENABLED=false",
    "GSAM_WORKTREE_NAME=" + JSON.stringify(name || basename(dest)),
  ];
  mkdirSync(dirname(envPath), { recursive: true });
  writeFileSync(envPath, `${lines.join("\n")}\n`, { mode: 0o600, flag: "wx" });
  return { envPath, written: true };
}

function defaultRun(cmd, args, { cwd = REPO_ROOT, inherit = false } = {}) {
  const res = spawnSync(cmd, args, { cwd, encoding: "utf8", stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"] });
  if (res.error) throw new Error(`${cmd} ${args.join(" ")}: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} exited ${res.status}${res.stderr ? `: ${res.stderr.trim()}` : ""}`);
  }
  return (res.stdout ?? "").trim();
}

/** Fetches `ref` from origin and returns its commit. A pull request resolves to its head commit. */
export function resolveRef(ref, run = defaultRun) {
  const pr = prNumber(ref);
  if (pr !== null) {
    const head = run("gh", ["pr", "view", String(pr), "--json", "headRefOid", "--jq", ".headRefOid"]);
    if (!/^[0-9a-f]{40}$/.test(head)) throw new Error(`gh gave no head commit for pull request #${pr}: ${JSON.stringify(head)}`);
    run("git", ["fetch", "--quiet", "origin", `refs/pull/${pr}/head`]);
    const fetched = run("git", ["rev-parse", "FETCH_HEAD^{commit}"]);
    if (fetched !== head) {
      throw new Error(`pull request #${pr} head moved while fetching (gh ${head}, fetched ${fetched}); run again`);
    }
    return { commit: head, label: `pull request #${pr}` };
  }
  try {
    run("git", ["fetch", "--quiet", "origin", ref]);
    return { commit: run("git", ["rev-parse", "FETCH_HEAD^{commit}"]), label: ref };
  } catch (fetchErr) {
    // A commit that is already local, or one origin does not advertise by name.
    try {
      return { commit: run("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]), label: ref };
    } catch {
      throw fetchErr;
    }
  }
}

export function main(argv = process.argv.slice(2), { env = process.env, home = homedir(), run = defaultRun, log = console.log } = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    log(USAGE);
    return null;
  }
  const dest = checkDest(args.dest, { env, home });
  const { commit, label } = resolveRef(args.ref, run);
  run("git", ["worktree", "add", "--detach", dest, commit]);
  const { envPath, written } = writeScratchEnv(dest, { name: `scratch ${label}` });
  if (args.install) {
    run("pnpm", ["install", "--frozen-lockfile"], { cwd: dest, inherit: true });
    // The same step CI runs before vitest; it builds shared, then plugin-sdk.
    run("pnpm", ["--filter", "@greatstone/plugin-sdk", "ensure-build-deps"], { cwd: dest, inherit: true });
  }
  log(`scratch checkout of ${label}`);
  log(`  path    ${dest}`);
  log(`  commit  ${commit}`);
  log(`  env     ${envPath}${written ? "" : " (kept, already there)"}`);
  log(`  remove  git worktree remove --force ${dest}`);
  return { dest, commit, envPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(`pr-scratch-checkout: ${err.message}`);
    process.exit(1);
  }
}
