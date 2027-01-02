// Tests for scripts/greatstone-github-gate.mjs, the release gate on GitHub.
// A fake GitHub API answers from a table, so nothing reaches GitHub.
//
//   node --test scripts/greatstone-github-gate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FULL_MATRIX, MAX_UNREACHABLE, WORKFLOW_PATH, check, checkOnce, failedTestsFromLog, judgeJobs, makeApi, newerMainRunOnce, rerunFailed, TEST_JOBS, testOnlyFailure, testedCommitFromLog } from "./greatstone-github-gate.mjs";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const SHA = "a".repeat(40);
const HEAD = "b".repeat(40);
const MERGE = "c".repeat(40);
const ok = (name) => ({ id: name === "Rebrand and workflow guard" ? 7 : 1, name, status: "completed", conclusion: "success" });
const greenJobs = () => [ok("Rebrand and workflow guard"), ok("Typecheck"), ok("Build"), ...FULL_MATRIX.map(ok), ok("Fork CI"), { name: "Runner Rust tests", status: "completed", conclusion: "skipped" }];
const run = (id, event, extra = {}) => ({ id, event, path: WORKFLOW_PATH, created_at: "2026-10-18T20:00:00Z", html_url: `https://x/runs/${id}`, ...extra });
const fakeApi = (table) => (path) => {
  const value = table[path.replace("{repo}/", "")];
  return typeof value === "function" ? value() : value ?? null;
};

test("judgeJobs: green needs every job that ran to pass and the whole matrix to have run", () => {
  assert.equal(judgeJobs(greenJobs()).state, "passed");
  const failed = judgeJobs([...greenJobs().slice(1), { name: "Tests (server 3/6)", status: "completed", conclusion: "failure" }]);
  assert.equal(failed.state, "failed");
  assert.deepEqual(failed.names, ["Tests (server 3/6) (failure)"]);
  assert.equal(judgeJobs([...greenJobs(), { name: "Build", status: "in_progress", conclusion: null }]).state, "pending");
  // The fast lanes only (the old pull request workflow): not a full run.
  const fast = judgeJobs([ok("Typecheck"), ok("Build"), ok("Fork CI")]);
  assert.equal(fast.state, "incomplete");
  assert.equal(fast.names.length, FULL_MATRIX.length);
});

