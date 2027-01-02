#!/usr/bin/env node
// The release gate on GitHub (see doc/GREATSTONE-WAY-OF-WORKING.md, step 3).
//
//   node scripts/greatstone-github-gate.mjs <commit sha> [--wait <seconds>] [--json]
//
// A commit may be released only when Fork CI (.github/workflows/fork-ci.yml),
// with the full test matrix, is green for it on GitHub. Two ways count:
//
//   1. a push or manual run on exactly that commit (every merge to main gets one);
//   2. a pull request run whose tested merge commit has the same tree as this
//      commit (a merge of that pull request into main gives the same files
//      the pull request run tested, so it needs no second run).
//
// Green means: every job of the run that was not skipped succeeded, and all
// the Tests matrix lanes ran (FULL_MATRIX, the lanes of
// scripts/greatstone-test-gate.lanes). Exit codes:
//
//   0 passed   1 failed (names the failing jobs)   2 still running at the end of --wait
//   3 GitHub could not be asked (no gh, no network): use the PC gate instead
//     (with --wait, a network error is asked again at the next poll; this is
//     the answer only after MAX_UNREACHABLE errors in a row or at the end)
//
// GSAM_GITHUB_REPO (default Johnprempeh2/gs-agentic-manager), GSAM_GH_BIN (default gh),
// GSAM_GITHUB_GATE_POLL_SECONDS (default 30).
//
//   node scripts/greatstone-github-gate.mjs <commit sha> --newer-main-run <run number>
//
// Fork CI's dedupe job asks this for a main push run (GRE-9810): exit 0 when a
// newer main push run of Fork CI has not finished yet (it will test this
// commit's changes together with its own), and the message names its commit;
// exit 1 when this run is the newest, 3 when GitHub could not be asked. It
// never makes a commit releasable: a skipped run has no green Tests lanes.
//
//   node scripts/greatstone-github-gate.mjs <commit sha> --rerun-failed <run id> [--json]
//
// The release queue asks this once per request when only test jobs failed
// (GRE-9909): it reads the failing tests from the failed jobs' logs, asks
// GitHub to rerun the run's failed jobs at the same commit, and names the new
// attempt. Exit 0 when GitHub took it, 1 when it refused, 3 when it could not be
// asked. The queue then checks again with --min-attempt <run id>:<attempt>, so
// the old attempt's red result is not read as the rerun's.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The Tests matrix lanes of fork-ci.yml (a test keeps the two in step). */
export const FULL_MATRIX = [
  "server 1/6", "server 2/6", "server 3/6", "server 4/6", "server 5/6", "server 6/6",
  "server chat", "ui and cli", "packages",
  "serialized 1/4", "serialized 2/4", "serialized 3/4", "serialized 4/4",
].map((label) => `Tests (${label})`);
/**
 * The Fork CI jobs that only run tests, so a red one may be a flaky test and
 * is rerun once (GRE-9909). Build, typecheck, guard, licence and security jobs
 * are never rerun: "Tests (server security)" is deliberately not here.
 */
export const TEST_JOBS = new Set([...FULL_MATRIX, "Tests (runner TypeScript)", "Runner Rust tests", "Core journeys (e2e)"]);
/** The result job: it fails because another job failed, so it says nothing on its own. */
const RESULT_JOB = "Fork CI";
export const WORKFLOW_PATH = ".github/workflows/fork-ci.yml";

class Unreachable extends Error {}
/** With --wait, this many network errors in a row end the wait (GRE-10651). */
export const MAX_UNREACHABLE = 5;

