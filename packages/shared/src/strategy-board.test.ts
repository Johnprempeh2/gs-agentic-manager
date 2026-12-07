import { describe, expect, it } from "vitest";
import { computeKpiStatus, rollUpKpiStatus, type KpiStatus } from "./goal-kpi-status.js";
import {
  boardEvidenceTrust,
  buildStrategyBoardAreas,
  buildStrategyBoardKpis,
  buildStrategyBoardOverdueActions,
  countStrategyBoardKpis,
  buildStrategyBoardWhyDigest,
  findPlanObjective,
  isOnCourseOnWeakEvidence,
  kpiAlertAction,
  rankStrategyBoardAttention,
  renderStrategyBoardBrief,
  strategyBoardNotMeasuredReason,
  renderStrategyBoardPackMarkdown,
  type StrategyBoardActionTask,
  type StrategyBoardGoal,
} from "./strategy-board.js";
import type { StrategyBoardPackSnapshot } from "./types/strategy-board.js";

const TODAY = "2026-10-10";

function goal(values: Partial<StrategyBoardGoal> & Pick<StrategyBoardGoal, "id" | "title">): StrategyBoardGoal {
  return {
    parentId: null,
    kind: null,
    status: "active",
    unit: null,
    targetValue: null,
    targetDate: null,
    ownerUserId: null,
    ownerAgentId: null,
    ...values,
  };
}

/** A small plan: one CSF with an objective and three KPIs (red, amber, green), and a second CSF with no reading. */
const GOALS: StrategyBoardGoal[] = [
  goal({ id: "vision", title: "Lead the region", kind: "vision" }),
  goal({ id: "csf-people", title: "Employer of choice", kind: "csf" }),
  goal({ id: "obj-retain", title: "Keep our people", kind: "objective", parentId: "csf-people", ownerUserId: "u-coo" }),
  goal({ id: "kpi-retention", title: "Staff retention", kind: "kpi", parentId: "obj-retain", unit: "%", targetValue: 90, targetDate: "2026-12-31", ownerUserId: "u-coo" }),
  goal({ id: "kpi-hiring", title: "Roles filled", kind: "kpi", parentId: "obj-retain", targetValue: 40, targetDate: "2026-12-31", ownerAgentId: "a-hr" }),
  goal({ id: "kpi-training", title: "Training hours", kind: "kpi", parentId: "csf-people", targetValue: 100, targetDate: "2026-12-31", ownerUserId: "u-coo" }),
  goal({ id: "csf-market", title: "Market expansion", kind: "csf" }),
  goal({ id: "kpi-launch", title: "Countries live", kind: "kpi", parentId: "csf-market", targetValue: 3, targetDate: "2027-06-30" }),
  goal({ id: "kpi-old", title: "Old KPI", kind: "kpi", parentId: "csf-market", status: "cancelled", targetValue: 1, targetDate: "2026-12-31" }),
  goal({ id: "kpi-draft", title: "Peer share (draft)", kind: "kpi", parentId: "csf-market", status: "draft" }),
];

function status(values: Partial<KpiStatus>): KpiStatus {
  return { status: null, reason: "no_reading", plannedValue: null, gapPercent: null, latestValue: null, latestDate: null, ...values };
}

const STATUS = new Map<string, KpiStatus>([
  ["kpi-retention", status({ status: "red", reason: "behind_plan", gapPercent: 35, latestValue: 70, plannedValue: 84, latestDate: "2026-10-08" })],
  ["kpi-hiring", status({ status: "amber", reason: "behind_plan", gapPercent: 12, latestValue: 30, plannedValue: 33, latestDate: "2026-09-20" })],
  ["kpi-training", status({ status: "green", reason: "on_track", gapPercent: 0, latestValue: 80, plannedValue: 78, latestDate: "2026-10-01" })],
  ["kpi-launch", status({})],
]);

const NAMES = {
  users: new Map([["u-coo", "Ama Mensah"]]),
  agents: new Map([["a-hr", "HR evidence agent"]]),
};

