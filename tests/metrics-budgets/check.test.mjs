import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { NOT_ENOUGH_DATA, checkBudgets, checkOmitted, evaluateBudget, formatRow } from "./check.mjs";
import { hostLines, summarize } from "./s2-check.mjs";

const config = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.json"), "utf8"));

test("every budget records its baseline, margin and resulting limit", () => {
  for (const budget of config.budgets) {
    assert.ok(config.inputs[budget.input], `${budget.id} input`);
    assert.ok(["ci", "weekly"].includes(budget.group), `${budget.id} group`);
    assert.equal(typeof budget.baseline, "number", `${budget.id} baseline`);
    assert.ok(budget.margin, `${budget.id} margin is written down`);
    assert.ok((budget.max === undefined) !== (budget.min === undefined), `${budget.id} has exactly one limit`);
  }
  for (const number of ["R1", "R2", "S1", "S2"]) {
    assert.ok(config.budgets.some((budget) => budget.number === number), `${number} has a budget`);
  }
});

test("a value over the limit fails; at the limit passes", () => {
  const budget = { id: "b", number: "S2", path: "a.p95Ms", max: 100 };
  assert.equal(evaluateBudget(budget, { a: { p95Ms: 100 } }).status, "pass");
  assert.equal(evaluateBudget(budget, { a: { p95Ms: 101 } }).status, "fail");
  assert.equal(evaluateBudget({ ...budget, max: undefined, min: 0.5 }, { a: { p95Ms: 0.4 } }).status, "fail");
});

test("missing values, small samples and missing inputs fail closed", () => {
  const budget = { id: "b", number: "S1", path: "s1.p95Ms", samplesPath: "s1.n", minSamples: 10, max: 5 };
  assert.equal(evaluateBudget(budget, {}).status, "fail");
  assert.equal(evaluateBudget(budget, { s1: { p95Ms: 1, n: 9 } }).status, "fail");
  assert.equal(evaluateBudget(budget, { s1: { p95Ms: null, n: 10 } }).status, "fail");
  assert.equal(evaluateBudget({ ...budget, allowNull: true }, { s1: { p95Ms: null, n: 10 } }).status, "pass");
  const missing = checkBudgets({ inputs: { x: "does-not-exist.json" }, budgets: [{ ...budget, input: "x", group: "ci" }] }, { group: "ci" });
  assert.equal(missing.ok, false);
  assert.match(missing.results[0].reason, /missing input/);
  assert.equal(checkBudgets(config, { group: "no-such-group" }).ok, false, "selecting nothing is not a pass");
});

test("the committed CI budgets fail on a regressed S2 report and pass at baseline", () => {
  const regress = (file) => {
    const report = fixtureFor(file);
    if (file.endsWith(config.inputs.s2)) report.s2.unthrottled.boardColdReady.p95Ms *= 3;
    return report;
  };
  const result = checkBudgets(config, { group: "ci", readReport: regress });
  assert.equal(result.ok, false);
  assert.deepEqual(result.results.filter((entry) => entry.status === "fail").map((entry) => entry.id), ["s2-board-cold-p95-unthrottled"]);
  const baseline = checkBudgets(config, { group: "ci", readReport: fixtureFor });
  assert.equal(baseline.ok, true, JSON.stringify(baseline.results.filter((entry) => entry.status !== "pass")));
});

// A report holding exactly the committed baseline for every budget read from `file`.
function fixtureFor(file) {
  const report = { measuredAt: new Date().toISOString() };
  for (const budget of config.budgets.filter((entry) => file.endsWith(config.inputs[entry.input]))) {
    const set = (dotted, value) => {
      const keys = dotted.split(".");
      const leaf = keys.pop();
      keys.reduce((node, key) => (node[key] ??= {}), report)[leaf] = value;
    };
    set(budget.path, budget.baseline);
    if (budget.samplesPath) set(budget.samplesPath, budget.minSamples);
  }
  return report;
}

