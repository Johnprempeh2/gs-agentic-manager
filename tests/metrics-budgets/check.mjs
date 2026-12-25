// Compares saved metric reports against budgets.json and exits nonzero when a
// budget is broken or an input is missing. A sample too small to judge fails a
// ci row; a weekly row is marked NOT ENOUGH DATA with its sample size and does
// not fail the group (GRE-7658): quiet weeks are normal, and a FAIL every quiet
// week would make a real breach look like the same noise.
//
//   node tests/metrics-budgets/check.mjs --group ci|weekly [--input id=path ...] [--budgets file]
//
// Each budget is baseline plus a written margin; see budgets.json and README.md.
// A passing value at WATCH_MAX_RATIO x baseline or more (WATCH_MIN_RATIO x or
// less for a `min` floor) is marked PASS (watch). A passing value under
// LOOSE_MAX_RATIO x baseline (over LOOSE_MIN_RATIO x for a `min` floor) is marked
// PASS (LOOSE): the number has improved so far that the budget no longer guards
// the gain, so the row needs a fresh baseline (GRE-7051). Neither mark changes
// the exit code.
// The Measured column shows each report's `measuredAt` age. A row fails when its
// report is older than `reportMaxAgeHours[group]` in the budget file, or has no
// readable `measuredAt` (GRE-837), so a skipped collect step cannot pass on an
// old file.
// A report file that is not there is marked MISSING and fails its row (GRE-9917):
// CI runs this check even when a measuring step failed, so the reports that were
// written are still judged and the absent one is named, never passed.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const WATCH_MAX_RATIO = 2;
export const WATCH_MIN_RATIO = 0.7;
export const LOOSE_MAX_RATIO = 0.5;
export const LOOSE_MIN_RATIO = 1.5;
export const NOT_ENOUGH_DATA = "not_enough_data";
const HOUR_MS = 3600_000;

export function readPath(object, dotted) {
  return dotted.split(".").reduce((value, key) => (value == null ? undefined : value[key]), object);
}

export function evaluateBudget(budget, report) {
  const value = readPath(report, budget.path);
  const samples = budget.samplesPath ? readPath(report, budget.samplesPath) : null;
  const baseline = typeof budget.baseline === "number" ? budget.baseline : null;
  const ratio = baseline && typeof value === "number" ? value / baseline : null;
  const windowDays = budget.windowPath ? readPath(report, budget.windowPath) : undefined;
  const base = { id: budget.id, number: budget.number, value: value ?? null, samples, limit: budget.max ?? budget.min, baseline, ratio, ...(windowDays !== undefined && { windowDays }) };
  if (value === undefined) return { ...base, status: "fail", reason: `no value at ${budget.path}` };
  if (budget.minSamples && !(samples >= budget.minSamples)) {
    const reason = `sample size ${samples ?? "missing"} below ${budget.minSamples}${windowText(windowDays)}`;
    // A missing sample count is a broken report, not a quiet week.
    if (budget.group === "weekly" && typeof samples === "number") return { ...base, status: NOT_ENOUGH_DATA, reason };
    return { ...base, status: "fail", reason };
  }
  if (value === null) {
    return budget.allowNull
      ? { ...base, status: "pass", reason: "no data in window (allowed)" }
      : { ...base, status: "fail", reason: "value is null" };
  }
  if (budget.max !== undefined && value > budget.max) return { ...base, status: "fail", reason: `${value} > max ${budget.max}${windowText(windowDays)}` };
  if (budget.min !== undefined && value < budget.min) return { ...base, status: "fail", reason: `${value} < min ${budget.min}${windowText(windowDays)}` };
  const drifted = ratio !== null && (budget.max !== undefined ? ratio >= WATCH_MAX_RATIO : ratio <= WATCH_MIN_RATIO);
  if (drifted) return { ...base, status: "pass", watch: true, reason: `within budget, ${formatRatio(ratio)} baseline${windowText(windowDays)}` };
  const loose = ratio !== null && (budget.max !== undefined ? ratio < LOOSE_MAX_RATIO : ratio > LOOSE_MIN_RATIO);
  if (loose) return { ...base, status: "pass", loose: true, reason: `within budget, ${formatRatio(ratio)} baseline; re-baseline to tighten${windowText(windowDays)}` };
  return { ...base, status: "pass", reason: `within budget${windowText(windowDays)}` };
}