function boardKpis(snapshotById: Map<string, { status: "red" | "amber" | "green" | null; latestValue: number | null }> | null) {
  return buildStrategyBoardKpis({
    goals: GOALS,
    statusById: STATUS,
    latestReadingById: new Map([
      ["kpi-retention", { readingDate: "2026-10-08", source: "agent_verified" as const }],
      ["kpi-hiring", { readingDate: "2026-09-20", source: "owner_reported" as const }],
      ["kpi-training", { readingDate: "2026-10-01", source: "system" as const }],
    ]),
    snapshotById,
    openWhyById: new Map([["kpi-retention", 1]]),
    ownerNames: NAMES,
    today: TODAY,
  });
}

describe("strategy board KPIs", () => {
  it("places each KPI under its area and objective, with owner, source and age, and leaves cancelled and draft KPIs out", () => {
    const kpis = boardKpis(null);
    expect(kpis.map((kpi) => kpi.goalId)).toEqual(["kpi-retention", "kpi-hiring", "kpi-training", "kpi-launch"]);
    expect(kpis[0]).toMatchObject({
      areaId: "csf-people",
      objectiveId: "obj-retain",
      owner: { type: "user", id: "u-coo", name: "Ama Mensah" },
      latestReadingSource: "agent_verified",
      readingAgeDays: 2,
      openWhyRequests: 1,
      changedSinceSnapshot: false,
    });
    expect(kpis[1].owner).toEqual({ type: "agent", id: "a-hr", name: "HR evidence agent" });
    expect(kpis[2]).toMatchObject({ areaId: "csf-people", objectiveId: null });
    expect(kpis[3]).toMatchObject({ status: null, readingAgeDays: null, owner: null });
    expect(countStrategyBoardKpis(kpis)).toEqual({ red: 1, amber: 1, green: 1, noStatus: 1 });
  });

  it("marks what changed since the last board pack; a KPI not in the pack counts as changed", () => {
    const kpis = boardKpis(new Map([
      ["kpi-retention", { status: "amber", latestValue: 80 }],
      ["kpi-hiring", { status: "amber", latestValue: 31 }],
      ["kpi-training", { status: "green", latestValue: 70 }],
    ]));
    const changed = kpis.filter((kpi) => kpi.changedSinceSnapshot).map((kpi) => kpi.goalId);
    expect(changed).toEqual(["kpi-retention", "kpi-launch"]);
    expect(kpis[0]).toMatchObject({ previousStatus: "amber", previousValue: 80 });
  });

  it("ranks the attention queue red first, then by the biggest slippage", () => {
    const kpis = boardKpis(null);
    const extraRed = { ...kpis[0], goalId: "kpi-x", title: "Cash", gapPercent: 50 };
    const ranked = rankStrategyBoardAttention([kpis[1], kpis[0], kpis[2], extraRed]);
    expect(ranked.map((kpi) => kpi.goalId)).toEqual(["kpi-x", "kpi-retention", "kpi-hiring"]);
  });

  it("puts KPIs that are not measured after the slippages, with the reason (GRE-1325)", () => {
    const kpis = boardKpis(null);
    const noTarget = { ...kpis[3], goalId: "kpi-nt", title: "Brand trust", targetValue: null, reason: "no_plan" as const };
    const noDate = { ...kpis[3], goalId: "kpi-nd", title: "App rating", targetDate: null, reason: "no_plan" as const };
    const neither = { ...kpis[3], goalId: "kpi-nn", title: "Net promoter", targetValue: null, targetDate: null, reason: "no_plan" as const };
    const ranked = rankStrategyBoardAttention([noTarget, kpis[2], kpis[3], kpis[1], noDate, neither, kpis[0]]);
    expect(ranked.map((kpi) => [kpi.goalId, kpi.notMeasuredReason ?? null])).toEqual([
      ["kpi-retention", null],
      ["kpi-hiring", null],
      ["kpi-nd", "No target date"],
      ["kpi-nt", "No target"],
      ["kpi-launch", "No reading yet"],
      ["kpi-nn", "No target or target date"],
    ]);
  });

  it("puts on course KPIs on weak or stale evidence last, and leaves well evidenced ones out", () => {
    const kpis = boardKpis(null);
    const stale = { ...kpis[2], goalId: "kpi-stale", title: "Stale green", readingAgeDays: 45 };
    const selfReported = { ...kpis[2], goalId: "kpi-self", title: "Self reported green", latestReadingSource: "owner_reported" as const };
    const ranked = rankStrategyBoardAttention([selfReported, kpis[2], stale, kpis[3], kpis[0]]);
    expect(ranked.map((kpi) => kpi.goalId)).toEqual(["kpi-retention", "kpi-launch", "kpi-self", "kpi-stale"]);
    expect(isOnCourseOnWeakEvidence(kpis[2])).toBe(false);
    expect(isOnCourseOnWeakEvidence(stale)).toBe(true);
  });

  it("carries each KPI's recent readings as its trend", () => {
    const trend = [{ readingDate: "2026-09-01", value: 60 }, { readingDate: "2026-10-08", value: 70 }];
    const kpis = buildStrategyBoardKpis({
      goals: GOALS,
      statusById: STATUS,
      latestReadingById: new Map(),
      snapshotById: null,
      openWhyById: new Map(),
      trendById: new Map([["kpi-retention", trend]]),
      ownerNames: NAMES,
      today: TODAY,
    });
    expect(kpis[0].trend).toEqual(trend);
    expect(kpis[1].trend).toEqual([]);
  });

  it("gives each KPI its not-measured reason when it is built, and none when it has a status", () => {
    const kpis = boardKpis(null);
    expect(kpis.map((kpi) => kpi.notMeasuredReason)).toEqual([null, null, null, "No reading yet"]);
    const plain = buildStrategyBoardKpis({
      goals: [goal({ id: "k", title: "Unplanned", kind: "kpi" })],
      statusById: new Map(),
      latestReadingById: new Map(),
      snapshotById: null,
      openWhyById: new Map(),
      ownerNames: NAMES,
      today: TODAY,
    });
    expect(plain[0]).toMatchObject({ status: null, reason: "no_plan", notMeasuredReason: "No target or target date" });
    expect(strategyBoardNotMeasuredReason({ status: "green", reason: "on_track", targetValue: null, targetDate: null })).toBeNull();
  });

  it("builds areas with objectives and their roll-up", () => {
    const rollup = rollUpKpiStatus(GOALS, new Map([...STATUS].map(([id, s]) => [id, s.status])));
    const areas = buildStrategyBoardAreas(GOALS, rollup, NAMES);
    expect(areas.map((area) => [area.goalId, area.rollup.status])).toEqual([
      ["csf-people", "red"],
      ["csf-market", null],
    ]);
    expect(areas[0].objectives).toEqual([
      expect.objectContaining({ goalId: "obj-retain", owner: { type: "user", id: "u-coo", name: "Ama Mensah" } }),
    ]);
    expect(areas[0].objectives[0].rollup).toMatchObject({ status: "red", red: 1, amber: 1 });
  });
});

