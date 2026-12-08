#!/usr/bin/env node
// GRE-7809 (register row 425): fail when a test file is reached by no CI job.
//
// Row 424 was found by hand: 121 tests in scripts/client-instance/*.test.ts sat
// in no vitest lane and no workflow step, so nothing ran them for days. This
// check lists every tracked *.test.ts, *.test.tsx and *.test.mjs file and asks
// whether Fork CI runs it. A file is reached when
//   - the vitest lanes run it: scripts/run-vitest-stable.mjs --dry-run names
//     the server suites and the workspace projects the lanes run, and each
//     project's own vitest.config.ts `include` (vitest's default when it has
//     none) picks the file. A project in vitest.config.ts that the runner does
//     not name is not reached: no Fork CI lane runs it.
//   - or a `run:` command in .github/workflows/fork-ci.yml names it (path or
//     glob from the repository root), directly or through a root package.json
//     script that command runs (`npm run x`, `pnpm x`, `pnpm run x`).
//   - or a `run:` command runs a whole folder's vitest config with
//     `pnpm --dir <dir> exec vitest run [--exclude <glob>]...` (GRE-7856, the
//     paperclip-runner job): that config's `include` picks it and no --exclude drops it.
// Files that stay outside CI on purpose are listed in scripts/test-reach-allow.txt
// with a one-line reason. The list can only shrink: an entry whose file is now
// reached or gone fails, and with --base <ref> an entry the base did not have
// fails too.
//
//   node scripts/check-test-reach.mjs [--base <git ref>] [--list]
//
// --list prints every unreached file (allowed or not) and exits 0.

import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ALLOW_FILE = "scripts/test-reach-allow.txt";
export const WORKFLOW_FILE = ".github/workflows/fork-ci.yml";
const TEST_FILE = /\.test\.(ts|tsx|mjs)$/;
// vitest's default include picks every *.test.{ts,tsx,mjs}; its default exclude
// and run-vitest-stable.mjs's --exclude drop node_modules and dist.
const DEFAULT_INCLUDE = ["**/*"];
const ALWAYS_EXCLUDE = ["**/node_modules/**", "**/dist/**"];

export function isTestFile(file) {
  return TEST_FILE.test(file);
}