test("FULL_MATRIX is the Tests matrix of fork-ci.yml", () => {
  const yml = readFileSync(join(scriptsDir, "..", ".github", "workflows", "fork-ci.yml"), "utf8");
  const labels = [...yml.matchAll(/- \{ label: "([^"]+)", mode:/g)].map((m) => `Tests (${m[1]})`);
  assert.deepEqual(labels, FULL_MATRIX);
});

test("a green push run on exactly the commit passes; a failed one refuses with the failing jobs", () => {
  const api = fakeApi({
    [`repos/actions/runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [run(1, "push")] },
    "repos/actions/runs/1/jobs?filter=latest&per_page=100": { jobs: greenJobs() },
  });
  assert.match(checkOnce(api, SHA).message, /^GitHub: the full test matrix passed on aaaaaaaaa \(push run https:\/\/x\/runs\/1\)$/);
  const failing = fakeApi({
    [`repos/actions/runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [run(1, "push"), run(9, "push", { path: ".github/workflows/metric-budgets.yml" })] },
    "repos/actions/runs/1/jobs?filter=latest&per_page=100": { jobs: [...greenJobs(), { name: "Tests (packages)", status: "completed", conclusion: "failure" }] },
  });
  const result = checkOnce(failing, SHA);
  assert.equal(result.state, "failed");
  assert.match(result.message, /Fork CI failed on aaaaaaaaa .*: Tests \(packages\) \(failure\)$/);
});

test("a commit with the same files as a pull request's green tested merge passes; other files do not", () => {
  const table = {
    [`repos/actions/runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [] },
    [`repos/git/commits/${SHA}`]: { tree: { sha: "tree-1" } },
    [`repos/commits/${SHA}/pulls`]: [{ number: 853, head: { sha: HEAD } }],
    [`repos/actions/runs?head_sha=${HEAD}&per_page=50`]: { workflow_runs: [run(2, "pull_request")] },
    "repos/actions/runs/2/jobs?filter=latest&per_page=100": { jobs: greenJobs() },
    "repos/actions/jobs/7/logs": `2026-10-18T20:30:07Z [command]/usr/bin/git -c protocol.version=2 fetch --no-tags --prune --no-recurse-submodules --depth=1 origin +${MERGE}:refs/remotes/pull/853/merge\n`,
    [`repos/git/commits/${MERGE}`]: { tree: { sha: "tree-1" } },
  };
  assert.match(checkOnce(fakeApi(table), SHA).message, /passed on pull request #853 \(run https:\/\/x\/runs\/2\), whose tested merge ccccccccc has the same files as aaaaaaaaa$/);
  table[`repos/git/commits/${MERGE}`] = { tree: { sha: "tree-2" } };
  assert.equal(checkOnce(fakeApi(table), SHA).state, "pending");
});

// GRE-9810: a burst of merges tests only the newest main commit.
const NEWER = "d".repeat(40);
const mainRun = (id, run_number, head_sha, status, extra = {}) => run(id, "push", { run_number, head_sha, head_branch: "main", status, ...extra });
const mainRuns = (...runs) => fakeApi({ "repos/actions/workflows/fork-ci.yml/runs?branch=main&event=push&per_page=50": { workflow_runs: runs } });

test("an older main run skips while a newer main push run waits, and names the newer commit", () => {
  const api = mainRuns(
    mainRun(10, 100, SHA, "in_progress"),
    mainRun(11, 101, HEAD, "queued"),
    mainRun(12, 102, NEWER, "queued"),
    mainRun(13, 103, MERGE, "queued", { event: "pull_request", head_branch: "feature" }),
    mainRun(14, 104, MERGE, "queued", { path: ".github/workflows/metric-budgets.yml" }),
  );
  const older = newerMainRunOnce(api, SHA, 100);
  assert.equal(older.state, "superseded");
  assert.equal(older.newer, NEWER, "names the newest waiting main commit, not the next one");
  assert.match(older.message, /^GitHub: a newer main commit, ddddddddd \(run 102, queued, https:\/\/x\/runs\/12\), will test the changes of aaaaaaaaa together with its own, so run 100 skips the matrix\./);
  // The middle run skips for the same newest commit; the newest run does not skip.
  assert.equal(newerMainRunOnce(api, HEAD, 101).newer, NEWER);
  const newest = newerMainRunOnce(api, NEWER, 102);
  assert.equal(newest.state, "newest");
  assert.equal(newest.newer, null);
});

test("a finished newer main run, or none, does not make a run skip", () => {
  assert.equal(newerMainRunOnce(mainRuns(mainRun(10, 100, SHA, "in_progress"), mainRun(11, 101, NEWER, "completed")), SHA, 100).state, "newest");
  assert.equal(newerMainRunOnce(mainRuns(), SHA, 100).state, "newest");
  // An older run still waiting never makes the newer one skip.
  assert.equal(newerMainRunOnce(mainRuns(mainRun(9, 99, HEAD, "queued"), mainRun(10, 100, SHA, "in_progress")), SHA, 100).state, "newest");
});

test("a commit whose main run skipped for a newer run is not releasable from that run", () => {
  // Every job but the dedupe and the result job is skipped: no Tests lane ran.
  const skippedJobs = [ok("Already tested"), ...["Rebrand and workflow guard", "Typecheck", "Build", ...FULL_MATRIX].map((name) => ({ name, status: "completed", conclusion: "skipped" })), ok("Fork CI")];
  assert.equal(judgeJobs(skippedJobs).state, "incomplete");
  const api = fakeApi({
    [`repos/actions/runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [run(1, "push")] },
    "repos/actions/runs/1/jobs?filter=latest&per_page=100": { jobs: skippedJobs },
  });
  assert.notEqual(checkOnce(api, SHA).state, "passed");
});