test("the committed R2 budgets judge the platform rate, not login refusals, and floor the unattended share", () => {
  const r2 = config.budgets.filter((budget) => budget.number === "R2");
  assert.deepEqual(r2.map((budget) => budget.path).sort(), ["r2.platformFailureRate", "r2.unattendedRecoveryShare"]);
  const report = (fields) => ({ measuredAt: new Date().toISOString(), r2: { platformFinished: 200, failuresWithIssue: 50, platformFailureRate: 0.003, unattendedRecoveryShare: 0.5, ...fields } });
  const failing = (fields) => checkBudgets(config, { group: "weekly", readReport: () => report(fields) })
    .results.filter((entry) => entry.number === "R2" && entry.status === "fail").map((entry) => entry.id);
  assert.deepEqual(failing({}), []);
  assert.deepEqual(failing({ failureRate: 0.2, loginRefusals: 30 }), [], "a login outage alone does not break R2");
  assert.deepEqual(failing({ platformFailureRate: 0.02 }), ["r2-platform-failure-rate"], "a 2% week passed the old 8% limit and fails the 1.5% one (GRE-7661)");
  assert.deepEqual(failing({ platformFailureRate: 0.012 }), ["r2-platform-failure-rate"], "a 1.2% week passed the old 1.5% limit and fails the 1.0% one (GRE-10181)");
  assert.deepEqual(failing({ platformFailureRate: 0.006 }), [], "the worst week in the baseline window (0.60%) still passes (GRE-10181)");
  assert.deepEqual(failing({ unattendedRecoveryShare: 0.3 }), ["r2-unattended-recovery-share"]);
});

test("the committed S1-work budgets fail on a regressed weekly report and pass at baseline (GRE-75)", () => {
  const failing = (regress) => {
    const report = fixtureFor(config.inputs.lifecycle);
    regress(report);
    return checkBudgets(config, { group: "weekly", readReport: () => report })
      .results.filter((entry) => entry.status === "fail").map((entry) => entry.id);
  };
  assert.deepEqual(failing(() => {}), []);
  assert.deepEqual(failing((report) => { report.s1.work.medianMs *= 2; }), ["s1-work-median"]);
  assert.deepEqual(failing((report) => { report.s1.work.p95Ms *= 2; }), ["s1-work-p95"]);
  assert.deepEqual(failing((report) => { report.s1.work.sampleSize = 19; }), [], "a thin week is not enough data, not a fail (GRE-7658)");
  // Each value passed the limits before the GRE-7661 re-baseline.
  assert.deepEqual(failing((report) => { report.s1.p95Ms = 200_000; }), ["s1-wake-to-action-p95"]);
  assert.deepEqual(failing((report) => { report.s1.work.medianMs = 100_000; }), ["s1-work-median"]);
  assert.deepEqual(failing((report) => { report.s1.work.p95Ms = 1_500_000; }), ["s1-work-p95"]);
});

test("a weekly row under minSamples is NOT ENOUGH DATA with its sample size and the group passes (GRE-7658)", () => {
  // GRE-6031 (week to 23 Nov): 2 failures with an issue, share 0, which said FAIL with no breach.
  const report = fixtureFor(config.inputs.lifecycle);
  Object.assign(report.r2, { failuresWithIssue: 2, unattendedRecoveryShare: 0, recoveryWindowDays: 28 });
  const { ok, results } = checkBudgets(config, { group: "weekly", readReport: () => report });
  const row = results.find((entry) => entry.id === "r2-unattended-recovery-share");
  assert.equal(row.status, NOT_ENOUGH_DATA);
  assert.equal(ok, true, "a thin sample does not fail the weekly group");
  assert.match(formatRow(row), /\| 2 \| NOT ENOUGH DATA: sample size 2 below 20 \(28-day window\) \|/);
  const ci = { id: "b", number: "S2", group: "ci", path: "s2.p95Ms", samplesPath: "s2.n", minSamples: 20, max: 5 };
  assert.equal(evaluateBudget(ci, { s2: { p95Ms: 1, n: 3 } }).status, "fail", "a thin CI sample still fails: the harness sets its own sample size");
  assert.equal(evaluateBudget({ ...ci, group: "weekly" }, { s2: { p95Ms: 1 } }).status, "fail", "a missing sample count is a broken report");
});

