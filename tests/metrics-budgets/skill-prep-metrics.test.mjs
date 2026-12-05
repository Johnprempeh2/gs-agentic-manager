import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildSkillPrepReport, median } from "../../scripts/skill-prep-metrics.mjs";
import { checkBudgets } from "./check.mjs";

const config = JSON.parse(readFileSync(resolve(import.meta.dirname, "budgets.json"), "utf8"));
const skillPrepOnly = { ...config, budgets: config.budgets.filter((budget) => budget.input === "skillPrep") };
const warmSamples = (durations) => [{ label: "cold", durationMs: 900 }, ...durations.map((durationMs, index) => ({ label: `warm-${index + 1}`, durationMs }))];
const report = (durations, extra = {}) => buildSkillPrepReport({
  samples: warmSamples(durations),
  inventory: { bundled: 15, fixtures: 99, total: 114 },
  materializedRemoteFiles: 429,
  host: { platform: "linux", arch: "x64", cpus: 1, loadAvg1m: 0 },
  ...extra,
});

test("median handles odd, even and empty lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
});

test("the report keeps the cold sample apart and summarises the warm ones", () => {
  const out = report([400, 390, 380, 410, 385, 395, 405, 388, 392, 450], { measuredAt: new Date("2026-12-04T11:00:00Z") });
  assert.equal(out.measuredAt, "2026-12-04T11:00:00.000Z");
  assert.equal(out.command, "pnpm bench:skill-prep");
  assert.deepEqual(out.skillPrep, { coldMs: 900, warm: { n: 10, medianMs: 393.5, maxMs: 450 } });
  assert.equal(out.inventory.total, 114);
  assert.equal(out.slowMs, 0);
});

test("the committed skill-prep budgets pass at baseline and fail when skill preparation slows", () => {
  assert.deepEqual(skillPrepOnly.budgets.map((budget) => budget.id), ["skill-prep-warm-median", "skill-prep-warm-max"]);
  for (const budget of skillPrepOnly.budgets) assert.equal(budget.group, "ci");
  const judge = (out) => checkBudgets(skillPrepOnly, { group: "ci", readReport: () => out });
  const atBaseline = judge(report(Array(10).fill(388.5)));
  assert.equal(atBaseline.ok, true, JSON.stringify(atBaseline.results));
  // What `pnpm bench:skill-prep --slow` does: +1000 ms in every timed call.
  const slowed = judge(report(Array(10).fill(1388.5), { slowMs: 1000 }));
  assert.deepEqual(slowed.results.filter((r) => r.status === "fail").map((r) => r.id), ["skill-prep-warm-median", "skill-prep-warm-max"]);
  // Too few warm samples cannot pass.
  assert.equal(judge(report(Array(9).fill(388.5))).ok, false);
});
