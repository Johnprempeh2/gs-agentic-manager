// Tests for scripts/greatstone-flaky-tests.mjs on fixture run data; gh and git
// are not called. fixtures/flaky-tests/log-failed-sample.txt holds lines from
// the real `gh run view --log-failed` of runs 48171378230 (serialized 3/4,
// vitest colours kept) and 48177136507 (runner TypeScript), plus one
// Playwright failure line written by hand.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  findFlips, formatReport, parseArgs, parseFailedTests, resolveTestPath,
} from "./greatstone-flaky-tests.mjs";

const sampleLog = readFileSync(new URL("./fixtures/flaky-tests/log-failed-sample.txt", import.meta.url), "utf8");

const mystery = {
  job: "Tests (serialized 3/4)",
  pkg: "@greatstone/server",
  file: "src/__tests__/refuse-mystery-blocks-routes.test.ts",
  name: "GRE-2329: the issues API refuses mystery blocks > moves a task to blocked when an existing blocker is still open",
};
const transport = {
  job: "Tests (runner TypeScript)",
  pkg: null,
  file: "src/live/runnerd-codex-transport.test.ts",
  name: "preserves old warm-attach authority and event ownership across lost-ack",
};
const paths = {
  packageDirs: { "@greatstone/server": "server" },
  trackedFiles: ["server/src/__tests__/refuse-mystery-blocks-routes.test.ts", "packages/paperclip-runner/src/live/runnerd-codex-transport.test.ts"],
};
const resolvePath = (t) => resolveTestPath(t, paths);
const MYSTERY_PATH = "server/src/__tests__/refuse-mystery-blocks-routes.test.ts";

const failed = (id, sha, at, failures, jobs = {}) => ({ id, attempt: 1, sha, at, conclusion: "failure", failures, jobs });
const passed = (id, sha, at) => ({ id, attempt: 1, sha, at, conclusion: "success" });

test("parses vitest (with and without a package) and Playwright failures from a --log-failed text", () => {
  const found = parseFailedTests(sampleLog);
  assert.deepEqual(found, [
    mystery,
    transport,
    { job: "Core journeys (e2e)", pkg: null, file: "tests/e2e/board.spec.ts", name: "board > opens a task" },
  ]);
});

test("a log with no FAIL line names no test", () => {
  assert.deepEqual(parseFailedTests("Build\tUNKNOWN STEP\t2026-12-08T07:46:10Z error TS2322: Type 'x' is not assignable\n"), []);
});

test("resolves a test file to its repo path by package, or by a unique tracked path", () => {
  assert.equal(resolveTestPath(mystery, paths), MYSTERY_PATH);
  assert.equal(resolveTestPath(transport, paths), "packages/paperclip-runner/src/live/runnerd-codex-transport.test.ts");
  assert.equal(resolveTestPath({ pkg: null, file: "src/unknown.test.ts" }, paths), "src/unknown.test.ts");
});

test("a flip is listed: failed on one commit, its job passed on a later commit that did not touch the test file", () => {
  // The 8 Dec runs: 8b509da99 fails on the mystery-blocks test; ca7ce02fe
  // fails on a runner test but its serialized 3/4 job passes.
  const runs = [
    passed(48166432168, "b671134d5", "2026-12-08T21:32:55Z"),
    failed(48171378230, "8b509da99", "2026-12-08T21:59:42Z", [mystery], { "Tests (serialized 3/4)": "failure" }),
    failed(48176283572, "ca7ce02fe", "2026-12-08T22:25:54Z", [transport], { "Tests (serialized 3/4)": "success", "Tests (runner TypeScript)": "failure" }),
    passed(48189060774, "b4518027b", "2026-12-08T23:41:18Z"),
  ];
  const diffs = { "8b509da99..ca7ce02fe": ["server/src/routes/imessage.ts"], "ca7ce02fe..b4518027b": ["server/src/services/x.ts"] };
  const report = findFlips({ runs, changedFiles: (a, b) => diffs[`${a}..${b}`] ?? [], resolvePath });

  assert.equal(report.flips.length, 2);
  const flip = report.flips.find((f) => f.file === MYSTERY_PATH);
  assert.equal(flip.name, mystery.name);
  assert.deepEqual(flip.failingRuns.map((r) => r.id), [48171378230]);
  assert.equal(flip.lastFailure, "2026-12-08T21:59:42Z");
  assert.deepEqual(flip.passingRuns.map((r) => r.id), [48176283572]);
  assert.deepEqual(report.fixed, []);

  const text = formatReport(report, { days: 7, branch: "main", runCount: runs.length, failedCount: 2 });
  assert.match(text, /refuse-mystery-blocks-routes\.test\.ts/);
  assert.match(text, /failing runs: +48171378230 @ 8b509da99/);
});

