import { describe, expect, it } from "vitest";
import { computeKpiStatus, plannedKpiValue, rollUpKpiStatus, type KpiPlan } from "./goal-kpi-status.js";

// Revenue KPI: 100 on 1 Jan, 200 by 31 Dec 2026 (364 days). Mid-year plan ≈ 150.
const plan: KpiPlan = {
  baselineValue: 100,
  baselineDate: "2026-01-01",
  targetValue: 200,
  targetDate: "2026-12-31",
  kpiDirection: "up",
  amberThresholdPct: null,
  redThresholdPct: null,
  createdAt: "2026-01-01T09:00:00.000Z",
  unit: "USD",
};
const MID_YEAR = "2026-07-02"; // day 182 of 364: plan is exactly 150
const reading = (value: number, readingDate = MID_YEAR) => ({ value, readingDate });

describe("plannedKpiValue", () => {
  it("draws a straight line from baseline to target and stays flat outside it", () => {
    const baseline = reading(100, "2026-01-01");
    const target = reading(200, "2026-12-31");
    expect(plannedKpiValue(baseline, target, MID_YEAR)).toBe(150);
    expect(plannedKpiValue(baseline, target, "2025-06-01")).toBe(100);
    expect(plannedKpiValue(baseline, target, "2027-03-01")).toBe(200);
  });
});