test("a real R2 breach with enough samples still fails the weekly group (GRE-7658)", () => {
  const report = fixtureFor(config.inputs.lifecycle);
  Object.assign(report.r2, { failuresWithIssue: 24, unattendedRecoveryShare: 0.2, recoveryWindowDays: 7 });
  const { ok, results } = checkBudgets(config, { group: "weekly", readReport: () => report });
  const row = results.find((entry) => entry.id === "r2-unattended-recovery-share");
  assert.equal(ok, false);
  assert.equal(row.status, "fail");
  assert.equal(row.reason, "0.2 < min 0.35 (7-day window)");
  Object.assign(report.r2, { failuresWithIssue: 21, recoveryWindowDays: 28 });
  assert.equal(checkBudgets(config, { group: "weekly", readReport: () => report }).ok, false, "a breach over the 28-day fallback fails too");
});

test("a passing max budget at 2x baseline or more is marked PASS (watch)", () => {
  // R2 platform failure rate, week to 2026-10-04: 4.9% against a 1.88% baseline, under the 8% limit.
  const budget = { id: "r2", number: "R2", path: "r2.rate", baseline: 0.0188, max: 0.08 };
  const watched = evaluateBudget(budget, { r2: { rate: 0.049 } });
  assert.equal(watched.status, "pass");
  assert.equal(watched.watch, true);
  assert.match(formatRow(watched), /\| 0\.049 \| 0\.0188 \| 2\.61x \| 0\.08 \| - \| PASS \(watch\): /);
  assert.equal(evaluateBudget(budget, { r2: { rate: 0.0376 } }).watch, true, "exactly 2x is watched");
  const quiet = evaluateBudget(budget, { r2: { rate: 0.037 } });
  assert.equal(quiet.watch, undefined);
  assert.match(formatRow(quiet), /\| 1\.97x \| .* \| PASS: within budget \| unknown \|$/);
  assert.equal(evaluateBudget(budget, { r2: { rate: 0.09 } }).status, "fail", "over the limit still fails, not watch");
});

test("a passing min floor at 0.7x baseline or less is marked PASS (watch)", () => {
  const budget = { id: "share", number: "R2", path: "r2.share", baseline: 0.5, min: 0.3 };
  const watched = evaluateBudget(budget, { r2: { share: 0.35 } });
  assert.equal(watched.status, "pass");
  assert.equal(watched.watch, true);
  assert.match(formatRow(watched), /\| 0\.70x \| 0\.3 \| - \| PASS \(watch\): /);
  assert.equal(evaluateBudget(budget, { r2: { share: 0.36 } }).watch, undefined);
  assert.equal(evaluateBudget(budget, { r2: { share: 1.5 } }).watch, undefined, "a high value on a floor is not drift");
});

test("a ceiling row under 0.5x baseline is PASS (LOOSE); normal and watch rows are not (GRE-7051)", () => {
  // S2 board cold p95: 561 ms baseline, 1120 ms limit.
  const budget = { id: "s2", number: "S2", path: "v", baseline: 561, max: 1120 };
  const loose = evaluateBudget(budget, { v: 250 });
  assert.equal(loose.status, "pass");
  assert.equal(loose.loose, true);
  assert.equal(loose.watch, undefined);
  assert.match(formatRow(loose), /\| 250 \| 561 \| 0\.45x \| 1120 \| - \| PASS \(LOOSE\): within budget, 0\.45x baseline; re-baseline to tighten \|/);
  assert.equal(evaluateBudget(budget, { v: 280.5 }).loose, undefined, "exactly 0.5x is not loose");
  const normal = evaluateBudget(budget, { v: 561 });
  assert.equal(normal.loose, undefined);
  assert.equal(normal.watch, undefined);
  const drift = evaluateBudget({ ...budget, max: 2000 }, { v: 1200 });
  assert.equal(drift.watch, true);
  assert.equal(drift.loose, undefined);
  assert.equal(evaluateBudget({ ...budget, max: 200 }, { v: 250 }).status, "fail", "over the limit fails, not loose");
});

