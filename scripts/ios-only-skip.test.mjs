// Tests for scripts/ios-only-skip.mjs, the iOS-only skip of Fork CI and Windows
// CI. A fake GitHub API answers from a table, so nothing reaches GitHub.
//
//   node --test scripts/ios-only-skip.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPARE_FILE_LIMIT, decide, FULL_JOBS, MAX_GREEN_RUNS } from "./ios-only-skip.mjs";
import { checkOnce, judgeJobs, WORKFLOW_PATH } from "./greatstone-github-gate.mjs";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const workflowText = (file) => readFileSync(join(scriptsDir, "..", ".github", "workflows", file), "utf8");
const sha = (c) => c.repeat(40);
const [GREEN_HEAD, HEAD, BASE, OTHER_BASE, GREEN_MERGE, MERGE] = ["a", "b", "c", "d", "e", "f"].map(sha);
const job = (name, conclusion = "success", id = 7) => ({ id, name, status: "completed", conclusion });
const fullJobs = (workflow) => [job("Already tested"), ...FULL_JOBS[workflow].map((name) => job(name))];
// What GitHub reports for a skip: an unexpanded matrix job, and a green result job.
const skippedForkJobs = () => [
  job("Already tested"), job("Rebrand and workflow guard"), job("Fork CI"),
  ...["Typecheck", "Build", "Tests (runner TypeScript)", "Tests (server security)", "Core journeys (e2e)", "Tests (${{ matrix.label }})"].map((name) => job(name, "skipped")),
];
const greenRun = (extra = {}) => ({ id: 1, status: "completed", conclusion: "success", head_sha: GREEN_HEAD, created_at: "2027-01-02T03:54:17Z", html_url: "https://x/runs/1", ...extra });
const ios = (n) => Array.from({ length: n }, (_, i) => ({ filename: `ios/App/F${i}.swift` }));

/** A draft pull request with server files, a green full run on GREEN_HEAD and only ios/ files since. */
function scene(workflow = "fork-ci.yml") {
  const pr = { number: 1516, draft: true, changed_files: 2, head: { ref: "claude/a b", sha: HEAD } };
  const table = {
    "pulls/1516/files?per_page=100&page=1": [{ filename: "server/src/a.ts" }, { filename: "ios/b.swift" }],
    "pulls/1516": { draft: true },
    [`actions/workflows/${workflow}/runs?branch=claude%2Fa%20b&event=pull_request&status=success&per_page=${MAX_GREEN_RUNS}`]: { workflow_runs: [greenRun()] },
    "actions/runs/1/jobs?filter=latest&per_page=100": { jobs: fullJobs(workflow) },
    "actions/jobs/7/logs": `[command]git -c protocol.version=2 fetch --no-tags --depth=2 origin +${GREEN_MERGE}:refs/remotes/pull/1516/merge\n`,
    [`git/commits/${GREEN_MERGE}`]: { parents: [{ sha: BASE }, { sha: GREEN_HEAD }] },
    [`git/commits/${MERGE}`]: { parents: [{ sha: BASE }, { sha: HEAD }] },
    "issues/1516/events?per_page=100&page=1": [],
    [`compare/${GREEN_HEAD}...${HEAD}`]: { status: "ahead", ahead_by: 33, behind_by: 0, files: ios(60) },
  };
  const calls = [];
  const api = (path) => {
    const key = path.replace("repos/{repo}/", "");
    calls.push(key);
    return table[key] ?? null;
  };
  const input = { workflow, eventName: "pull_request", event: { pull_request: pr }, mergeSha: MERGE };
  return { pr, table, calls, api, input, runsKey: Object.keys(table)[2], compare: table[`compare/${GREEN_HEAD}...${HEAD}`], decide: () => decide(api, input) };
}
function runsInFull(s, reason) {
  const result = s.decide();
  assert.equal(result.skip, false, result.reason);
  assert.match(result.reason, reason);
}