describe("buildStrategyBoardWhyDigest", () => {
  const base = { question: "Why?", ownerUserId: null, ownerAgentId: null };
  it("lists answers since the last pack, newest first, and open requests with their age, oldest first", () => {
    const kpis = boardKpis(null);
    const digest = buildStrategyBoardWhyDigest({
      requests: [
        { ...base, id: "old", goalId: "kpi-retention", status: "answered", answer: "Before the pack", createdAt: new Date("2026-08-01T00:00:00Z"), answeredAt: new Date("2026-08-02T00:00:00Z") },
        { ...base, id: "a1", goalId: "kpi-retention", status: "answered", answer: "Two leavers", ownerUserId: "u-coo", createdAt: new Date("2026-09-20T00:00:00Z"), answeredAt: new Date("2026-09-21T00:00:00Z") },
        { ...base, id: "a2", goalId: "kpi-hiring", status: "answered", answer: "Hiring freeze", createdAt: new Date("2026-09-25T00:00:00Z"), answeredAt: new Date("2026-10-01T00:00:00Z") },
        { ...base, id: "o2", goalId: "kpi-hiring", status: "open", answer: null, createdAt: new Date("2026-10-05T00:00:00Z"), answeredAt: null },
        { ...base, id: "o1", goalId: "kpi-retention", status: "open", answer: null, createdAt: new Date("2026-09-30T00:00:00Z"), answeredAt: null },
        { ...base, id: "gone", goalId: "kpi-cancelled", status: "open", answer: null, createdAt: new Date("2026-09-30T00:00:00Z"), answeredAt: null },
      ],
      kpis,
      ownerNames: NAMES,
      since: new Date("2026-09-01T00:00:00Z"),
      now: new Date("2026-10-10T12:00:00Z"),
    });
    expect(digest.answered.map((item) => [item.id, item.kpiTitle, item.ownerName])).toEqual([
      ["a2", "Roles filled", "HR evidence agent"],
      ["a1", "Staff retention", "Ama Mensah"],
    ]);
    expect(digest.open.map((item) => [item.id, item.ageDays])).toEqual([["o1", 10], ["o2", 5]]);
  });
});

