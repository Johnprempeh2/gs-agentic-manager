import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACCOUNT_REFUSAL_REASONS, EXECUTION_HOLD_CAUSES, accountRefusalReason, computeAuthFailures, computeParkedTreeWeek, computeParkedWakes, computeRepairEscalations, computeRunFailures, computeStrandedTrees, computeThrottledRewakes, computeWakeLatency, datesInText, formatRecoveryWindow, needsRecoveryFallback, withRecoveryWindow, formatParkedTrees, percentile, pickPriorReport, weightedMedian } from "./compute.mjs";

const now = "2026-09-27T12:00:00.000Z";
const hoursAgo = (hours) => new Date(Date.parse(now) - hours * 3_600_000).toISOString();
const issue = (id, fields = {}) => ({ id, companyId: "c", identifier: id.toUpperCase(), parentId: null, status: "todo", assigneeAgentId: "a1", assigneeUserId: null, updatedAt: hoursAgo(5), ...fields });
const base = (fields = {}) => ({ now, issues: [], runs: [], activity: [], agents: [{ id: "a1", status: "idle", timerHeartbeat: false }], ...fields });

test("R1: an agent-assigned open tree with no path is stranded; each live path clears it", () => {
  const snapshot = base({ issues: [issue("root", { status: "in_progress" }), issue("child", { parentId: "root", status: "blocked" })] });
  const r1 = computeStrandedTrees(snapshot);
  assert.equal(r1.weekly, 1);
  assert.deepEqual(r1.stranded[0].openIssues.map((entry) => entry.identifier), ["ROOT", "CHILD"]);

  // Paths sit on the leaf: the parent waits on its child, so the child covers it.
  const cleared = {
    run: { runs: [{ id: "r", issueId: "child", status: "queued", createdAt: hoursAgo(5) }] },
    runByTaskId: { runs: [{ id: "r", taskId: "child", status: "queued", createdAt: hoursAgo(5) }] },
    runByNativeIssue: { runs: [{ id: "r", nativeIssueId: "child", status: "queued", createdAt: hoursAgo(5) }] },
    wake: { wakeRequests: [{ issueId: "child", status: "queued" }] },
    claimedWake: { wakeRequests: [{ taskId: "child", status: "claimed" }] },
    // A deferred wake is live only behind a live holder (see D1); the fixture carries one.
    deferredWakeContext: {
      runs: [{ id: "h", issueId: "child", status: "running", createdAt: hoursAgo(1), startedAt: hoursAgo(1), lastOutputAt: hoursAgo(0.9) }],
      wakeRequests: [{ contextIssueId: "child", status: "deferred_issue_execution" }],
    },
    interaction: { interactions: [{ issueId: "child", status: "pending" }] },
    approval: { approvals: [{ issueId: "child", status: "pending" }] },
    recovery: { recoveryActions: [{ sourceIssueId: "child", resolvedAt: null, status: "active", ownerType: "agent" }] },
    monitor: { issues: [issue("root", { status: "in_progress" }), issue("child", { parentId: "root", status: "blocked", monitorNextCheckAt: hoursAgo(-1) })] },
    hold: { treeHolds: [{ rootIssueId: "root", status: "active" }] },
    timer: { agents: [{ id: "a1", status: "idle", timerHeartbeat: true }] },
    human: { issues: [issue("root", { status: "in_progress" }), issue("child", { parentId: "root", status: "blocked", assigneeUserId: "u1" })] },
  };
  for (const [name, extra] of Object.entries(cleared)) {
    assert.equal(computeStrandedTrees({ ...snapshot, ...extra }).total, 0, name);
  }
  // A path on the parent does not cover the child beneath it.
  const parentOnly = computeStrandedTrees({ ...snapshot, wakeRequests: [{ issueId: "root", status: "queued" }] });
  assert.deepEqual(parentOnly.stranded[0].uncoveredIssues.map((entry) => entry.identifier), ["CHILD"]);
});

test("R1: an agent chat waiting on its user is covered; one on the agent's turn is not", () => {
  // Chats are created `in_review` with an agent assignee; `waiting` means the user's turn.
  const chat = (conversationState) => base({ issues: [issue("chat", { status: "in_review", conversationUserId: "u1", conversationState })] });
  assert.equal(computeStrandedTrees(chat("waiting")).total, 0);
  assert.equal(computeStrandedTrees(chat("active")).total, 1);
});

test("R1: a human-owned unblock descriptor is live; an agent-owned note is not", () => {
  const blocked = (owner) => base({ issues: [issue("root", {
    status: "blocked",
    unblockDescriptor: { owner, action: "Provide the decision." },
  })] });

  assert.equal(computeStrandedTrees(blocked("board")).total, 0);
  assert.equal(computeStrandedTrees(blocked({ userId: "u1" })).total, 0);
  assert.equal(computeStrandedTrees(blocked({ agentId: "a1" })).total, 1);

  const scheduled = base({ issues: [issue("root", {
    status: "blocked",
    unblockDescriptor: {
      owner: { agentId: "a1" },
      action: "Start after the agreed date.",
      expectedBy: "2026-09-28",
    },
  })] });
  assert.equal(computeStrandedTrees(scheduled).total, 0, "the waiting-date sweep owns the future wake");
  scheduled.issues[0].unblockDescriptor.expectedByWokenFor = "2026-09-28";
  assert.equal(computeStrandedTrees(scheduled).total, 1, "the same date is no longer a path after its one wake");
});

test("R1: an active routine is a live continuation for its parent issue", () => {
  const snapshot = base({ issues: [issue("root", { status: "in_progress" })] });

  assert.equal(computeStrandedTrees(snapshot).total, 1);
  assert.equal(computeStrandedTrees({
    ...snapshot,
    routines: [{ parentIssueId: "root", status: "active" }],
  }).total, 0);
  assert.equal(computeStrandedTrees({
    ...snapshot,
    routines: [{ parentIssueId: "root", status: "paused" }],
  }).total, 1);
});

test("R1: a paused agent's timer heartbeat is not a live path", () => {
  const snapshot = base({ issues: [issue("root")], agents: [{ id: "a1", status: "paused", timerHeartbeat: true }] });
  assert.equal(computeStrandedTrees(snapshot).total, 1);
});

test("R1: blocker chains propagate liveness across trees; a dead blocker does not", () => {
  const issues = [issue("x", { status: "in_progress" }), issue("y", { status: "blocked" }), issue("z", { status: "blocked" })];
  const relations = [{ blockerIssueId: "y", blockedIssueId: "z" }, { blockerIssueId: "x", blockedIssueId: "y" }];
  const live = base({ issues, relations, runs: [{ id: "r", issueId: "x", status: "running", createdAt: hoursAgo(1) }] });
  assert.equal(computeStrandedTrees(live).total, 0);
  assert.equal(computeStrandedTrees(base({ issues, relations })).total, 3);
});

