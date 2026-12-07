import {
  DEFAULT_KPI_AMBER_THRESHOLD_PCT,
  DEFAULT_KPI_RED_THRESHOLD_PCT,
  type KpiDirection,
  type KpiPath,
  type KpiRagStatus,
} from "./constants.js";

/**
 * KPI status (GRE-1133): green / amber / red from the latest reading against
 * the planned path to target.
 *
 * - Straight line compares the latest reading with the plan at its own date.
 *   Target by date waits until the deadline before judging slippage.
 * - The gap is the larger shortfall as a share of the whole change or of the
 *   progress due by the reading date, with a floor of 10% of the whole change
 *   on the latter denominator. This catches zero delivery without amplifying
 *   small shortfalls early in a period.
 * - Gap at or above the red line is red, at or above the amber line is amber,
 *   otherwise green. Defaults: amber 10%, red 20%.
 * - Past the deadline the plan is the target: met is green, not met is red.
 * - No baseline: the first reading is the baseline. No target or no deadline:
 *   there is no path, so no status. No reading: no status.
 * - A draft KPI (pre-filled from a research pack, GRE-1161) is not live: no
 *   status, even with a target, until a person moves it out of draft.
 * - A reading older than one period (31 days unless the plan says otherwise)
 *   is not current: amber "no current reading", with the plan at today's
 *   date, never green (GRE-7711). A missed deadline stays red.
 */

export type KpiStatusReason =
  | "on_track"
  /** A count KPI on plan only because less than one whole thing is due yet (GRE-7642). */
  | "plan_below_one"
  | "behind_plan"
  | "target_met"
  | "deadline_missed"
  | "no_reading"
  /** The latest reading is older than one period: amber, plan at today (GRE-7711). */
  | "no_current_reading"
  | "no_plan"
  | "draft";

export interface KpiStatus {
  /** null when there is nothing to judge (no reading or no plan). */
  status: KpiRagStatus | null;
  reason: KpiStatusReason;
  /** Plan value at the latest reading's date; at today with "no_current_reading". */
  plannedValue: number | null;
  /** Percent behind the plan (0 when on or ahead of plan), one decimal. */
  gapPercent: number | null;
  latestValue: number | null;
  /** "YYYY-MM-DD" */
  latestDate: string | null;
  /**
   * With "plan_below_one": "YYYY-MM-DD", the first day the straight-line plan
   * is one whole thing from the baseline. Left out once that day has passed.
   */
  planBelowOneUntil?: string | null;
}

export interface KpiPlan {
  baselineValue: number | null;
  /** "YYYY-MM-DD"; null means the KPI's creation date. */
  baselineDate: string | null;
  targetValue: number | null;
  /** The deadline, "YYYY-MM-DD". */
  targetDate: string | null;
  kpiDirection: KpiDirection | null;
  kpiPath?: KpiPath | null;
  amberThresholdPct: number | null;
  redThresholdPct: number | null;
  createdAt: Date | string;
  /** Goal status; a "draft" KPI has no status. */
  status?: string | null;
  /** Free-text unit ("installs", "%", "hours"); used to tell counts from measures. */
  unit?: string | null;
  /** Days a reading stays current; default KPI_READING_PERIOD_DAYS (monthly). */
  readingPeriodDays?: number | null;
}

/** A monthly KPI's reading is current for 31 days (GRE-7711). */
export const KPI_READING_PERIOD_DAYS = 31;

export interface KpiReadingPoint {
  value: number;
  /** "YYYY-MM-DD" */
  readingDate: string;
}

const DAY_MS = 86_400_000;

function dayNumber(date: string): number {
  return Math.floor(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY_MS);
}

function isoDay(value: Date | string): string {
  return (typeof value === "string" ? new Date(value) : value).toISOString().slice(0, 10);
}

function meetsTarget(value: number, target: number, direction: KpiDirection): boolean {
  return direction === "down" ? value <= target : value >= target;
}

/** Plan value on `date`: linear from baseline to target, flat outside the window. */
export function plannedKpiValue(
  baseline: KpiReadingPoint,
  target: KpiReadingPoint,
  date: string,
): number {
  const start = dayNumber(baseline.readingDate);
  const end = dayNumber(target.readingDate);
  if (end <= start) return target.value;
  const fraction = Math.min(1, Math.max(0, (dayNumber(date) - start) / (end - start)));
  return baseline.value + (target.value - baseline.value) * fraction;
}

/** Units that measure rather than count, even when baseline and target are whole. */
const MEASURE_UNIT = /%|percent|\bper\b|\b(hours?|hrs?|minutes?|mins?|seconds?|secs?|ms|days?|weeks?|years?)\b|[£$€]|\b(gbp|usd|eur)\b/i;

