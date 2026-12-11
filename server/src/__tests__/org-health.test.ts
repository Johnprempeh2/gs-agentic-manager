import { describe, expect, it } from "vitest";
import { agents, heartbeatRuns, issues } from "@greatstone/db";
import { classifyOrgHealth, orgHealthHeadline, orgHealthService } from "../services/org-health.js";
import { describeEmbeddedPostgres, resetCompanyIssueFixtures, seedCompanyWithBoardAccess, useEmbeddedPostgres } from "./helpers/route-test-harness.js";

const NOW = new Date("2026-12-11T05:30:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describe("org health rules", () => {
  it("finds broken agents, repeated failures and stuck work, worst first", () => {
    const findings = classifyOrgHealth({
      now: NOW,
      agents: [
        { id: "a1", name: "Lintel", status: "error", pauseReason: null, openTasks: 2 },
        { id: "a2", name: "Mica", status: "paused", pauseReason: "Budget reached", openTasks: 3 },
        { id: "a3", name: "Scout", status: "idle", pauseReason: null, openTasks: 0 },
        { id: "a4", name: "Quiet", status: "paused", pauseReason: null, openTasks: 0 },
      ],
      failedRuns: [
        { agentId: "a3", count: 3, lastError: "Claude rate limit", lastErrorCode: null },
        { agentId: "a1", count: 1, lastError: "x", lastErrorCode: null },
      ],
      tasks: [
        { id: "t1", identifier: "GRE-1", title: "Website copy", status: "in_progress", assigneeAgentId: "a3", assigneeUserId: null, updatedAt: daysAgo(4) },
        { id: "t2", identifier: "GRE-2", title: "Pricing page", status: "blocked", assigneeAgentId: "a2", assigneeUserId: null, updatedAt: daysAgo(9) },
        { id: "t3", identifier: "GRE-3", title: "Fresh work", status: "in_progress", assigneeAgentId: "a3", assigneeUserId: null, updatedAt: daysAgo(1) },
        { id: "t4", identifier: "GRE-4", title: "Nobody's", status: "todo", assigneeAgentId: null, assigneeUserId: null, updatedAt: daysAgo(5) },
        { id: "t5", identifier: "GRE-5", title: "Ben's", status: "todo", assigneeAgentId: null, assigneeUserId: "ben", updatedAt: daysAgo(5) },
      ],
    });
    expect(findings.map((f) => [f.kind, f.severity, f.title])).toEqual([
      ["agent_error", "high", "Lintel is in an error state"],
      ["task_blocked", "high", "GRE-2 Pricing page"],
      ["paused_with_work", "medium", "Mica is paused with 3 open tasks"],
      ["runs_failing", "medium", "Scout: 3 failed runs in a day"],
      ["task_stuck", "medium", "GRE-1 Website copy"],
      ["task_unowned", "low", "GRE-4 Nobody's"],
    ]);
    expect(findings[2]!.why).toContain("(Budget reached)");
    expect(findings[3]!.why).toContain("last with: Claude rate limit");
    expect(findings[4]!.why).toBe("In progress with no update for 4 days, with Scout.");
    expect(orgHealthHeadline(findings)).toBe("3 agents in trouble and 3 tasks late, stuck, blocked or unowned. 2 need fixing first.");
    expect(orgHealthHeadline([])).toContain("healthy");
  });

  it("treats due dates as promises: late work first, a nudge the day before", () => {
    const task = (id: string, dueDate: string, status = "in_progress") => ({ id, identifier: id, title: "Work", status, assigneeAgentId: "a1", assigneeUserId: null, updatedAt: NOW, dueDate });
    const findings = classifyOrgHealth({
      now: NOW,
      today: "2026-12-11",
      agents: [{ id: "a1", name: "Lintel", status: "idle", pauseReason: null, openTasks: 3 }],
      failedRuns: [],
      tasks: [task("L5", "2026-12-06"), task("L1", "2026-12-10"), task("T1", "2026-12-12", "todo"), task("T2", "2026-12-12"), task("F", "2026-12-20", "todo")],
    });
    expect(findings.map((f) => [f.kind, f.severity, f.identifier])).toEqual([
      ["task_overdue", "high", "L5"],
      ["task_overdue", "medium", "L1"],
      ["task_due_soon", "low", "T1"],
    ]);
    expect(findings[1]!.why).toBe("1 day past its due date (2026-12-10), with Lintel.");
    expect(findings[2]!.why).toBe("Due tomorrow and not started, with Lintel.");
  });
});

describeEmbeddedPostgres("org health scan", () => {
  const ctx = useEmbeddedPostgres("gsam-org-health-", {
    resetEach: async (db) => {
      await db.delete(heartbeatRuns);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  it("reads agents, failed runs and old tasks for one company", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Health");
    const [lintel] = await ctx.db.insert(agents).values({ companyId, name: "Lintel", role: "engineer", status: "error", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    await ctx.db.insert(issues).values([
      { companyId, title: "Stuck build", status: "in_progress", assigneeAgentId: lintel!.id, updatedAt: daysAgo(5) },
      { companyId, title: "Hidden one", status: "in_progress", assigneeAgentId: lintel!.id, updatedAt: daysAgo(5), hiddenAt: daysAgo(1) },
    ]);
    await ctx.db.insert(heartbeatRuns).values([
      { companyId, agentId: lintel!.id, status: "failed", error: "Missing key", createdAt: daysAgo(0.1) },
      { companyId, agentId: lintel!.id, status: "failed", error: "Missing key", createdAt: daysAgo(0.2) },
      { companyId, agentId: lintel!.id, status: "failed", error: "Old", createdAt: daysAgo(3) },
    ]);
    const report = await orgHealthService(ctx.db, { now: () => NOW }).scan(companyId);
    expect(report.counts).toMatchObject({ agent_error: 1, runs_failing: 1, task_stuck: 1 });
    expect(report.findings.find((f) => f.kind === "agent_error")!.why).toBe("Lintel stopped with an error and has 1 open task.");
    expect(report.findings.find((f) => f.kind === "runs_failing")!.title).toBe("Lintel: 2 failed runs in a day");
  });
});