describe("kpiAlertAction: a KPI with no current reading has not recovered (GRE-7711)", () => {
  it("keeps the open alert and opens none", () => {
    expect(kpiAlertAction("amber", true, "no_current_reading")).toBe("none");
    expect(kpiAlertAction("amber", false, "no_current_reading")).toBe("none");
    expect(kpiAlertAction("amber", true, "behind_plan")).toBe("clear");
    expect(kpiAlertAction("green", true, "on_track")).toBe("clear");
  });

  it("does not close the alert of goal 87737af4 on a stale 31 Oct reading", () => {
    const enquiries = {
      baselineValue: 0, baselineDate: "2026-10-11", targetValue: 2, targetDate: "2026-12-31", kpiDirection: "up" as const,
      amberThresholdPct: null, redThresholdPct: null, createdAt: "2026-10-11T09:00:00.000Z", unit: "enquiries",
    };
    const status = computeKpiStatus(enquiries, { value: 0, readingDate: "2026-10-31" }, null, "2026-12-07");
    expect(kpiAlertAction(status.status, true, status.reason)).toBe("none");
  });
});

describe("kpiAlertAction: no repeat alert for the same red state", () => {
  it("opens one alert when a KPI turns red, then stays quiet while it stays red", () => {
    expect(kpiAlertAction("red", false)).toBe("open");
    expect(kpiAlertAction("red", true)).toBe("none");
  });

  it("closes the red spell when the KPI recovers, so a later red alerts again", () => {
    expect(kpiAlertAction("amber", true)).toBe("clear");
    expect(kpiAlertAction("green", true)).toBe("clear");
    expect(kpiAlertAction(null, true)).toBe("clear");
    expect(kpiAlertAction("amber", false)).toBe("none");
    expect(kpiAlertAction("red", false)).toBe("open");
  });

  it("agrees with the KPI maths: a reading far behind plan is red", () => {
    const plan = { baselineValue: 100, baselineDate: "2026-01-01", targetValue: 200, targetDate: "2026-12-31", kpiDirection: null, amberThresholdPct: null, redThresholdPct: null, createdAt: "2026-01-01" };
    const red = computeKpiStatus(plan, { value: 110, readingDate: "2026-07-01" }, null, "2026-07-01");
    expect(kpiAlertAction(red.status, false)).toBe("open");
  });
});