/**
 * A KPI counts whole things (installs, clients, issues) when its baseline and
 * target are whole numbers and its unit is not a measure such as % or hours.
 * GRE-7632.
 */
export function isCountKpi(baseline: number, target: number, unit: string | null | undefined): boolean {
  if (!Number.isInteger(baseline) || !Number.isInteger(target)) return false;
  return !unit || !MEASURE_UNIT.test(unit);
}

/**
 * @param latest the newest reading (by reading date), or null
 * @param first the oldest reading, used as the baseline when none is set
 * @param today "YYYY-MM-DD"
 */
export function computeKpiStatus(
  plan: KpiPlan,
  latest: KpiReadingPoint | null,
  first: KpiReadingPoint | null,
  today: string,
): KpiStatus {
  const empty = { plannedValue: null, gapPercent: null, latestValue: latest?.value ?? null, latestDate: latest?.readingDate ?? null };
  if (plan.status === "draft") return { status: null, reason: "draft", ...empty };
  if (plan.targetValue == null || !plan.targetDate) return { status: null, reason: "no_plan", ...empty };
  if (!latest) return { status: null, reason: "no_reading", ...empty };

  const direction = plan.kpiDirection ?? "up";
  const target: KpiReadingPoint = { value: plan.targetValue, readingDate: plan.targetDate };
  const baseline: KpiReadingPoint = plan.baselineValue != null
    ? { value: plan.baselineValue, readingDate: plan.baselineDate ?? isoDay(plan.createdAt) }
    : { value: (first ?? latest).value, readingDate: plan.baselineDate ?? (first ?? latest).readingDate };

  const met = meetsTarget(latest.value, target.value, direction);
  const pastDeadline = dayNumber(today) >= dayNumber(target.readingDate);
  const isCount = isCountKpi(baseline.value, target.value, plan.unit);
  const amber = plan.amberThresholdPct ?? DEFAULT_KPI_AMBER_THRESHOLD_PCT;
  const red = Math.max(plan.redThresholdPct ?? DEFAULT_KPI_RED_THRESHOLD_PCT, amber);
  const stale = dayNumber(today) - dayNumber(latest.readingDate) > (plan.readingPeriodDays ?? KPI_READING_PERIOD_DAYS);

  // An old reading says nothing about today: judging it at its own date let a
  // KPI stay green while its plan moved on (GRE-7711). Only a missed deadline
  // is surer than "no current reading".
  if (stale && !(pastDeadline && !met)) {
    const planned = pastDeadline
      ? target.value
      : plan.kpiPath === "target_by_date"
        ? baseline.value
        : straightLinePlan(baseline, target, today, isCount, direction).planned;
    return {
      status: "amber",
      reason: "no_current_reading",
      plannedValue: planned,
      gapPercent: gapPercent(latest.value, planned, baseline.value, target.value, direction),
      latestValue: latest.value,
      latestDate: latest.readingDate,
    };
  }

  if (met || pastDeadline) {
    return {
      status: met ? "green" : "red",
      reason: met ? "target_met" : "deadline_missed",
      plannedValue: target.value,
      gapPercent: met ? 0 : gapPercent(latest.value, target.value, baseline.value, target.value, direction),
      latestValue: latest.value,
      latestDate: latest.readingDate,
    };
  }

  if (plan.kpiPath === "target_by_date") {
    return {
      status: "green", reason: "on_track", plannedValue: baseline.value,
      gapPercent: 0, latestValue: latest.value, latestDate: latest.readingDate,
    };
  }

  const { linear, planned } = straightLinePlan(baseline, target, latest.readingDate, isCount, direction);
  const gap = Math.max(
    gapPercent(latest.value, planned, baseline.value, target.value, direction),
    gapPercent(latest.value, planned, baseline.value, planned, direction, Math.abs(target.value - baseline.value) * 0.1),
  );
  const status: KpiRagStatus = gap >= red ? "red" : gap >= amber ? "amber" : "green";
  // Green at 0 can mean "nothing due yet", not "things are happening": say so,
  // and say when the first whole thing falls due (GRE-7642). Once that day has
  // passed, "under 1 until" is no longer true, so it is left out (GRE-7711).
  const belowOne = status === "green" && isCount && planned === baseline.value && Math.abs(linear - baseline.value) > 1e-9;
  const until = belowOne ? firstWholeStepDate(baseline, target) : null;
  return {
    status,
    reason: status !== "green" ? "behind_plan" : belowOne ? "plan_below_one" : "on_track",
    plannedValue: planned,
    gapPercent: gap,
    latestValue: latest.value,
    latestDate: latest.readingDate,
    ...(until && dayNumber(until) > dayNumber(today) ? { planBelowOneUntil: until } : {}),
  };
}

