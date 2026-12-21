#!/usr/bin/env node
// Flaky test report (GRE-7928, register row 460): which tests failed Fork CI on
// main and then passed on a later run with no change to their test file.
//
//   node scripts/greatstone-flaky-tests.mjs [--days 7] [--json] [--repo owner/name] [--branch main] [--no-ios]
//
// It reads the last N days of Fork CI runs on the branch with `gh`, takes the
// failed test names from each failed run (and each failed earlier attempt of a
// rerun), then, for each failed test, finds the first later run where that
// test passed:
//   - the whole run passed, or
//   - the CI job that ran the test the first time passed (the run failed on
//     something else).
// When `git diff` between the failing and the passing commit does not touch
// the test file, the test is listed: it flipped with no change to it. When the
// test file changed, the failure counts as fixed and is not listed.
//
// The iOS workflow (ios.yml) is read the same way and reported after Fork CI,
// in the same format, from its Swift Testing "✘ Test name() ..." lines
// (GRE-9419, register row 838). Its runs are compared only with each other.
// --no-ios leaves it out.
//
// Each `gh` read is tried twice. A run whose log still cannot be read gets a
// warning on stderr and is listed under "Could not read" (`unread` in --json);
// the rest of the report is still printed and the exit code is 0 (GRE-7934).
//
// Read-only: it calls `gh run list`, `gh run view`, `gh api` (GET) and
// `git diff` / `git ls-files`. It posts, pushes and changes nothing. Keystone
// may run it before a release (doc/GREATSTONE-WAY-OF-WORKING.md).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const REPO = process.env.GS_FLAKY_REPO || "Johnprempeh2/gs-agentic-manager";
export const WORKFLOW_FILE = "fork-ci.yml";
export const IOS_WORKFLOW_FILE = "ios.yml";
const MAX_BUFFER = 1024 * 1024 * 1024;

// `gh run view --log-failed` lines are "<job>\t<step>\t<timestamp> <text>".
// GitHub keeps vitest's colours, sometimes as raw escapes and sometimes as "^[[".
const ANSI = /\x1b\[[0-9;]*m|\^\[\[[0-9;]*m/g;
const TIMESTAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
// vitest:      " FAIL   @greatstone/server  src/__tests__/a.test.ts > suite > test"
//              " FAIL  src/live/b.test.ts > test"          (no package name)
//              " FAIL  src/c.test.ts [ src/c.test.ts ]"    (the whole file failed)
const VITEST_FAIL = /^\s*FAIL\s+(?:(@?[\w.-]+(?:\/[\w.-]+)?)\s+)?(\S+\.(?:test|spec)\.[cm]?[jt]sx?)(?:\s+\[[^\]]*\])?(?:\s+>\s+(.+?))?\s*$/;
// Playwright:  "  1) [chromium] › tests/e2e/a.spec.ts:12:3 › suite › test"
const PLAYWRIGHT_FAIL = /^\s*\d+\)\s+\[[^\]]+\]\s+›\s+(\S+\.(?:test|spec)\.[cm]?[jt]sx?):\d+:\d+\s+›\s+(.+?)\s*$/;
// Swift Testing (iOS workflow, GRE-9419):
//              "✘ Test oneListCallNamesManyChats() recorded an issue at ChatNamesTests.swift:97:9: ..."
//              "✘ Test launchSettles() failed after 34.689 seconds with 1 issue."
// Only the "recorded an issue" line names the file, and only by its base name.
// "✘ Test run with 743 tests in 107 suites failed" is the whole run, not a test.
const SWIFT_FAIL = /^[\u200b\s]*[✘\u{100884}]\s+Test\s+(.+?)(?:\s+with\s+\d+\s+test\s+cases?)?\s+(?:recorded an issue(?:\s+at\s+([^\s:]+\.swift):\d+(?::\d+)?)?|failed\b)/u;
const SWIFT_RUN_TOTAL = /^run with \d+ tests?\b/;

/**
 * Failed tests named in one `gh run view --log-failed` text: [{ job, pkg, file, name }].
 * A Swift test also has `swift: true`; its `file` is the base name from the
 * "recorded an issue at" line, or null when the log does not say.
 */