/** One GitHub API call through gh; null on an HTTP error (GitHub answered), Unreachable otherwise. */
export function makeApi({ gh = process.env.GSAM_GH_BIN || "gh", repo = process.env.GSAM_GITHUB_REPO || "Johnprempeh2/gs-agentic-manager" } = {}) {
  return (path, { raw = false, method = null } = {}) => {
    const call = (extra) => spawnSync(gh, ["api", ...(method ? ["-X", method] : []), ...extra, path.replaceAll("{repo}", repo)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    let r = call([]);
    // Newer gh refuses output with terminal escape sequences (job logs have colour codes) unless
    // told to allow them; older gh has no such flag, so only ask when gh says it needs it.
    if (r.status !== 0 && /--allow-escape-sequences/.test(`${r.stderr}${r.stdout}`)) r = call(["--allow-escape-sequences"]);
    if (r.error) throw Object.assign(new Unreachable(`${gh}: ${r.error.message}`), { noGh: r.error.code === "ENOENT" });
    if (r.status !== 0) {
      const why = `${r.stderr || r.stdout}`.trim().split("\n")[0] ?? "";
      if (/HTTP \d{3}/.test(why)) return null;
      throw new Unreachable(why || `${gh} api exited ${r.status}`);
    }
    if (raw) return r.stdout;
    if (!r.stdout.trim()) return {}; // a POST answered 201 with no body
    try { return JSON.parse(r.stdout); } catch { throw new Unreachable(`${gh} api ${path}: not JSON`); }
  };
}

/** passed | failed | pending, with the failing or missing job names (and the failed jobs). Pure. */
export function judgeJobs(jobs) {
  const ran = jobs.filter((j) => !(j.status === "completed" && j.conclusion === "skipped"));
  const running = ran.filter((j) => j.status !== "completed").map((j) => j.name);
  const failed = ran.filter((j) => j.status === "completed" && j.conclusion !== "success");
  const missing = FULL_MATRIX.filter((name) => !ran.some((j) => j.name === name));
  if (failed.length) return { state: "failed", names: failed.map((j) => `${j.name} (${j.conclusion})`), failed: failed.map(({ id, name, conclusion }) => ({ id, name, conclusion })) };
  if (running.length) return { state: "pending", names: running };
  if (missing.length) return { state: "incomplete", names: missing };
  return { state: "passed", names: [] };
}

const forkCiRuns = (api, sha, events) =>
  (api(`repos/{repo}/actions/runs?head_sha=${sha}&per_page=50`)?.workflow_runs ?? [])
    .filter((r) => r.path === WORKFLOW_PATH && events.includes(r.event))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

const runJobs = (api, run) => api(`repos/{repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`)?.jobs ?? [];

/** The merge commit a pull request run tested, read from its checkout step. */
export function testedCommitFromLog(log) {
  return /fetch .* origin \+([0-9a-f]{40}):refs\/remotes\/pull\/\d+\/merge/.exec(log)?.[1] ?? null;
}

/**
 * Did only test jobs fail? Then the failure may be a flaky test, and the queue
 * reruns the failed jobs once (GRE-9909). Not when any build, typecheck, guard,
 * licence or security job failed, or a test job was cancelled. Pure.
 */
export function testOnlyFailure(failed) {
  const real = (failed ?? []).filter((j) => j.name !== RESULT_JOB);
  return real.length > 0 && real.every((j) => TEST_JOBS.has(j.name) && ["failure", "timed_out"].includes(j.conclusion));
}

/** The failing tests a job's log names (vitest's "FAIL  file > test" lines), at most 10. Pure. */
export function failedTestsFromLog(log) {
  const names = [];
  for (const line of String(log).replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const m = /(?:^|\s)(?:FAIL|×)\s+(\S.*\s>\s.*?)\s*(?:\d+ms)?\s*$/.exec(line);
    if (m && !names.includes(m[1])) names.push(m[1]);
  }
  return names.slice(0, 10);
}

/**
 * One look at GitHub: { state, message, names }; a failure also names the run
 * ({ id, attempt, url }) and its failed jobs. `minAttempt` ({ runId, attempt }):
 * that run counts only from that attempt on (a rerun GitHub has not started yet is pending).
 */
export function checkOnce(api, sha, { minAttempt = null } = {}) {
  // 1. A run on exactly this commit.
  const direct = forkCiRuns(api, sha, ["push", "workflow_dispatch"]);
  let pending = null;
  for (const run of direct) {
    if (minAttempt && run.id === minAttempt.runId && (run.run_attempt ?? 1) < minAttempt.attempt) {
      pending ??= { run, names: [`the rerun (attempt ${minAttempt.attempt})`] };
      continue;
    }
    const verdict = judgeJobs(runJobs(api, run));
    if (verdict.state === "passed") return { state: "passed", message: `GitHub: the full test matrix passed on ${sha.slice(0, 9)} (${run.event} run ${run.html_url ?? run.id}${(run.run_attempt ?? 1) > 1 ? `, attempt ${run.run_attempt}` : ""})`, names: [] };
    if (verdict.state === "failed") {
      return {
        state: "failed",
        message: `GitHub: Fork CI failed on ${sha.slice(0, 9)} (${run.html_url ?? run.id}): ${verdict.names.join(", ")}`,
        names: verdict.names,
        run: { id: run.id, attempt: run.run_attempt ?? 1, url: run.html_url ?? null },
        failed: verdict.failed,
      };
    }
    if (verdict.state === "pending") pending ??= { run, names: verdict.names };
  }
  // 2. A pull request run that tested the same tree.
  const tree = api(`repos/{repo}/git/commits/${sha}`)?.tree?.sha ?? null;
  if (tree) {
    for (const pr of api(`repos/{repo}/commits/${sha}/pulls`) ?? []) {
      const head = pr.head?.sha;
      if (!head) continue;
      for (const run of forkCiRuns(api, head, ["pull_request"])) {
        const jobs = runJobs(api, run);
        const verdict = judgeJobs(jobs);
        if (verdict.state !== "passed") {
          if (verdict.state === "pending") pending ??= { run, names: verdict.names };
          continue;
        }
        // A job that checked the code out (the result job does not); the guard's log is the smallest.
        const job = jobs.find((j) => j.name === "Rebrand and workflow guard") ?? jobs.find((j) => FULL_MATRIX.includes(j.name));
        const tested = job ? testedCommitFromLog(api(`repos/{repo}/actions/jobs/${job.id}/logs`, { raw: true }) ?? "") : null;
        if (tested && api(`repos/{repo}/git/commits/${tested}`)?.tree?.sha === tree) {
          return {
            state: "passed",
            message: `GitHub: the full test matrix passed on pull request #${pr.number} (run ${run.html_url ?? run.id}), whose tested merge ${tested.slice(0, 9)} has the same files as ${sha.slice(0, 9)}`,
            names: [],
          };
        }
      }
    }
  }
  if (pending) return { state: "pending", message: `GitHub: Fork CI is still running for ${sha.slice(0, 9)} (${pending.run.html_url ?? pending.run.id}): ${pending.names.join(", ")}`, names: pending.names };
  return { state: "pending", message: `GitHub: no full Fork CI run has passed on ${sha.slice(0, 9)} or on a pull request with the same files yet`, names: [] };
}

/**
 * Is a newer main push run of Fork CI (a higher run number) still waiting or
 * running? { state: "superseded" | "newest", message, newer }. The newest such
 * run is named: it is the one that tests this commit's changes.
 */
export function newerMainRunOnce(api, sha, runNumber) {
  const workflow = WORKFLOW_PATH.split("/").pop();
  const newer = (api(`repos/{repo}/actions/workflows/${workflow}/runs?branch=main&event=push&per_page=50`)?.workflow_runs ?? [])
    .filter((r) => r.path === WORKFLOW_PATH && r.event === "push" && r.head_branch === "main" && r.head_sha !== sha)
    .filter((r) => r.run_number > runNumber && r.status !== "completed")
    .sort((a, b) => b.run_number - a.run_number)[0];
  if (!newer) return { state: "newest", message: `GitHub: no newer main push run of Fork CI is waiting; run ${runNumber} tests ${sha.slice(0, 9)} in full`, newer: null };
  return {
    state: "superseded",
    message: `GitHub: a newer main commit, ${newer.head_sha.slice(0, 9)} (run ${newer.run_number}, ${newer.status}, ${newer.html_url ?? newer.id}), will test the changes of ${sha.slice(0, 9)} together with its own, so run ${runNumber} skips the matrix. ${sha.slice(0, 9)} is not releasable from this run; if ${newer.head_sha.slice(0, 9)} fails, re-run this run by hand to test ${sha.slice(0, 9)} on its own.`,
    newer: newer.head_sha,
  };
}

/**
 * Reruns the failed jobs of Fork CI run `runId` on `sha` (GRE-9909), after
 * reading the failing tests from their logs: { state: "rerun" | "refused",
 * message, runId, attempt, url, tests: [{ job, tests }] }.
 */
export function rerunFailed(api, sha, runId) {
  const run = api(`repos/{repo}/actions/runs/${runId}`);
  if (!run || run.head_sha !== sha || run.path !== WORKFLOW_PATH) {
    return { state: "refused", message: `GitHub: run ${runId} is not a Fork CI run on ${sha.slice(0, 9)}; nothing was rerun`, runId, attempt: null, url: run?.html_url ?? null, tests: [] };
  }
  const failed = runJobs(api, run).filter((j) => j.status === "completed" && !["success", "skipped"].includes(j.conclusion) && j.name !== RESULT_JOB);
  const tests = failed.map((j) => ({ job: j.name, tests: failedTestsFromLog(api(`repos/{repo}/actions/jobs/${j.id}/logs`, { raw: true }) ?? "") }));
  const attempt = (run.run_attempt ?? 1) + 1;
  const url = run.html_url ?? null;
  if (api(`repos/{repo}/actions/runs/${runId}/rerun-failed-jobs`, { method: "POST" }) === null) {
    return { state: "refused", message: `GitHub refused to rerun the failed jobs of run ${url ?? runId}`, runId, attempt: null, url, tests };
  }
  return { state: "rerun", message: `GitHub: rerunning the failed jobs of run ${url ?? runId} on ${sha.slice(0, 9)} (attempt ${attempt}): ${failed.map((j) => j.name).join(", ")}`, runId, attempt, url, tests };
}

/**
 * Waits up to `waitMs` for a verdict. A network error is asked again while wait
 * time is left; MAX_UNREACHABLE in a row, one at the deadline, or no gh at all is
 * "unreachable".
 */
export async function check(api, sha, { waitMs = 0, pollMs = 30_000, minAttempt = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  const deadline = now() + waitMs;
  let errors = 0;
  let noGh = false;
  for (;;) {
    let result;
    try {
      result = checkOnce(api, sha, { minAttempt });
      errors = 0;
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      errors += 1;
      noGh = error.noGh === true; // waiting does not install gh
      result = { state: "unreachable", message: `GitHub could not be asked: ${error.message}${errors > 1 ? ` (${errors} errors in a row)` : ""}`, names: [] };
    }
    const askAgain = result.state === "pending" || (result.state === "unreachable" && !noGh && errors < MAX_UNREACHABLE);
    if (!askAgain || now() >= deadline) return result;
    await sleep(Math.min(pollMs, Math.max(0, deadline - now())));
  }
}

const EXIT = { passed: 0, failed: 1, pending: 2, unreachable: 3 };

async function main(argv) {
  const args = [...argv];
  const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
  const waitSeconds = Number(opt("--wait") ?? 0);
  const newerThan = opt("--newer-main-run");
  const rerunRun = opt("--rerun-failed");
  const minAttemptArg = opt("--min-attempt");
  const json = args.includes("--json") && args.splice(args.indexOf("--json"), 1);
  const sha = args[0] ?? "";
  const minAttemptMatch = minAttemptArg === null ? null : /^(\d+):(\d+)$/.exec(minAttemptArg);
  if (!/^[0-9a-f]{40}$/.test(sha) || args.length !== 1 || (newerThan !== null && !/^\d+$/.test(newerThan)) || (rerunRun !== null && !/^\d+$/.test(rerunRun)) || (minAttemptArg !== null && !minAttemptMatch)) {
    process.stderr.write("usage: greatstone-github-gate.mjs <full commit sha> [--wait <seconds>] [--min-attempt <run id>:<attempt>] [--json]\n       greatstone-github-gate.mjs <full commit sha> --newer-main-run <run number> [--json]\n       greatstone-github-gate.mjs <full commit sha> --rerun-failed <run id> [--json]\n");
    return 64;
  }
  if (rerunRun !== null) {
    let result;
    try {
      result = rerunFailed(makeApi(), sha, Number(rerunRun));
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      result = { state: "unreachable", message: `GitHub could not be asked: ${error.message}`, runId: Number(rerunRun), attempt: null, url: null, tests: [] };
    }
    process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${result.message}\n`);
    return { rerun: 0, refused: 1, unreachable: 3 }[result.state];
  }
  if (newerThan !== null) {
    let result;
    try {
      result = newerMainRunOnce(makeApi(), sha, Number(newerThan));
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
      result = { state: "unreachable", message: `GitHub could not be asked: ${error.message}`, newer: null };
    }
    process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${result.message}\n`);
    return { superseded: 0, newest: 1, unreachable: 3 }[result.state];
  }
  const minAttempt = minAttemptMatch ? { runId: Number(minAttemptMatch[1]), attempt: Number(minAttemptMatch[2]) } : null;
  const result = await check(makeApi(), sha, { waitMs: waitSeconds * 1000, minAttempt, pollMs: Number(process.env.GSAM_GITHUB_GATE_POLL_SECONDS || 30) * 1000 });
  process.stdout.write(json ? `${JSON.stringify(result)}\n` : `${result.message}\n`);
  return EXIT[result.state];
}

// realpath: on macOS a temp path under /var is /private/var to import.meta.url.
const invokedAs = (() => { try { return pathToFileURL(realpathSync(process.argv[1] ?? "")).href; } catch { return ""; } })();
if (import.meta.url === invokedAs) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    process.stderr.write(`github-gate: ${error.message}\n`);
    process.exit(3);
  });
}
