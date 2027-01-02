#!/usr/bin/env node
// May this pull request run skip the heavy CI jobs, because only ios/ files
// need a test (ios.yml tests them)? Fork CI and Windows CI both ask this.
//
//   node scripts/ios-only-skip.mjs <fork-ci.yml | windows-ci.yml>
//
// Yes in two cases:
//
//   1. all files of the pull request are under ios/ (GRE-10071);
//   2. the pull request is a draft, and all files changed since its newest
//      green run of the same workflow that ran in full are under ios/
//      (GRE-10692). PR #1516 (794 files) started the full suite on each iPhone
//      build push, although 60 of 60 files changed since its green run were iOS.
//
// Old names of renamed files count as changed files. Everything else runs in
// full: a push, a nightly or a manual run; for case 2 also a pull request that
// is not a draft now, a base branch or base commit that changed since the green
// run, a green run that was itself a skip, a compare that is not a plain
// "ahead" or is at GitHub's file limit, and any answer GitHub does not give.
//
// The base the green run tested comes from its log and the parents of the merge
// commit named there. The run's own `pull_requests` field is no evidence: GitHub
// fills it with today's head and base, also for an old run.
//
// Writes ios_only=true|false to $GITHUB_OUTPUT and the reason to the log; a skip
// also goes to the job summary. Always exits 0, so an error here means a full
// run, not a red one. The release gate (greatstone-github-gate.mjs) does not
// count a skipped run: its Tests lanes did not run.
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { FULL_MATRIX, makeApi, testedCommitFromLog } from "./greatstone-github-gate.mjs";

/** The jobs that must all have passed for a run to count as "ran in full" (a test keeps them in step). */
export const FULL_JOBS = {
  "fork-ci.yml": [
    "Rebrand and workflow guard", "Typecheck", "Build", "Tests (runner TypeScript)", "Tests (server security)", "Core journeys (e2e)",
    ...FULL_MATRIX,
  ],
  "windows-ci.yml": ["Windows (native)", "Windows installer (build and install as a standard user)"],
};
/** GitHub cuts a compare off at 300 files, and a pull request's file list at 3000. */
export const COMPARE_FILE_LIMIT = 300;
const PR_FILE_LIMIT = 3000;
/**
 * Green runs looked at, newest first. Each skip is a green run too, so after
 * this many skips in a row the next push runs in full. It also bounds the API calls.
 */
export const MAX_GREEN_RUNS = 30;

const full = (reason) => ({ skip: false, reason });
const short = (sha) => sha.slice(0, 9);
const isIos = (file) => [file.filename, file.previous_filename].every((name) => !name || name.startsWith("ios/"));