export function parseFailedTests(logText) {
  const seen = new Map();
  for (const raw of String(logText).split("\n")) {
    const parts = raw.split("\t");
    const job = parts.length >= 3 ? parts[0] : "";
    const text = (parts.length >= 3 ? parts.slice(2).join("\t") : raw).replace(ANSI, "").replace(/^﻿/, "").replace(TIMESTAMP, "");
    let found = null;
    const vitest = VITEST_FAIL.exec(text);
    const swift = vitest ? null : SWIFT_FAIL.exec(text);
    if (vitest) {
      const pkg = vitest[1] && !/\.(?:test|spec)\./.test(vitest[1]) ? vitest[1] : null;
      found = { job, pkg, file: vitest[2], name: vitest[3] ?? "(whole file)" };
    } else if (swift) {
      if (SWIFT_RUN_TOTAL.test(swift[1])) continue;
      found = { job, pkg: null, file: swift[2] ?? null, name: swift[1], swift: true };
    } else {
      const pw = PLAYWRIGHT_FAIL.exec(text);
      if (pw) found = { job, pkg: null, file: pw[1], name: pw[2].replace(/\s+›\s+/g, " > ") };
    }
    if (!found) continue;
    const key = testKey(found);
    const had = seen.get(key);
    if (!had) seen.set(key, found);
    else if (found.swift && !had.file && found.file) had.file = found.file;
  }
  return [...seen.values()];
}

export function testKey(t) {
  // A Swift test is known by its job and name: the file is not always in the log.
  if (t.swift) return `swift|${t.job}|${t.name}`;
  return `${t.pkg ?? ""}|${t.file}|${t.name}`;
}

/**
 * A repo path for a test file as vitest printed it (relative to its package).
 *   packageDirs  { "@greatstone/server": "server", ... }
 *   trackedFiles every `git ls-files` path, for tests printed with no package
 *   swiftFilesDeclaring (name) => tracked .swift paths that declare the test,
 *                for a Swift test whose log line gave no file
 */
export function resolveTestPath(test, { packageDirs = {}, trackedFiles = [], swiftFilesDeclaring = () => [] } = {}) {
  if (test.swift) {
    const matches = test.file
      ? trackedFiles.filter((f) => f === test.file || f.endsWith(`/${test.file}`))
      : swiftFilesDeclaring(test.name);
    if (matches.length === 1) return matches[0];
    return test.file ?? "(no .swift file named in the log)";
  }
  const dir = test.pkg ? packageDirs[test.pkg] : undefined;
  if (dir !== undefined) return dir ? `${dir}/${test.file}` : test.file;
  const matches = trackedFiles.filter((f) => f === test.file || f.endsWith(`/${test.file}`));
  // No match, or several packages hold the same relative path: keep it as
  // printed; the touched-file check then matches on the path's end.
  return matches.length === 1 ? matches[0] : test.file;
}

function touches(changed, path) {
  return changed.some((f) => f === path || f.endsWith(`/${path}`));
}

function passedIn(run, test) {
  if (run.conclusion === "success") return true;
  if (run.conclusion !== "failure") return false;
  if ((run.failures ?? []).some((f) => testKey(f) === testKey(test))) return false;
  return Boolean(test.job) && run.jobs?.[test.job] === "success";
}

/**
 * The report from run data; no gh or git calls.
 *   runs          [{ id, attempt, sha, at, conclusion, failures, jobs, unread }]
 *                 failures: parseFailedTests of a failed run; jobs: { job name: conclusion }
 *                 unread: gh could not read the run's log or jobs (failures unknown)
 *   changedFiles  (fromSha, toSha) => repo paths changed between them
 *   resolvePath   (test) => the test file's repo path
 * Returns { flips, fixed, stillFailing, unnamed, unread }.
 */
