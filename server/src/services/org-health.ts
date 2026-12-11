import { and, count, desc, eq, gte, inArray, isNull, lt, ne } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, heartbeatRuns, issues } from "@greatstone/db";

/**
 * Self-healing org (ideas lab, 11 Dec 2026): what is broken or stuck in the
 * team, each finding with the fix Everest should try before anyone wakes.
 * Plain rules over agents, runs and tasks, so it costs no AI; Everest reads it
 * on the night shift, fixes what it can and tells people "I fixed 3 things in
 * the team overnight" instead of leaving them to find out.
 */

export type OrgHealthKind =
  | "agent_error"
  | "runs_failing"
  | "paused_with_work"
  | "task_stuck"
  | "task_blocked"
  | "task_unowned";

export interface OrgHealthFinding {
  kind: OrgHealthKind;
  severity: "high" | "medium" | "low";
  agentId: string | null;
  agentName: string | null;
  issueId: string | null;
  identifier: string | null;
  title: string;
  /** What is wrong, in one plain sentence. */
  why: string;
  /** The fix to try first, without a person. */
  fix: string;
}

export interface OrgHealthReport {
  generatedAt: string;
  findings: OrgHealthFinding[];
  counts: Record<OrgHealthKind, number>;
  /** One line Everest can open with. */
  headline: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const ORG_HEALTH_RULES = { stuckDays: 3, blockedDays: 2, unownedDays: 2, failedRunsWindowHours: 24, failedRunsMin: 2 } as const;
const FAILED_RUN_STATUSES = ["failed", "timed_out"];
const OPEN_STATUSES = ["todo", "in_progress", "in_review", "blocked"];
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export interface OrgHealthInput {
  now: Date;
  agents: Array<{ id: string; name: string; status: string; pauseReason: string | null; openTasks: number }>;
  failedRuns: Array<{ agentId: string; count: number; lastError: string | null; lastErrorCode: string | null }>;
  tasks: Array<{
    id: string;
    identifier: string | null;
    title: string;
    status: string;
    assigneeAgentId: string | null;
    assigneeUserId: string | null;
    updatedAt: Date;
  }>;
}

const days = (now: Date, then: Date) => Math.floor((now.getTime() - then.getTime()) / DAY);
const clip = (text: string, max = 160) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** Pure: findings from a snapshot of the org. */
export function classifyOrgHealth(input: OrgHealthInput): OrgHealthFinding[] {
  const out: OrgHealthFinding[] = [];
  const agentName = new Map(input.agents.map((agent) => [agent.id, agent.name]));

  for (const agent of input.agents) {
    if (agent.status === "error") {
      out.push({
        kind: "agent_error", severity: "high", agentId: agent.id, agentName: agent.name, issueId: null, identifier: null,
        title: `${agent.name} is in an error state`,
        why: `${agent.name} stopped with an error${agent.openTasks ? ` and has ${agent.openTasks} open task${agent.openTasks === 1 ? "" : "s"}` : ""}.`,
        fix: "Read its last failed run, fix the cause (instructions, a connection, a missing key), then resume it. If a person must fix it, ask one clear question.",
      });
    } else if (agent.status === "paused" && agent.openTasks > 0) {
      out.push({
        kind: "paused_with_work", severity: "medium", agentId: agent.id, agentName: agent.name, issueId: null, identifier: null,
        title: `${agent.name} is paused with ${agent.openTasks} open task${agent.openTasks === 1 ? "" : "s"}`,
        why: `${agent.name} is paused${agent.pauseReason ? ` (${clip(agent.pauseReason, 80)})` : ""}, so its work is not moving.`,
        fix: "Reassign the urgent tasks to an agent that can do them, or ask the person who paused it whether to resume.",
      });
    }
  }

  for (const failed of input.failedRuns) {
    if (failed.count < ORG_HEALTH_RULES.failedRunsMin) continue;
    const name = agentName.get(failed.agentId) ?? "An agent";
    const reason = failed.lastErrorCode ?? (failed.lastError ? clip(failed.lastError, 120) : null);
    out.push({
      kind: "runs_failing", severity: failed.count >= 5 ? "high" : "medium", agentId: failed.agentId, agentName: agentName.get(failed.agentId) ?? null,
      issueId: null, identifier: null,
      title: `${name}: ${failed.count} failed runs in a day`,
      why: `${name} failed ${failed.count} times in the last ${ORG_HEALTH_RULES.failedRunsWindowHours} hours${reason ? `, last with: ${reason}` : ""}.`,
      fix: "Find the common cause in its recent runs. If it is its instructions or a task it cannot do, fix or reassign; if it is a key, connection or limit, ask the person once.",
    });
  }

  for (const task of input.tasks) {
    const quiet = days(input.now, task.updatedAt);
    const owner = task.assigneeAgentId ? agentName.get(task.assigneeAgentId) ?? "its agent" : task.assigneeUserId ? "a person" : null;
    const label = task.identifier ? `${task.identifier} ${task.title}` : task.title;
    const base = { agentId: task.assigneeAgentId, agentName: task.assigneeAgentId ? agentName.get(task.assigneeAgentId) ?? null : null, issueId: task.id, identifier: task.identifier };
    if (task.status === "blocked" && quiet >= ORG_HEALTH_RULES.blockedDays) {
      out.push({
        ...base, kind: "task_blocked", severity: quiet >= 7 ? "high" : "medium", title: clip(label),
        why: `Blocked for ${quiet} days${owner ? `, with ${owner}` : ""}.`,
        fix: "Find what it is waiting on. Give the missing context, unblock the task it depends on, or turn the blocker into one question for the right person.",
      });
    } else if (task.status === "in_progress" && quiet >= ORG_HEALTH_RULES.stuckDays) {
      out.push({
        ...base, kind: "task_stuck", severity: quiet >= 7 ? "high" : "medium", title: clip(label),
        why: `In progress with no update for ${quiet} days${owner ? `, with ${owner}` : ""}.`,
        fix: "Ask the owner for a status and next step today; if it is too big, split it; if the owner is the wrong one, reassign it.",
      });
    } else if (task.status === "todo" && !task.assigneeAgentId && !task.assigneeUserId && quiet >= ORG_HEALTH_RULES.unownedDays) {
      out.push({
        ...base, kind: "task_unowned", severity: "low", title: clip(label),
        why: `Nobody owns it, and it has waited ${quiet} days.`,
        fix: "Assign it to the agent best placed to do it, with a line of context.",
      });
    }
  }

  return out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
}

export function orgHealthHeadline(findings: OrgHealthFinding[]): string {
  if (findings.length === 0) return "The team is healthy: nothing failing, stuck or unowned.";
  const agentsHurting = new Set(findings.filter((f) => f.kind === "agent_error" || f.kind === "runs_failing" || f.kind === "paused_with_work").map((f) => f.agentId)).size;
  const tasks = findings.filter((f) => f.issueId).length;
  const parts = [];
  if (agentsHurting) parts.push(`${agentsHurting} agent${agentsHurting === 1 ? "" : "s"} in trouble`);
  if (tasks) parts.push(`${tasks} task${tasks === 1 ? "" : "s"} stuck, blocked or unowned`);
  return `${parts.join(" and ")}. ${findings.filter((f) => f.severity === "high").length} need fixing first.`;
}

export function orgHealthService(db: Db, deps: { now?: () => Date } = {}) {
  const now = deps.now ?? (() => new Date());
  return {
    async scan(companyId: string, opts: { limit?: number } = {}): Promise<OrgHealthReport> {
      const at = now();
      const limit = Math.min(Math.max(opts.limit ?? 30, 1), 200);
      const agentRows = await db
        .select({ id: agents.id, name: agents.name, status: agents.status, pauseReason: agents.pauseReason })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), ne(agents.status, "terminated")));
      const openByAgent = await db
        .select({ agentId: issues.assigneeAgentId, value: count() })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), inArray(issues.status, OPEN_STATUSES), isNull(issues.conversationAgentId), isNull(issues.hiddenAt)))
        .groupBy(issues.assigneeAgentId);
      const open = new Map(openByAgent.map((row) => [row.agentId, Number(row.value)]));

      const since = new Date(at.getTime() - ORG_HEALTH_RULES.failedRunsWindowHours * HOUR);
      const failedRows = await db
        .select({ agentId: heartbeatRuns.agentId, error: heartbeatRuns.error, errorCode: heartbeatRuns.errorCode })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.status, FAILED_RUN_STATUSES), gte(heartbeatRuns.createdAt, since)))
        .orderBy(desc(heartbeatRuns.createdAt))
        .limit(500);
      const failed = new Map<string, { agentId: string; count: number; lastError: string | null; lastErrorCode: string | null }>();
      for (const row of failedRows) {
        const entry = failed.get(row.agentId);
        if (entry) entry.count += 1;
        else failed.set(row.agentId, { agentId: row.agentId, count: 1, lastError: row.error, lastErrorCode: row.errorCode });
      }

      const oldest = new Date(at.getTime() - Math.min(ORG_HEALTH_RULES.blockedDays, ORG_HEALTH_RULES.stuckDays, ORG_HEALTH_RULES.unownedDays) * DAY);
      const taskRows = await db
        .select({
          id: issues.id, identifier: issues.identifier, title: issues.title, status: issues.status,
          assigneeAgentId: issues.assigneeAgentId, assigneeUserId: issues.assigneeUserId, updatedAt: issues.updatedAt,
        })
        .from(issues)
        .where(and(
          eq(issues.companyId, companyId),
          inArray(issues.status, ["todo", "in_progress", "blocked"]),
          isNull(issues.conversationAgentId),
          isNull(issues.hiddenAt),
          isNull(issues.tabledAt),
          lt(issues.updatedAt, oldest),
        ))
        .orderBy(issues.updatedAt)
        .limit(400);

      const findings = classifyOrgHealth({
        now: at,
        agents: agentRows.map((row) => ({ ...row, openTasks: open.get(row.id) ?? 0 })),
        failedRuns: [...failed.values()],
        tasks: taskRows,
      });
      const counts = { agent_error: 0, runs_failing: 0, paused_with_work: 0, task_stuck: 0, task_blocked: 0, task_unowned: 0 } as Record<OrgHealthKind, number>;
      for (const finding of findings) counts[finding.kind] += 1;
      return { generatedAt: at.toISOString(), findings: findings.slice(0, limit), counts, headline: orgHealthHeadline(findings) };
    },
  };
}