describe("renderStrategyBoardPackMarkdown (board pack from fixture data)", () => {
  const kpis = boardKpis(null);
  const rollup = rollUpKpiStatus(GOALS, new Map([...STATUS].map(([id, s]) => [id, s.status])));
  const pack: StrategyBoardPackSnapshot = {
    version: 1,
    companyName: "Example Bank",
    title: "Q3 2026 board pack",
    periodStart: "2026-07-01",
    periodEnd: "2026-09-30",
    asOf: TODAY,
    counts: countStrategyBoardKpis(kpis),
    areas: buildStrategyBoardAreas(GOALS, rollup, NAMES),
    kpis,
    readings: [
      { goalId: "kpi-hiring", value: 30, readingDate: "2026-09-20", source: "owner_reported", note: "From the HR | sheet" },
      { goalId: "kpi-retention", value: 70, readingDate: "2026-09-15", source: "agent_verified", note: null },
    ],
    whyRequests: [
      {
        goalId: "kpi-retention",
        question: "Why did retention fall?",
        status: "answered",
        answer: "Two teams left after the merger.\nWe start stay interviews in October.",
        askedAt: "2026-09-16T08:00:00.000Z",
        answeredAt: "2026-09-18T10:00:00.000Z",
        ownerName: "Ama Mensah",
      },
      { goalId: "kpi-hiring", question: "When will hiring catch up?", status: "open", answer: null, askedAt: "2026-09-25T08:00:00.000Z", answeredAt: null, ownerName: "HR evidence agent" },
    ],
  };
  const markdown = renderStrategyBoardPackMarkdown(pack);
  const withActions = renderStrategyBoardPackMarkdown({ ...pack, overdueActions: overdueActions() });

  it("lists overdue actions under their objective and owner (GRE-1188)", () => {
    expect(withActions).toContain("## Overdue actions");
    expect(withActions).toContain("| Objective | Owner | Action | Due | Days overdue |");
    const first = withActions.indexOf("| Keep our people | Ama Mensah | GRE-2 Run stay interviews | 2026-09-30 | 10 |");
    const second = withActions.indexOf("| Keep our people | HR evidence agent | GRE-1 Publish the hiring plan | 2026-10-01 | 9 |");
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(withActions).not.toContain("Fix the printer");
    const none = renderStrategyBoardPackMarkdown({ ...pack, overdueActions: [] });
    expect(none).toContain("No plan action is past its due date.");
  });

  it("leaves the overdue section out of packs made before due dates existed", () => {
    expect(markdown).not.toContain("## Overdue actions");
  });

  it("has the title, period and KPI counts", () => {
    expect(markdown).toContain("# Q3 2026 board pack");
    expect(markdown).toContain("Example Bank · 2026-07-01 to 2026-09-30 · status as of 2026-10-10");
    expect(markdown).toContain("**KPIs:** 1 off course, 1 watch, 1 on course, 1 with no status.");
  });

  it("shows status by area with objectives", () => {
    expect(markdown).toContain("| Employer of choice (Critical success factor) | Off course | 1 off course, 1 watch, 1 on course |");
    expect(markdown).toContain("| ↳ Keep our people | Off course | Ama Mensah |");
    expect(markdown).toContain("| Market expansion (Critical success factor) | No status | 0 off course, 0 watch, 0 on course |");
  });

  it("lists slippages biggest first with source and owner", () => {
    const red = markdown.indexOf("| Staff retention | Off course | 35% | 70 % | 84 % | Agent verified (2 days old) | Ama Mensah |");
    const amber = markdown.indexOf("| Roles filled | Watch | 12% | 30 | 33 | Owner reported (20 days old) | HR evidence agent |");
    expect(red).toBeGreaterThan(0);
    expect(amber).toBeGreaterThan(red);
    expect(markdown).not.toContain("| Training hours | On course");
  });

  it("lists KPIs that are not measured, with the reason and owner (GRE-1325)", () => {
    expect(markdown).toContain("## Not measured");
    expect(markdown).toContain("1 of 4 KPIs cannot be judged on course or off course.");
    expect(markdown).toContain("| Countries live | No reading yet | No owner |");
    const slippages = markdown.slice(markdown.indexOf("## Slippages"), markdown.indexOf("## Not measured"));
    expect(slippages).not.toContain("Countries live");
  });

  it("reads the reason from an old pack whose KPIs have no notMeasuredReason field", () => {
    const old = kpis.map(({ notMeasuredReason: _drop, ...kpi }) => ({ ...kpi, targetValue: kpi.status ? kpi.targetValue : null }));
    expect(renderStrategyBoardPackMarkdown({ ...pack, kpis: old })).toContain("| Countries live | No target | No owner |");
  });

  it("includes owner explanations and open requests", () => {
    expect(markdown).toContain("**Staff retention** (asked 2026-09-16): Why did retention fall?");
    expect(markdown).toContain("> Two teams left after the merger.\n> We start stay interviews in October.");
    expect(markdown).toContain("Answered by Ama Mensah, 2026-09-18");
    expect(markdown).toContain("_No answer yet from HR evidence agent._");
  });

  it("separates verified from self-reported readings and escapes table pipes", () => {
    expect(markdown).toContain("2 readings: 1 checked by an agent or taken from a system, 1 reported by the owner.");
    expect(markdown).toContain("| Roles filled | 2026-09-20 | 30 | Owner reported | From the HR \\| sheet |");
    expect(markdown).toContain("| Staff retention | 2026-09-15 | 70 % | Agent verified |  |");
  });

  it("says when a section is empty", () => {
    const empty = renderStrategyBoardPackMarkdown({ ...pack, areas: [], kpis: [], readings: [], whyRequests: [], counts: { red: 0, amber: 0, green: 0, noStatus: 0 } });
    expect(empty).toContain("No pillars or critical success factors on the plan.");
    expect(empty).toContain("No KPI is off course or on watch.");
    expect(empty).toContain("Every KPI has a target, a target date and a reading.");
    expect(empty).toContain("No \"Why?\" requests in this period.");
    expect(empty).toContain("No readings dated in this period.");
  });
});