export function findFlips({ runs, changedFiles, resolvePath = (t) => t.file }) {
  const ordered = [...runs].sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id || (a.attempt ?? 1) - (b.attempt ?? 1));
  const flips = new Map();
  const fixed = new Map();
  const stillFailing = new Map();
  const unnamed = [];
  const unread = [];
  const add =(map, test, file, fail, pass) => {
    const key = testKey(test);
    const row = map.get(key) ?? { name: test.name, file, failingRuns: [], lastFailure: null, passingRuns: [] };
    if (!row.failingRuns.some((r) => r.id === fail.id && r.attempt === fail.attempt)) {
      row.failingRuns.push({ id: fail.id, attempt: fail.attempt ?? 1, sha: fail.sha, at: fail.at });
    }
    if (!row.lastFailure || fail.at > row.lastFailure) row.lastFailure = fail.at;
    if (pass && !row.passingRuns.some((r) => r.id === pass.id && r.attempt === pass.attempt)) {
      row.passingRuns.push({ id: pass.id, attempt: pass.attempt ?? 1, sha: pass.sha, at: pass.at });
    }
    map.set(key, row);
  };

  ordered.forEach((run, index) => {
    if (run.unread) {
      unread.push({ id: run.id, attempt: run.attempt ?? 1, sha: run.sha, at: run.at });
      return;
    }
    if (run.conclusion !== "failure") return;
    if (!run.failures?.length) {
      unnamed.push({ id: run.id, attempt: run.attempt ?? 1, sha: run.sha, at: run.at });
      return;
    }
    for (const test of run.failures) {
      const file = resolvePath(test);
      const pass = ordered.slice(index + 1).find((later) => passedIn(later, test));
      if (!pass) {
        add(stillFailing, test, file, run, null);
        continue;
      }
      const changed = pass.sha === run.sha ? [] : changedFiles(run.sha, pass.sha);
      add(touches(changed, file) ? fixed : flips, test, file, run, pass);
    }
  });

  const list = (map) => [...map.values()].sort((a, b) => b.lastFailure.localeCompare(a.lastFailure) || a.file.localeCompare(b.file));
  return { flips: list(flips), fixed: list(fixed), stillFailing: list(stillFailing), unnamed, unread };
}

const runLabel = (r) => (r.attempt > 1 ? `${r.id} (attempt ${r.attempt})` : String(r.id));

export function formatReport(report, { days, branch, runCount, failedCount, label = "Fork CI" }) {
  const lines = [];
  lines.push(`${label} on ${branch}, last ${days} days: ${runCount} runs, ${failedCount} failed.`);
  if (!report.flips.length) {
    lines.push("No test failed and then passed with no change to its test file.");
  } else {
    lines.push(`${report.flips.length} test(s) failed and then passed with no change to the test file:`);
    for (const f of report.flips) {
      lines.push("");
      lines.push(`- ${f.name}`);
      lines.push(`  file:          ${f.file}`);
      lines.push(`  failing runs:  ${f.failingRuns.map((r) => `${runLabel(r)} @ ${r.sha.slice(0, 9)}`).join(", ")}`);
      lines.push(`  last failure:  ${f.lastFailure}`);
      lines.push(`  passed in:     ${f.passingRuns.map((r) => `${runLabel(r)} @ ${r.sha.slice(0, 9)}`).join(", ")}`);
    }
  }
  if (report.stillFailing.length) {
    lines.push("");
    lines.push(`Not passed since (not counted): ${report.stillFailing.map((f) => `${f.file} > ${f.name}`).join("; ")}`);
  }
  if (report.fixed.length) {
    lines.push("");
    lines.push(`Fixed by a change to the test file (not counted): ${report.fixed.length}`);
  }
  if (report.unnamed.length) {
    lines.push("");
    lines.push(`Failed runs with no test name in the log (build, typecheck or setup): ${report.unnamed.map(runLabel).join(", ")}`);
  }
  if (report.unread?.length) {
    lines.push("");
    lines.push(`Could not read (gh failed twice; not counted): ${report.unread.map(runLabel).join(", ")}`);
  }
  return lines.join("\n");
}