function windowText(windowDays) {
  return typeof windowDays === "number" ? ` (${windowDays}-day window)` : "";
}

export function formatRatio(ratio) {
  return ratio === null || ratio === undefined ? "-" : `${ratio.toFixed(2)}x`;
}

export function formatAge(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// Age of a report's `measuredAt` at `now`, and why it is too old to judge, if it is.
export function measuredInfo(measuredAt, maxAgeHours, now = Date.now()) {
  const at = typeof measuredAt === "string" ? Date.parse(measuredAt) : NaN;
  if (Number.isNaN(at)) {
    const reason = measuredAt === undefined || measuredAt === null ? "report has no measuredAt" : `report measuredAt ${JSON.stringify(measuredAt)} is not a date`;
    return { measuredAt: null, ageMs: null, stale: true, staleReason: reason };
  }
  const ageMs = now - at;
  if (typeof maxAgeHours !== "number") return { measuredAt, ageMs, stale: true, staleReason: "no reportMaxAgeHours for this group in the budget file" };
  const staleMaxMs = maxAgeHours * HOUR_MS;
  const stale = ageMs > staleMaxMs;
  return { measuredAt, ageMs, stale, staleMaxMs, ...(stale && { staleReason: `report is ${Math.floor(ageMs / HOUR_MS)} h old (limit ${maxAgeHours} h)` }) };
}

// A row whose report is too old (or undated) fails, whatever its value.
function withAge(result, measured) {
  if (!measured.stale) return { ...result, ...measured };
  const reason = result.status === "pass" ? measured.staleReason : `${measured.staleReason}; ${result.reason}`;
  return { ...result, ...measured, status: "fail", watch: undefined, loose: undefined, reason };
}

export function formatMeasured(r) {
  if (r.ageMs === null || r.ageMs === undefined) return r.stale ? "unknown STALE" : "unknown";
  const age = `${formatAge(r.ageMs)} ago`;
  if (!r.stale) return age;
  return r.staleMaxMs === undefined ? `${age} STALE` : `${age} STALE (max ${formatAge(r.staleMaxMs)})`;
}

export function formatRow(r) {
  const result = r.missing ? "MISSING" : r.watch ? "PASS (watch)" : r.loose ? "PASS (LOOSE)" : r.status === NOT_ENOUGH_DATA ? "NOT ENOUGH DATA" : r.status.toUpperCase();
  return `| ${r.id} | ${r.number} | ${r.value ?? "n/a"} | ${r.baseline ?? "-"} | ${formatRatio(r.ratio)} | ${r.limit} | ${r.samples ?? "-"} | ${result}: ${r.reason} | ${formatMeasured(r)} |`;
}

// A budget left out of a file is listed under `omitted` with a reason and a
// re-check trigger: `recheckAfter` (YYYY-MM-DD) and/or `waitsOn` (a GRE- id).
// From its date on, the entry fails the run like a stale report, so a breach
// task opens and the row is re-added or given a new date (GRE-9301). An entry
// with no reason or no trigger, or whose id is still under `budgets`, fails too.
// `waitsOn` alone is recorded but not checked in v1.
export function checkOmitted(config, now = Date.now()) {
  const ids = new Set((config.budgets ?? []).map((budget) => budget.id));
  if (config.omitted !== undefined && !Array.isArray(config.omitted)) return [{ id: "(omitted)", status: "invalid", message: "omitted budgets: `omitted` must be a list of { id, reason, recheckAfter and/or waitsOn }" }];
  return (config.omitted ?? []).flatMap((entry) => {
    const id = entry?.id ?? "(no id)";
    const problems = [];
    if (typeof entry?.id !== "string" || !entry.id) problems.push("needs an id");
    if (typeof entry?.reason !== "string" || !entry.reason.trim()) problems.push("needs a reason");
    const hasDate = entry?.recheckAfter !== undefined;
    const date = hasDate && /^\d{4}-\d\d-\d\d$/.test(entry.recheckAfter) ? Date.parse(`${entry.recheckAfter}T00:00:00Z`) : NaN;
    if (hasDate && Number.isNaN(date)) problems.push(`recheckAfter ${JSON.stringify(entry.recheckAfter)} is not a YYYY-MM-DD date`);
    const hasWait = entry?.waitsOn !== undefined;
    if (hasWait && !(typeof entry.waitsOn === "string" && /^GRE-\d+$/.test(entry.waitsOn))) problems.push(`waitsOn ${JSON.stringify(entry.waitsOn)} is not a GRE- id`);
    if (!hasDate && !hasWait) problems.push("needs a re-check trigger (recheckAfter or waitsOn)");
    if (ids.has(entry?.id)) problems.push("is also under budgets; remove the omitted entry");
    if (problems.length) return [{ id, status: "invalid", message: `omitted budget ${id}: ${problems.join("; ")}` }];
    if (hasDate && now >= date) return [{ id, status: "due", message: `omitted budget ${id}: re-check due since ${entry.recheckAfter}, re-add it or set a new date` }];
    return [];
  });
}

export function checkBudgets(config, { group, inputs = {}, root = process.cwd(), readReport, now = Date.now() } = {}) {
  const load = readReport ?? ((file) => JSON.parse(readFileSync(file, "utf8")));
  const reports = new Map();
  const results = [];
  for (const budget of config.budgets.filter((entry) => !group || entry.group === group)) {
    const file = resolve(root, inputs[budget.input] ?? config.inputs[budget.input]);
    if (!reports.has(file)) {
      reports.set(file, readReport || existsSync(file) ? load(file) : null);
    }
    const report = reports.get(file);
    results.push(report
      ? withAge(evaluateBudget(budget, report), measuredInfo(report.measuredAt, config.reportMaxAgeHours?.[budget.group], now))
      : { id: budget.id, number: budget.number, value: null, samples: null, limit: budget.max ?? budget.min, baseline: budget.baseline ?? null, ratio: null, status: "fail", missing: true, reason: `missing input ${file}`, measuredAt: null, ageMs: null, stale: false });
  }
  const omitted = checkOmitted(config, now);
  return { ok: results.length > 0 && omitted.length === 0 && results.every((result) => result.status === "pass" || result.status === NOT_ENOUGH_DATA), results, omitted };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const values = (name) => argv.flatMap((arg, index) => (arg === `--${name}` ? [argv[index + 1]] : []));
  const root = resolve(import.meta.dirname, "../..");
  const config = JSON.parse(readFileSync(resolve(root, values("budgets")[0] ?? "tests/metrics-budgets/budgets.json"), "utf8"));
  const inputs = Object.fromEntries(values("input").map((pair) => pair.split("=")));
  const { ok, results, omitted } = checkBudgets(config, { group: values("group")[0], inputs, root });
  console.log("| Budget | # | Value | Baseline | x baseline | Limit | Samples | Result | Measured |");
  console.log("|---|---|---:|---:|---:|---:|---:|---|---|");
  for (const r of results) console.log(formatRow(r));
  const loose = results.filter((r) => r.loose).map((r) => r.id);
  if (loose.length) console.log(`LOOSE: ${loose.join(", ")} measured well inside the baseline; re-baseline each row and tighten its limit (see README, Loose mark).`);
  const thin = results.filter((r) => r.status === NOT_ENOUGH_DATA).map((r) => `${r.id} (sample ${r.samples})`);
  if (thin.length) console.log(`NOT ENOUGH DATA: ${thin.join(", ")} not judged this run; the row does not fail the group (see README, Not enough data).`);
  const missing = results.filter((r) => r.missing).map((r) => r.id);
  if (missing.length) console.log(`MISSING: ${missing.join(", ")} has no report; its measuring step failed or did not run. The row fails the group; the other rows are still judged.`);
  if (results.some((r) => r.stale)) console.log("STALE: at least one report is too old or undated; collect it again, then rerun this check.");
  for (const entry of omitted) console.log(entry.message);
  if (!ok) console.error(results.length ? "Metric budget check FAILED." : "No budgets selected.");
  process.exitCode = ok ? 0 : 1;
}
