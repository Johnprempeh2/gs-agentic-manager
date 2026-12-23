#!/usr/bin/env node
// GRE-9674 (register row 906): rerun an iOS run once when a job lost its Mac.
//
// GitHub's macOS arm64 pool is short of machines. A job that waits too long is
// cancelled with the failure annotation "The job was not acquired by Runner of
// type hosted even after multiple attempts" (run 51263963875: test and release
// both lost their Mac), and main shows red with nothing wrong in the code.
//
// .github/workflows/ios-capacity-rerun.yml calls this when an iOS run ends red.
// It reruns the failed and cancelled jobs once, and only when
//   - this is the run's first attempt (a second capacity cancel stays red), and
//   - every red job's failure annotations are all the "not acquired" message.
// A real test or build failure, a timeout, a cancel by a newer push or by hand
// has another (or no) failure annotation, so the run is left as it is.
//
//   node scripts/ios-capacity-rerun.mjs --repo <owner/name> --run <id> --attempt <n> [--dry-run]

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const CAPACITY_MESSAGE = /not acquired by Runner/i;
const RED = new Set(["failure", "cancelled", "timed_out"]);

// jobs: [{ name, conclusion, failureMessages: [string] }]
export function decideRerun({ attempt, jobs }) {
  if (attempt !== 1) return { rerun: false, reason: `attempt ${attempt}: already rerun once` };
  const red = jobs.filter((job) => RED.has(job.conclusion));
  if (red.length === 0) return { rerun: false, reason: "no failed or cancelled job" };
  const real = red.filter(
    (job) => job.failureMessages.length === 0 || !job.failureMessages.every((m) => CAPACITY_MESSAGE.test(m)),
  );
  if (real.length > 0) {
    return { rerun: false, reason: `not a capacity cancel: ${real.map((job) => `${job.name} (${job.conclusion})`).join(", ")}` };
  }
  return { rerun: true, reason: `capacity cancel: ${red.map((job) => job.name).join(", ")}` };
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

function main(argv) {
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const repo = opt("--repo");
  const run = opt("--run");
  const attempt = Number(opt("--attempt"));
  if (!repo || !run || !Number.isInteger(attempt)) {
    console.error("usage: ios-capacity-rerun.mjs --repo <owner/name> --run <id> --attempt <n> [--dry-run]");
    process.exit(2);
  }
  const decision = decideRerun({ attempt, jobs: readJobs(repo, run, attempt) });
  console.log(`run ${run} attempt ${attempt}: ${decision.rerun ? "rerun" : "leave"} (${decision.reason})`);
  if (decision.rerun && !argv.includes("--dry-run")) {
    ghApi(["-X", "POST", `repos/${repo}/actions/runs/${run}/rerun-failed-jobs`]);
    console.log(`run ${run}: failed and cancelled jobs rerun`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