export function parseArgs(argv) {
  const opts = { days: 7, json: false, repo: REPO, branch: "main", workflow: WORKFLOW_FILE, ios: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return v;
    };
    if (arg === "--json") opts.json = true;
    else if (arg === "--days") opts.days = Number(value());
    else if (arg === "--repo") opts.repo = value();
    else if (arg === "--branch") opts.branch = value();
    else if (arg === "--workflow") opts.workflow = value();
    else if (arg === "--no-ios") opts.ios = false;
    else if (arg === "-h" || arg === "--help") opts.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isFinite(opts.days) || opts.days <= 0) throw new Error("--days must be a positive number");
  return opts;
}

// ---- gh and git (the only side of the script that touches the outside) ----

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"] });
}

const firstLine = (error) => String(error?.message ?? error).split("\n")[0];

/**
 * A `gh` reader that tries each call twice (GRE-7934: GitHub sometimes drops a
 * log stream with "stream error ... CANCEL"; the same call a minute later works).
 *   exec   (args) => stdout; throws on failure
 *   pause  (ms) => void, between the two tries
 */
export function ghWithRetry(exec, { retryDelayMs = 2000, pause = sleepSync } = {}) {
  return (args) => {
    try {
      return exec(args);
    } catch {
      pause(retryDelayMs);
      return exec(args);
    }
  };
}

function sleepSync(ms) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const jobMap = (jobs) => Object.fromEntries((jobs ?? []).map((j) => [j.name, j.conclusion]));

/**
 * The completed Fork CI runs (and earlier attempts of reruns) of the last N days.
 *   gh    (args) => stdout of `gh <args>`; give it ghWithRetry for the real thing
 *   warn  (message) => void
 * A run or attempt whose log or jobs cannot be read is kept with `unread: true`
 * and a warning, so one bad read does not stop the report.
 */
export function loadRuns({ repo, branch, workflow, days, now = new Date() }, { gh, warn = () => {} }) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const listed = JSON.parse(gh([
    "run", "list", "-R", repo, "--workflow", workflow, "--branch", branch, "--created", `>=${since}`,
    "--limit", "1000", "--json", "databaseId,headSha,status,conclusion,createdAt,startedAt,attempt",
  ]));
  const runs = [];
  const readFailures = (entry, what) => {
    try {
      loadFailures(gh, repo, entry);
    } catch (error) {
      warn(`could not read ${what}: ${firstLine(error)}`);
      entry.unread = true;
    }
  };
  for (const r of listed) {
    if (r.status !== "completed") continue;
    const attempt = r.attempt ?? 1;
    // Earlier attempts of a rerun: a failed attempt then a passing one is a flip on one commit.
    for (let k = 1; k < attempt; k += 1) {
      const what = `attempt ${k} of run ${r.databaseId}`;
      let a;
      try {
        a = JSON.parse(gh(["api", `repos/${repo}/actions/runs/${r.databaseId}/attempts/${k}`]));
      } catch (error) {
        warn(`could not read ${what}: ${firstLine(error)}`);
        runs.push({ id: r.databaseId, attempt: k, attemptOf: attempt, sha: r.headSha, at: r.createdAt, conclusion: null, unread: true });
        continue;
      }
      const entry = { id: r.databaseId, attempt: k, attemptOf: attempt, sha: a.head_sha ?? r.headSha, at: a.run_started_at ?? r.createdAt, conclusion: a.conclusion };
      if (entry.conclusion === "failure") readFailures(entry, what);
      runs.push(entry);
    }
    const entry = { id: r.databaseId, attempt, attemptOf: attempt, sha: r.headSha, at: r.startedAt || r.createdAt, conclusion: r.conclusion };
    if (entry.conclusion === "failure") readFailures(entry, attempt > 1 ? `attempt ${attempt} of run ${r.databaseId}` : `run ${r.databaseId}`);
    runs.push(entry);
  }
  return runs;
}

function loadFailures(gh, repo, entry) {
  const attemptArgs = entry.attemptOf > 1 ? ["--attempt", String(entry.attempt)] : [];
  entry.failures = parseFailedTests(gh(["run", "view", String(entry.id), "-R", repo, ...attemptArgs, "--log-failed"]));
  entry.jobs = jobMap(JSON.parse(gh(["run", "view", String(entry.id), "-R", repo, ...attemptArgs, "--json", "jobs"])).jobs);
}