test("a pull request with only ios/ files skips, draft or not", () => {
  const s = scene();
  s.pr.draft = false;
  s.table["pulls/1516/files?per_page=100&page=1"] = [{ filename: "ios/a.swift" }, { filename: "ios/b.swift", previous_filename: "ios/old.swift" }];
  assert.deepEqual(s.decide(), { skip: true, reason: "All 2 changed files are under ios/" });
  // A file moved into ios/ and a list shorter than the pull request's own count do not.
  s.table["pulls/1516/files?per_page=100&page=1"][1].previous_filename = "ui/old.swift";
  runsInFull(s, /not a draft/);
  s.table["pulls/1516/files?per_page=100&page=1"] = [{ filename: "ios/a.swift" }];
  runsInFull(s, /not a draft/);
});

test("the pull request's file list is read over all its pages", () => {
  const s = scene();
  s.pr.changed_files = 101;
  s.table["pulls/1516/files?per_page=100&page=1"] = ios(100);
  s.table["pulls/1516/files?per_page=100&page=2"] = [{ filename: "ios/last.swift" }];
  assert.match(s.decide().reason, /^All 101 changed files/);
  s.table["pulls/1516/files?per_page=100&page=2"] = [{ filename: "server/last.ts" }];
  assert.match(s.decide().reason, /since the green full run/);
});

for (const workflow of Object.keys(FULL_JOBS)) {
  test(`${workflow}: only ios/ files since the newest full green run skips, and names the run and its head`, () => {
    const s = scene(workflow);
    assert.deepEqual(s.decide(), { skip: true, reason: `All 60 files changed since the green full run https://x/runs/1 (head ${GREEN_HEAD}) are under ios/` });
    // Its own workflow's runs only: Windows CI does not lean on a green Fork CI run.
    assert.ok(s.calls.filter((c) => c.startsWith("actions/workflows/")).every((c) => c.startsWith(`actions/workflows/${workflow}/`)));
  });
}

test("a file outside ios/ since the green run runs in full, also as the old name of a rename", () => {
  const s = scene();
  s.compare.files.push({ filename: "server/src/a.ts" });
  runsInFull(s, /^server\/src\/a\.ts changed since/);
  s.compare.files[60] = { filename: "ios/moved.ts", previous_filename: "server/src/moved.ts" };
  runsInFull(s, /^ios\/moved\.ts changed since/);
  s.compare.files[60] = { filename: "ios-notes.md" };
  runsInFull(s, /^ios-notes\.md changed since/);
});

test("not a draft, or left draft while the run waited: full", () => {
  const s = scene();
  s.pr.draft = false; // the ready_for_review event, and every later push
  runsInFull(s, /not a draft/);
  s.pr.draft = true;
  s.table["pulls/1516"] = { draft: false };
  runsInFull(s, /not a draft/);
  delete s.table["pulls/1516"];
  runsInFull(s, /not a draft/);
});

test("a changed base commit or base branch since the green run: full", () => {
  const s = scene();
  s.table[`git/commits/${MERGE}`] = { parents: [{ sha: OTHER_BASE }, { sha: HEAD }] };
  runsInFull(s, /base commit changed since .* \(ccccccccc to ddddddddd\)/);
  s.table[`git/commits/${MERGE}`] = { parents: [{ sha: BASE }, { sha: HEAD }] };
  const events = "issues/1516/events?per_page=100&page=1";
  s.table[events] = [{ event: "base_ref_changed", created_at: "2027-01-02T05:00:00Z" }];
  runsInFull(s, /base branch changed since/);
  s.table[events] = [{ event: "base_ref_changed", created_at: "2027-01-01T05:00:00Z" }, { event: "labeled", created_at: "2027-01-02T05:00:00Z" }];
  assert.equal(s.decide().skip, true, "a change before the green run does not count");
  delete s.table[events];
  runsInFull(s, /events cannot be read/);
});