test("a floor row over 1.5x baseline is PASS (LOOSE); normal and watch rows are not (GRE-7051)", () => {
  const budget = { id: "share", number: "R2", path: "r2.share", baseline: 0.4, min: 0.28 };
  const loose = evaluateBudget(budget, { r2: { share: 0.7 } });
  assert.equal(loose.status, "pass");
  assert.equal(loose.loose, true);
  assert.match(formatRow(loose), /\| 1\.75x \| 0\.28 \| - \| PASS \(LOOSE\): /);
  assert.equal(evaluateBudget(budget, { r2: { share: 0.6 } }).loose, undefined, "exactly 1.5x is not loose");
  const normal = evaluateBudget(budget, { r2: { share: 0.4 } });
  assert.equal(normal.loose, undefined);
  assert.equal(normal.watch, undefined);
  const watched = evaluateBudget(budget, { r2: { share: 0.26 } });
  assert.equal(watched.status, "fail", "under the floor fails");
  const drift = evaluateBudget({ ...budget, min: 0.2 }, { r2: { share: 0.26 } });
  assert.equal(drift.watch, true);
  assert.equal(drift.loose, undefined);
});

test("a zero baseline is never loose, and an old report is FAIL, not LOOSE (GRE-7051)", () => {
  assert.equal(evaluateBudget({ id: "z", number: "R1", path: "v", baseline: 0, max: 0 }, { v: 0 }).loose, undefined);
  const now = Date.parse("2026-12-03T12:00:00Z");
  const old = checkBudgets(
    { reportMaxAgeHours: { weekly: 48 }, inputs: { r: "r.json" }, budgets: [{ id: "b", number: "S1", group: "weekly", input: "r", path: "v", baseline: 100, max: 150 }] },
    { group: "weekly", readReport: () => ({ measuredAt: "2026-11-20T12:00:00Z", v: 10 }), now },
  ).results[0];
  assert.equal(old.status, "fail");
  assert.equal(old.loose, undefined);
});

test("a LOOSE row does not change the exit code and is listed after the table (GRE-7051)", () => {
  const dir = mkdtempSync(join(tmpdir(), "metric-budgets-"));
  try {
    const run = (values) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify({ measuredAt: new Date().toISOString(), ...values }));
      writeFileSync(join(dir, "budgets.json"), JSON.stringify({
        reportMaxAgeHours: { weekly: 48 },
        inputs: { r: join(dir, "report.json") },
        budgets: [
          { id: "ceiling", number: "S1", group: "weekly", input: "r", path: "c", baseline: 100, max: 150 },
          { id: "floor", number: "R2", group: "weekly", input: "r", path: "f", baseline: 0.4, min: 0.28 },
        ],
      }));
      try {
        return { code: 0, out: execFileSync(process.execPath, [resolve(import.meta.dirname, "check.mjs"), "--group", "weekly", "--budgets", join(dir, "budgets.json")], { encoding: "utf8", stdio: "pipe" }) };
      } catch (error) {
        return { code: error.status, out: error.stdout };
      }
    };
    const loose = run({ c: 40, f: 0.9 });
    assert.equal(loose.code, 0);
    assert.match(loose.out, /\| ceiling \| .* PASS \(LOOSE\): /);
    assert.match(loose.out, /\| floor \| .* PASS \(LOOSE\): /);
    assert.match(loose.out, /^LOOSE: ceiling, floor measured well inside the baseline; /m);
    const normal = run({ c: 100, f: 0.4 });
    assert.equal(normal.code, 0);
    assert.doesNotMatch(normal.out, /LOOSE/);
    const broken = run({ c: 40, f: 0.2 });
    assert.equal(broken.code, 1, "a LOOSE row does not hide a breach");
    assert.match(broken.out, /^LOOSE: ceiling /m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a budget with no baseline (or a zero baseline) shows - and is never watched", () => {
  const none = evaluateBudget({ id: "n", number: "S1", path: "v", max: 10 }, { v: 9 });
  assert.equal(none.watch, undefined);
  assert.match(formatRow(none), /^\| n \| S1 \| 9 \| - \| - \| 10 \| - \| PASS: within budget \| unknown \|$/);
  const zero = evaluateBudget({ id: "z", number: "R1", path: "v", baseline: 0, max: 2 }, { v: 1 });
  assert.equal(zero.watch, undefined);
  assert.match(formatRow(zero), /^\| z \| R1 \| 1 \| 0 \| - \| 2 \|/);
});

