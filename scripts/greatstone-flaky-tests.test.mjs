// Tests for scripts/greatstone-flaky-tests.mjs on fixture run data; gh and git
// are not called. fixtures/flaky-tests/log-failed-sample.txt holds lines from
// the real `gh run view --log-failed` of runs 48171378230 (serialized 3/4,
// vitest colours kept) and 48177136507 (runner TypeScript), plus one
// Playwright failure line written by hand. ios-log-failed-sample.txt holds
// lines from the real --log-failed of iOS run 50648299387 (20 Dec, Swift
// Testing; GRE-9419).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  findFlips, formatReport, ghWithRetry, loadRuns, parseArgs, parseFailedTests, resolveTestPath,
} from "./greatstone-flaky-tests.mjs";

const sampleLog = readFileSync(new URL("./fixtures/flaky-tests/log-failed-sample.txt", import.meta.url), "utf8");
const iosLog = readFileSync(new URL("./fixtures/flaky-tests/ios-log-failed-sample.txt", import.meta.url), "utf8");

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

const IOS_JOB = "Build and test (iPhone simulator)";
const chatNames = { job: IOS_JOB, pkg: null, file: "ChatNamesTests.swift", name: "oneListCallNamesManyChats()", swift: true };
const launchSettles = { job: IOS_JOB, pkg: null, file: null, name: "launchSettles()", swift: true };

test("parses Swift Testing failures from the iOS --log-failed text, not passes, suites or the run total", () => {
  assert.deepEqual(parseFailedTests(iosLog), [launchSettles, chatNames]);
});

test("Swift Testing: a parameterised test, a display name, and a file named only on a later line", () => {
  const log = [
    `${IOS_JOB}\tUNKNOWN STEP\t2026-12-20T16:24:11.5Z ✘ Test decodes(kind:) with 3 test cases failed after 0.2 seconds with 1 issue.`,
    `${IOS_JOB}\tUNKNOWN STEP\t2026-12-20T16:24:11.5Z \u200b✘ Test "Sends once" failed after 0.1 seconds with 1 issue.`,
    `${IOS_JOB}\tUNKNOWN STEP\t2026-12-20T16:24:11.6Z ✘ Test "Sends once" recorded an issue at OutboxTests.swift:12:5: Expectation failed`,
  ].join("\n");
  assert.deepEqual(parseFailedTests(log), [
    { job: IOS_JOB, pkg: null, file: null, name: "decodes(kind:)", swift: true },
    { job: IOS_JOB, pkg: null, file: "OutboxTests.swift", name: '"Sends once"', swift: true },
  ]);
});

