#!/usr/bin/env node
// GRE-9674 (register row 906): rerun an iOS run when a job lost its Mac.
// GRE-9688 (register row 910): rerun up to 3 times, with a wait, not only once.
//
// GitHub's macOS arm64 pool is short of machines. A job that waits too long is
// cancelled with the failure annotation "The job was not acquired by Runner of
// type hosted even after multiple attempts" (run 51263963875: test and release
// both lost their Mac), and main shows red with nothing wrong in the code.
// Run 51303985410 lost its Mac on attempt 1 and again on attempt 2, so one
// rerun was not enough.
//
// .github/workflows/ios-capacity-rerun.yml calls this when an iOS run ends red.
// It waits, then reruns the failed and cancelled jobs, and only when
//   - the run has had fewer than MAX_ATTEMPTS attempts (attempt 4 stays red),
//   - every red job's failure annotations are all the "not acquired" message,
//   - nobody started a newer attempt during the wait.
// A real test or build failure, a timeout, a cancel by a newer push or by hand
// has another (or no) failure annotation, so the run is left as it is.
//
// The wait grows with each attempt (WAIT_MINUTES) to give the pool time to
// free a Mac. It runs on the Linux runner, so it costs no Mac minutes.
//
//   node scripts/ios-capacity-rerun.mjs --repo <owner/name> --run <id> --attempt <n> [--dry-run] [--no-wait]

import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const CAPACITY_MESSAGE = /not acquired by Runner/i;
// The first attempt plus up to 3 reruns.
export const MAX_ATTEMPTS = 4;
// Minutes to wait before the rerun that follows attempt n (index n - 1).
export const WAIT_MINUTES = [5, 10, 15];
const RED = new Set(["failure", "cancelled", "timed_out"]);

// jobs: [{ name, conclusion, failureMessages: [string] }]
export function decideRerun({ attempt, jobs }) {
  if (attempt >= MAX_ATTEMPTS) {
    return { rerun: false, reason: `attempt ${attempt}: already rerun ${MAX_ATTEMPTS - 1} times` };
  }
  const red = jobs.filter((job) => RED.has(job.conclusion));
  if (red.length === 0) return { rerun: false, reason: "no failed or cancelled job" };
  const real = red.filter(
    (job) => job.failureMessages.length === 0 || !job.failureMessages.every((m) => CAPACITY_MESSAGE.test(m)),
  );
  if (real.length > 0) {
    return { rerun: false, reason: `not a capacity cancel: ${real.map((job) => `${job.name} (${job.conclusion})`).join(", ")}` };
  }
  return {
    rerun: true,
    waitMinutes: WAIT_MINUTES[attempt - 1],
    reason: `capacity cancel on attempt ${attempt}: ${red.map((job) => job.name).join(", ")}`,
  };
}

function ghApi(args) {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8" });
}

function readJobs(repo, run, attempt) {
  const jobs = JSON.parse(ghApi([`repos/${repo}/actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`])).jobs;
  return jobs.map((job) => {
    const failureMessages = RED.has(job.conclusion)
      ? JSON.parse(ghApi([`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`]))
          .filter((annotation) => annotation.annotation_level === "failure")
          .map((annotation) => annotation.message)
      : [];
    return { name: job.name, conclusion: job.conclusion, failureMessages };
  });
}

async function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const repo = opt("--repo");
  const run = opt("--run");
  const attempt = Number(opt("--attempt"));
  if (!repo || !run || !Number.isInteger(attempt)) {
    console.error("usage: ios-capacity-rerun.mjs --repo <owner/name> --run <id> --attempt <n> [--dry-run] [--no-wait]");
    process.exit(2);
  }
  const decision = decideRerun({ attempt, jobs: readJobs(repo, run, attempt) });
  console.log(`run ${run} attempt ${attempt}: ${decision.rerun ? "rerun" : "leave"} (${decision.reason})`);
  if (!decision.rerun || argv.includes("--dry-run")) return;
  if (!argv.includes("--no-wait")) {
    console.log(`run ${run}: waiting ${decision.waitMinutes} min for a free Mac`);
    await sleep(decision.waitMinutes * 60_000);
  }
  const latest = JSON.parse(ghApi([`repos/${repo}/actions/runs/${run}`])).run_attempt;
  if (latest !== attempt) {
    console.log(`run ${run}: attempt ${latest} was started during the wait, leaving it`);
    return;
  }
  ghApi(["-X", "POST", `repos/${repo}/actions/runs/${run}/rerun-failed-jobs`]);
  console.log(`run ${run}: failed and cancelled jobs rerun (attempt ${attempt + 1} of at most ${MAX_ATTEMPTS})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