test("a watch row does not change the exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "metric-budgets-"));
  try {
    const run = (rate) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify({ measuredAt: new Date().toISOString(), r2: { rate } }));
      writeFileSync(join(dir, "budgets.json"), JSON.stringify({
        reportMaxAgeHours: { weekly: 48 },
        inputs: { r: join(dir, "report.json") },
        budgets: [{ id: "r2", number: "R2", group: "weekly", input: "r", path: "r2.rate", baseline: 0.0188, max: 0.08 }],
      }));
      try {
        return { code: 0, out: execFileSync(process.execPath, [resolve(import.meta.dirname, "check.mjs"), "--group", "weekly", "--budgets", join(dir, "budgets.json")], { encoding: "utf8", stdio: "pipe" }) };
      } catch (error) {
        return { code: error.status, out: error.stdout };
      }
    };
    const watched = run(0.049);
    assert.equal(watched.code, 0);
    assert.match(watched.out, /\| Budget \| # \| Value \| Baseline \| x baseline \| Limit \| Samples \| Result \|/);
    assert.match(watched.out, /PASS \(watch\)/);
    assert.equal(run(0.02).code, 0);
    assert.equal(run(0.09).code, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("both committed budget files fail weekly reports after 2 days and ci / S2 reports after 6 hours (GRE-837)", () => {
  const host = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.keystone-host.json"), "utf8"));
  const runner = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.ci-runner.json"), "utf8"));
  for (const file of [config, host, runner]) assert.deepEqual(file.reportMaxAgeHours, { weekly: 48, ci: 6 });
});

test("a fresh report passes; an old or undated report fails with its age and limit (GRE-837)", () => {
  const now = Date.parse("2026-10-05T12:00:00Z");
  const hoursAgo = (hours) => new Date(now - hours * 3600_000).toISOString();
  const check = (group, report, limits = { weekly: 48, ci: 6 }) => checkBudgets(
    { reportMaxAgeHours: limits, inputs: { r: "r.json" }, budgets: [{ id: "b", number: "R2", group, input: "r", path: "v", baseline: 1, max: 5 }] },
    { group, readReport: () => report, now },
  ).results[0];
  const fresh = check("weekly", { measuredAt: hoursAgo(47), v: 1 });
  assert.equal(fresh.status, "pass");
  assert.equal(fresh.reason, "within budget");
  const old = check("weekly", { measuredAt: hoursAgo(72), v: 1 });
  assert.equal(old.status, "fail");
  assert.equal(old.reason, "report is 72 h old (limit 48 h)");
  assert.match(formatRow(old), /\| FAIL: report is 72 h old \(limit 48 h\) \| 3d ago STALE \(max 2d\) \|$/);
  assert.equal(check("ci", { measuredAt: hoursAgo(5.9), v: 1 }).status, "pass");
  assert.equal(check("ci", { measuredAt: hoursAgo(7), v: 1 }).reason, "report is 7 h old (limit 6 h)");
  assert.equal(check("weekly", { measuredAt: hoursAgo(72), v: 9 }).reason, "report is 72 h old (limit 48 h); 9 > max 5", "both reasons show");
  const watched = check("weekly", { measuredAt: hoursAgo(72), v: 4 });
  assert.equal(watched.watch, undefined, "an old row is FAIL, not PASS (watch)");
  const undated = check("weekly", { v: 1 });
  assert.equal(undated.status, "fail");
  assert.equal(undated.reason, "report has no measuredAt");
  assert.match(formatRow(undated), /\| FAIL: report has no measuredAt \| unknown STALE \|$/);
  assert.equal(check("weekly", { measuredAt: "not a date", v: 1 }).reason, 'report measuredAt "not a date" is not a date');
  assert.equal(check("weekly", { measuredAt: hoursAgo(1), v: 1 }, {}).reason, "no reportMaxAgeHours for this group in the budget file", "a budget file without a limit fails closed");
});

test("the CLI exits 1 on an old or undated report and 0 on a fresh one (GRE-837)", () => {
  const dir = mkdtempSync(join(tmpdir(), "metric-budgets-"));
  const hoursAgo = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();
  try {
    const run = (group, report) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify(report));
      writeFileSync(join(dir, "budgets.json"), JSON.stringify({
        reportMaxAgeHours: { weekly: 48, ci: 6 },
        inputs: { r: join(dir, "report.json") },
        budgets: [{ id: "b", number: "R2", group, input: "r", path: "v", baseline: 1, max: 5 }],
      }));
      try {
        return { code: 0, out: execFileSync(process.execPath, [resolve(import.meta.dirname, "check.mjs"), "--group", group, "--budgets", join(dir, "budgets.json")], { encoding: "utf8", stdio: "pipe" }) };
      } catch (error) {
        return { code: error.status, out: error.stdout };
      }
    };
    const fresh = run("weekly", { measuredAt: hoursAgo(5), v: 1 });
    assert.equal(fresh.code, 0);
    assert.match(fresh.out, /\| PASS: within budget \| 5h ago \|/);
    assert.doesNotMatch(fresh.out, /STALE/);
    const old = run("weekly", { measuredAt: hoursAgo(72), v: 1 });
    assert.equal(old.code, 1);
    assert.match(old.out, /\| FAIL: report is 72 h old \(limit 48 h\) \| 3d ago STALE \(max 2d\) \|/);
    assert.match(old.out, /^STALE: /m);
    assert.equal(run("ci", { measuredAt: hoursAgo(7), v: 1 }).code, 1);
    const undated = run("weekly", { v: 1 });
    assert.equal(undated.code, 1);
    assert.match(undated.out, /FAIL: report has no measuredAt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI marks an absent report MISSING, exits 1 and still judges the reports that exist (GRE-9917)", () => {
  const dir = mkdtempSync(join(tmpdir(), "metric-budgets-"));
  try {
    writeFileSync(join(dir, "s2.json"), JSON.stringify({ measuredAt: new Date().toISOString(), v: 1 }));
    writeFileSync(join(dir, "budgets.json"), JSON.stringify({
      reportMaxAgeHours: { ci: 6 },
      inputs: { s2: join(dir, "s2.json"), skillPrep: join(dir, "skill-prep.json") },
      budgets: [
        { id: "s2", number: "S2", group: "ci", input: "s2", path: "v", baseline: 1, max: 5 },
        { id: "skill-prep", number: "S1", group: "ci", input: "skillPrep", path: "v", baseline: 1, max: 5 },
      ],
    }));
    let code = 0;
    let out;
    try {
      out = execFileSync(process.execPath, [resolve(import.meta.dirname, "check.mjs"), "--group", "ci", "--budgets", join(dir, "budgets.json")], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      code = error.status;
      out = error.stdout;
    }
    assert.equal(code, 1, "an absent report fails the job");
    assert.match(out, /^\| s2 \| S2 \| 1 \|.*\| PASS: within budget \|/m, "the report that exists is still judged");
    assert.match(out, /^\| skill-prep \| S1 \| n\/a \|.*\| MISSING: missing input .*skill-prep\.json \|/m);
    assert.match(out, /^MISSING: skill-prep has no report/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the weekly workflow runs the CI budget check even after a measuring step fails (GRE-9917)", () => {
  const workflow = readFileSync(resolve(import.meta.dirname, "../../.github/workflows/metric-budgets.yml"), "utf8");
  const step = workflow.split(/\n(?=      - )/).find((block) => block.includes("name: Enforce CI budgets"));
  assert.ok(step, "Enforce CI budgets step exists");
  assert.match(step, /^\s+if: always\(\)$/m);
});

test("the S2 summary fails an old S2 report and names its age (GRE-837)", () => {
  const s2 = (measuredAt) => checkBudgets(
    { reportMaxAgeHours: { ci: 6 }, inputs: { s2: "m.json" }, budgets: [{ id: "s2-board-cold-p95-unthrottled", number: "S2", group: "ci", input: "s2", path: "v", baseline: 1, max: 5 }] },
    { group: "ci", readReport: () => ({ measuredAt, v: 1 }), now: Date.parse("2026-10-05T12:00:00Z") },
  );
  const fresh = summarize(s2("2026-10-05T10:00:00Z"));
  assert.match(fresh, /^S2 page-load check: PASS/);
  assert.match(fresh, /measured: 2026-10-05T10:00:00Z \(2h ago\)/);
  assert.doesNotMatch(fresh, /STALE/);
  const old = s2("2026-09-28T12:00:00Z");
  assert.equal(old.ok, false);
  assert.match(summarize(old), /^S2 page-load check: FAIL - over budget or not measured: board cold open p95/);
  assert.match(summarize(old), /OVER board cold open p95: 1 ms \(limit 5 ms; report is 168 h old \(limit 6 h\)\)/);
  assert.match(summarize(old), /\(7d ago STALE \(max 6h\)\)\n  STALE: /);
  assert.equal(s2(undefined).ok, false);
  assert.match(summarize(s2(undefined)), /report has no measuredAt/);
});

test("the S2 report names the host and notes a mismatched or busy machine (GRE-894)", () => {
  const keystone = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.keystone-host.json"), "utf8")).baselineRecorded.host;
  const apple = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.json"), "utf8")).baselineRecorded.host;
  const linux = { platform: "linux", arch: "x64", cpus: 24, loadAvg1mStart: 4.1, loadAvg1mEnd: 6.3 };

  assert.deepEqual(hostLines(linux, keystone), ["  host: linux x64, 24 cpu, load 4.1→6.3 (budgets calibrated on: Linux x86_64 WSL2, load 3-15)"]);

  const [line, note] = hostLines(linux, apple);
  assert.match(line, /^  host: linux x64, 24 cpu, load 4\.1→6\.3 \(budgets calibrated on: Apple silicon Mac\)$/);
  assert.match(note, /^  NOTE: measured on linux x64, but these budgets are for darwin arm64/);

  const busy = hostLines({ ...linux, loadAvg1mEnd: 22.4 }, keystone);
  assert.equal(busy.length, 2);
  assert.match(busy[1], /^  NOTE: load 22\.4 is above the calibrated range \(3-15\)/);

  assert.deepEqual(hostLines(undefined, keystone), ["  host: not recorded (budgets calibrated on: Linux x86_64 WSL2, load 3-15)"]);
});

test("an omitted budget is quiet until its recheckAfter date, then fails the run with one line (GRE-9301)", () => {
  const now = Date.parse("2026-12-19T09:00:00Z");
  const base = { reportMaxAgeHours: { ci: 6 }, inputs: { r: "r.json" }, budgets: [{ id: "b", number: "S2", group: "ci", input: "r", path: "v", baseline: 1, max: 5 }] };
  const run = (omitted) => checkBudgets({ ...base, omitted }, { group: "ci", readReport: () => ({ measuredAt: "2026-12-19T08:00:00Z", v: 1 }), now });
  const waiting = run([{ id: "late", reason: "saturates on the runner", recheckAfter: "2026-12-20" }, { id: "blocked", reason: "bug", waitsOn: "GRE-9262" }]);
  assert.equal(waiting.ok, true);
  assert.deepEqual(waiting.omitted, []);
  const due = run([{ id: "late", reason: "saturates on the runner", recheckAfter: "2026-12-19", waitsOn: "GRE-9262" }]);
  assert.equal(due.ok, false);
  assert.deepEqual(due.omitted.map((entry) => entry.message), ["omitted budget late: re-check due since 2026-12-19, re-add it or set a new date"]);
  assert.equal(run([{ id: "late", reason: "r", recheckAfter: "2026-11-01" }]).ok, false, "a date long past stays due");
});

test("an omitted entry with no trigger, no reason, a bad date or a live twin is rejected (GRE-9301)", () => {
  const config = (omitted) => ({ budgets: [{ id: "b" }], omitted });
  const message = (entry) => checkOmitted(config([entry]), Date.parse("2026-12-19T00:00:00Z"))[0]?.message;
  assert.equal(message({ id: "x", reason: "noisy" }), "omitted budget x: needs a re-check trigger (recheckAfter or waitsOn)");
  assert.equal(message({ id: "x", recheckAfter: "2027-01-01" }), "omitted budget x: needs a reason");
  assert.match(message({ id: "x", reason: "noisy", recheckAfter: "next week" }), /recheckAfter "next week" is not a YYYY-MM-DD date/);
  assert.match(message({ id: "x", reason: "noisy", waitsOn: "9262" }), /waitsOn "9262" is not a GRE- id/);
  assert.match(message({ id: "b", reason: "noisy", recheckAfter: "2027-01-01" }), /omitted budget b: is also under budgets/);
  assert.match(checkOmitted({ budgets: [], omitted: { x: "noisy" } })[0].message, /must be a list/);
  assert.deepEqual(checkOmitted({ budgets: [] }), [], "a file with no omitted list is fine");
});

test("the CLI prints the overdue omitted line, exits 1, and stays quiet before the date (GRE-9301)", () => {
  const dir = mkdtempSync(join(tmpdir(), "metric-budgets-"));
  try {
    const run = (recheckAfter) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify({ measuredAt: new Date().toISOString(), v: 1 }));
      writeFileSync(join(dir, "budgets.json"), JSON.stringify({
        reportMaxAgeHours: { ci: 6 },
        inputs: { r: join(dir, "report.json") },
        omitted: [{ id: "task-chat-busy-reprojected", reason: "saturates on the runner", recheckAfter }],
        budgets: [{ id: "b", number: "S2", group: "ci", input: "r", path: "v", baseline: 1, max: 5 }],
      }));
      try {
        return { code: 0, out: execFileSync(process.execPath, [resolve(import.meta.dirname, "check.mjs"), "--group", "ci", "--budgets", join(dir, "budgets.json")], { encoding: "utf8", stdio: "pipe" }) };
      } catch (error) {
        return { code: error.status, out: error.stdout };
      }
    };
    const later = run("2999-01-01");
    assert.equal(later.code, 0);
    assert.doesNotMatch(later.out, /omitted budget/);
    const overdue = run("2026-01-01");
    assert.equal(overdue.code, 1);
    assert.match(overdue.out, /^omitted budget task-chat-busy-reprojected: re-check due since 2026-01-01, re-add it or set a new date$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every committed budget file has a valid omitted list (GRE-9301)", () => {
  for (const file of ["budgets.json", "budgets.ci-runner.json", "budgets.keystone-host.json"]) {
    const committed = JSON.parse(readFileSync(resolve(import.meta.dirname, file), "utf8"));
    assert.ok(Array.isArray(committed.omitted), `${file} has an omitted list`);
    assert.deepEqual(checkOmitted(committed, 0).filter((entry) => entry.status === "invalid"), [], `${file} omitted entries are valid`);
  }
});

test("the S2 summary names an overdue omitted budget (GRE-9301)", () => {
  const out = summarize({ ok: false, results: [], omitted: [{ id: "x", status: "due", message: "omitted budget x: re-check due since 2026-12-01, re-add it or set a new date" }] });
  assert.match(out, /^S2 page-load check: FAIL - omitted budget needs attention/);
  assert.match(out, /\n  omitted budget x: re-check due since 2026-12-01/);
});