// Minimal glob: `**` (any directories), `*` and `?` (within one segment), `{a,b}`.
export function globToRegExp(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i += 1;
      if (glob[i + 1] === "/") {
        i += 1;
        out += "(?:.*/)?";
      } else {
        out += ".*";
      }
    } else if (c === "*") {
      out += "[^/]*";
    } else if (c === "?") {
      out += "[^/]";
    } else if (c === "{") {
      const end = glob.indexOf("}", i);
      if (end === -1) {
        out += "\\{";
        continue;
      }
      const options = glob.slice(i + 1, end).split(",").map((option) => globToRegExp(option).source.slice(1, -1));
      out += `(?:${options.join("|")})`;
      i = end;
    } else {
      out += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

export function matchesAny(file, globs) {
  return globs.some((glob) => globToRegExp(glob).test(file));
}

// The string literals of a `name: [ ... ]` array in a vitest config, or null
// when the config has no such key. `path.join(dirname, "src/x")` keeps "src/x".
// An array with no strings (ui's `css: { include: [/regex/] }`) is skipped.
export function readConfigArray(source, key) {
  for (const match of source.matchAll(new RegExp(`\\b${key}\\s*:\\s*\\[([\\s\\S]*?)\\]`, "g"))) {
    const values = [...match[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
    if (values.length > 0) return values;
  }
  return null;
}

export function readProjectDirs(rootConfigSource) {
  const dirs = readConfigArray(rootConfigSource, "projects");
  if (!dirs || dirs.length === 0) throw new Error("vitest.config.ts: no test.projects array found");
  return dirs;
}

// Which files one vitest project picks, as repository paths.
export function projectFiles(project, files) {
  const prefix = `${project.dir}/`;
  const include = project.include ?? DEFAULT_INCLUDE;
  const exclude = [...ALWAYS_EXCLUDE, ...(project.exclude ?? [])];
  return files.filter((file) => {
    if (!file.startsWith(prefix)) return false;
    const local = file.slice(prefix.length);
    return matchesAny(local, include) && !matchesAny(local, exclude);
  });
}

// The `run:` blocks of a workflow, as text (block scalars included).
export function readRunCommands(workflowSource) {
  const commands = [];
  const lines = workflowSource.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const indent = match[1].length;
    const rest = match[2].trim();
    if (rest && !/^[|>][-+]?$/.test(rest)) {
      commands.push(rest);
      continue;
    }
    const block = [];
    while (i + 1 < lines.length && (lines[i + 1].trim() === "" || lines[i + 1].search(/\S/) > indent)) {
      i += 1;
      block.push(lines[i].trim());
    }
    commands.push(block.join("\n"));
  }
  return commands;
}

// Expand `npm run [--silent] x`, `pnpm run x` and `pnpm x` with the root
// package.json scripts, recursively, so a script's test files count.
export function expandScripts(command, scripts, seen = new Set()) {
  let text = command;
  const pattern = /\b(?:npm\s+run(?:\s+--silent)?|pnpm(?:\s+run)?)\s+([\w:.-]+)/g;
  for (const match of command.matchAll(pattern)) {
    const name = match[1];
    if (!Object.hasOwn(scripts, name) || seen.has(name)) continue;
    seen.add(name);
    text += `\n${expandScripts(scripts[name], scripts, seen)}`;
  }
  return text;
}

// Path or glob words in commands that name test files, from the repository root.
export function testPatternsIn(commands) {
  const patterns = new Set();
  for (const command of commands) {
    for (const word of command.split(/[\s;&|()"']+/)) {
      if (/\.test\.(ts|tsx|mjs|js)$/.test(word)) patterns.add(word.replace(/^\.\//, ""));
    }
  }
  return [...patterns];
}

// Whole-project vitest runs in workflow steps: `pnpm --dir <dir> exec vitest run`
// runs that folder's vitest.config.ts, minus each `--exclude <glob>` (relative
// to <dir>) on the same line. `vitest run --config <dir>/vitest.config.ts`
// (a package.json script such as test:e2e:runner:unit, GRE-7874) runs <dir>'s
// config the same way. Other options take the --name=value form; a run with a
// file filter (any other bare word) is not counted.
export function vitestRunsIn(commands) {
  const runs = [];
  for (const command of commands) {
    for (const line of command.split("\n")) {
      const match = /(?:\bpnpm\s+--dir\s+(\S+)\s+exec\s+)?\bvitest\s+run\b(.*)$/.exec(line);
      if (!match) continue;
      const words = match[2].trim().split(/\s+/).filter(Boolean);
      const exclude = [];
      let config = null;
      let filtered = false;
      for (let i = 0; i < words.length; i += 1) {
        if (words[i] === "--exclude") {
          exclude.push(words[i + 1]);
          i += 1;
        } else if (words[i] === "--config") {
          config = words[i + 1];
          i += 1;
        } else if (!words[i].startsWith("-")) {
          filtered = true;
        }
      }
      const configDir = config && /^(.+)\/vitest\.config\.(?:m?ts|js)$/.exec(config.replace(/^\.\//, ""))?.[1];
      const dir = match[1] ?? configDir;
      if (!dir || filtered || (match[1] && config)) continue;
      runs.push({ dir: dir.replace(/^\.\//, "").replace(/\/$/, ""), exclude });
    }
  }
  return runs;
}

export function parseAllow(source) {
  const entries = new Map();
  const errors = [];
  source.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const match = /^(\S+)\s+#\s*(\S.*)$/.exec(line);
    if (!match) {
      errors.push(`${ALLOW_FILE}:${index + 1}: expected "<path>  # <reason>", got "${line}"`);
      return;
    }
    entries.set(match[1], match[2]);
  });
  return { entries, errors };
}

// The decision, with every input passed in so tests need no repository.
//   files: tracked repository paths; vitestReached: Set of paths the vitest
//   lanes run; workflowPatterns: globs named by workflow steps; allow: Map;
//   baseAllow: Map or null (the allow file at --base).
export function checkReach({ files, vitestReached, workflowPatterns, allow, baseAllow = null }) {
  const testFiles = files.filter(isTestFile);
  const fileSet = new Set(files);
  const unreached = testFiles.filter((file) => !vitestReached.has(file) && !matchesAny(file, workflowPatterns));
  const unreachedSet = new Set(unreached);
  const problems = [];
  for (const file of unreached) {
    if (allow.has(file)) continue;
    problems.push(
      `${file} is a test file that no Fork CI job runs. Add it to a vitest project that ` +
        `Fork CI runs (vitest.config.ts projects, that project's vitest.config.ts include, and ` +
        `scripts/run-vitest-stable.mjs), or to a test step in ${WORKFLOW_FILE}. If it must stay ` +
        `out of CI, add "${file}  # <reason>" to ${ALLOW_FILE}.`,
    );
  }
  for (const file of allow.keys()) {
    if (!fileSet.has(file)) {
      problems.push(`${ALLOW_FILE}: ${file} no longer exists. Remove its line.`);
    } else if (!isTestFile(file)) {
      problems.push(`${ALLOW_FILE}: ${file} is not a test file. Remove its line.`);
    } else if (!unreachedSet.has(file)) {
      problems.push(`${ALLOW_FILE}: ${file} is now run by CI. Remove its line (the list only shrinks).`);
    }
  }
  if (baseAllow) {
    for (const file of allow.keys()) {
      if (!baseAllow.has(file)) {
        problems.push(
          `${ALLOW_FILE}: ${file} is a new entry. The allow list can only shrink: run the test in CI instead.`,
        );
      }
    }
  }
  return { testFiles, unreached, problems };
}

function runnerDryRun(repoRoot, args) {
  // Through a file, not a pipe: the runner exits right after a large write.
  const dir = mkdtempSync(path.join(os.tmpdir(), "test-reach-"));
  const out = path.join(dir, "out.json");
  const fd = openSync(out, "w");
  try {
    const result = spawnSync(process.execPath, ["scripts/run-vitest-stable.mjs", "--dry-run", ...args], {
      cwd: repoRoot,
      stdio: ["ignore", fd, "inherit"],
    });
    if (result.status !== 0) throw new Error(`run-vitest-stable.mjs --dry-run ${args.join(" ")} failed`);
  } finally {
    closeSync(fd);
  }
  const json = JSON.parse(readFileSync(out, "utf8"));
  rmSync(dir, { recursive: true, force: true });
  return json;
}

function readProjectConfig(repoRoot, dir) {
  const configPath = ["vitest.config.ts", "vitest.config.mts", "vitest.config.js"]
    .map((file) => path.join(repoRoot, dir, file))
    .find((file) => existsSync(file));
  const source = configPath ? readFileSync(configPath, "utf8") : "";
  return { dir, include: readConfigArray(source, "include"), exclude: readConfigArray(source, "exclude") };
}

// Files the workflow's whole-project vitest steps run (vitestRunsIn).
export function collectWorkflowVitestReached(repoRoot, files, runs) {
  const reached = new Set();
  for (const run of runs) {
    const project = readProjectConfig(repoRoot, run.dir);
    project.exclude = [...(project.exclude ?? []), ...run.exclude];
    for (const file of projectFiles(project, files)) reached.add(file);
  }
  return reached;
}

export function collectVitestReached(repoRoot, files) {
  const reached = new Set();
  const general = runnerDryRun(repoRoot, ["--mode", "general", "--group", "general-server", "--shard-index", "0", "--shard-count", "1"]);
  const serialized = runnerDryRun(repoRoot, ["--mode", "serialized"]);
  for (const file of [...general.selectedGeneralServerSuites, ...serialized.selectedSerializedSuites]) reached.add(file);

  const runProjects = new Set();
  for (const group of ["general-workspaces-a", "general-workspaces-b"]) {
    for (const name of runnerDryRun(repoRoot, ["--mode", "general", "--group", group]).workspaceProjects) runProjects.add(name);
  }
  const dirs = readProjectDirs(readFileSync(path.join(repoRoot, "vitest.config.ts"), "utf8"));
  for (const dir of dirs) {
    if (dir === "server") continue; // the runner names server suites file by file, above
    const name = JSON.parse(readFileSync(path.join(repoRoot, dir, "package.json"), "utf8")).name;
    if (!runProjects.has(name)) continue;
    for (const file of projectFiles(readProjectConfig(repoRoot, dir), files)) reached.add(file);
  }
  return reached;
}

function gitFiles(repoRoot) {
  return execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0")
    .filter(Boolean);
}

function main(argv) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const baseIndex = argv.indexOf("--base");
  const base = baseIndex === -1 ? null : argv[baseIndex + 1];
  const list = argv.includes("--list");

  const files = gitFiles(repoRoot);
  const scripts = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")).scripts ?? {};
  const commands = readRunCommands(readFileSync(path.join(repoRoot, WORKFLOW_FILE), "utf8")).map((command) =>
    expandScripts(command, scripts),
  );
  const { entries: allow, errors } = parseAllow(readFileSync(path.join(repoRoot, ALLOW_FILE), "utf8"));
  let baseAllow = null;
  if (base) {
    try {
      const source = execFileSync("git", ["show", `${base}:${ALLOW_FILE}`], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      baseAllow = parseAllow(source).entries;
    } catch {
      baseAllow = null; // the base has no allow file yet: nothing to compare
    }
  }

  const vitestReached = collectVitestReached(repoRoot, files);
  for (const file of collectWorkflowVitestReached(repoRoot, files, vitestRunsIn(commands))) vitestReached.add(file);
  const result = checkReach({
    files,
    vitestReached,
    workflowPatterns: testPatternsIn(commands),
    allow,
    baseAllow,
  });

  if (list) {
    for (const file of result.unreached) console.log(file);
    return 0;
  }
  const problems = [...errors, ...result.problems];
  console.log(
    `[test-reach] ${result.testFiles.length} test files, ${result.testFiles.length - result.unreached.length} run by Fork CI, ` +
      `${result.unreached.length} not (${allow.size} in ${ALLOW_FILE}).`,
  );
  if (problems.length === 0) return 0;
  for (const problem of problems) console.error(`::error title=Test reached by no CI job::${problem}`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