describe("computeKpiStatus", () => {
  it("is green when the latest reading is on the planned path", () => {
    const result = computeKpiStatus(plan, reading(148), reading(100, "2026-01-01"), MID_YEAR);
    expect(result).toMatchObject({ status: "green", reason: "on_track", plannedValue: 150, gapPercent: 4 });
  });

  it("is green with no gap when ahead of plan", () => {
    expect(computeKpiStatus(plan, reading(170), null, MID_YEAR)).toMatchObject({ status: "green", gapPercent: 0 });
  });

  it("is amber from 10% of progress due, red from 20%", () => {
    expect(computeKpiStatus(plan, reading(146), null, MID_YEAR)).toMatchObject({ status: "green", gapPercent: 8 });
    expect(computeKpiStatus(plan, reading(145), null, MID_YEAR)).toMatchObject({ status: "amber", reason: "behind_plan", gapPercent: 10 });
    expect(computeKpiStatus(plan, reading(141), null, MID_YEAR)).toMatchObject({ status: "amber", gapPercent: 18 });
    expect(computeKpiStatus(plan, reading(140), null, MID_YEAR)).toMatchObject({ status: "red", reason: "behind_plan", gapPercent: 20 });
  });

  it("uses the KPI's own thresholds", () => {
    const strict = { ...plan, amberThresholdPct: 2, redThresholdPct: 5 };
    expect(computeKpiStatus(strict, reading(149), null, MID_YEAR).status).toBe("amber");
    expect(computeKpiStatus(strict, reading(145), null, MID_YEAR).status).toBe("red");
  });

  it("keeps a step KPI on course until its target date, then marks an unmet target red", () => {
    const step = { ...plan, baselineValue: 0, targetValue: 1, kpiPath: "target_by_date" as const };
    expect(computeKpiStatus(step, reading(0, "2026-10-31"), null, "2026-10-31")).toMatchObject({
      status: "green", gapPercent: 0,
    });
    expect(computeKpiStatus(step, reading(0, "2026-10-31"), null, "2026-12-31")).toMatchObject({
      status: "red", reason: "deadline_missed",
    });
  });

  it("does not call zero delivery green when a large target has progress due", () => {
    const longRange = { ...plan, baselineValue: 0, targetValue: 1_000_000, targetDate: "2030-12-31" };
    const result = computeKpiStatus(longRange, reading(0, "2026-10-31"), null, "2026-10-31");
    expect(result.plannedValue).toBeGreaterThan(0);
    expect(result).toMatchObject({ status: "red", gapPercent: 100 });
  });

  it("does not turn a small shortfall red in the first week", () => {
    const result = computeKpiStatus(plan, reading(101, "2026-01-08"), null, "2026-01-08");
    expect(result).toMatchObject({ status: "green", gapPercent: 9.2 });
  });

  it("treats down as good: above the planned path is behind", () => {
    // Churn from 20% to 10%: mid-year plan is 15.
    const churn = { ...plan, baselineValue: 20, targetValue: 10, kpiDirection: "down" as const };
    expect(computeKpiStatus(churn, reading(14), null, MID_YEAR)).toMatchObject({ status: "green", gapPercent: 0 });
    expect(computeKpiStatus(churn, reading(15.5), null, MID_YEAR)).toMatchObject({ status: "amber", gapPercent: 10 });
    expect(computeKpiStatus(churn, reading(16), null, MID_YEAR)).toMatchObject({ status: "red", gapPercent: 20 });
  });

  it("has no status when there is no reading", () => {
    expect(computeKpiStatus(plan, null, null, MID_YEAR)).toMatchObject({ status: null, reason: "no_reading" });
  });

  it("has no status without a target or a deadline", () => {
    expect(computeKpiStatus({ ...plan, targetValue: null }, reading(150), null, MID_YEAR).reason).toBe("no_plan");
    expect(computeKpiStatus({ ...plan, targetDate: null }, reading(150), null, MID_YEAR).reason).toBe("no_plan");
  });

  it("past the deadline: red when the target is not met, green when it is", () => {
    const after = "2027-01-15";
    expect(computeKpiStatus(plan, reading(195, "2027-01-10"), null, after)).toMatchObject({
      status: "red",
      reason: "deadline_missed",
      plannedValue: 200,
      gapPercent: 5,
    });
    expect(computeKpiStatus(plan, reading(201, "2027-01-10"), null, after)).toMatchObject({
      status: "green",
      reason: "target_met",
    });
    // A reading taken before the deadline is still judged against the target once it has passed.
    expect(computeKpiStatus(plan, reading(160, "2026-09-01"), null, after).reason).toBe("deadline_missed");
  });

  it("uses the first reading as the baseline when none is set", () => {
    const noBaseline = { ...plan, baselineValue: null, baselineDate: null };
    const result = computeKpiStatus(noBaseline, reading(140), reading(100, "2026-01-01"), MID_YEAR);
    expect(result).toMatchObject({ status: "red", plannedValue: 150 });
    // One reading only: it is the baseline, so it is on plan.
    expect(computeKpiStatus(noBaseline, reading(140), reading(140), MID_YEAR).status).toBe("green");
  });

  describe("a reading older than one period (GRE-7711)", () => {
    // Goal 87737af4: 0 → 2 qualified enquiries, 11 Oct to 31 Dec; latest reading 0 on 31 Oct.
    const enquiries: KpiPlan = {
      ...plan, unit: "enquiries", baselineValue: 0, baselineDate: "2026-10-11", targetValue: 2, targetDate: "2026-12-31",
    };
    const oct31 = reading(0, "2026-10-31");

    it("is amber \"no current reading\" with the reading's date and the plan at today", () => {
      // 7 Dec: the straight-line plan is 1.41, which a count KPI rounds to 1.
      expect(computeKpiStatus(enquiries, oct31, null, "2026-12-07")).toEqual({
        status: "amber", reason: "no_current_reading", plannedValue: 1, gapPercent: 50,
        latestValue: 0, latestDate: "2026-10-31",
      });
      // A measure KPI keeps the unrounded plan at today.
      expect(computeKpiStatus(plan, reading(150), null, "2026-09-01")).toMatchObject({
        status: "amber", reason: "no_current_reading", latestDate: MID_YEAR, plannedValue: expect.closeTo(166.76, 2),
      });
    });

    it("is never green, even when the old reading met the target", () => {
      expect(computeKpiStatus(plan, reading(250), null, "2026-09-01")).toMatchObject({
        status: "amber", reason: "no_current_reading",
      });
      const step = { ...plan, kpiPath: "target_by_date" as const };
      expect(computeKpiStatus(step, reading(100, "2026-03-01"), null, "2026-09-01")).toMatchObject({
        status: "amber", reason: "no_current_reading", plannedValue: 100,
      });
    });

    it("stays red when the deadline has passed and the target is not met", () => {
      expect(computeKpiStatus(plan, reading(160, "2026-09-01"), null, "2027-01-15")).toMatchObject({
        status: "red", reason: "deadline_missed",
      });
    });

    it("gives a fresh reading the same status as before", () => {
      // 31 days old is still current; the plan is judged at the reading's date.
      expect(computeKpiStatus(enquiries, oct31, null, "2026-12-01")).toMatchObject({
        status: "green", reason: "plan_below_one", plannedValue: 0,
      });
      expect(computeKpiStatus(plan, reading(148), null, "2026-08-02")).toMatchObject({
        status: "green", reason: "on_track", plannedValue: 150, gapPercent: 4,
      });
      expect(computeKpiStatus(plan, reading(140), null, "2026-08-02")).toMatchObject({ status: "red", reason: "behind_plan" });
    });

    it("uses the plan's own reading period", () => {
      const weekly = { ...enquiries, readingPeriodDays: 7 };
      expect(computeKpiStatus(weekly, oct31, null, "2026-11-08").reason).toBe("no_current_reading");
      expect(computeKpiStatus(weekly, oct31, null, "2026-11-07").reason).toBe("plan_below_one");
    });

    it("leaves out \"under 1 until\" once that day has passed", () => {
      // Plan under 1 at 31 Oct; the first enquiry falls due on 21 Nov.
      expect(computeKpiStatus(enquiries, oct31, null, "2026-11-20").planBelowOneUntil).toBe("2026-11-21");
      const after = computeKpiStatus(enquiries, oct31, null, "2026-11-21");
      expect(after).toMatchObject({ status: "green", reason: "plan_below_one" });
      expect(after.planBelowOneUntil).toBeUndefined();
    });
  });

  describe("count KPIs (GRE-7632)", () => {
    // 0 → 1 install over 4 days: one day in, the straight-line plan is 0.25.
    const installs: KpiPlan = {
      ...plan, unit: "installs", baselineValue: 0, baselineDate: "2026-01-01", targetValue: 1, targetDate: "2026-01-05",
    };
    // 0 → 4 clients over 10 days: four days in, the straight-line plan is 1.6.
    const clients: KpiPlan = {
      ...plan, unit: "clients", baselineValue: 0, baselineDate: "2026-01-01", targetValue: 4, targetDate: "2026-01-11",
    };

    it("is not red when a fractional plan rounds down to zero", () => {
      expect(computeKpiStatus(installs, reading(0, "2026-01-02"), null, "2026-01-02")).toMatchObject({
        status: "green", reason: "plan_below_one", plannedValue: 0, gapPercent: 0,
      });
    });

    describe("says when it is green only because the plan is under 1 (GRE-7642)", () => {
      it("gives the reason and the first day the plan reaches 1", () => {
        // 0 → 1 install over 4 days: the plan is 0.25 on day 1 and reaches 1 on 5 Jan.
        expect(computeKpiStatus(installs, reading(0, "2026-01-02"), null, "2026-01-02")).toMatchObject({
          status: "green", reason: "plan_below_one", planBelowOneUntil: "2026-01-05",
        });
        // 0 → 4 clients over 10 days: the plan is 0.4 on day 1, 0.8 on day 2, 1.2 on 4 Jan.
        expect(computeKpiStatus(clients, reading(0, "2026-01-02"), null, "2026-01-02")).toMatchObject({
          status: "green", reason: "plan_below_one", plannedValue: 0, planBelowOneUntil: "2026-01-04",
        });
      });

      it("counts the step from the baseline, in either direction", () => {
        // 4 → 0 open issues over 10 days: one day in the plan is 3.6, so 4 is on plan until the plan passes 3 on 4 Jan.
        const issues = { ...clients, unit: "issues", baselineValue: 4, targetValue: 0, kpiDirection: "down" as const };
        expect(computeKpiStatus(issues, reading(4, "2026-01-02"), null, "2026-01-02")).toMatchObject({
          status: "green", reason: "plan_below_one", plannedValue: 4, planBelowOneUntil: "2026-01-04",
        });
      });

      it("keeps on_track once a whole thing is due, and on the baseline day", () => {
        // Plan 1.6 rounds to 1: one client delivered is plainly on plan.
        const due = computeKpiStatus(clients, reading(1, "2026-01-05"), null, "2026-01-05");
        expect(due).toMatchObject({ status: "green", reason: "on_track", plannedValue: 1 });
        expect(due.planBelowOneUntil).toBeUndefined();
        // Plan exactly at the baseline: nothing is due, nothing was rounded.
        expect(computeKpiStatus(clients, reading(0, "2026-01-01"), null, "2026-01-01").reason).toBe("on_track");
      });

      it("leaves a % KPI on on_track", () => {
        const percent = computeKpiStatus({ ...installs, unit: "%" }, reading(0.25, "2026-01-02"), null, "2026-01-02");
        expect(percent).toMatchObject({ status: "green", reason: "on_track", plannedValue: 0.25 });
        expect(percent.planBelowOneUntil).toBeUndefined();
      });
    });

    it("is red when the plan rounds down to a whole thing not yet delivered", () => {
      expect(computeKpiStatus(clients, reading(0, "2026-01-05"), null, "2026-01-05")).toMatchObject({
        status: "red", reason: "behind_plan", plannedValue: 1,
      });
      expect(computeKpiStatus(clients, reading(1, "2026-01-05"), null, "2026-01-05").status).toBe("green");
    });

    it("rounds toward the baseline when down is good", () => {
      // 4 → 0 open issues over 10 days: four days in, the plan is 2.4, so 3 is on plan.
      const issues = { ...clients, unit: "issues", baselineValue: 4, targetValue: 0, kpiDirection: "down" as const };
      expect(computeKpiStatus(issues, reading(3, "2026-01-05"), null, "2026-01-05")).toMatchObject({
        status: "green", plannedValue: 3,
      });
    });

    it("treats a KPI with no unit and whole values as a count", () => {
      expect(computeKpiStatus({ ...installs, unit: null }, reading(0, "2026-01-02"), null, "2026-01-02").status).toBe("green");
    });

    it("keeps today's math for a percentage, hours or fractional KPI", () => {
      for (const unit of ["%", "hours", "per 100 runs"]) {
        expect(computeKpiStatus({ ...installs, unit }, reading(0, "2026-01-02"), null, "2026-01-02")).toMatchObject({
          status: "red", plannedValue: 0.25, gapPercent: 100,
        });
      }
      const fractional = { ...installs, targetValue: 1.5 };
      expect(computeKpiStatus(fractional, reading(0, "2026-01-02"), null, "2026-01-02")).toMatchObject({
        status: "red", plannedValue: 0.375,
      });
    });
  });

  it("gives a draft KPI no status, even with a target and a reading (GRE-1161)", () => {
    const draft = { ...plan, status: "draft" };
    expect(computeKpiStatus(draft, reading(100), reading(100), MID_YEAR)).toMatchObject({
      status: null,
      reason: "draft",
      latestValue: 100,
    });
    expect(computeKpiStatus({ ...draft, targetValue: null, targetDate: null }, null, null, MID_YEAR).reason).toBe("draft");
  });
});