test("R1: closed, backlog, recently active and old trees are handled", () => {
  const snapshot = base({ issues: [
    issue("done", { status: "done" }),
    issue("parked", { status: "backlog" }),
    issue("fresh", { updatedAt: hoursAgo(0.1) }),
    issue("old", { updatedAt: hoursAgo(24 * 30) }),
  ] });
  const r1 = computeStrandedTrees(snapshot);
  assert.equal(r1.total, 1, "only the old tree is stranded; fresh is inside the grace period");
  assert.equal(r1.weekly, 0, "the old tree stopped before the window");
});

// GRE-21 audit: strands the server can produce that R1 used to read as live.

test("R1 blind spot B1: a recovery action escalated to the board is not a live path", () => {
  // Budget exhaustion sets status 'escalated', owner 'board', no owner ids, no
  // wake policy, and leaves resolved_at null (issue-recovery-actions.ts:326-362).
  const issues = [issue("root", { status: "blocked" })];
  const active = { sourceIssueId: "root", resolvedAt: null, status: "active", ownerType: "agent" };
  assert.equal(computeStrandedTrees(base({ issues, recoveryActions: [active] })).total, 0, "an active recovery action is live");
  const escalated = { sourceIssueId: "root", resolvedAt: null, status: "escalated", ownerType: "board" };
  assert.equal(computeStrandedTrees(base({ issues, recoveryActions: [escalated] })).total, 1);
});

test("R1 blind spot B2: a running run silent past the stale-run threshold is not a live path", () => {
  // The active-run watchdog only folds silent runs whose issue is already
  // done/cancelled; the orphan reaper only acts on lost processes. A hung
  // process on an open issue stays 'running' indefinitely.
  const issues = [issue("root", { status: "in_progress" })];
  const hung = { id: "r", issueId: "root", status: "running", createdAt: hoursAgo(6), startedAt: hoursAgo(6), lastOutputAt: hoursAgo(6) };
  assert.equal(computeStrandedTrees(base({ issues, runs: [hung] })).total, 1);
  const talking = { ...hung, lastOutputAt: hoursAgo(3.5) };
  assert.equal(computeStrandedTrees(base({ issues, runs: [talking] })).total, 0, "output inside the threshold keeps it live");
});

test("R1 blind spot B3: an overdue monitor that never fired is not a live path", () => {
  // Server liveness treats a monitor as a path only while next_check_at is in
  // the future (issue-graph-liveness.ts:197). A dispatch that throws keeps the
  // column set and is only logged (heartbeat.ts tickDueIssueMonitors).
  const issues = [issue("root", { status: "in_progress", monitorNextCheckAt: hoursAgo(3) })];
  assert.equal(computeStrandedTrees(base({ issues })).total, 1);
  const justDue = [issue("root", { status: "in_progress", monitorNextCheckAt: hoursAgo(0.25) })];
  assert.equal(computeStrandedTrees(base({ issues: justDue })).total, 0, "overdue by less than the grace period is still live");
  // tickDueIssueMonitors re-claims every 5 minutes and bumps updated_at each
  // time; that write is not activity, so the tree still counts as stopped.
  const reclaimed = [issue("root", { status: "in_progress", monitorNextCheckAt: hoursAgo(3), monitorWakeRequestedAt: hoursAgo(0.05), updatedAt: hoursAgo(0.05) })];
  const r1 = computeStrandedTrees(base({ issues: reclaimed }));
  assert.equal(r1.total, 1);
  assert.equal(r1.stranded[0].lastActivityAt, hoursAgo(3));
});

test("R1 blind spot B4: a live branch does not hide a dead sibling", () => {
  // The parent waits on its children, so a live child covers it. A sibling
  // with no path of its own is still stranded; nothing will wake it.
  const issues = [
    issue("root", { status: "in_progress" }),
    issue("live", { parentId: "root", status: "in_progress" }),
    issue("dead", { parentId: "root", status: "todo" }),
  ];
  const runs = [{ id: "r", issueId: "live", status: "running", createdAt: hoursAgo(1), startedAt: hoursAgo(1), lastOutputAt: hoursAgo(0.9) }];
  const r1 = computeStrandedTrees(base({ issues, runs }));
  assert.equal(r1.total, 1);
  assert.deepEqual(r1.stranded[0].uncoveredIssues.map((entry) => entry.identifier), ["DEAD"]);
});

// GRE-23: two more strands behind a deferred wake. Enqueue never defers behind
// a dead lock (heartbeat.ts enqueueWakeup clears it first), so a deferred wake
// only moves when its live holder releases and the drain promotes it
// (wake-queue use-cases.ts runReleaseDrain). GRE-24 changed the definition.

test("R1 strand D1: a deferred wake whose holder died without a drain is not a live path", () => {
  // sweepStaleIssueLocks clears a lock held by a terminal or missing run with a
  // bare update and never drains the queue (recovery/service.ts). The only
  // later promoter, resumeQueuedRuns, takes comment or interaction wakes on a
  // legacy run only (heartbeat.ts); an assignment, mention or dependency wake
  // stays deferred. hasActiveExecutionPath counts it as live, so
  // reconcileStrandedAssignedIssues skips the issue too.
  const issues = [issue("root", { status: "in_progress" })];
  const failed = { id: "r", issueId: "root", status: "failed", createdAt: hoursAgo(5), finishedAt: hoursAgo(5) };
  const wakeRequests = [{ issueId: "root", status: "deferred_issue_execution" }];
  assert.equal(computeStrandedTrees(base({ issues, runs: [failed], wakeRequests })).total, 1);
  const holder = { id: "h", issueId: "root", status: "running", createdAt: hoursAgo(1), startedAt: hoursAgo(1), lastOutputAt: hoursAgo(0.9) };
  assert.equal(computeStrandedTrees(base({ issues, runs: [holder], wakeRequests })).total, 0, "a live holder will drain it on release");
});