describe("renderStrategyBoardBrief (what the board agent answers from, GRE-1186)", () => {
  const brief = renderStrategyBoardBrief({
    companyName: "Pilot Co",
    issuePrefix: "PIL",
    asOf: TODAY,
    kpis: boardKpis(null),
    actions: [{ identifier: "PIL-12", title: "Run exit interviews", status: "in_progress", goalId: "kpi-retention", assigneeName: "HR evidence agent" }],
    checkIns: [{ goalId: "kpi-hiring", body: "Two offers out,\nboth due back Friday.", progressPercent: 60, date: "2026-10-07", authorName: "Ama Mensah" }],
    whyRequests: [{ goalId: "kpi-retention", question: "Why is retention down?", status: "answered", answer: "Two leavers in Q3.", askedAt: "2026-10-02" }],
  });

  it("gives every KPI with a reading its value, source and age", () => {
    expect(brief).toContain('KPI "Staff retention" [id kpi-retention] under Employer of choice > Keep our people: Off course, 35% behind plan; latest 70 % on 2026-10-08 (source: agent-checked; age: 2 days old)');
    expect(brief).toContain('KPI "Roles filled" [id kpi-hiring]');
    expect(brief).toContain("latest 30 on 2026-09-20 (source: owner-reported; age: 20 days old)");
    expect(brief).toContain("(source: system; age: 9 days old)");
  });

  it("says when a KPI has no reading, and gives the owner, due date and open why requests", () => {
    expect(brief).toContain('KPI "Countries live" [id kpi-launch] under Market expansion: No status; no reading yet (source: no reading; age: no reading)');
    expect(brief).toContain("target 90 % due 2026-12-31; owner Ama Mensah; 1 open \"Why?\" request.");
    expect(brief).toContain("owner HR evidence agent");
  });

  it("cites tasks, check-ins and why answers against their KPI", () => {
    expect(brief).toContain('Task PIL-12 "Run exit interviews": in_progress; assignee HR evidence agent; for KPI "Staff retention".');
    expect(brief).toContain('2026-10-07 by Ama Mensah on KPI "Roles filled" (60% done): Two offers out, both due back Friday.');
    expect(brief).toContain('On KPI "Staff retention", asked 2026-10-02: Why is retention down? → answer: Two leavers in Q3.');
  });

  it("names trust in the board's words", () => {
    expect(boardEvidenceTrust("owner_reported")).toBe("owner-reported");
    expect(boardEvidenceTrust("agent_verified")).toBe("agent-checked");
    expect(boardEvidenceTrust("system")).toBe("system");
    expect(boardEvidenceTrust(null)).toBe("no reading");
  });
});