/** All items of a paged list, or null when a page cannot be read or there are more than maxPages. */
function pages(api, path, maxPages) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const batch = api(`${path}?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) return null;
    items.push(...batch);
    if (batch.length < 100) return items;
  }
  return null;
}

/** Case 1: every file of the pull request is under ios/. */
function wholePullRequest(api, pr) {
  const count = pr.changed_files;
  if (!(count > 0) || count >= PR_FILE_LIMIT) return null;
  const files = pages(api, `repos/{repo}/pulls/${pr.number}/files`, PR_FILE_LIMIT / 100);
  if (files?.length !== count || !files.every(isIos)) return null;
  return { skip: true, reason: `All ${count} changed files are under ios/` };
}

/** Case 2: every file changed since the newest full green run is under ios/. */
function sinceGreenRun(api, { workflow, pr, mergeSha }) {
  const head = pr.head.sha;
  // Asked now, not read from the event: a run can wait in the queue for an hour.
  const live = api(`repos/{repo}/pulls/${pr.number}`);
  if (live?.draft !== true || pr.draft !== true) return full("the pull request is not a draft");

  const query = `branch=${encodeURIComponent(pr.head.ref)}&event=pull_request&status=success&per_page=${MAX_GREEN_RUNS}`;
  const runs = (api(`repos/{repo}/actions/workflows/${workflow}/runs?${query}`)?.workflow_runs ?? [])
    .filter((run) => run.status === "completed" && run.conclusion === "success")
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  let green = null;
  for (const run of runs) {
    const jobs = api(`repos/{repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`)?.jobs;
    if (!jobs) return full(`the jobs of run ${run.id} cannot be read`);
    const passed = (name) => jobs.find((job) => job.name === name && job.conclusion === "success");
    if (FULL_JOBS[workflow].every(passed)) {
      green = { run, job: passed(FULL_JOBS[workflow][0]) };
      break;
    }
  }
  if (!green) return full(`no green full run among the last ${MAX_GREEN_RUNS} green runs`);
  const { run, job } = green;
  const name = `run ${run.html_url ?? run.id}`;

  const log = api(`repos/{repo}/actions/jobs/${job.id}/logs`, { raw: true }) ?? "";
  const tested = testedCommitFromLog(log);
  if (!tested || !log.includes(`+${tested}:refs/remotes/pull/${pr.number}/merge`)) return full(`${name} does not show that it tested this pull request`);
  const parents = (sha) => api(`repos/{repo}/git/commits/${sha}`)?.parents?.map((parent) => parent.sha) ?? [];
  const [greenBase, greenHead] = parents(tested);
  const [base, mergedHead] = parents(mergeSha);
  if (!greenBase || greenHead !== run.head_sha || !base || mergedHead !== head) return full("the tested merge commits cannot be read");
  if (greenBase !== base) return full(`the base commit changed since ${name} (${short(greenBase)} to ${short(base)})`);
  const events = pages(api, `repos/{repo}/issues/${pr.number}/events`, 20);
  if (!events) return full("the pull request's events cannot be read");
  if (events.some((e) => ["base_ref_changed", "automatic_base_change_succeeded"].includes(e.event) && Date.parse(e.created_at) >= Date.parse(run.created_at))) {
    return full(`the base branch changed since ${name}`);
  }

  const compare = api(`repos/{repo}/compare/${greenHead}...${head}`);
  if (!Array.isArray(compare?.files)) return full(`the compare with ${short(greenHead)} cannot be read`);
  if (compare.status !== "ahead" || compare.behind_by !== 0) return full(`the head is not plainly ahead of ${short(greenHead)} (${compare.status})`);
  const count = compare.files.length;
  if (count >= COMPARE_FILE_LIMIT) return full(`the compare with ${short(greenHead)} is at GitHub's ${COMPARE_FILE_LIMIT} file limit`);
  if (count === 0) return full(`no file changed since ${short(greenHead)}`);
  const other = compare.files.find((file) => !isIos(file));
  if (other) return full(`${other.filename} changed since ${name}`);
  return { skip: true, reason: `All ${count} files changed since the green full ${name} (head ${greenHead}) are under ios/` };
}

/** { skip, reason } for one workflow run. `event` is the GitHub event payload, `mergeSha` is GITHUB_SHA. */
export function decide(api, { workflow, eventName, event, mergeSha }) {
  if (!Object.hasOwn(FULL_JOBS, workflow)) return full(`unknown workflow ${workflow}`);
  if (eventName !== "pull_request") return full(`a ${eventName} run is always full`);
  try {
    const pr = event.pull_request;
    return wholePullRequest(api, pr) ?? sinceGreenRun(api, { workflow, pr, mergeSha });
  } catch (error) {
    return full(`GitHub could not be asked: ${error.message}`);
  }
}

function main(workflow, env) {
  let result;
  try {
    result = decide(makeApi({ repo: env.GITHUB_REPOSITORY }), {
      workflow,
      eventName: env.GITHUB_EVENT_NAME,
      event: JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")),
      mergeSha: env.GITHUB_SHA,
    });
  } catch (error) {
    result = full(error.message);
  }
  const message = result.skip ? `${result.reason}: the heavy jobs are skipped (ios.yml tests these files).` : `Full run: ${result.reason}.`;
  console.log(message);
  if (result.skip && env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${message}\n`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `ios_only=${result.skip}\n`);
}

const invokedAs = (() => { try { return pathToFileURL(realpathSync(process.argv[1] ?? "")).href; } catch { return ""; } })();
if (import.meta.url === invokedAs) main(process.argv[2] ?? "", process.env);