test("R1 strand D2: a deferred wake behind an execution hold is not a live path", () => {
  // settleUnrecoverableExecutions resolves the recovery action but keeps
  // evidence.automaticRecovery.replay = 'blocked' and sets the issue blocked
  // (execution-recovery-resolution.ts). executionBlockerPredicate still counts
  // that resolved row as a hold (execution-blocker.ts), so release returns
  // "released" without draining (wake-queue adapters/postgres.ts
  // withIssueExecutionLock) and dispatch cancels any queued run as stale
  // (run-dispatch adapters/postgres.ts decideCurrentRunStaleness). The wake
  // waits for a person who is not the assignee. An escalated hold is the same.
  const issues = [issue("root", { status: "blocked" })];
  const wakeRequests = [{ issueId: "root", status: "deferred_issue_execution" }];
  const replayBlocked = { sourceIssueId: "root", resolvedAt: hoursAgo(5), status: "resolved", cause: "uncertain_provider_action", replay: "blocked" };
  assert.equal(computeStrandedTrees(base({ issues, wakeRequests, recoveryActions: [replayBlocked] })).total, 1);
  const escalated = { sourceIssueId: "root", resolvedAt: null, status: "escalated", ownerType: "board", cause: "execution_recovery_budget_exhausted" };
  assert.equal(computeStrandedTrees(base({ issues, wakeRequests, recoveryActions: [escalated] })).total, 1);
  // Under the hold a live holder does not help: release skips the drain, and
  // dispatch cancels a queued or retry run as stale. A running run still counts.
  const running = { id: "h", issueId: "root", status: "running", createdAt: hoursAgo(1), startedAt: hoursAgo(1), lastOutputAt: hoursAgo(0.9) };
  const queued = { id: "q", issueId: "root", status: "queued", createdAt: hoursAgo(1) };
  assert.equal(computeStrandedTrees(base({ issues, wakeRequests, runs: [queued], recoveryActions: [replayBlocked] })).total, 1, "a queued run under a hold is cancelled at dispatch");
  assert.equal(computeStrandedTrees(base({ issues, wakeRequests, runs: [running], recoveryActions: [replayBlocked] })).total, 0, "a running run is still working");
  // Only a reconciliation cause makes a hold; replay-blocked evidence alone does not.
  const otherCause = { ...replayBlocked, cause: "stranded_assigned_issue" };
  assert.equal(computeStrandedTrees(base({ issues, wakeRequests, runs: [queued], recoveryActions: [otherCause] })).total, 0);
});

test("R1: the execution-hold causes match the shared EXECUTION_RECONCILIATION_CAUSES", () => {
  const source = readFileSync(new URL("../../../packages/shared/src/types/execution-projection.ts", import.meta.url), "utf8");
  const list = source.match(/EXECUTION_RECONCILIATION_CAUSES = \[([^\]]*)\]/)[1];
  assert.deepEqual([...EXECUTION_HOLD_CAUSES].sort(), [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort());
});

test("R1: a hold on a subtree covers the issues beneath it only", () => {
  const issues = [
    issue("root", { status: "in_progress" }),
    issue("held", { parentId: "root", status: "blocked" }),
    issue("under", { parentId: "held", status: "todo" }),
    issue("other", { parentId: "root", status: "todo" }),
  ];
  const r1 = computeStrandedTrees(base({ issues, treeHolds: [{ rootIssueId: "held", status: "active" }] }));
  assert.deepEqual(r1.stranded[0].uncoveredIssues.map((entry) => entry.identifier), ["OTHER"]);
});

test("R1: a chain behind a blocker a person parked in backlog is parked, not stranded", () => {
  // GRE-1784: John tabled GRE-1452, GRE-1463 and GRE-1612; the blocked chains
  // behind them wait on his decision, not on a lost wake.
  const issues = [
    issue("parked", { status: "backlog" }),
    issue("mid", { status: "blocked" }),
    // The parent waits on its child, which waits on the chain.
    issue("leaf", { status: "in_progress" }),
    issue("leafChild", { parentId: "leaf", status: "blocked" }),
  ];
  const relations = [{ blockerIssueId: "parked", blockedIssueId: "mid" }, { blockerIssueId: "mid", blockedIssueId: "leafChild" }];
  // Nobody vouches for the backlog move: the chain is stranded, as before.
  assert.equal(computeStrandedTrees(base({ issues, relations })).total, 2);

  const byPerson = {
    tabled: { issues: issues.map((entry) => (entry.id === "parked" ? { ...entry, tabledByUserId: "u1" } : entry)) },
    movedByUser: { backlogParkers: [{ issueId: "parked", actorType: "user" }] },
  };
  for (const [name, extra] of Object.entries(byPerson)) {
    const r1 = computeStrandedTrees(base({ issues, relations, ...extra }));
    assert.equal(r1.total, 0, name);
    assert.equal(r1.parked, 2, name);
    assert.deepEqual(r1.parkedTrees.map((tree) => [tree.rootIdentifier, tree.parkedBy]), [["MID", ["PARKED"]], ["LEAF", ["PARKED"]]], name);
  }
  // An agent's backlog move is not a person's decision: still stranded.
  assert.equal(computeStrandedTrees(base({ issues, relations, backlogParkers: [{ issueId: "parked", actorType: "agent" }] })).total, 2);
  // A dead issue beside the parked chain keeps its tree stranded.
  const withDead = [...issues, issue("dead", { parentId: "leaf", status: "todo" })];
  const r1 = computeStrandedTrees(base({ issues: withDead, relations, backlogParkers: [{ issueId: "parked", actorType: "user" }] }));
  assert.deepEqual(r1.stranded.map((tree) => tree.uncoveredIssues.map((entry) => entry.identifier)), [["DEAD"]]);
  assert.equal(r1.parked, 1);
});

// GRE-7351 (register row 292): R1 = 0 on 3 Dec hid GRE-6092, parked behind
// backlog GRE-6123 since 24 Nov, carrying a Mac test due before the 12 Dec install.
const parkedTree = (rootFields = {}, blockerFields = {}) => ({
  issues: [issue("blocker", { status: "backlog", ...blockerFields }), issue("root", { status: "blocked", ...rootFields })],
  relations: [{ blockerIssueId: "blocker", blockedIssueId: "root" }],
  backlogParkers: [{ issueId: "blocker", actorType: "user", parkedAt: "2026-09-17T09:00:00.000Z" }],
});

test("R1 parked trees: none parked prints a zero count and None", () => {
  const r1 = computeStrandedTrees(base({ issues: [issue("root", { status: "done" })] }));
  const week = computeParkedTreeWeek(r1, null);
  assert.deepEqual([week.count, week.change, week.flagged], [0, null, 0]);
  const lines = formatParkedTrees(r1, week);
  assert.match(lines.join("\n"), /Parked trees: \*\*0\*\* · no report from a week ago to compare · 0 with a date within 14 days/);
  assert.equal(lines.at(-1), "None.");
});