function changedFilesFor(repo, gh) {
  const cache = new Map();
  return (from, to) => {
    const key = `${from}..${to}`;
    if (!cache.has(key)) {
      let files;
      try {
        files = run("git", ["diff", "--name-only", from, to]).split("\n").filter(Boolean);
      } catch {
        // The commits are not in this clone: ask GitHub (read-only compare).
        files = gh(["api", `repos/${repo}/compare/${from}...${to}`, "--jq", ".files[].filename"]).split("\n").filter(Boolean);
      }
      cache.set(key, files);
    }
    return cache.get(key);
  };
}

function workspacePaths() {
  const trackedFiles = run("git", ["ls-files"]).split("\n").filter(Boolean);
  const packageDirs = {};
  for (const path of trackedFiles.filter((f) => f === "package.json" || f.endsWith("/package.json"))) {
    if (path.includes("node_modules/") || path.includes("/fixtures/")) continue;
    try {
      const name = JSON.parse(run("git", ["show", `HEAD:${path}`])).name;
      const dir = path === "package.json" ? "" : path.slice(0, -"/package.json".length);
      if (name && !(name in packageDirs)) packageDirs[name] = dir;
    } catch {
      // not valid JSON or not in HEAD: skip
    }
  }
  return { packageDirs, trackedFiles, swiftFilesDeclaring };
}

/** Tracked .swift files that declare a Swift test: `func name(` or `@Test("display name"`. */
function swiftFilesDeclaring(name) {
  const display = /^"(.*)"$/.exec(name);
  const pattern = display ? `@Test("${display[1]}"` : `func ${name.replace(/\(.*$/, "")}(`;
  try {
    return run("git", ["grep", "-l", "-F", pattern, "--", "*.swift"]).split("\n").filter(Boolean);
  } catch {
    return []; // git grep exits 1 when nothing matches
  }
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write("node scripts/greatstone-flaky-tests.mjs [--days 7] [--json] [--repo owner/name] [--branch main] [--no-ios]\n");
    return;
  }
  const gh = ghWithRetry((args) => run("gh", args), { retryDelayMs: Number(process.env.GS_FLAKY_RETRY_MS ?? 2000) });
  let runs;
  try {
    runs = loadRuns(opts, {
      gh,
      warn: (message) => process.stderr.write(`warning: ${message}\n`),
    });
  } catch (error) {
    // Only the run list itself gets here: with no list there is no report.
    process.stderr.write(`could not list Fork CI runs (gh failed twice): ${firstLine(error)}\n`);
    process.exit(1);
  }
  const paths = workspacePaths();
  const changedFiles = changedFilesFor(opts.repo, gh);
  const reportFor = (list) => ({
    meta: { days: opts.days, branch: opts.branch, runCount: list.length, failedCount: list.filter((r) => r.conclusion === "failure").length },
    report: findFlips({ runs: list, changedFiles, resolvePath: (t) => resolveTestPath(t, paths) }),
  });
  const forkCi = reportFor(runs);
  // iOS runs are only compared with iOS runs: a passing Fork CI run says
  // nothing about a Swift test. A failed iOS list is a warning, not an exit.
  let ios = null;
  if (opts.ios) {
    try {
      ios = reportFor(loadRuns({ ...opts, workflow: IOS_WORKFLOW_FILE }, {
        gh,
        warn: (message) => process.stderr.write(`warning: ${message}\n`),
      }));
    } catch (error) {
      process.stderr.write(`warning: could not list iOS runs (gh failed twice): ${firstLine(error)}\n`);
    }
  }
  if (opts.json) {
    const out = { ...forkCi.meta, repo: opts.repo, workflow: opts.workflow, ...forkCi.report };
    if (ios) out.ios = { ...ios.meta, workflow: IOS_WORKFLOW_FILE, ...ios.report };
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatReport(forkCi.report, forkCi.meta)}\n`);
    if (ios) process.stdout.write(`\n${formatReport(ios.report, { ...ios.meta, label: "iOS" })}\n`);
    else if (opts.ios) process.stdout.write("\niOS: could not list runs (see warning).\n");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
