import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { matchS2Path, s2CheckNeeded } from "./s2-paths.mjs";
import { s2Budgets, summarize } from "./s2-check.mjs";
import { checkBudgets } from "./check.mjs";

test("UI and issue/board API changes need the S2 check", () => {
  for (const file of [
    "ui/src/pages/IssueDetail.tsx",
    "ui/src/components/IssuesList.tsx",
    "ui/index.html",
    "ui/vite.config.ts",
    "ui/package.json",
    "server/src/routes/issues.ts",
    "server/src/routes/issue-tree-control.ts",
    "server/src/routes/issues-checkout-wakeup.ts",
    "server/src/services/issues.ts",
    "server/src/middleware/auth.ts",
    "server/src/middleware/local-agent-process-boundary.ts",
    "tests/perf/issue-detail/issue-detail.perf.spec.ts",
    "tests/metrics-budgets/budgets.json",
    "./ui/src/App.tsx",
  ]) {
    assert.ok(matchS2Path(file), `${file} should need the check`);
  }
});

test("unrelated, test-only and doc-only changes do not", () => {
  for (const file of [
    "server/src/routes/agents.ts",
    "server/src/routes/board-chat.ts",
    "server/src/services/issue-liveness.ts",
    "server/src/routes/issues/nested.ts",
    "ui/src/pages/IssueDetail.test.tsx",
    "ui/src/components/Board.stories.tsx",
    "ui/src/__tests__/board.ts",
    "ui/README.md",
    "doc/GREATSTONE-WAY-OF-WORKING.md",
    "packages/shared/src/index.ts",
    "tests/perf/task-chat/scrollback.spec.ts",
    "tests/metrics-budgets/README.md",
    "notui/src/x.ts",
    "",
  ]) {
    assert.equal(matchS2Path(file), null, `${file} should not need the check`);
  }
});

test("a PR answer is yes when any one file matches, and lists why", () => {
  const yes = s2CheckNeeded(["doc/a.md", "ui/src/pages/Issues.tsx", "server/src/routes/agents.ts", ""]);
  assert.equal(yes.needed, true);
  assert.deepEqual(yes.matches, [{ file: "ui/src/pages/Issues.tsx", why: "UI code" }]);
  const no = s2CheckNeeded(["doc/a.md", "ui/src/x.test.ts"]);
  assert.deepEqual(no, { needed: false, matches: [] });
});

test("the S2 check judges only the S2 CI budgets and names what broke", () => {
  const config = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.json"), "utf8"));
  const selected = s2Budgets(config).budgets;
  assert.equal(selected.length, 9);
  assert.ok(selected.every((budget) => budget.number === "S2" && budget.input === "s2"));

  const stats = (medianMs, p95Ms) => ({ n: 20, medianMs, p95Ms });
  const report = (boardP95) => ({ measuredAt: new Date().toISOString(), s2: { unthrottled: {
    issueDetailWarmContentPaint: stats(170, 210),
    issueDetailWarmEarlyClickContentPaint: stats(320, 400),
    issueDetailColdContentPaint: stats(490, 600),
    boardColdReady: stats(470, boardP95),
    issueDetailWarmPageCodeRequests: { n: 20, median: 0, max: 0 },
    issueDetailWarmEarlyClickPageCodeRequests: { n: 20, median: 0, max: 0 },
  } } });
  const check = (data) => checkBudgets(s2Budgets(config), { group: "ci", readReport: () => data });

  const pass = check(report(560));
  assert.equal(pass.ok, true);
  assert.match(summarize(pass), /^S2 page-load check: PASS/);

  const over = check(report(1300));
  assert.equal(over.ok, false);
  assert.match(summarize(over), /^S2 page-load check: FAIL - over budget or not measured: board cold open p95\n/);
  assert.match(summarize(over), /OVER board cold open p95: 1300 ms \(limit 1120 ms; 1300 > max 1120\)/);

  // A task page fetched on click again (GRE-2761) fails even when times pass.
  const fetchedOnClick = report(560);
  fetchedOnClick.s2.unthrottled.issueDetailWarmPageCodeRequests = { n: 20, median: 121, max: 121 };
  const onClick = check(fetchedOnClick);
  assert.equal(onClick.ok, false);
  assert.match(summarize(onClick), /OVER issue detail warm open page-code requests: 121 \(limit 5; 121 > max 5\)/);

  // An early click (GRE-8409) slower than its limit fails on its own row.
  const slowEarlyClick = report(560);
  slowEarlyClick.s2.unthrottled.issueDetailWarmEarlyClickContentPaint = stats(500, 700);
  const early = check(slowEarlyClick);
  assert.equal(early.ok, false);
  assert.match(summarize(early), /OVER issue detail early-click open p95: 700 ms \(limit 670 ms; 700 > max 670\)/);

  // An early click that fetches the task page on click (GRE-8437) fails on its own row.
  const earlyFetched = report(560);
  earlyFetched.s2.unthrottled.issueDetailWarmEarlyClickPageCodeRequests = { n: 20, median: 6, max: 121 };
  const earlyOnClick = check(earlyFetched);
  assert.equal(earlyOnClick.ok, false);
  assert.match(summarize(earlyOnClick), /OVER issue detail early-click open page-code requests: 6 \(limit 5; 6 > max 5\)/);

  const missing = check({});
  assert.equal(missing.ok, false);
});