test("R1 parked trees: a near date on a member flags the tree, with its age and week-on-week change", () => {
  // The Aura date is in the root's description; no due date is set.
  const r1 = computeStrandedTrees(base(parkedTree({ description: "Mac test must pass before the 3 Oct Aura install. Waiting since 17 Sep." })));
  assert.equal(r1.total, 0, "R1 itself is unchanged");
  const [tree] = r1.parkedTrees;
  assert.equal(tree.parkedSince, "2026-09-17T09:00:00.000Z");
  assert.equal(tree.daysParked, 10);
  assert.deepEqual(tree.nearDates, [{ identifier: "ROOT", date: "2026-10-03", source: "description", overdue: false }], "a past text date is not a deadline");

  const prior = { windowEnd: "2026-09-20T12:00:00.000Z", r1: { parked: 0, parkedTrees: [] } };
  const week = computeParkedTreeWeek(r1, pickPriorReport([prior, { windowEnd: hoursAgo(24), r1: { parked: 5, parkedTrees: [] } }], now));
  assert.deepEqual([week.count, week.priorCount, week.change, week.newTrees, week.flagged], [1, 0, 1, ["ROOT"], 1]);
  const text = formatParkedTrees(r1, week).join("\n");
  assert.match(text, /Parked trees: \*\*1\*\* · \+1 since 2026-09-20 \(was 0; new ROOT; cleared none\) · 1 with a date within 14 days/);
  assert.match(text, /- ROOT: ROOT \(blocked\) wait on BLOCKER .* parked 10 days, since 2026-09-17 · \*\*DATE WITHIN 14 DAYS:\*\* ROOT 2026-10-03 \(description\)/);

  // A due date field wins over text, and an overdue one is still flagged.
  const due = computeStrandedTrees(base(parkedTree({}, { dueDate: "2026-09-25" }))).parkedTrees[0].nearDates;
  assert.deepEqual(due, [{ identifier: "BLOCKER", date: "2026-09-25", source: "due date", overdue: true }]);
});

test("R1 parked trees: a tree with no date, or one past the horizon, is not flagged", () => {
  for (const [name, fields] of Object.entries({
    none: {},
    farDue: { dueDate: "2026-10-12" },
    farText: { title: "Install on 2026-10-30" },
    notADate: { title: "12 decisions to review" },
  })) {
    const r1 = computeStrandedTrees(base(parkedTree(fields)));
    assert.equal(r1.parked, 1, name);
    assert.deepEqual(r1.parkedTrees[0].nearDates, [], name);
    assert.doesNotMatch(formatParkedTrees(r1, computeParkedTreeWeek(r1, null)).join("\n"), /DATE WITHIN/, name);
  }
});

test("R1 parked trees: text dates in common forms; no year takes the nearest", () => {
  const nowMs = Date.parse(now);
  const iso = (values) => values.map((value) => new Date(value).toISOString().slice(0, 10));
  assert.deepEqual(iso(datesInText("by 12 Dec, then Jan 3rd 2027 and 2026-10-01; 31 Feb is not real", nowMs)), ["2026-10-01", "2026-12-12", "2027-01-03"]);
  assert.deepEqual(iso(datesInText("on 2 January", Date.parse("2026-12-20T00:00:00Z"))), ["2027-01-02"]);
});

test("R2: failure rate excludes cancellations; recovery is split by human intervention", () => {
  const runs = [
    { id: "ok", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(10) },
    { id: "f1", issueId: "i1", status: "failed", finishedAt: hoursAgo(9) },
    { id: "ok1", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(8) },
    { id: "f2", issueId: "i2", status: "timed_out", finishedAt: hoursAgo(9) },
    { id: "ok2", issueId: "i2", status: "succeeded", finishedAt: hoursAgo(7) },
    { id: "f3", issueId: "i3", status: "interrupted", finishedAt: hoursAgo(9) },
    { id: "f4", issueId: null, status: "failed", finishedAt: hoursAgo(9) },
    { id: "c", issueId: "i3", status: "cancelled", finishedAt: hoursAgo(9) },
    { id: "old", issueId: "i3", status: "failed", finishedAt: hoursAgo(24 * 10) },
  ];
  const activity = [
    { actorType: "user", action: "issue.comment_added", entityType: "issue", entityId: "i2", createdAt: hoursAgo(8) },
    { actorType: "user", action: "issue.read_marked", entityType: "issue", entityId: "i1", createdAt: hoursAgo(8.5) },
  ];
  const r2 = computeRunFailures(base({ runs, activity }));
  assert.equal(r2.failed, 4);
  assert.equal(r2.succeeded, 3);
  assert.equal(r2.cancelled, 1);
  assert.equal(r2.failureRate, 4 / 7);
  assert.equal(r2.recoveredWithoutHuman, 1, "i1 recovered; a read marker is not an intervention");
  assert.equal(r2.recoveredWithHuman, 1, "i2 needed a human comment");
  assert.equal(r2.unresolved, 1);
  assert.equal(r2.failedWithoutIssue, 1);
  assert.equal(r2.unattendedRecoveryShare, 1 / 3);
});

test("R2: a thin week takes the recovery share over 28 days and names the window; the failure rate stays on 7 (GRE-7658)", () => {
  // 3 failures in the last 7 days (as GRE-5501), 21 over 28 days; every 4th one needed a human.
  const runs = [];
  const activity = [];
  for (let index = 0; index < 21; index += 1) {
    const failedAt = index < 3 ? 24 * (index + 1) : 24 * (8 + index);
    runs.push({ id: `f${index}`, issueId: `i${index}`, status: "failed", finishedAt: hoursAgo(failedAt) });
    runs.push({ id: `ok${index}`, issueId: `i${index}`, status: "succeeded", finishedAt: hoursAgo(failedAt - 2) });
    if (index % 4 === 0) activity.push({ actorType: "user", action: "issue.comment_added", entityType: "issue", entityId: `i${index}`, createdAt: hoursAgo(failedAt - 1) });
  }
  const week = computeRunFailures(base({ runs, activity }));
  assert.equal(week.failuresWithIssue, 3);
  assert.equal(needsRecoveryFallback(week, 20), true);
  const wide = computeRunFailures(base({ runs, activity }), { windowDays: 28 });
  const r2 = withRecoveryWindow(week, wide);
  assert.equal(r2.recoveryWindowDays, 28);
  assert.equal(r2.failuresWithIssue, 21);
  assert.equal(r2.unattendedRecoveryShare, 15 / 21);
  assert.deepEqual(r2.recoveryInWindow, { recoveredWithoutHuman: 2, recoveredWithHuman: 1, unresolved: 0, failedWithoutIssue: 0, failuresWithIssue: 3, unattendedRecoveryShare: 2 / 3 });
  assert.equal(r2.platformFailureRate, week.platformFailureRate, "the failure rate stays on the 7-day window");
  assert.equal(formatRecoveryWindow(r2, 20), "28 days (the 7-day window had 3 failures with an issue, under 20)");

  const busy = withRecoveryWindow(wide);
  assert.equal(needsRecoveryFallback({ ...week, failuresWithIssue: 20 }, 20), false, "20 is enough");
  assert.equal(needsRecoveryFallback(wide, 20), false, "a 28-day window never widens again");
  assert.equal(busy.recoveryWindowDays, 28);
  assert.equal(formatRecoveryWindow(withRecoveryWindow({ ...week, failuresWithIssue: 24 }), 20), "7 days");
});