test("check waits while Fork CI runs, up to the cap", async () => {
  let polls = 0;
  const api = fakeApi({
    [`repos/actions/runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [run(1, "push")] },
    "repos/actions/runs/1/jobs?filter=latest&per_page=100": () => ({ jobs: polls++ < 2 ? [...greenJobs().slice(0, -2), { name: "Fork CI", status: "queued", conclusion: null }] : greenJobs() }),
  });
  let t = 0;
  const clock = { now: () => t, sleep: async (ms) => { t += ms; } };
  assert.equal((await check(api, SHA, { waitMs: 120_000, pollMs: 30_000, ...clock })).state, "passed");
  polls = -100;
  t = 0;
  const capped = await check(api, SHA, { waitMs: 60_000, pollMs: 30_000, ...clock });
  assert.equal(capped.state, "pending");
  assert.match(capped.message, /still running .*Fork CI/);
  assert.equal(t, 60_000);
});

// GRE-10651: one TLS handshake timeout ended a release that had waited 25 minutes.
// A fake gh run by the real makeApi: each poll takes the next answer of `answers`
// (the last one repeats): "pending", "passed" or "error".
function flakyGh(t, answers) {
  const dir = mkdtempSync(join(tmpdir(), "gs-github-gate-flaky-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const gh = join(dir, "gh");
  const next = join(dir, "answer");
  const jobs = { pending: [...greenJobs(), { name: "Build", status: "queued", conclusion: null }], passed: greenJobs() };
  writeFileSync(gh, `#!/usr/bin/env node
const p = process.argv[process.argv.length - 1];
const answer = require("node:fs").readFileSync(${JSON.stringify(next)}, "utf8");
if (answer === "error") { console.error('Get "https://api.github.com/": net/http: TLS handshake timeout'); process.exit(1); }
if (p.includes("runs?head_sha=${SHA}")) console.log(${JSON.stringify(JSON.stringify({ workflow_runs: [run(1, "push")] }))});
else if (p.includes("runs/1/jobs")) console.log(JSON.stringify({ jobs: ${JSON.stringify(jobs)}[answer] }));
else { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
`, { mode: 0o755 });
  const polls = { count: 1, ms: 0 };
  const set = () => writeFileSync(next, answers[Math.min(polls.count, answers.length) - 1]);
  set();
  const clock = { now: () => polls.ms, sleep: async (ms) => { polls.ms += ms; polls.count += 1; set(); } };
  return { gh, polls, ask: (waitMs) => check(makeApi({ gh }), SHA, { waitMs, pollMs: 30_000, ...clock }) };
}

test("while it waits, one network error is asked again: pending, error, passed gives passed", async (t) => {
  const { ask, polls } = flakyGh(t, ["pending", "error", "passed"]);
  assert.equal((await ask(600_000)).state, "passed");
  assert.equal(polls.count, 3);
});

test("network errors in a row end the wait as unreachable; a good answer starts the count again", async (t) => {
  const down = flakyGh(t, ["pending", "error"]);
  const result = await down.ask(3_600_000);
  assert.equal(result.state, "unreachable");
  assert.match(result.message, /^GitHub could not be asked: .*TLS handshake timeout \(5 errors in a row\)$/);
  assert.equal(down.polls.count, 1 + MAX_UNREACHABLE);
  // The command itself: exit 3 after the same errors in a row.
  const cli = spawnSync(process.execPath, [join(scriptsDir, "greatstone-github-gate.mjs"), SHA, "--wait", "600"], { encoding: "utf8", env: { ...process.env, GSAM_GH_BIN: down.gh, GSAM_GITHUB_GATE_POLL_SECONDS: "0.01" } });
  assert.equal(cli.status, 3, cli.stderr);
  assert.match(cli.stdout, /\(5 errors in a row\)$/m);

  const four = Array(MAX_UNREACHABLE - 1).fill("error");
  assert.equal((await flakyGh(t, [...four, "pending", ...four, "passed"]).ask(3_600_000)).state, "passed");
});

test("a network error at the deadline, without --wait, or with no gh is unreachable at once", async (t) => {
  const late = flakyGh(t, ["pending", "pending", "error"]);
  assert.equal((await late.ask(60_000)).state, "unreachable");
  assert.equal(late.polls.ms, 60_000);
  const noWait = flakyGh(t, ["error", "passed"]);
  assert.equal((await noWait.ask(0)).state, "unreachable");
  assert.equal(noWait.polls.count, 1);
  const sleep = () => assert.fail("waiting does not install gh");
  assert.equal((await check(makeApi({ gh: join(tmpdir(), "no-such-gh") }), SHA, { waitMs: 600_000, sleep })).state, "unreachable");
});

test("the CLI: exit 0, 1, 2, and 3 when GitHub cannot be asked", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gs-github-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const gh = join(dir, "gh");
  // Answers like gh: JSON for a known path, "HTTP 404" for others, no network when OFFLINE is set.
  writeFileSync(gh, `#!/usr/bin/env node
const p = process.argv[process.argv.length - 1];
if (process.env.OFFLINE) { console.error("error connecting to api.github.com"); process.exit(1); }
// Like gh 2.102+: output with escape sequences needs --allow-escape-sequences.
if (process.env.ESCAPES && !process.argv.includes("--allow-escape-sequences")) { console.error("the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway"); process.exit(1); }
const t = JSON.parse(require("node:fs").readFileSync(process.env.TABLE, "utf8"));
const k = Object.keys(t).find((k) => p.endsWith(k));
if (!k) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
console.log(typeof t[k] === "string" ? t[k] : JSON.stringify(t[k]));
`, { mode: 0o755 });
  const tableFile = join(dir, "table.json");
  const cli = (extra = {}, ...args) => spawnSync(process.execPath, [join(scriptsDir, "greatstone-github-gate.mjs"), SHA, ...args], { encoding: "utf8", env: { ...process.env, GSAM_GH_BIN: gh, TABLE: tableFile, ...extra } });
  writeFileSync(tableFile, JSON.stringify({ [`runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [run(1, "push")] }, "runs/1/jobs?filter=latest&per_page=100": { jobs: greenJobs() } }));
  assert.equal(cli().status, 0);
  assert.equal(cli({ ESCAPES: "1" }).status, 0, "retries with --allow-escape-sequences when gh asks for it");
  writeFileSync(tableFile, JSON.stringify({ [`runs?head_sha=${SHA}&per_page=50`]: { workflow_runs: [run(1, "push")] }, "runs/1/jobs?filter=latest&per_page=100": { jobs: [{ name: "Build", status: "completed", conclusion: "failure" }] } }));
  assert.equal(cli().status, 1);
  writeFileSync(tableFile, JSON.stringify({}));
  const none = cli({}, "--wait", "0");
  assert.equal(none.status, 2);
  const offline = cli({ OFFLINE: "1" });
  assert.equal(offline.status, 3);
  assert.match(offline.stdout, /^GitHub could not be asked: error connecting to api\.github\.com$/m);
  assert.equal(cli({ GSAM_GH_BIN: join(dir, "no-such-gh") }).status, 3);
  assert.match(testedCommitFromLog("nothing here") ?? "none", /none/);
  // --newer-main-run: 0 skip (names the newer commit), 1 run in full, 3 GitHub unreachable.
  writeFileSync(tableFile, JSON.stringify({ "fork-ci.yml/runs?branch=main&event=push&per_page=50": { workflow_runs: [mainRun(10, 100, SHA, "in_progress"), mainRun(11, 101, NEWER, "queued")] } }));
  const skip = cli({}, "--newer-main-run", "100");
  assert.equal(skip.status, 0);
  assert.match(skip.stdout, /a newer main commit, ddddddddd \(run 101, queued/);
  assert.equal(cli({}, "--newer-main-run", "101").status, 1);
  assert.equal(cli({ OFFLINE: "1" }, "--newer-main-run", "100").status, 3);
  assert.equal(cli({}, "--newer-main-run", "x").status, 64);
});

test("Fork CI's dedupe job skips for a newer main run on first attempts only", () => {
  const yml = readFileSync(join(scriptsDir, "..", ".github", "workflows", "fork-ci.yml"), "utf8");
  assert.match(yml, /\[ "\$\{\{ github\.run_attempt \}\}" = 1 \] \\\n\s+&& newer="\$\(node scripts\/greatstone-github-gate\.mjs "\$\{\{ github\.sha \}\}" --newer-main-run "\$\{\{ github\.run_number \}\}"\)"; then\n\s+echo "\$newer" \| tee -a "\$GITHUB_STEP_SUMMARY"/);
  assert.match(yml, /cron: "30 2 \* \* \*"/, "the nightly full run stays");
});

// GRE-9909: the release queue reruns the failed jobs once when only test jobs failed.
const red = (name, conclusion = "failure") => ({ id: 5, name, conclusion });

test("testOnlyFailure: test jobs only (the result job aside); never build, typecheck, guard, licence, security or a cancelled job", () => {
  assert.equal(testOnlyFailure([red("Tests (server 3/6)"), red("Fork CI")]), true);
  assert.equal(testOnlyFailure([red("Tests (packages)"), red("Core journeys (e2e)", "timed_out"), red("Runner Rust tests"), red("Tests (runner TypeScript)")]), true);
  for (const name of ["Build", "Typecheck", "Rebrand and workflow guard", "Licence check", "Tests (server security)"]) {
    assert.equal(testOnlyFailure([red("Tests (server 3/6)"), red(name)]), false, name);
  }
  assert.equal(testOnlyFailure([red("Tests (server 3/6)", "cancelled")]), false);
  assert.equal(testOnlyFailure([red("Fork CI")]), false);
  assert.equal(testOnlyFailure([]), false);
});

test("every TEST_JOBS name is a job of fork-ci.yml", () => {
  const yml = readFileSync(join(scriptsDir, "..", ".github", "workflows", "fork-ci.yml"), "utf8");
  const names = new Set([...yml.matchAll(/^    name: (.+)$/gm)].map((m) => m[1].trim()));
  for (const name of TEST_JOBS) assert.ok(FULL_MATRIX.includes(name) || names.has(name), name);
});

test("failedTestsFromLog: vitest FAIL lines from a GitHub job log, colour codes and timestamps aside", () => {
  const log = [
    "2026-12-23T06:49:01.1Z \x1b[31m FAIL \x1b[39m server/src/__tests__/a.test.ts > routes > answers 200 12ms",
    "2026-12-23T06:49:01.2Z  FAIL  server/src/__tests__/a.test.ts > routes > answers 200",
    "2026-12-23T06:49:01.3Z  FAIL  server/src/__tests__/b.test.ts",
    "2026-12-23T06:49:01.4Z  ✓ server/src/__tests__/c.test.ts > fine",
  ].join("\n");
  assert.deepEqual(failedTestsFromLog(log), ["server/src/__tests__/a.test.ts > routes > answers 200"]);
  assert.deepEqual(failedTestsFromLog(""), []);
});

test("a failed run names its id, attempt and failed jobs; --min-attempt waits for the rerun's attempt", () => {
  let attempt = 1;
  const api = fakeApi({
    [`repos/actions/runs?head_sha=${SHA}&per_page=50`]: () => ({ workflow_runs: [run(4242, "push", { run_attempt: attempt })] }),
    "repos/actions/runs/4242/jobs?filter=latest&per_page=100": () => ({ jobs: attempt === 1 ? [...greenJobs().filter((j) => j.name !== "Tests (server 3/6)"), { id: 77, name: "Tests (server 3/6)", status: "completed", conclusion: "failure" }] : greenJobs() }),
  });
  const failed = checkOnce(api, SHA);
  assert.deepEqual([failed.state, failed.run, failed.failed], ["failed", { id: 4242, attempt: 1, url: "https://x/runs/4242" }, [{ id: 77, name: "Tests (server 3/6)", conclusion: "failure" }]]);
  // GitHub has not started attempt 2 yet: the old red attempt does not count.
  assert.equal(checkOnce(api, SHA, { minAttempt: { runId: 4242, attempt: 2 } }).state, "pending");
  attempt = 2;
  const passed = checkOnce(api, SHA, { minAttempt: { runId: 4242, attempt: 2 } });
  assert.equal(passed.state, "passed");
  assert.match(passed.message, /attempt 2\)$/);
});