// Measures the S2 harness writes that no budget reads, each with the reason (GRE-8437).
const diagnosticOnly = {
  issueDetailWarmSettle: "How long the Issues list took to settle before the warm click; explains a slow warm open, is not one.",
  issueDetailWarmSettleCapped: "How many warm samples hit the settle cap; flags a harness wait, not a user-facing number.",
};

// Every key `buildMetricsSummary` writes per profile, read from the harness source
// so a new measure fails here until it gets a budget or a reason.
function harnessMeasureKeys() {
  const source = readFileSync(resolve(import.meta.dirname, "../perf/issue-detail/issue-detail.perf.spec.ts"), "utf8");
  const body = source.match(/function buildMetricsSummary[\s\S]*?return \[profile\.name, \{([\s\S]*?)\}\];/);
  assert.ok(body, "buildMetricsSummary shape changed; update harnessMeasureKeys");
  return [...body[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
}

test("every unthrottled S2 measure has a budget in both files or a diagnostic-only reason", () => {
  const keys = harnessMeasureKeys();
  assert.ok(keys.includes("issueDetailWarmEarlyClickPageCodeRequests") && keys.length >= 8, `read ${keys.join(", ")}`);
  for (const file of ["budgets.json", "budgets.keystone-host.json", "budgets.ci-runner.json"]) {
    const read = new Set(s2Budgets(JSON.parse(readFileSync(resolve(import.meta.dirname, file), "utf8"))).budgets
      .map((b) => b.path.match(/^s2\.unthrottled\.(\w+)\./)?.[1]));
    const unbudgeted = keys.filter((key) => !read.has(key) && !diagnosticOnly[key]);
    assert.deepEqual(unbudgeted, [], `${file}: measures with no budget path and no diagnosticOnly reason`);
  }
  for (const [key, reason] of Object.entries(diagnosticOnly)) {
    assert.ok(keys.includes(key), `diagnosticOnly lists ${key}, which the harness no longer writes`);
    assert.ok(reason.length > 0, `${key} needs a one-line reason`);
  }
});

test("the Keystone host calibration covers the same S2 budgets with written margins", () => {
  const shared = s2Budgets(JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.json"), "utf8"))).budgets;
  const host = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.keystone-host.json"), "utf8"));
  assert.ok(host.baselineRecorded.date && host.baselineRecorded.machine && host.baselineRecorded.command);
  assert.deepEqual(s2Budgets(host).budgets.map((b) => b.id), shared.map((b) => b.id));
  for (const budget of host.budgets) {
    const twin = shared.find((b) => b.id === budget.id);
    assert.equal(budget.path, twin.path, `${budget.id} measures the same thing`);
    assert.equal(budget.minSamples, twin.minSamples, `${budget.id} needs the same sample size`);
    assert.ok(budget.margin, `${budget.id} margin is written down`);
    assert.ok(budget.max > budget.baseline, `${budget.id} limit sits above its baseline`);
  }
  assert.ok(matchS2Path("tests/metrics-budgets/budgets.keystone-host.json"));
});

test("the CI-runner calibration covers every ci budget, or says why a row is left out (GRE-9251)", () => {
  const shared = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.json"), "utf8")).budgets.filter((b) => b.group === "ci");
  const runner = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.ci-runner.json"), "utf8"));
  assert.ok(runner.baselineRecorded.date && runner.baselineRecorded.machine && runner.baselineRecorded.command);
  const omitted = runner.omitted ?? {};
  for (const [id, reason] of Object.entries(omitted)) assert.ok(shared.some((b) => b.id === id) && reason.length > 0, `${id} needs a ci twin and a reason`);
  assert.deepEqual(runner.budgets.map((b) => b.id), shared.map((b) => b.id).filter((id) => !omitted[id]));
  for (const budget of runner.budgets) {
    const twin = shared.find((b) => b.id === budget.id);
    assert.equal(budget.group, "ci");
    assert.equal(budget.path, twin.path, `${budget.id} measures the same thing`);
    assert.equal(budget.minSamples, twin.minSamples, `${budget.id} needs the same sample size`);
    assert.ok(budget.margin && budget.baselineWindow, `${budget.id} margin and runs are written down`);
    assert.ok(budget.max > budget.baseline, `${budget.id} limit sits above its baseline`);
  }
});