test("R2: platform failure rate leaves rejected logins out; they are counted on their own", () => {
  const runs = [
    { id: "ok1", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(10) },
    { id: "ok2", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(9) },
    { id: "ok3", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(8) },
    { id: "p1", issueId: "i2", status: "failed", errorCode: "adapter_failed", finishedAt: hoursAgo(9) },
    { id: "a1", issueId: "i3", status: "failed", errorCode: "claude_auth_required", finishedAt: hoursAgo(9) },
    { id: "a2", issueId: "i3", status: "failed", errorCode: "acpx_turn_failed", errorMentionsAccessFailure: true, finishedAt: hoursAgo(8) },
    { id: "c", issueId: "i3", status: "cancelled", errorCode: "claude_auth_required", finishedAt: hoursAgo(7) },
  ];
  const r2 = computeRunFailures(base({ runs }));
  assert.equal(r2.failureRate, 3 / 6, "the all-in rate still counts every failure");
  assert.equal(r2.loginRefusals, 2, "both codings count; a cancelled run is not a refusal");
  assert.equal(r2.platformFailed, 1);
  assert.equal(r2.platformFinished, 4);
  assert.equal(r2.platformFailureRate, 1 / 4);
  assert.deepEqual(r2.failures.map((entry) => [entry.runId, entry.loginRefusal]), [["p1", false], ["a1", true], ["a2", true]]);
  assert.equal(r2.failuresWithIssue, 3);

  const onlyRefusals = computeRunFailures(base({ runs: [runs[4]] }));
  assert.equal(onlyRefusals.platformFailureRate, null, "no platform runs, no rate");
  assert.equal(onlyRefusals.loginRefusals, 1);
});

test("R2: account and setup refusals are left out by reason and counted as accountRefusals (GRE-745)", () => {
  const failed = (id, errorCode, errorText) => ({ id, issueId: "i1", status: "failed", errorCode, errorText, finishedAt: hoursAgo(9) });
  const runs = [
    { id: "ok1", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(10) },
    { id: "ok2", issueId: "i1", status: "succeeded", finishedAt: hoursAgo(10) },
    failed("x1", "configuration_incomplete", "This Claude token expired at 2026-09-30T03:40:28.966Z. Reconnect it. `claude setup-token` gives a token that lasts about a year."),
    failed("x2", "configuration_incomplete", "Connect an account and choose your personal default"),
    failed("x3", "configuration_incomplete", "This connection is not permitted for this agent"),
    failed("x4", "low_trust_requires_sandbox_environment", "Low-trust execution requires a sandbox environment driver."),
    failed("x5", "workspace_validation_failed", 'Issue GRE-306 requested isolated_workspace with git_worktree, but base workspace "/w" is not a git checkout. This task needs a project / project workspace or a reusable execution workspace before it can run.'),
    // Stay counted: the GRE-236 bug shares the code, and the other codes are not proven account state.
    failed("k1", "configuration_incomplete", "Reconnect or validate the selected AI account"),
    failed("k2", "acpx_turn_failed", "ACP agent reported a terminal service failure."),
    failed("k3", "workspace_validation_failed", 'Cannot refresh reused git worktree "/w": git index lock "/w/index.lock" exists'),
    failed("k4", "configuration_incomplete", null),
    // A login refusal is counted once, as a login refusal.
    { ...failed("a1", "claude_auth_required", "This Claude token expired at 2026-09-30T03:40:28.966Z."), errorCode: "claude_auth_required" },
    { id: "c1", issueId: "i1", status: "cancelled", errorCode: "low_trust_requires_sandbox_environment", finishedAt: hoursAgo(9) },
  ];
  const r2 = computeRunFailures(base({ runs }));
  assert.equal(r2.accountRefusals, 5);
  assert.deepEqual(r2.accountRefusalsByReason, {
    expired_credential: 1, no_personal_default: 1, connection_not_permitted: 1, low_trust_no_sandbox: 1, no_project_workspace: 1,
  });
  assert.deepEqual(Object.keys(r2.accountRefusalsByReason), ACCOUNT_REFUSAL_REASONS.map((entry) => entry.reason), "every reason is reported, zero included");
  assert.equal(r2.loginRefusals, 1);
  assert.equal(r2.failed, 10, "the all-in count keeps every failure");
  assert.equal(r2.platformFailed, 4, "k1-k4 stay counted");
  assert.equal(r2.platformFinished, 6);
  assert.equal(r2.platformFailureRate, 4 / 6);
  assert.deepEqual(
    r2.failures.map((entry) => [entry.runId, entry.accountRefusal]),
    [["x1", "expired_credential"], ["x2", "no_personal_default"], ["x3", "connection_not_permitted"], ["x4", "low_trust_no_sandbox"], ["x5", "no_project_workspace"],
      ["k1", null], ["k2", null], ["k3", null], ["k4", null], ["a1", null]],
  );
  assert.equal(accountRefusalReason({ status: "cancelled", errorCode: "low_trust_requires_sandbox_environment" }), null, "only failed runs");
});

test("R2: an issue completed after the failure counts as recovered", () => {
  const r2 = computeRunFailures(base({
    issues: [issue("i1", { status: "done", completedAt: hoursAgo(1) })],
    runs: [{ id: "f", issueId: "i1", status: "failed", finishedAt: hoursAgo(2) }],
  }));
  assert.equal(r2.recoveredWithoutHuman, 1);
});

test("R2: rejected logins are counted under either code, with the retries and exhaustion they caused", () => {
  const failed = (id, fields) => ({ id, issueId: "i1", status: "failed", createdAt: hoursAgo(3), finishedAt: hoursAgo(3), ...fields });
  // Before GRE-15: the ACP access failure was a generic turn failure, retried until exhausted.
  const before = base({
    runs: [
      failed("r1", { errorCode: "acpx_turn_failed", errorMentionsAccessFailure: true }),
      failed("r2", { errorCode: "acpx_turn_failed", errorMentionsAccessFailure: true, retryOfRunId: "r1" }),
      failed("r3", { errorCode: "acpx_turn_failed", errorMentionsAccessFailure: false }),
    ],
    retryExhaustions: [{ runId: "r2", createdAt: hoursAgo(3) }, { runId: "r3", createdAt: hoursAgo(3) }],
  });
  const b = computeAuthFailures(before);
  assert.equal(b.authFailedRuns, 2);
  assert.equal(b.retriesAfterAuthFailure, 1);
  assert.equal(b.retryExhaustions, 2);
  assert.equal(b.retryExhaustionsFromAuthFailures, 1);
  assert.deepEqual(b.exhaustedAuthRuns.map((entry) => entry.runId), ["r2"]);

  // After: coded as a rejected login and handed to the board with no retry.
  const after = computeAuthFailures(base({ runs: [failed("r4", { errorCode: "claude_auth_required" }), { ...failed("r5", { errorCode: "claude_auth_required" }), status: "succeeded" }] }));
  assert.deepEqual([after.authFailedRuns, after.retriesAfterAuthFailure, after.retryExhaustionsFromAuthFailures], [1, 0, 0]);
  assert.deepEqual(after.byErrorCode, { claude_auth_required: 1 });
});