test("a failure fixed by a change to the test file is not listed", () => {
  const runs = [
    failed(1, "aaa", "2026-12-08T10:00:00Z", [mystery], { "Tests (serialized 3/4)": "failure" }),
    passed(2, "bbb", "2026-12-08T11:00:00Z"),
  ];
  const report = findFlips({ runs, changedFiles: () => ["server/src/__tests__/refuse-mystery-blocks-routes.test.ts"], resolvePath });
  assert.deepEqual(report.flips, []);
  assert.equal(report.fixed.length, 1);
  assert.equal(report.fixed[0].file, MYSTERY_PATH);
});

test("no failures gives an empty list", () => {
  const runs = [passed(1, "aaa", "2026-12-08T10:00:00Z"), passed(2, "bbb", "2026-12-08T11:00:00Z")];
  const report = findFlips({ runs, changedFiles: () => { throw new Error("no diff needed"); }, resolvePath });
  assert.deepEqual(report, { flips: [], fixed: [], stillFailing: [], unnamed: [] });
  assert.match(formatReport(report, { days: 7, branch: "main", runCount: 2, failedCount: 0 }), /No test failed and then passed/);
});

test("a later run whose own job for the test failed again, or did not run, is not a pass", () => {
  const runs = [
    failed(1, "aaa", "2026-12-08T10:00:00Z", [mystery], { "Tests (serialized 3/4)": "failure" }),
    failed(2, "bbb", "2026-12-08T11:00:00Z", [mystery], { "Tests (serialized 3/4)": "failure" }),
    failed(3, "ccc", "2026-12-08T12:00:00Z", [transport], { "Tests (serialized 3/4)": "skipped" }),
  ];
  const report = findFlips({ runs, changedFiles: () => [], resolvePath });
  assert.deepEqual(report.flips, []);
  assert.equal(report.stillFailing.length, 2);
  assert.deepEqual(report.stillFailing.find((f) => f.file === MYSTERY_PATH).failingRuns.map((r) => r.id), [1, 2]);
});

test("a failed attempt then a passing rerun of the same commit is a flip; failed runs with no test name are kept apart", () => {
  const runs = [
    { ...failed(7, "aaa", "2026-12-08T10:00:00Z", [mystery], { "Tests (serialized 3/4)": "failure" }), attempt: 1 },
    { ...passed(7, "aaa", "2026-12-08T10:40:00Z"), attempt: 2 },
    failed(8, "bbb", "2026-12-08T11:00:00Z", []),
  ];
  const report = findFlips({ runs, changedFiles: () => { throw new Error("same commit: no diff"); }, resolvePath });
  assert.equal(report.flips.length, 1);
  assert.deepEqual(report.flips[0].passingRuns, [{ id: 7, attempt: 2, sha: "aaa", at: "2026-12-08T10:40:00Z" }]);
  assert.deepEqual(report.unnamed.map((r) => r.id), [8]);
  assert.match(formatReport(report, { days: 1, branch: "main", runCount: 3, failedCount: 2 }), /passed in: +7 \(attempt 2\) @ aaa/);
});

test("parses the command line", () => {
  assert.deepEqual(parseArgs([]), { days: 7, json: false, repo: "Johnprempeh2/gs-agentic-manager", branch: "main", workflow: "fork-ci.yml" });
  assert.equal(parseArgs(["--days", "3", "--json"]).days, 3);
  assert.equal(parseArgs(["--json"]).json, true);
  assert.throws(() => parseArgs(["--days", "0"]), /positive/);
  assert.throws(() => parseArgs(["--post"]), /unknown argument/);
});