describe("rollUpKpiStatus", () => {
  // pillar → objective A → KPI 1 (green), KPI 2 (amber)
  //        → objective B → KPI 3 (red), KPI 4 (no reading)
  //        → objective C (cancelled) → KPI 5 (red)
  const goals = [
    { id: "pillar", parentId: null, kind: "pillar", status: "active" },
    { id: "objA", parentId: "pillar", kind: "objective", status: "active" },
    { id: "objB", parentId: "pillar", kind: "objective", status: "active" },
    { id: "objC", parentId: "pillar", kind: "objective", status: "cancelled" },
    { id: "kpi1", parentId: "objA", kind: "kpi", status: "active" },
    { id: "kpi2", parentId: "objA", kind: "kpi", status: "active" },
    { id: "kpi3", parentId: "objB", kind: "kpi", status: "active" },
    { id: "kpi4", parentId: "objB", kind: "kpi", status: "active" },
    { id: "kpi5", parentId: "objC", kind: "kpi", status: "active" },
  ];
  const statuses = new Map([
    ["kpi1", "green" as const],
    ["kpi2", "amber" as const],
    ["kpi3", "red" as const],
    ["kpi4", null],
    ["kpi5", "red" as const],
  ]);

  it("worst child wins from KPI to objective to pillar", () => {
    const rollup = rollUpKpiStatus(goals, statuses);
    expect(rollup.get("kpi1")).toEqual({ status: "green", red: 0, amber: 0, green: 1, noStatus: 0 });
    expect(rollup.get("objA")).toEqual({ status: "amber", red: 0, amber: 1, green: 1, noStatus: 0 });
    expect(rollup.get("objB")).toEqual({ status: "red", red: 1, amber: 0, green: 0, noStatus: 1 });
    // The cancelled objective's red KPI is left out of the pillar.
    expect(rollup.get("pillar")).toEqual({ status: "red", red: 1, amber: 1, green: 1, noStatus: 1 });
  });

  it("a branch with only unread KPIs has no status; one green KPI makes it green", () => {
    const rollup = rollUpKpiStatus(goals, new Map([["kpi1", "green" as const]]));
    expect(rollup.get("objB")?.status).toBeNull();
    expect(rollup.get("pillar")).toMatchObject({ status: "green", green: 1, noStatus: 3 });
  });

  it("leaves draft KPIs out until a person accepts them (GRE-1161)", () => {
    const withDraft = [...goals, { id: "draft1", parentId: "objA", kind: "kpi", status: "draft" }];
    const rollup = rollUpKpiStatus(withDraft, new Map([...statuses, ["draft1", "red" as const]]));
    expect(rollup.get("draft1")).toEqual({ status: null, red: 0, amber: 0, green: 0, noStatus: 0 });
    expect(rollup.get("objA")).toEqual({ status: "amber", red: 0, amber: 1, green: 1, noStatus: 0 });
  });

  it("survives a parent cycle in old data", () => {
    const cyclic = [
      { id: "a", parentId: "b", kind: "objective", status: "active" },
      { id: "b", parentId: "a", kind: "pillar", status: "active" },
    ];
    expect(() => rollUpKpiStatus(cyclic, new Map())).not.toThrow();
  });
});