test("S1: wake to first useful action ignores harness bookkeeping and untimed runs", () => {
  const runs = [
    { id: "r1", status: "succeeded", wakeRequestedAt: hoursAgo(3), createdAt: hoursAgo(3), startedAt: hoursAgo(3) },
    { id: "r2", status: "failed", wakeRequestedAt: null, createdAt: hoursAgo(2), startedAt: hoursAgo(2) },
    { id: "r3", status: "succeeded", wakeRequestedAt: hoursAgo(1), createdAt: hoursAgo(1) },
    { id: "r4", status: "running", wakeRequestedAt: hoursAgo(1), createdAt: hoursAgo(1) },
  ];
  const at = (hours, seconds) => new Date(Date.parse(hoursAgo(hours)) + seconds * 1000).toISOString();
  const activity = [
    { runId: "r1", actorType: "agent", action: "environment.lease_acquired", createdAt: at(3, 1) },
    { runId: "r1", actorType: "agent", action: "issue.checked_out", createdAt: at(3, 2) },
    { runId: "r1", actorType: "agent", action: "issue.comment_added", createdAt: at(3, 10) },
    { runId: "r2", actorType: "agent", action: "issue.updated", createdAt: at(2, 30) },
    { runId: "r3", actorType: "user", action: "issue.comment_added", createdAt: at(1, 5) },
  ];
  const s1 = computeWakeLatency(base({ runs, activity }));
  assert.deepEqual(s1.samplesMs, [10_000, 30_000]);
  assert.equal(s1.medianMs, 20_000);
  assert.equal(s1.p95Ms, 30_000);
  assert.equal(s1.runsWithoutUsefulAction, 1, "r3 had only human activity; r4 is still running and excluded");
});

test("S1: tool discovery at session start is bookkeeping; the split needs a prompt-sent time", () => {
  const at = (hours, seconds) => new Date(Date.parse(hoursAgo(hours)) + seconds * 1000).toISOString();
  const runs = [
    { id: "r1", status: "succeeded", wakeRequestedAt: hoursAgo(3), createdAt: hoursAgo(3), promptSentAt: at(3, 2) },
    { id: "r2", status: "succeeded", wakeRequestedAt: hoursAgo(2), createdAt: hoursAgo(2) },
  ];
  const activity = [
    { runId: "r1", actorType: "agent", action: "tool_gateway.session_created", createdAt: at(3, 1) },
    { runId: "r1", actorType: "agent", action: "tool_gateway.discovery", createdAt: at(3, 3) },
    { runId: "r1", actorType: "agent", action: "tool_gateway.call_completed", createdAt: at(3, 5) },
    { runId: "r1", actorType: "agent", action: "issue.comment_added", createdAt: at(3, 20) },
    { runId: "r2", actorType: "agent", action: "tool_gateway.discovery", createdAt: at(2, 1) },
    { runId: "r2", actorType: "agent", action: "tool_gateway.approval_requested", createdAt: at(2, 8) },
  ];
  const s1 = computeWakeLatency(base({ runs, activity }));
  assert.deepEqual(s1.samplesMs, [8_000, 20_000], "discovery and gateway calls skipped; an approval request counts");
  assert.equal(s1.split.sampleSize, 1, "r2 has no prompt-sent time");
  assert.equal(s1.split.setupMedianMs, 2_000);
  assert.equal(s1.split.agentMedianMs, 18_000);
});

test("S1-work: a comment first stops S1; the first non-comment action stops S1-work", () => {
  const at = (hours, seconds) => new Date(Date.parse(hoursAgo(hours)) + seconds * 1000).toISOString();
  const runs = [
    { id: "r1", status: "succeeded", wakeRequestedAt: hoursAgo(3), createdAt: hoursAgo(3) },
    { id: "r2", status: "succeeded", wakeRequestedAt: hoursAgo(2), createdAt: hoursAgo(2) },
  ];
  const activity = [
    { runId: "r1", actorType: "agent", action: "issue.checked_out", createdAt: at(3, 1) },
    { runId: "r1", actorType: "agent", action: "issue.comment_added", createdAt: at(3, 5) },
    { runId: "r1", actorType: "agent", action: "issue.updated", createdAt: at(3, 40) },
    { runId: "r2", actorType: "agent", action: "issue.comment_added", createdAt: at(2, 7) },
  ];
  const s1 = computeWakeLatency(base({ runs, activity }));
  assert.deepEqual(s1.samplesMs, [5_000, 7_000], "S1 stops at each run's first comment");
  assert.equal(s1.work.sampleSize, 1, "r2 only commented");
  assert.equal(s1.work.runsWithCommentsOnly, 1);
  assert.equal(s1.work.medianMs, 40_000, "S1-work stops at r1's issue.updated");
  assert.equal(s1.work.p95Ms, 40_000);
});

test("S1-work before close: the run's closing status write does not count; a real work action before it does", () => {
  const at = (hours, seconds) => new Date(Date.parse(hoursAgo(hours)) + seconds * 1000).toISOString();
  const runs = [
    // r1: only non-comment action is the closing status write, 5 s before finish.
    { id: "r1", status: "succeeded", wakeRequestedAt: hoursAgo(3), createdAt: hoursAgo(3), finishedAt: at(3, 125) },
    // r2: creates a child issue at 30 s, then closes with a status write.
    { id: "r2", status: "succeeded", wakeRequestedAt: hoursAgo(2), createdAt: hoursAgo(2), finishedAt: at(2, 200) },
    // r3: a status write mid-run (60 s before finish) is real work, not the close.
    { id: "r3", status: "succeeded", wakeRequestedAt: hoursAgo(1), createdAt: hoursAgo(1), finishedAt: at(1, 100) },
    // r4: a non-status issue.updated at the end still counts.
    { id: "r4", status: "succeeded", wakeRequestedAt: hoursAgo(4), createdAt: hoursAgo(4), finishedAt: at(4, 50) },
  ];
  const activity = [
    { runId: "r1", actorType: "agent", action: "issue.comment_added", createdAt: at(3, 4) },
    { runId: "r1", actorType: "agent", action: "issue.updated", statusWrite: true, createdAt: at(3, 120) },
    { runId: "r2", actorType: "agent", action: "issue.comment_added", createdAt: at(2, 3) },
    { runId: "r2", actorType: "agent", action: "issue.created", createdAt: at(2, 30) },
    { runId: "r2", actorType: "agent", action: "issue.updated", statusWrite: true, createdAt: at(2, 195) },
    { runId: "r3", actorType: "agent", action: "issue.updated", statusWrite: true, createdAt: at(1, 40) },
    { runId: "r4", actorType: "agent", action: "issue.updated", statusWrite: false, createdAt: at(4, 48) },
  ];
  const s1 = computeWakeLatency(base({ runs, activity }));
  assert.equal(s1.work.sampleSize, 4, "old S1-work times every run, the closing write included");
  assert.equal(s1.work.medianMs, 44_000, "30, 40, 48 and r1's 120 s close");
  assert.equal(s1.workBeforeClose.sampleSize, 3, "r1's only work action was the closing write");
  assert.equal(s1.workBeforeClose.runsOnlyClosed, 1);
  assert.equal(s1.workBeforeClose.medianMs, 40_000, "r2 at 30 s (issue.created), r3 at 40 s, r4 at 48 s");
  assert.equal(s1.workBeforeClose.p95Ms, 48_000);
});