test("ios/scripts/ci-failing-tests.sh keeps the failures that ios.yml's tail -300 cuts off, and they parse (GRE-9427)", () => {
  // Like main run 50716779017: the failures come early, then over 300 more lines.
  const xcodebuildLog = [
    "◇ Test oneListCallNamesManyChats() started.",
    "✘ Test oneListCallNamesManyChats() recorded an issue at ChatNamesTests.swift:97:9: Expectation failed: (transport.sent.count → 3) == 2",
    "✘ Test oneListCallNamesManyChats() failed after 34.661 seconds with 1 issue.",
    "​􀢄 Test launchSettles() failed after 34.689 seconds with 1 issue.",
    "/ios/GSAMTests/OldTests.swift:12: error: -[GSAMTests.OldTests testOld] : XCTAssertTrue failed",
    "Test Case '-[GSAMTests.OldTests testOld]' failed (0.010 seconds).",
    ...Array.from({ length: 400 }, (_, i) => `✔ Test passing${i}() passed after 0.001 seconds.`),
    "✘ Test run with 403 tests in 1 suite failed after 35.000 seconds with 2 issues.",
    "** TEST FAILED **",
  ].join("\n") + "\n";
  const dir = mkdtempSync(join(tmpdir(), "ios-failing-tests-"));
  try {
    const logPath = join(dir, "xcodebuild.log");
    writeFileSync(logPath, xcodebuildLog);
    const tail = spawnSync("bash", ["-c", `grep -E "error:|warning:|Test |passed|failed|\\*\\* " "${logPath}" | tail -300`], { encoding: "utf8" });
    assert.doesNotMatch(tail.stdout, /oneListCallNamesManyChats|launchSettles|testOld/);

    const script = fileURLToPath(new URL("../ios/scripts/ci-failing-tests.sh", import.meta.url));
    const res = spawnSync("bash", [script, logPath], { encoding: "utf8" });
    assert.equal(res.status, 0);
    const printed = res.stdout.split("\n");
    for (const line of xcodebuildLog.split("\n").slice(1, 6)) assert.ok(printed.includes(line), `missing: ${line}`);
    assert.ok(!printed.some((line) => line.startsWith("✔") || line.startsWith("◇")));

    const asLogFailed = res.stdout.split("\n").map((line) => `${IOS_JOB}\tUNKNOWN STEP\t2026-12-21T02:48:00.0Z ${line}`).join("\n");
    assert.deepEqual(parseFailedTests(asLogFailed), [chatNames, launchSettles]);

    writeFileSync(logPath, "✔ Test passing() passed after 0.001 seconds.\n** TEST SUCCEEDED **\n");
    const clean = spawnSync("bash", [script, logPath], { encoding: "utf8" });
    assert.equal(clean.status, 0);
    assert.match(clean.stdout, /\(no failing-test lines\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolves a Swift test by the file the log names, or by the one file that declares it", () => {
  const swiftPaths = {
    trackedFiles: ["ios/GSAMTests/ChatNamesTests.swift", "ios/GSAMTests/LaunchGuardTests.swift"],
    swiftFilesDeclaring: (name) => (name === "launchSettles()" ? ["ios/GSAMTests/LaunchGuardTests.swift"] : []),
  };
  assert.equal(resolveTestPath(chatNames, swiftPaths), "ios/GSAMTests/ChatNamesTests.swift");
  assert.equal(resolveTestPath(launchSettles, swiftPaths), "ios/GSAMTests/LaunchGuardTests.swift");
  assert.equal(resolveTestPath({ ...launchSettles, name: "nowhere()" }, swiftPaths), "(no .swift file named in the log)");
});

test("the 20 Dec iOS failure is listed like a vitest flip; a test whose file changed is fixed", () => {
  // Run 50648299387 failed on two tests; 50685335184 passed. The diff touched
  // LaunchGuardTests.swift but not ChatNamesTests.swift.
  const runs = [
    failed(50648299387, "f9fcc3db13a1", "2026-12-20T16:09:07Z", parseFailedTests(iosLog), { [IOS_JOB]: "failure" }),
    passed(50685335184, "3ddb600af123", "2026-12-20T21:57:27Z"),
  ];
  const report = findFlips({
    runs,
    changedFiles: () => ["ios/GSAMTests/LaunchGuardTests.swift", "ios/GSAM/API/Models.swift"],
    resolvePath: (t) => resolveTestPath(t, {
      trackedFiles: ["ios/GSAMTests/ChatNamesTests.swift"],
      swiftFilesDeclaring: () => ["ios/GSAMTests/LaunchGuardTests.swift"],
    }),
  });
  assert.deepEqual(report.flips.map((f) => [f.name, f.file]), [["oneListCallNamesManyChats()", "ios/GSAMTests/ChatNamesTests.swift"]]);
  assert.deepEqual(report.fixed.map((f) => f.name), ["launchSettles()"]);

  const text = formatReport(report, { days: 7, branch: "main", runCount: 2, failedCount: 1, label: "iOS" });
  assert.equal(text.split("\n").slice(0, 7).join("\n"), [
    "iOS on main, last 7 days: 2 runs, 1 failed.",
    "1 test(s) failed and then passed with no change to the test file:",
    "",
    "- oneListCallNamesManyChats()",
    "  file:          ios/GSAMTests/ChatNamesTests.swift",
    "  failing runs:  50648299387 @ f9fcc3db1",
    "  last failure:  2026-12-20T16:09:07Z",
  ].join("\n"));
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
  assert.deepEqual(report, { flips: [], fixed: [], stillFailing: [], unnamed: [], unread: [] });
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

// ---- gh reads (GRE-7934): one dropped log stream must not stop the report ----

const STREAM_ERROR = "Command failed: gh run view 48171378230 --log-failed\nstream error: stream ID 1; CANCEL; received from peer";
const LISTED = [
  { databaseId: 48171378230, headSha: "8b509da99", status: "completed", conclusion: "failure", createdAt: "2026-12-08T21:59:40Z", startedAt: "2026-12-08T21:59:42Z", attempt: 1 },
  { databaseId: 48176283572, headSha: "ca7ce02fe", status: "completed", conclusion: "failure", createdAt: "2026-12-08T22:25:50Z", startedAt: "2026-12-08T22:25:54Z", attempt: 1 },
  { databaseId: 48189060774, headSha: "b4518027b", status: "completed", conclusion: "success", createdAt: "2026-12-08T23:41:10Z", startedAt: "2026-12-08T23:41:18Z", attempt: 1 },
];
const LOGS = {
  48171378230: sampleLog.split("\n").filter((l) => l.includes("refuse-mystery-blocks")).join("\n"),
  48176283572: sampleLog.split("\n").filter((l) => l.includes("runnerd-codex-transport")).join("\n"),
};
const JOBS = {
  48171378230: [{ name: "Tests (serialized 3/4)", conclusion: "failure" }],
  48176283572: [{ name: "Tests (serialized 3/4)", conclusion: "success" }, { name: "Tests (runner TypeScript)", conclusion: "failure" }],
};
const OPTS = { repo: "o/r", branch: "main", workflow: "fork-ci.yml", days: 7, now: new Date("2026-12-09T01:00:00Z") };

/** A fake `gh`: `logFailures` = how many times the log read of run 48171378230 throws first. */
function fakeGh({ logFailures }) {
  const calls = [];
  let left = logFailures;
  const exec = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "run" && args[1] === "list") return JSON.stringify(LISTED);
    const id = args[2];
    if (args.includes("--log-failed")) {
      if (id === "48171378230" && left > 0) {
        left -= 1;
        throw new Error(STREAM_ERROR);
      }
      return LOGS[id];
    }
    if (args.includes("jobs")) return JSON.stringify({ jobs: JOBS[id] });
    throw new Error(`unexpected gh call: ${args.join(" ")}`);
  };
  return { exec, calls };
}

test("a gh read that fails once is retried, and the report is whole", () => {
  const { exec, calls } = fakeGh({ logFailures: 1 });
  const pauses = [];
  const warnings = [];
  const runs = loadRuns(OPTS, { gh: ghWithRetry(exec, { pause: (ms) => pauses.push(ms) }), warn: (m) => warnings.push(m) });

  assert.equal(calls.filter((c) => c.startsWith("run view 48171378230") && c.endsWith("--log-failed")).length, 2);
  assert.deepEqual(pauses, [2000]);
  assert.deepEqual(warnings, []);
  assert.equal(runs.some((r) => r.unread), false);
  const report = findFlips({ runs, changedFiles: () => [], resolvePath });
  assert.equal(report.flips.length, 2);
  assert.deepEqual(report.unread, []);
});

test("a gh read that always fails gives a warning naming the run, the rest of the report, and lists the run as unread", () => {
  const { exec, calls } = fakeGh({ logFailures: Infinity });
  const warnings = [];
  const runs = loadRuns(OPTS, { gh: ghWithRetry(exec, { pause: () => {} }), warn: (m) => warnings.push(m) });

  // Tried twice, then given up; the other runs are still read.
  assert.equal(calls.filter((c) => c.startsWith("run view 48171378230") && c.endsWith("--log-failed")).length, 2);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^could not read run 48171378230: Command failed/);
  assert.equal(runs.length, 3);

  const report = findFlips({ runs, changedFiles: () => [], resolvePath });
  assert.deepEqual(report.unread.map((r) => r.id), [48171378230]);
  assert.deepEqual(report.unnamed, [], "an unread run is not a run with no test name");
  assert.deepEqual(report.flips.map((f) => f.file), ["packages/paperclip-runner/src/live/runnerd-codex-transport.test.ts"]);
  assert.match(formatReport(report, { days: 7, branch: "main", runCount: 3, failedCount: 2 }), /Could not read \(gh failed twice; not counted\): 48171378230/);
});

test("the command exits 0 with a warning and the report when one run's log cannot be read (text and --json)", () => {
  // A fake `gh` on PATH: the log of run 111 always fails; everything else answers.
  const dir = mkdtempSync(join(tmpdir(), "flaky-gh-"));
  try {
    const fake = join(dir, "gh");
    writeFileSync(fake, `#!/usr/bin/env node
const args = process.argv.slice(2);
const out = (v) => process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
if (args[0] === "run" && args[1] === "list" && args.includes("ios.yml")) out([]);
else if (args[0] === "run" && args[1] === "list") out([
  { databaseId: 111, headSha: "aaa", status: "completed", conclusion: "failure", createdAt: "2026-12-08T10:00:00Z", startedAt: "2026-12-08T10:00:00Z", attempt: 1 },
  { databaseId: 222, headSha: "aaa", status: "completed", conclusion: "success", createdAt: "2026-12-08T11:00:00Z", startedAt: "2026-12-08T11:00:00Z", attempt: 1 },
]);
else if (args.includes("--log-failed")) { process.stderr.write("stream error: stream ID 1; CANCEL; received from peer\\n"); process.exit(1); }
else if (args.includes("jobs")) out({ jobs: [] });
else { process.stderr.write("unexpected: " + args.join(" ")); process.exit(1); }
`);
    chmodSync(fake, 0o755);
    const script = fileURLToPath(new URL("./greatstone-flaky-tests.mjs", import.meta.url));
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GS_FLAKY_RETRY_MS: "0" };

    const text = spawnSync(process.execPath, [script, "--days", "7"], { encoding: "utf8", env });
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stderr, /^warning: could not read run 111: /m);
    assert.doesNotMatch(text.stderr, /\n\s+at /, "no stack trace");
    assert.match(text.stdout, /2 runs, 1 failed/);
    assert.match(text.stdout, /Could not read \(gh failed twice; not counted\): 111/);
    assert.match(text.stdout, /\n\niOS on main, last 7 days: 0 runs, 0 failed\.\nNo test failed/);
    const noIos = spawnSync(process.execPath, [script, "--no-ios"], { encoding: "utf8", env });
    assert.doesNotMatch(noIos.stdout, /iOS/);

    const json = spawnSync(process.execPath, [script, "--json"], { encoding: "utf8", env });
    assert.equal(json.status, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout).unread, [{ id: 111, attempt: 1, sha: "aaa", at: "2026-12-08T10:00:00Z" }]);
    assert.equal(JSON.parse(json.stdout).ios.workflow, "ios.yml");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parses the command line", () => {
  assert.deepEqual(parseArgs([]), { days: 7, json: false, repo: "Johnprempeh2/gs-agentic-manager", branch: "main", workflow: "fork-ci.yml", ios: true });
  assert.equal(parseArgs(["--no-ios"]).ios, false);
  assert.equal(parseArgs(["--days", "3", "--json"]).days, 3);
  assert.equal(parseArgs(["--json"]).json, true);
  assert.throws(() => parseArgs(["--days", "0"]), /positive/);
  assert.throws(() => parseArgs(["--post"]), /unknown argument/);
});