test("rerunFailed reads the failing tests, asks GitHub to rerun the failed jobs, and names the new attempt; a run on another commit is refused", () => {
  const posts = [];
  const jobs = [ok("Build"), { id: 77, name: "Tests (server 3/6)", status: "completed", conclusion: "failure" }, { id: 78, name: "Fork CI", status: "completed", conclusion: "failure" }];
  const table = {
    "repos/actions/runs/4242": run(4242, "push", { head_sha: SHA, run_attempt: 1 }),
    "repos/actions/runs/4242/jobs?filter=latest&per_page=100": { jobs },
    "repos/actions/jobs/77/logs": " FAIL  src/a.test.ts > adds up\n",
  };
  const api = (path, opts = {}) => {
    if (opts.method === "POST") { posts.push(path); return {}; }
    return fakeApi(table)(path);
  };
  const result = rerunFailed(api, SHA, 4242);
  assert.deepEqual([result.state, result.attempt, result.tests], ["rerun", 2, [{ job: "Tests (server 3/6)", tests: ["src/a.test.ts > adds up"] }]]);
  assert.deepEqual(posts, ["repos/{repo}/actions/runs/4242/rerun-failed-jobs"]);
  assert.equal(rerunFailed(api, HEAD, 4242).state, "refused");
  assert.equal(posts.length, 1, "nothing rerun for another commit");
  const refusing = (path, opts = {}) => (opts.method === "POST" ? null : fakeApi(table)(path));
  assert.equal(rerunFailed(refusing, SHA, 4242).state, "refused");
});