test("the base comes from the tested merge commit, never from the run's live pull_requests field", () => {
  const s = scene();
  s.table[s.runsKey].workflow_runs = [greenRun({ pull_requests: [{ number: 1516, base: { sha: BASE } }] })];
  s.table[`git/commits/${GREEN_MERGE}`] = { parents: [{ sha: OTHER_BASE }, { sha: GREEN_HEAD }] };
  runsInFull(s, /base commit changed/);
  s.table[`git/commits/${GREEN_MERGE}`] = null;
  runsInFull(s, /merge commits cannot be read/);
  s.table["actions/jobs/7/logs"] = `git fetch origin +${GREEN_MERGE}:refs/remotes/pull/99/merge\n`;
  runsInFull(s, /does not show that it tested this pull request/);
  delete s.table["actions/jobs/7/logs"];
  runsInFull(s, /does not show that it tested this pull request/);
});

test("a skipped green run is passed over: the compare starts at the older full run, and only skips means full", () => {
  const s = scene();
  const skip = greenRun({ id: 2, head_sha: sha("9"), created_at: "2027-01-02T06:00:00Z", html_url: "https://x/runs/2" });
  s.table[s.runsKey].workflow_runs = [skip, greenRun()];
  s.table["actions/runs/2/jobs?filter=latest&per_page=100"] = { jobs: skippedForkJobs() };
  assert.match(s.decide().reason, new RegExp(`runs/1 \\(head ${GREEN_HEAD}\\)`));
  s.table[s.runsKey].workflow_runs = [skip];
  runsInFull(s, /no green full run/);
  s.table[s.runsKey].workflow_runs = [];
  runsInFull(s, /no green full run/);
  delete s.table[s.runsKey];
  runsInFull(s, /no green full run/);
});

test("windows-ci.yml: a skipped green run is not a full one", () => {
  const s = scene("windows-ci.yml");
  s.table["actions/runs/1/jobs?filter=latest&per_page=100"] = { jobs: [job("Already tested"), ...FULL_JOBS["windows-ci.yml"].map((name) => job(name, "skipped"))] };
  runsInFull(s, /no green full run/);
});

test("a compare that cannot be read, is cut off, is empty or is not plainly ahead: full", () => {
  const key = `compare/${GREEN_HEAD}...${HEAD}`;
  const cases = [
    [null, /cannot be read/],
    [{ status: "ahead", behind_by: 0 }, /cannot be read/],
    [{ status: "ahead", behind_by: 0, files: ios(COMPARE_FILE_LIMIT) }, /300 file limit/],
    [{ status: "ahead", behind_by: 0, files: [] }, /no file changed/],
    [{ status: "diverged", behind_by: 2, files: ios(1) }, /not plainly ahead .*diverged/],
    [{ status: "behind", behind_by: 2, files: ios(1) }, /not plainly ahead/],
    [{ status: "identical", behind_by: 0, files: [] }, /not plainly ahead/],
  ];
  for (const [answer, reason] of cases) {
    const s = scene();
    s.table[key] = answer;
    runsInFull(s, reason);
  }
  const s = scene();
  s.table[key] = { status: "ahead", behind_by: 0, files: ios(COMPARE_FILE_LIMIT - 1) };
  assert.equal(s.decide().skip, true);
});

test("a push, a nightly and a manual run are full, and ask GitHub nothing", () => {
  for (const eventName of ["push", "schedule", "workflow_dispatch"]) {
    const s = scene();
    s.input.eventName = eventName;
    runsInFull(s, new RegExp(`a ${eventName} run is always full`));
    assert.deepEqual(s.calls, []);
  }
});

test("a network error or an unknown workflow: full", () => {
  const s = scene();
  assert.deepEqual(decide(() => { throw new Error("no network"); }, s.input), { skip: false, reason: "GitHub could not be asked: no network" });
  assert.equal(decide(s.api, { ...s.input, workflow: "ios.yml" }).skip, false);
});