test("S1-work before close: without a finish time or status flag nothing is dropped", () => {
  const at = (hours, seconds) => new Date(Date.parse(hoursAgo(hours)) + seconds * 1000).toISOString();
  const runs = [{ id: "r1", status: "succeeded", wakeRequestedAt: hoursAgo(3), createdAt: hoursAgo(3) }];
  const activity = [{ runId: "r1", actorType: "agent", action: "issue.updated", statusWrite: true, createdAt: at(3, 40) }];
  const s1 = computeWakeLatency(base({ runs, activity }));
  assert.equal(s1.workBeforeClose.sampleSize, 1);
  assert.equal(s1.workBeforeClose.medianMs, s1.work.medianMs);
});

test("S1 by wake: same per-run times with a different mix move the pooled median but not the same-mix median", () => {
  // Per-run times never change: an assignment wake takes 10 s, a review wake 60 s.
  const agents = [{ id: "a1", adapterType: "claude_local" }, { id: "a2", adapterType: "codex_local" }];
  let next = 0;
  const week = (offsetHours, assigned, reviews) => {
    const runs = [];
    const activity = [];
    const add = (wakeReason, agentId, seconds) => {
      const id = `r${next++}`;
      const wake = hoursAgo(offsetHours + next);
      runs.push({ id, agentId, status: "succeeded", wakeReason, wakeRequestedAt: wake, createdAt: wake });
      activity.push({ runId: id, actorType: "agent", action: "issue.updated", createdAt: new Date(Date.parse(wake) + seconds * 1000).toISOString() });
    };
    for (let i = 0; i < assigned; i += 1) add("issue_assigned", "a1", 10);
    for (let i = 0; i < reviews; i += 1) add("execution_review_requested", "a2", 60);
    return { runs, activity };
  };
  const prior = week(7 * 24, 3, 2);
  const sameMix = week(0, 3, 2);
  const shifted = week(0, 1, 4);
  const s1For = (current) => computeWakeLatency({ now, agents, runs: current.runs, activity: current.activity, priorRuns: prior.runs, priorActivity: prior.activity });
  const a = s1For(sameMix);
  const b = s1For(shifted);

  assert.equal(a.medianMs, 10_000);
  assert.equal(b.medianMs, 60_000, "pooled S1 moved only because the mix moved");
  assert.equal(a.byWake.sameMix.medianMs, 10_000);
  assert.equal(b.byWake.sameMix.medianMs, 10_000, "reweighted to last week's shares, the shifted week matches");
  assert.equal(b.byWake.sameMix.priorMedianMs, 10_000);
  assert.equal(b.byWake.sameMix.priorSampleSize, 5);
  assert.equal(b.byWake.sameMix.coveredPriorShare, 1);
  assert.deepEqual(b.byWake.byWakeReason, [
    { wakeReason: "execution_review_requested", sampleSize: 4, medianMs: 60_000, p95Ms: 60_000 },
    { wakeReason: "issue_assigned", sampleSize: 1, medianMs: 10_000, p95Ms: 10_000 },
  ]);
  assert.deepEqual(b.byWake.byAdapter.map((row) => [row.adapterType, row.sampleSize]), [["codex_local", 4], ["claude_local", 1]]);

  // Without priorRuns the prior window is read from the same runs array.
  const combined = computeWakeLatency({ now, agents, runs: [...prior.runs, ...shifted.runs], activity: [...prior.activity, ...shifted.activity] });
  assert.equal(combined.medianMs, 60_000);
  assert.equal(combined.byWake.sameMix.medianMs, 10_000);

  // A reason new this window gets no weight; with no prior window there is no same-mix median.
  const fresh = week(0, 0, 0);
  const withNew = computeWakeLatency({ now, agents, runs: [...shifted.runs, { id: "new", agentId: "a1", status: "succeeded", wakeReason: "routine", wakeRequestedAt: hoursAgo(1), createdAt: hoursAgo(1) }], activity: [...shifted.activity, { runId: "new", actorType: "agent", action: "issue.updated", createdAt: hoursAgo(0.5) }], priorRuns: prior.runs, priorActivity: prior.activity });
  assert.equal(withNew.byWake.sameMix.runsWithReasonNotInPrior, 1);
  assert.equal(withNew.byWake.sameMix.medianMs, 10_000);
  assert.equal(computeWakeLatency({ now, agents, runs: shifted.runs, activity: shifted.activity, priorRuns: fresh.runs, priorActivity: [] }).byWake.sameMix.medianMs, null);
});

test("S1 by wake: weighted median matches the plain median on equal weights; no budget reads byWake", () => {
  assert.equal(weightedMedian([10, 60].map((value) => ({ value, weight: 1 }))), 35);
  assert.equal(weightedMedian([10, 20, 60].map((value) => ({ value, weight: 1 }))), 20);
  assert.equal(weightedMedian([]), null);
  const budgets = readFileSync(new URL("../../metrics-budgets/budgets.json", import.meta.url), "utf8");
  assert.doesNotMatch(budgets, /byWake/);
});

test("percentile uses nearest rank", () => {
  const values = Array.from({ length: 20 }, (_, index) => index + 1);
  assert.equal(percentile(values, 95), 19);
  assert.equal(percentile(values, 50), 10);
  assert.equal(percentile([], 95), null);
});