/**
 * Straight-line plan on `date`. A quarter of an install cannot happen: a count
 * KPI's plan rounds to the whole number already due, toward the baseline
 * (GRE-7632).
 */
function straightLinePlan(
  baseline: KpiReadingPoint,
  target: KpiReadingPoint,
  date: string,
  isCount: boolean,
  direction: KpiDirection,
): { linear: number; planned: number } {
  const linear = plannedKpiValue(baseline, target, date);
  const planned = isCount
    ? (direction === "down" ? Math.ceil(linear - 1e-9) : Math.floor(linear + 1e-9))
    : linear;
  return { linear, planned };
}

/** First day the straight-line plan is one whole step from the baseline. */
function firstWholeStepDate(baseline: KpiReadingPoint, target: KpiReadingPoint): string {
  const start = dayNumber(baseline.readingDate);
  const end = dayNumber(target.readingDate);
  const step = Math.min(end, start + Math.ceil((end - start) / Math.abs(target.value - baseline.value) - 1e-9));
  return new Date(step * DAY_MS).toISOString().slice(0, 10);
}

function gapPercent(
  value: number,
  planned: number,
  baseline: number,
  target: number,
  direction: KpiDirection,
  minimumSpan = 0,
): number {
  const shortfall = direction === "down" ? value - planned : planned - value;
  if (shortfall <= 0) return 0;
  const span = Math.max(Math.abs(target - baseline), minimumSpan) || Math.abs(target) || 1;
  return Math.round((shortfall / span) * 1000) / 10;
}

/** Status of a goal from the KPIs under it. */
export interface GoalRagRollup {
  /** Worst KPI status in the branch; null when no KPI in it has a status. */
  status: KpiRagStatus | null;
  red: number;
  amber: number;
  green: number;
  /** KPIs in the branch with no status (no reading or no plan). */
  noStatus: number;
}

export interface RollupGoal {
  id: string;
  parentId: string | null;
  kind: string | null;
  status: string;
}

const EMPTY_ROLLUP: GoalRagRollup = { status: null, red: 0, amber: 0, green: 0, noStatus: 0 };

/** Goals left out of the roll-up with their branches: cancelled, and drafts that are not live yet. */
const NOT_LIVE_STATUSES = new Set(["cancelled", "draft"]);

/**
 * Rolls KPI status up the goal tree (KPI → objective → pillar / CSF → vision):
 * worst child wins, so one red KPI makes its objective and pillar red. Counts
 * say how many KPIs sit under each goal in each colour. A KPI with no status
 * does not hide a red or amber; a branch with only unread KPIs has no status.
 * Cancelled goals and their branches are left out, as in the progress roll-up;
 * so are draft KPIs, which are not live until a person accepts them.
 */
export function rollUpKpiStatus(
  goals: readonly RollupGoal[],
  kpiStatusById: ReadonlyMap<string, KpiRagStatus | null>,
): Map<string, GoalRagRollup> {
  const children = new Map<string, RollupGoal[]>();
  for (const goal of goals) {
    if (!goal.parentId || NOT_LIVE_STATUSES.has(goal.status)) continue;
    const list = children.get(goal.parentId) ?? [];
    list.push(goal);
    children.set(goal.parentId, list);
  }

  const out = new Map<string, GoalRagRollup>();
  const visiting = new Set<string>();
  const visit = (goal: RollupGoal): GoalRagRollup => {
    const done = out.get(goal.id);
    if (done) return done;
    // A parent cycle in old data: stop here rather than loop.
    if (visiting.has(goal.id)) return EMPTY_ROLLUP;
    visiting.add(goal.id);
    const counts = { red: 0, amber: 0, green: 0, noStatus: 0 };
    if (goal.kind === "kpi" && goal.status !== "draft") {
      const own = kpiStatusById.get(goal.id) ?? null;
      if (own) counts[own] += 1;
      else counts.noStatus += 1;
    }
    for (const child of children.get(goal.id) ?? []) {
      const sub = visit(child);
      counts.red += sub.red;
      counts.amber += sub.amber;
      counts.green += sub.green;
      counts.noStatus += sub.noStatus;
    }
    visiting.delete(goal.id);
    const status: KpiRagStatus | null =
      counts.red > 0 ? "red" : counts.amber > 0 ? "amber" : counts.green > 0 ? "green" : null;
    const result = { status, ...counts };
    out.set(goal.id, result);
    return result;
  };
  for (const goal of goals) visit(goal);
  return out;
}