test("the command writes the output and the summary, and exits 0 when it cannot tell", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ios-only-skip-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name, text = "") => { writeFileSync(join(dir, name), text); return join(dir, name); };
  const s = scene();
  const gh = file("gh", `#!/usr/bin/env node
const table = ${JSON.stringify(s.table)};
const value = table[process.argv.at(-1).replace("repos/o/r/", "")];
if (value === undefined) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
process.stdout.write(typeof value === "string" ? value : JSON.stringify(value));
`);
  chmodSync(gh, 0o755);
  const run = (env) => {
    const [output, summary] = [file("output"), file("summary")];
    const r = spawnSync(process.execPath, [join(scriptsDir, "ios-only-skip.mjs"), "fork-ci.yml"], {
      encoding: "utf8",
      env: { ...process.env, GSAM_GH_BIN: gh, GITHUB_REPOSITORY: "o/r", GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: file("event.json", JSON.stringify(s.input.event)), GITHUB_SHA: MERGE, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env },
    });
    return { status: r.status, output: readFileSync(output, "utf8"), summary: readFileSync(summary, "utf8") };
  };
  const skip = run({});
  assert.deepEqual([skip.status, skip.output], [0, "ios_only=true\n"]);
  assert.match(skip.summary, new RegExp(`https://x/runs/1 \\(head ${GREEN_HEAD}\\)`));
  for (const env of [{ GSAM_GH_BIN: join(dir, "none") }, { GITHUB_EVENT_PATH: join(dir, "none") }, { GITHUB_EVENT_NAME: "push" }]) {
    assert.deepEqual(run(env), { status: 0, output: "ios_only=false\n", summary: "" });
  }
});

test("the release gate does not count a skipped run as green", () => {
  const verdict = judgeJobs(skippedForkJobs());
  assert.equal(verdict.state, "incomplete");
  // Same files as the merge, a green conclusion, but no Tests lanes: not releasable.
  const answers = {
    [`actions/runs?head_sha=${MERGE}&per_page=50`]: { workflow_runs: [] },
    [`git/commits/${MERGE}`]: { tree: { sha: "tree" } },
    [`commits/${MERGE}/pulls`]: [{ number: 1516, head: { sha: HEAD } }],
    [`actions/runs?head_sha=${HEAD}&per_page=50`]: { workflow_runs: [greenRun({ event: "pull_request", path: WORKFLOW_PATH, head_sha: HEAD })] },
    "actions/runs/1/jobs?filter=latest&per_page=100": { jobs: skippedForkJobs() },
  };
  const result = checkOnce((path) => answers[path.replace("repos/{repo}/", "")] ?? null, MERGE);
  assert.equal(result.state, "pending");
  assert.match(result.message, /no full Fork CI run has passed/);
});

test("the workflows: every FULL_JOBS name is a job, each asks for its own runs, and leaving draft starts a run", () => {
  for (const [file, names] of Object.entries(FULL_JOBS)) {
    const yml = workflowText(file);
    const jobNames = new Set([...yml.matchAll(/^    name: (.+)$/gm)].map((m) => m[1].trim()));
    for (const name of names) {
      const lane = /^Tests \((.+)\)$/.exec(name)?.[1];
      assert.ok(jobNames.has(name) || yml.includes(`- { label: "${lane}", mode:`), `${file}: ${name}`);
    }
    assert.ok(yml.includes(`node scripts/ios-only-skip.mjs ${file}`), file);
    assert.match(yml, /  pull_request:\n(?:    #.*\n)*    types: \[opened, synchronize, reopened, ready_for_review\]\n/, file);
  }
  // Every heavy Windows job waits for the answer, and still runs when there is none.
  const windows = workflowText("windows-ci.yml");
  assert.equal(windows.match(/^    needs: dedupe\n    if: \$\{\{ !cancelled\(\) && needs\.dedupe\.outputs\.ios_only != 'true'/gm)?.length, FULL_JOBS["windows-ci.yml"].length);
});