test("R1 parked wakes: counts old deferred wakes on issues with no live run, by reason (GRE-685)", () => {
  const minutesAgo = (minutes) => new Date(Date.parse(now) - minutes * 60_000).toISOString();
  const parked = (issueId, reason, requestedAt) => ({ issueId, reason, requestedAt, status: "deferred_issue_execution" });
  const snapshot = base({
    issues: [issue("dead"), issue("live", { executionRunId: "run-1" }), issue("fresh")],
    wakeRequests: [
      parked("dead", "execution_review_requested", minutesAgo(45)), // no live run, old: counted
      parked("live", "execution_review_requested", minutesAgo(45)), // live run holds the issue: not counted
      parked("fresh", "execution_review_requested", minutesAgo(5)), // younger than 10 min: not counted
      { issueId: "dead", reason: "issue_assigned", requestedAt: minutesAgo(45), status: "queued" }, // not parked
    ],
  });
  const result = computeParkedWakes(snapshot);
  assert.equal(result.total, 1);
  assert.deepEqual(result.byReason, [{ reason: "execution_review_requested", count: 1 }]);
  // Zero is reported as zero, not missing.
  assert.deepEqual(computeParkedWakes(base()), { minAgeMinutes: 10, total: 0, byReason: [] });
});

test("R1 repair escalations: 2x2 split by agent-only task and repair comments, with issue ids (GRE-725)", () => {
  const escalation = (issueId, fields = {}) => ({
    issueId, createdAt: hoursAgo(2), terminalReason: "unchanged_source_state_exhausted",
    recoveryActionId: `ra-${issueId}`, fingerprint: `fp-${issueId}`, sourceAssigneeBefore: { agentId: "a1", userId: null }, ...fields,
  });
  // Each attempt has its own recovery action, unlike the escalation's (as on GRE-712).
  const repairRun = (issueId, commentCount, fields = {}) => ({ id: `run-${issueId}-${commentCount}`, issueId, recoveryActionId: `ra-attempt-${commentCount}`, fingerprint: `fp-${issueId}`, createdAt: hoursAgo(3), commentCount, ...fields });
  const reviewByUser = { stages: [{ id: "s1", type: "review", participants: [{ id: "p", type: "user", userId: "u1" }] }] };
  const reviewByAgent = { stages: [{ id: "s1", type: "review", participants: [{ id: "p", type: "agent", agentId: "a2" }] }] };
  const snapshot = base({
    issues: [
      issue("ac", { executionPolicy: reviewByAgent }), issue("an"),
      issue("hc", { executionPolicy: reviewByUser }), issue("hn"), issue("chat", { conversationUserId: "u1" }),
      issue("old"), issue("other"),
    ],
    repairEscalations: [
      escalation("ac"), // agent-only, repair run commented
      escalation("an"), // agent-only, repair runs silent
      escalation("hc"), // a user reviews: has a human, commented
      escalation("hn", { sourceAssigneeBefore: { agentId: null, userId: "u1" } }), // user assignee before escalation
      escalation("chat"), // agent chat with a user: has a human
      escalation("old", { createdAt: hoursAgo(24 * 8) }), // before the window
      escalation("other", { terminalReason: "owner_not_invokable" }), // another terminal reason
    ],
    repairRuns: [
      repairRun("ac", 0), repairRun("ac", 2),
      repairRun("an", 0), repairRun("an", 1, { fingerprint: "fp-stale" }), // a different source state does not count
      repairRun("an", 3, { createdAt: hoursAgo(1) }), // started after the escalation: does not count
      repairRun("hc", 1),
      repairRun("chat", 0),
    ],
  });
  const result = computeRepairEscalations(snapshot);
  assert.equal(result.total, 5);
  assert.deepEqual(result.agentOnlyCommented.map((entry) => entry.identifier), ["AC"]);
  assert.equal(result.agentOnlyCommented[0].repairComments, 2);
  assert.equal(result.agentOnlyCommented[0].repairRuns, 2);
  assert.deepEqual(result.agentOnlyNoComment.map((entry) => entry.identifier), ["AN"]);
  assert.deepEqual(result.otherCommented.map((entry) => entry.identifier), ["HC"]);
  assert.deepEqual(result.otherNoComment.map((entry) => entry.identifier).sort(), ["CHAT", "HN"]);
  // Empty window: zero in every cell, not missing.
  assert.deepEqual(computeRepairEscalations(base()), {
    windowDays: 7, terminalReason: "unchanged_source_state_exhausted", total: 0,
    agentOnlyCommented: [], agentOnlyNoComment: [], otherCommented: [], otherNoComment: [],
  });
});

test("R1 throttled rewakes: counts skipped issue_rewake_throttled wakes per agent and issue, with the highest streak (GRE-893)", () => {
  const skip = (issueId, agentId, hours, noProgressStreak, fields = {}) => ({
    agentId, issueId, reason: "issue_rewake_throttled", requestedAt: hoursAgo(hours), noProgressStreak, requestedReason: "issue_assignment_recovery", ...fields,
  });
  const snapshot = base({
    issues: [issue("loop"), issue("calm")],
    agents: [{ id: "a1", name: "Ridge", status: "idle", timerHeartbeat: false }, { id: "a2", name: "Summit", status: "idle", timerHeartbeat: false }],
    throttledWakes: [
      skip("loop", "a1", 3, 2), skip("loop", "a1", 2, 3), skip("loop", "a1", 1, 5, { requestedReason: null }),
      skip("calm", "a2", 4, 2),
      skip("loop", "a1", 24 * 8, 9), // before the window: not counted
      skip("calm", "a2", 1, 7, { reason: "issue_assigned" }), // another reason: not counted
    ],
  });
  const result = computeThrottledRewakes(snapshot);
  assert.equal(result.total, 4);
  assert.equal(result.issues, 2);
  assert.equal(result.maxStreak, 5);
  assert.deepEqual(result.byAgent, [{ agentId: "a1", name: "Ridge", count: 3, issues: 1 }, { agentId: "a2", name: "Summit", count: 1, issues: 1 }]);
  assert.deepEqual(result.topIssues.map(({ identifier, issueId, agentId, count, maxStreak }) => ({ identifier, issueId, agentId, count, maxStreak })), [
    { identifier: "LOOP", issueId: "loop", agentId: "a1", count: 3, maxStreak: 5 },
    { identifier: "CALM", issueId: "calm", agentId: "a2", count: 1, maxStreak: 2 },
  ]);
  assert.equal(result.topIssues[0].lastAt, hoursAgo(1));
  assert.deepEqual(result.topIssues[0].requestedReasons, ["issue_assignment_recovery"]);
  // No skip records: zero, not missing.
  assert.deepEqual(computeThrottledRewakes(base()), {
    windowDays: 7, reason: "issue_rewake_throttled", total: 0, issues: 0, maxStreak: 0, byAgent: [], topIssues: [],
  });
});