/** Plan actions: tasks linked to an objective, an initiative under it, a KPI, or nothing on the plan. */
const ACTION_GOALS: StrategyBoardGoal[] = [
  ...GOALS,
  goal({ id: "init-stay", title: "Stay interviews", kind: "initiative", parentId: "obj-retain" }),
  goal({ id: "company", title: "Company goal" }),
];

function task(values: Partial<StrategyBoardActionTask> & Pick<StrategyBoardActionTask, "id" | "title">): StrategyBoardActionTask {
  return { identifier: null, status: "todo", goalId: null, dueDate: null, assigneeUserId: null, assigneeAgentId: null, ...values };
}

const TASKS: StrategyBoardActionTask[] = [
  task({ id: "t-hiring", identifier: "GRE-1", title: "Publish the hiring plan", goalId: "obj-retain", dueDate: "2026-10-01", assigneeAgentId: "a-hr" }),
  task({ id: "t-stay", identifier: "GRE-2", title: "Run stay interviews", goalId: "init-stay", dueDate: "2026-09-30", assigneeUserId: "u-coo" }),
  task({ id: "t-kpi", identifier: "GRE-3", title: "Check the retention data", goalId: "kpi-retention", dueDate: "2026-10-05", assigneeUserId: "u-coo" }),
  task({ id: "t-today", title: "Due today", goalId: "obj-retain", dueDate: TODAY }),
  task({ id: "t-later", title: "Due later", goalId: "obj-retain", dueDate: "2026-11-01" }),
  task({ id: "t-done", title: "Done late", goalId: "obj-retain", dueDate: "2026-09-01", status: "done" }),
  task({ id: "t-cancelled", title: "Cancelled late", goalId: "obj-retain", dueDate: "2026-09-01", status: "cancelled" }),
  task({ id: "t-off-plan", title: "Fix the printer", goalId: "company", dueDate: "2026-09-01" }),
  task({ id: "t-no-goal", title: "No goal", dueDate: "2026-09-01" }),
  task({ id: "t-area", title: "Under a CSF only", goalId: "csf-market", dueDate: "2026-09-01" }),
];

function overdueActions() {
  return buildStrategyBoardOverdueActions({ goals: ACTION_GOALS, tasks: TASKS, ownerNames: NAMES, today: TODAY });
}

describe("overdue plan actions (GRE-1188)", () => {
  it("finds the plan objective of a goal: itself, or the nearest objective above it", () => {
    const byId = new Map(ACTION_GOALS.map((g) => [g.id, g]));
    expect(findPlanObjective("obj-retain", byId)?.id).toBe("obj-retain");
    expect(findPlanObjective("init-stay", byId)?.id).toBe("obj-retain");
    expect(findPlanObjective("kpi-retention", byId)?.id).toBe("obj-retain");
    expect(findPlanObjective("csf-people", byId)).toBeNull();
    expect(findPlanObjective("company", byId)).toBeNull();
    expect(findPlanObjective(null, byId)).toBeNull();
    const cancelled = new Map(byId);
    cancelled.set("obj-retain", { ...byId.get("obj-retain")!, status: "cancelled" });
    expect(findPlanObjective("init-stay", cancelled)).toBeNull();
  });

  it("lists open plan tasks past their due date, under objective and owner, most overdue first", () => {
    const actions = overdueActions();
    expect(actions.map((a) => a.issueId)).toEqual(["t-stay", "t-kpi", "t-hiring"]);
    expect(actions[0]).toMatchObject({
      identifier: "GRE-2",
      dueDate: "2026-09-30",
      daysOverdue: 10,
      objectiveId: "obj-retain",
      objectiveTitle: "Keep our people",
      areaId: "csf-people",
      areaTitle: "Employer of choice",
      owner: { type: "user", id: "u-coo", name: "Ama Mensah" },
    });
    expect(actions[2].owner).toEqual({ type: "agent", id: "a-hr", name: "HR evidence agent" });
  });

  it("leaves out tasks not on the plan, not yet due, done or cancelled", () => {
    const ids = overdueActions().map((a) => a.issueId);
    for (const id of ["t-today", "t-later", "t-done", "t-cancelled", "t-off-plan", "t-no-goal", "t-area"]) {
      expect(ids).not.toContain(id);
    }
  });
});
