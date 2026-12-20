import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { agents, approvals, issueComments, issues, type Db } from "@greatstone/db";
import {
  MISSION_APPROVAL_TYPE,
  MISSION_CHECK_IN_HOURS,
  MISSION_ORIGIN_KIND,
  proposeMissionSchema,
  updateMissionSchema,
  type MissionPlanPayload,
  type MissionProposalResult,
  type MissionStep,
  type MissionStepSummary,
  type MissionSummary,
  type ProposeMission,
  type UpdateMission,
} from "@greatstone/shared";
import { notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import { agentMessageService, type AgentMessageService } from "./agent-messages.js";
import { approvalService } from "./approvals.js";
import { issueApprovalService } from "./issue-approvals.js";
import type { IssueAssignmentWakeupDeps } from "./issue-assignment-wakeup.js";
import { queueIssueAssignmentWakeup } from "./issue-assignment-wakeup.js";
import { issueService } from "./issues.js";

/**
 * Missions (John, 11 Dec 2026). Everest notices a goal or an errand in chat,
 * proposes a ready plan as one card, and on the person's yes GSAM sets it up
 * at once: a mission task Everest owns, a task per step (agent steps start
 * straight away, person steps land on the person), and a check-in on a
 * schedule until the mission is done. See packages/shared/src/missions.ts.
 */

type ApprovalRow = typeof approvals.$inferSelect;

const DEAD_AGENT_STATUSES = ["terminated", "pending_approval"];
const CHECK_IN_HOUR_LONDON = 9;
const RECENT_DONE_MS = 3 * 86_400_000;

function formatDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

const CADENCE_WORDS: Record<MissionPlanPayload["checkIn"], string> = {
  daily: "every morning",
  every_2_days: "every other morning",
  twice_weekly: "twice a week",
  weekly: "once a week",
};

/** The default message above the card when the agent does not write its own. */
export function defaultMissionMessage(plan: Pick<ProposeMission, "title" | "outcome" | "targetDate" | "steps" | "checklist" | "checkIn">): string {
  const mine = plan.steps.filter((step) => step.owner === "agent").length;
  const yours = plan.steps.length - mine;
  const lines = [
    `I can run "${plan.title}" for you${plan.targetDate ? `, done by ${formatDay(plan.targetDate)}` : ""}.`,
    plan.outcome,
    "",
    `${plan.steps.length} steps: I take ${mine}${yours ? `, ${yours} need${yours === 1 ? "s" : ""} you` : ""}.`,
  ];
  if (plan.checklist.length) lines.push(`${plan.checklist.length} things to gather, listed in the plan.`);
  lines.push(`I will check in ${CADENCE_WORDS[plan.checkIn]} until it is done. Approve and I will set it all up now.`);
  return lines.join("\n");
}

/** The mission task's description: the plan, and how the owning agent runs it. */
export function missionDescription(plan: MissionPlanPayload, personName: string, names: ReadonlyMap<string, string> = new Map()): string {
  const lines: string[] = [`**Outcome:** ${plan.outcome}`];
  if (plan.why) lines.push("", `**Why:** ${plan.why}`);
  if (plan.targetDate) lines.push("", `**Done by:** ${formatDay(plan.targetDate)} (${plan.targetDate})`);
  lines.push("", "**Steps**");
  plan.steps.forEach((step, index) => {
    const who = step.owner === "person" ? (step.userId && step.userId !== plan.userId ? names.get(step.userId) ?? "someone" : personName) : "agent";
    const due = step.dueDate ? `, by ${formatDay(step.dueDate)}` : "";
    const after = step.after.length ? `, after ${step.after.join(", ")}` : "";
    lines.push(`${index + 1}. ${step.title} (${who}${due}${after})`);
  });
  if (plan.checklist.length) {
    lines.push("", "**To gather**");
    for (const item of plan.checklist) lines.push(`- [ ] ${item.label}${item.note ? `: ${item.note}` : ""}`);
  }
  if (plan.notes) lines.push("", "**Notes**", plan.notes);
  lines.push(
    "",
    "---",
    `**How to run this mission.** ${personName} approved this plan in chat. You own it until the outcome is reached.`,
    `- When it starts: begin your own steps now, and message ${personName} (POST /api/agents/me/messages, subjectKey "mission-${"{"}missionId${"}"}") with the first thing they need to do and by when. Keep it short.`,
    `- On each check-in (${CADENCE_WORDS[plan.checkIn]}): read the step tasks. Move what is stuck, do the next agent step, research anything that changed (rules, fees, slots, prices), and message ${personName} only with what needs them, what moved, or a quicker route you found. Say nothing when nothing changed and nothing is due.`,
    "- GSAM texts a reminder the day before a person step is due, and a short progress note as steps finish, so do not repeat those. On check-ins, chase what is overdue with exactly what to do and what to bring.",
    "- At the end of each run, once you have done what you can, set this task to blocked with a one-line note on what it waits for. GSAM wakes you on it for each check-in and when every step is done, so do not poll.",
    "- If the plan needs to change, say so in chat and propose a new mission instead of quietly changing scope.",
    `- When every step is done, tell ${personName} it is done, with anything they should keep. Save a short playbook to memory (what it really took, costs, lead times, what to do differently) so the next mission like this is faster. Then mark this task done.`,
  );
  return lines.join("\n");
}

function stepDescription(step: MissionStep, plan: MissionPlanPayload, missionLabel: string): string {
  const lines: string[] = [];
  if (step.detail) lines.push(step.detail, "");
  if (step.dueDate) lines.push(`Due ${formatDay(step.dueDate)} (${step.dueDate}).`);
  lines.push(`Part of the mission ${missionLabel}: ${plan.outcome}`);
  return lines.join("\n");
}

/** The next check-in: `hours` from `from`, moved to 09:00 London on that day. */
export function nextCheckInAt(from: Date, hours: number): Date {
  const target = new Date(from.getTime() + hours * 3_600_000);
  const day = target.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
  // London is UTC or UTC+1; find the UTC instant that reads 09:00 there.
  for (const offset of [0, 1]) {
    const candidate = new Date(`${day}T${String(CHECK_IN_HOUR_LONDON - offset).padStart(2, "0")}:00:00Z`);
    const hour = Number(candidate.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }));
    if (hour === CHECK_IN_HOUR_LONDON) return candidate.getTime() > from.getTime() ? candidate : new Date(candidate.getTime() + 86_400_000);
  }
  return target;
}

function londonDay(at: Date): string {
  return at.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}

/** Paused by the person and not yet due to resume by itself. */
export function isMissionPaused(plan: Pick<MissionPlanPayload, "pausedAt" | "pausedUntil">, at: Date): boolean {
  if (!plan.pausedAt) return false;
  if (!plan.pausedUntil) return true;
  return plan.pausedUntil > londonDay(at);
}

/** The plan as a short text for a phone, where the card cannot show: steps, who, when. */
export function missionPhoneText(plan: Pick<ProposeMission, "title" | "targetDate" | "steps">): string {
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const lines = plan.steps.slice(0, 8).map((step, index) => {
    const who = step.owner === "person" ? "you" : "me";
    return `${index + 1}. ${step.title} (${who}${step.dueDate ? `, by ${day(step.dueDate)}` : ""})`;
  });
  if (plan.steps.length > 8) lines.push(`and ${plan.steps.length - 8} more in GSAM`);
  return [`The plan for ${plan.title}${plan.targetDate ? `, done by ${day(plan.targetDate)}` : ""}:`, ...lines].join("\n");
}

export function missionService(
  db: Db,
  options: {
    messages?: Pick<AgentMessageService, "send" | "assertExecutive" | "listPeople">;
    heartbeat?: IssueAssignmentWakeupDeps;
    now?: () => Date;
  } = {},
) {
  const messages = options.messages ?? agentMessageService(db);
  const approvalsSvc = approvalService(db);
  const now = options.now ?? (() => new Date());

  async function assertStepAgents(companyId: string, steps: MissionStep[]) {
    const ids = [...new Set(steps.map((step) => step.agentId).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return;
    const rows = await db
      .select({ id: agents.id, status: agents.status })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), inArray(agents.id, ids)));
    const alive = new Set(rows.filter((row) => !DEAD_AGENT_STATUSES.includes(row.status)).map((row) => row.id));
    const missing = ids.filter((id) => !alive.has(id));
    if (missing.length) throw unprocessable(`No active agent in this company with id ${missing.join(", ")}. Leave agentId out to do the step yourself.`);
  }

  async function peopleNames(companyId: string, agentId: string) {
    const people = await messages.listPeople(companyId, agentId);
    return new Map(people.map((person) => [person.userId, person.name] as const));
  }

  /** Merges into the stored payload (not the caller's copy), so two sweeps never drop each other's keys. */
  async function setPayload(approval: ApprovalRow, patch: Partial<MissionPlanPayload>) {
    const [updated] = await db
      .update(approvals)
      .set({ payload: sql`${approvals.payload} || ${JSON.stringify(patch)}::jsonb`, updatedAt: now() })
      .where(eq(approvals.id, approval.id))
      .returning();
    return updated ?? approval;
  }

  /** An agent proposes a mission: one approval card in the person's chat. */
  async function propose(companyId: string, agentId: string, raw: ProposeMission, meta: { runId?: string | null } = {}): Promise<MissionProposalResult> {
    const input = proposeMissionSchema.parse(raw);
    await messages.assertExecutive(companyId, agentId, "propose missions");
    await assertStepAgents(companyId, input.steps);
    const names = await peopleNames(companyId, agentId);
    const strangers = [...new Set(input.steps.map((step) => step.userId).filter((id): id is string => Boolean(id) && !names.has(id!)))];
    if (strangers.length) throw unprocessable(`No active person you may message with id ${strangers.join(", ")}. Leave userId out for the person the mission is for.`);
    const { message, chatId, ...plan } = input;
    const payload: MissionPlanPayload = { ...plan, summary: plan.outcome, phoneText: missionPhoneText(plan), proposedByAgentId: agentId };
    const approval = await approvalsSvc.create(companyId, {
      type: MISSION_APPROVAL_TYPE,
      requestedByAgentId: agentId,
      requestedByUserId: null,
      approverUserId: input.userId,
      status: "pending",
      payload: payload as unknown as Record<string, unknown>,
    });
    let sent;
    try {
      sent = await messages.send(
        companyId,
        agentId,
        {
          userId: input.userId,
          body: message ?? defaultMissionMessage(input),
          priority: "normal",
          subjectKey: `mission-${approval.id}`,
          approvalId: approval.id,
          ...(chatId ? { chatId } : {}),
        },
        meta,
      );
    } catch (error) {
      // No card without its message: a person never sees an orphan plan.
      await approvalsSvc.cancel(approval.id, "The mission message could not be sent.").catch(() => null);
      throw error;
    }
    // Not linked to the chat: on approval the owning agent is woken on the
    // mission task (the approval's linked issue), never on the conversation.
    await setPayload(approval, { chatIssueId: sent.issueId, cardCommentId: sent.commentId });
    await logActivity(db, {
      companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
      action: "mission.proposed", entityType: "approval", entityId: approval.id,
      details: { title: plan.title, toUserId: input.userId, steps: plan.steps.length, chatIssueId: sent.issueId },
    });
    return { approvalId: approval.id, issueId: sent.issueId, commentId: sent.commentId };
  }

  /**
   * On the person's yes (in the app, or APPROVE by text): set the mission up
   * once. If it cannot be set up, the card reopens so nothing is half made.
   */
  async function applyApproval(approval: ApprovalRow, decidedByUserId: string): Promise<ApprovalRow> {
    if (approval.type !== MISSION_APPROVAL_TYPE) return approval;
    const current = approval.payload as unknown as MissionPlanPayload;
    if (current.missionIssueId) return approval;
    try {
      const parsed = proposeMissionSchema.safeParse({ ...pickPlan(current) });
      if (!parsed.success) throw unprocessable("This mission plan is not valid any more. Ask for a fresh one.");
      const plan: MissionPlanPayload = { ...current, ...parsed.data };
      const agentId = current.proposedByAgentId ?? approval.requestedByAgentId;
      if (!agentId) throw unprocessable("This mission has no agent to run it.");
      const userId = plan.userId;
      const names = await peopleNames(approval.companyId, agentId).catch(() => new Map<string, string>());
      const name = names.get(userId) ?? "the person";
      const startedAt = now();

      const created = await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        const issuesSvc = issueService(txDb);
        const mission = await issuesSvc.create(approval.companyId, {
          title: plan.title,
          description: missionDescription(plan, name, names),
          status: "todo",
          priority: "medium",
          assigneeAgentId: agentId,
          originKind: MISSION_ORIGIN_KIND,
          originId: approval.id,
          createdByAgentId: agentId,
          responsibleUserId: userId,
          actorResponsibleUserId: userId,
          trustExplicitResponsibleUserId: true,
          allowDuplicate: true,
        } as never);
        const label = mission.identifier ?? plan.title;
        const stepIds: Record<string, string> = {};
        for (const step of plan.steps) {
          const blockers = step.after.map((key) => stepIds[key]).filter(Boolean);
          const { issue } = await issuesSvc.createChild(mission.id, {
            title: step.title,
            description: stepDescription(step, plan, label),
            status: blockers.length ? "blocked" : "todo",
            priority: "medium",
            ...(step.owner === "person"
              ? { assigneeUserId: step.userId ?? userId }
              : { assigneeAgentId: step.agentId ?? agentId }),
            createdByAgentId: agentId,
            responsibleUserId: userId,
            actorResponsibleUserId: userId,
            trustExplicitResponsibleUserId: true,
            actorAgentId: agentId,
            allowDuplicate: true,
            ...(blockers.length ? { blockedByIssueIds: blockers } : {}),
          } as never);
          stepIds[step.key] = issue.id;
        }
        return { mission, stepIds };
      });

      const description = missionDescription(plan, name, names).replace("{missionId}", created.mission.id);
      await db.update(issues).set({ description, updatedAt: startedAt }).where(eq(issues.id, created.mission.id));
      await issueApprovalService(db).link(created.mission.id, approval.id, { userId: decidedByUserId });
      const updated = await setPayload(approval, {
        missionIssueId: created.mission.id,
        missionIdentifier: created.mission.identifier ?? null,
        stepIssueIds: created.stepIds,
        startedAt: startedAt.toISOString(),
        nextCheckInAt: nextCheckInAt(startedAt, MISSION_CHECK_IN_HOURS[plan.checkIn]).toISOString(),
      });
      await logActivity(db, {
        companyId: approval.companyId, actorType: "user", actorId: decidedByUserId,
        action: "mission.started", entityType: "issue", entityId: created.mission.id,
        details: { approvalId: approval.id, title: plan.title, steps: plan.steps.length, agentId },
      });

      // Agent steps with nothing before them start now. The owning agent is
      // woken on the mission itself by the approval route.
      if (options.heartbeat) {
        for (const step of plan.steps) {
          if (step.owner !== "agent" || step.after.length) continue;
          const issueId = created.stepIds[step.key];
          void queueIssueAssignmentWakeup({
            heartbeat: options.heartbeat,
            issue: { id: issueId, assigneeAgentId: step.agentId ?? agentId, status: "todo" },
            reason: "issue_assigned",
            mutation: "create",
            contextSource: "mission.started",
            requestedByActorType: "user",
            requestedByActorId: decidedByUserId,
            responsibleUserId: userId,
          });
        }
      }
      return updated;
    } catch (error) {
      await db
        .update(approvals)
        .set({ status: "pending", decidedByUserId: null, decidedAt: null, decisionNote: null, updatedAt: now() })
        .where(and(eq(approvals.id, approval.id), eq(approvals.status, "approved")));
      throw error;
    }
  }

  /**
   * The person answered the card in words ("yes, do it") instead of tapping,
   * for example by text from their phone. Their own message is their
   * approval: it must be theirs, in the chat that carries the card, after the
   * card, short and a clear yes. Anything else is refused and the card stays.
   */
  async function startFromReply(companyId: string, agentId: string, approvalId: string, commentId: string, meta: { runId?: string | null } = {}) {
    const [approval] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.id, approvalId), eq(approvals.companyId, companyId), eq(approvals.type, MISSION_APPROVAL_TYPE)));
    const plan = approval?.payload as unknown as MissionPlanPayload | undefined;
    if (!approval || !plan || (plan.proposedByAgentId ?? approval.requestedByAgentId) !== agentId) {
      throw notFound("No mission plan with that id that you proposed");
    }
    if (approval.status === "approved" && plan.missionIssueId) {
      return { approvalId, missionIssueId: plan.missionIssueId, alreadyStarted: true };
    }
    if (approval.status !== "pending" && approval.status !== "revision_requested") {
      throw unprocessable(`That plan is ${approval.status}. Propose a fresh one if they still want it.`);
    }
    if (!plan.chatIssueId || !plan.cardCommentId) {
      throw unprocessable("This plan has no chat card to answer. Ask them to tap Set it up.");
    }
    const rows = await db
      .select({ id: issueComments.id, issueId: issueComments.issueId, authorUserId: issueComments.authorUserId, authorAgentId: issueComments.authorAgentId, body: issueComments.body, createdAt: issueComments.createdAt, deletedAt: issueComments.deletedAt })
      .from(issueComments)
      .where(inArray(issueComments.id, [commentId, plan.cardCommentId]));
    const reply = rows.find((row) => row.id === commentId);
    const card = rows.find((row) => row.id === plan.cardCommentId);
    if (!reply || reply.deletedAt || reply.issueId !== plan.chatIssueId) {
      throw unprocessable("That message is not in the chat that carries this plan.");
    }
    if (reply.authorAgentId || reply.authorUserId !== plan.userId) {
      throw unprocessable("Only the person the plan is for can say yes to it.");
    }
    if (card && reply.createdAt.getTime() < card.createdAt.getTime()) {
      throw unprocessable("That message came before the plan. Ask them again.");
    }
    if (!isClearYes(reply.body)) {
      throw unprocessable("That reply is not a clear yes. Ask a short question, or ask them to tap Set it up.");
    }
    const resolved = await approvalsSvc.approve(approvalId, plan.userId, `Approved by reply in chat: "${reply.body.trim().slice(0, 120)}"`);
    const started = resolved.applied ? await applyApproval(resolved.approval, plan.userId) : resolved.approval;
    await logActivity(db, {
      companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
      action: "mission.approved_by_reply", entityType: "approval", entityId: approvalId,
      details: { commentId, forUserId: plan.userId },
    });
    const missionIssueId = (started.payload as unknown as MissionPlanPayload).missionIssueId ?? null;
    return { approvalId, missionIssueId, alreadyStarted: false };
  }

  /** Missions for one person (or everyone), newest first, with step progress. */
  async function list(companyId: string, filter: { userId?: string; agentId?: string; includeClosed?: boolean } = {}): Promise<MissionSummary[]> {
    const rows = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.companyId, companyId), eq(approvals.type, MISSION_APPROVAL_TYPE)))
      .orderBy(desc(approvals.createdAt))
      .limit(200);
    const scoped = rows.filter((row) => {
      const p = row.payload as unknown as MissionPlanPayload;
      if (filter.userId && p.userId !== filter.userId) return false;
      if (filter.agentId && (p.proposedByAgentId ?? row.requestedByAgentId) !== filter.agentId) return false;
      return true;
    });
    const stepIssueIds = scoped.flatMap((row) => Object.values((row.payload as unknown as MissionPlanPayload).stepIssueIds ?? {}));
    const missionIds = scoped.map((row) => (row.payload as unknown as MissionPlanPayload).missionIssueId).filter((id): id is string => Boolean(id));
    const ids = [...new Set([...stepIssueIds, ...missionIds])];
    const issueRows = ids.length
      ? await db
        .select({ id: issues.id, status: issues.status, identifier: issues.identifier, completedAt: issues.completedAt })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), inArray(issues.id, ids)))
      : [];
    const byId = new Map(issueRows.map((row) => [row.id, row]));
    const at = now();
    const summaries = scoped.map((row) => summarise(row, byId, at));
    // Open ones, plus a mission finished in the last few days so the win shows.
    const recent = at.getTime() - RECENT_DONE_MS;
    return filter.includeClosed
      ? summaries
      : summaries.filter((s) => s.status === "active" || s.status === "paused" || s.status === "proposed"
        || (s.status === "done" && s.doneAt !== null && Date.parse(s.doneAt) >= recent));
  }

  /**
   * Due check-ins: wake the owning agent on each open mission whose next
   * check-in has passed, and move the next one on first so a failed wake is
   * never retried in a loop.
   */
  async function wakeDueCheckIns(heartbeat: IssueAssignmentWakeupDeps): Promise<{ due: number; woken: number }> {
    const at = now();
    const due = await db
      .select({ approval: approvals, missionStatus: issues.status, assigneeAgentId: issues.assigneeAgentId })
      .from(approvals)
      .innerJoin(issues, sql`${issues.id}::text = ${approvals.payload} ->> 'missionIssueId'`)
      .where(and(
        eq(approvals.type, MISSION_APPROVAL_TYPE),
        eq(approvals.status, "approved"),
        sql`${approvals.payload} ->> 'nextCheckInAt' <= ${at.toISOString()}`,
        sql`(${approvals.payload} ->> 'pausedAt' is null or (${approvals.payload} ->> 'pausedUntil' is not null and ${approvals.payload} ->> 'pausedUntil' <= ${londonDay(at)}))`,
        sql`${issues.status} not in ('done', 'cancelled')`,
        sql`${issues.hiddenAt} is null`,
      ))
      .orderBy(asc(approvals.createdAt))
      .limit(50);
    let woken = 0;
    for (const row of due) {
      const plan = row.approval.payload as unknown as MissionPlanPayload;
      try {
        await setPayload(row.approval, {
          // A pause with an end date ends here: this check-in is the restart.
          ...(plan.pausedAt ? { pausedAt: null, pausedUntil: null } : {}),
          lastCheckInAt: at.toISOString(),
          nextCheckInAt: nextCheckInAt(at, MISSION_CHECK_IN_HOURS[plan.checkIn] ?? 48).toISOString(),
        });
        if (!row.assigneeAgentId || !plan.missionIssueId) continue;
        await queueIssueAssignmentWakeup({
          heartbeat,
          issue: { id: plan.missionIssueId, assigneeAgentId: row.assigneeAgentId, status: row.missionStatus },
          reason: "mission_check_in",
          mutation: "check_in",
          contextSource: "mission.check_in",
          requestedByActorType: "system",
          requestedByActorId: "system",
          responsibleUserId: plan.userId,
        });
        woken += 1;
      } catch (err) {
        logger.error({ err, approvalId: row.approval.id }, "mission check-in wake failed");
      }
    }
    return { due: due.length, woken };
  }

  /**
   * The day before a person step is due (or on the day, if it was set late),
   * text whoever does it, once, between 08:00 and 20:00 London.
   */
  async function remindDueSteps(approval: ApprovalRow, plan: MissionPlanPayload, statusById: Map<string, string>, agentId: string) {
    const at = now();
    const hour = Number(at.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }));
    if (hour < 8 || hour >= 20) return 0;
    const today = at.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
    const tomorrow = new Date(at.getTime() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
    const reminded = new Set(plan.remindedKeys ?? []);
    const ids = plan.stepIssueIds ?? {};
    const due = plan.steps.filter((step) => {
      if (step.owner !== "person" || !step.dueDate || reminded.has(step.key)) return false;
      const status = statusById.get(ids[step.key] ?? "");
      if (!status || status === "done" || status === "cancelled") return false;
      return step.dueDate <= tomorrow && step.dueDate >= today;
    });
    if (!due.length) return 0;
    await setPayload(approval, { remindedKeys: [...reminded, ...due.map((step) => step.key)] });
    plan.remindedKeys = [...reminded, ...due.map((step) => step.key)];
    let sent = 0;
    const byPerson = new Map<string, MissionStep[]>();
    for (const step of due) {
      const person = step.userId ?? plan.userId;
      byPerson.set(person, [...(byPerson.get(person) ?? []), step]);
    }
    for (const [userId, steps] of byPerson) {
      const lines = steps.map((step) => {
        const when = step.dueDate === today ? "today" : "tomorrow";
        const first = step.detail?.split("\n").find((line) => line.trim())?.trim();
        return `Due ${when}: ${step.title}.${first ? ` ${first}` : ""}`;
      });
      try {
        await messages.send(approval.companyId, agentId, {
          userId,
          body: [`Reminder for ${plan.title}.`, ...lines].join("\n"),
          priority: "normal",
        });
        sent += 1;
      } catch (err) {
        logger.warn({ err, approvalId: approval.id }, "mission reminder failed");
      }
    }
    return sent;
  }

  /**
   * Progress texts (no model call): when steps of an open mission finish, the
   * owning agent tells the person at once what is done and what comes next.
   * The last step is left to the agent, which wraps the mission up itself.
   */
  async function notifyStepProgress(heartbeat?: IssueAssignmentWakeupDeps): Promise<{ missions: number; sent: number }> {
    const open = await db
      .select({ approval: approvals, missionStatus: issues.status, assigneeAgentId: issues.assigneeAgentId })
      .from(approvals)
      .innerJoin(issues, sql`${issues.id}::text = ${approvals.payload} ->> 'missionIssueId'`)
      .where(and(
        eq(approvals.type, MISSION_APPROVAL_TYPE),
        eq(approvals.status, "approved"),
        sql`${issues.status} not in ('done', 'cancelled')`,
        sql`${issues.hiddenAt} is null`,
      ))
      .limit(200);
    if (!open.length) return { missions: 0, sent: 0 };
    const stepIds = open.flatMap((row) => Object.values((row.approval.payload as unknown as MissionPlanPayload).stepIssueIds ?? {}));
    const statuses = stepIds.length
      ? await db.select({ id: issues.id, status: issues.status }).from(issues).where(inArray(issues.id, stepIds))
      : [];
    const statusById = new Map(statuses.map((row) => [row.id, row.status]));
    let sent = 0;
    for (const row of open) {
      const plan = row.approval.payload as unknown as MissionPlanPayload;
      if (isMissionPaused(plan, now())) continue;
      const ids = plan.stepIssueIds ?? {};
      const done = plan.steps.filter((step) => statusById.get(ids[step.key] ?? "") === "done").map((step) => step.key);
      const agentForReminders = row.assigneeAgentId ?? plan.proposedByAgentId;
      if (agentForReminders) sent += await remindDueSteps(row.approval, plan, statusById, agentForReminders);
      const told = new Set(plan.notifiedDoneKeys ?? []);
      const fresh = done.filter((key) => !told.has(key));
      if (!fresh.length) continue;
      await setPayload(row.approval, { notifiedDoneKeys: [...told, ...fresh] });
      if (done.length >= plan.steps.length) {
        // Every step is done: the owning agent wraps the mission up.
        const owner = row.assigneeAgentId ?? plan.proposedByAgentId;
        const wake = heartbeat ?? options.heartbeat;
        if (owner && wake && plan.missionIssueId) {
          await queueIssueAssignmentWakeup({
            heartbeat: wake,
            issue: { id: plan.missionIssueId, assigneeAgentId: owner, status: row.missionStatus },
            reason: "mission_steps_done",
            mutation: "steps_done",
            contextSource: "mission.steps_done",
            requestedByActorType: "system",
            requestedByActorId: "system",
            responsibleUserId: plan.userId,
          });
        }
        continue;
      }
      const agentId = row.assigneeAgentId ?? plan.proposedByAgentId;
      if (!agentId) continue;
      const titles = plan.steps.filter((step) => fresh.includes(step.key)).map((step) => step.title);
      const next = plan.steps.find((step) => !done.includes(step.key) && statusById.get(ids[step.key] ?? "") !== "cancelled");
      const lines = [
        `${plan.title}: ${done.length} of ${plan.steps.length} done.`,
        ...titles.map((title) => `Done: ${title}`),
      ];
      if (next) {
        const due = next.dueDate ? `, by ${formatDay(next.dueDate)}` : "";
        const forOther = next.owner === "person" && next.userId && next.userId !== plan.userId;
        lines.push(next.owner !== "person"
          ? `Next, I am on: ${next.title}${due}.`
          : forOther ? `Next, waiting on someone else: ${next.title}${due}.` : `Next, for you: ${next.title}${due}.`);
      }
      try {
        await messages.send(row.approval.companyId, agentId, {
          userId: plan.userId,
          body: lines.join("\n"),
          priority: "fyi",
        });
        sent += 1;
      } catch (err) {
        logger.warn({ err, approvalId: row.approval.id }, "mission progress message failed");
      }
    }
    return { missions: open.length, sent };
  }

  async function getForAgent(companyId: string, agentId: string, approvalId: string) {
    const summary = (await list(companyId, { agentId, includeClosed: true })).find((s) => s.approvalId === approvalId);
    if (!summary) throw notFound("No mission with that id that you run");
    return summary;
  }

  /**
   * The person changes a running mission in words; the agent that runs it
   * passes the change on: pause (optionally until a date), resume, cancel,
   * or a new check-in cadence.
   */
  async function update(companyId: string, agentId: string, approvalId: string, raw: UpdateMission, meta: { runId?: string | null } = {}): Promise<MissionSummary> {
    const input = updateMissionSchema.parse(raw);
    const before = await getForAgent(companyId, agentId, approvalId);
    if (before.status !== "active" && before.status !== "paused") {
      throw unprocessable(`This mission is ${before.status}; only a running or paused mission can be changed.`);
    }
    const [approval] = await db.select().from(approvals).where(eq(approvals.id, approvalId));
    const plan = approval!.payload as unknown as MissionPlanPayload;
    const at = now();
    const hours = MISSION_CHECK_IN_HOURS[input.checkIn ?? plan.checkIn] ?? 48;
    if (input.action === "pause") {
      if (input.until && input.until <= londonDay(at)) throw unprocessable("Pick a date after today to resume on, or leave until out.");
      await setPayload(approval!, {
        pausedAt: at.toISOString(),
        pausedUntil: input.until ?? null,
        ...(input.until ? { nextCheckInAt: nextCheckInAt(new Date(`${input.until}T00:00:00Z`), 0).toISOString() } : {}),
      });
    } else if (input.action === "resume") {
      if (!plan.pausedAt) throw unprocessable("This mission is not paused.");
      await setPayload(approval!, { pausedAt: null, pausedUntil: null, nextCheckInAt: nextCheckInAt(at, hours).toISOString() });
    } else if (input.action === "check_in") {
      await setPayload(approval!, { checkIn: input.checkIn!, nextCheckInAt: nextCheckInAt(at, hours).toISOString() });
    } else {
      const ids = [plan.missionIssueId, ...Object.values(plan.stepIssueIds ?? {})].filter((id): id is string => Boolean(id));
      await db
        .update(issues)
        .set({ status: "cancelled", cancelledAt: at, updatedAt: at })
        .where(and(eq(issues.companyId, companyId), inArray(issues.id, ids), sql`${issues.status} not in ('done', 'cancelled')`));
      await setPayload(approval!, { cancelledAt: at.toISOString(), pausedAt: null, pausedUntil: null });
    }
    await logActivity(db, {
      companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
      action: { pause: "mission.paused", resume: "mission.resumed", cancel: "mission.cancelled", check_in: "mission.check_in_changed" }[input.action],
      entityType: "issue", entityId: plan.missionIssueId ?? approvalId,
      details: { approvalId, title: plan.title, ...(input.until ? { until: input.until } : {}), ...(input.checkIn ? { checkIn: input.checkIn } : {}), ...(input.reason ? { reason: input.reason } : {}) },
    });
    return getForAgent(companyId, agentId, approvalId);
  }

  return { propose, applyApproval, startFromReply, list, wakeDueCheckIns, notifyStepProgress, getForAgent, update };
}

const YES_START = /^\s*(yes|yeah|yep|yup|ya|sure|ok|okay|k|go|go ahead|go for it|do it|set it up|please do|sounds good|let'?s do it|let'?s go|approve|approved|perfect|great|lovely|brilliant|absolutely|definitely|100%|\u{1F44D})(?=$|[\s,.!:;)\u{1F44D}\u{1F3FB}-\u{1F3FF}])/iu;
const NOT_YES = /\b(no|not|don'?t|do not|wait|later|hold|stop|change|instead|but|cancel|unless)\b|\?/i;

/** A short, plain yes; anything that hedges, asks or changes the plan is not one. */
export function isClearYes(body: string): boolean {
  const text = body.trim();
  if (!text || text.length > 120) return false;
  return YES_START.test(text) && !NOT_YES.test(text);
}

function pickPlan(p: MissionPlanPayload): ProposeMission {
  return {
    userId: p.userId,
    title: p.title,
    outcome: p.outcome,
    ...(p.why ? { why: p.why } : {}),
    ...(p.targetDate ? { targetDate: p.targetDate } : {}),
    steps: p.steps,
    checklist: p.checklist ?? [],
    ...(p.notes ? { notes: p.notes } : {}),
    checkIn: p.checkIn,
  };
}

function summarise(row: ApprovalRow, byId: Map<string, { id: string; status: string; identifier: string | null; completedAt?: Date | null }>, at: Date): MissionSummary {
  const p = row.payload as unknown as MissionPlanPayload;
  const steps: MissionStepSummary[] = (p.steps ?? []).map((step) => {
    const issueId = p.stepIssueIds?.[step.key] ?? null;
    const issue = issueId ? byId.get(issueId) : undefined;
    return {
      key: step.key,
      title: step.title,
      owner: step.owner,
      dueDate: step.dueDate ?? null,
      issueId,
      identifier: issue?.identifier ?? null,
      status: issue?.status ?? null,
    };
  });
  const mission = p.missionIssueId ? byId.get(p.missionIssueId) : undefined;
  let status: MissionSummary["status"];
  if (row.status === "pending" || row.status === "revision_requested") status = "proposed";
  else if (row.status === "rejected") status = "declined";
  else if (row.status === "cancelled") status = "cancelled";
  else if (mission?.status === "done") status = "done";
  else if (mission?.status === "cancelled") status = "cancelled";
  else if (isMissionPaused(p, at)) status = "paused";
  else status = "active";
  const closed = (s: string | null) => s === "done" || s === "cancelled";
  return {
    approvalId: row.id,
    status,
    title: p.title,
    outcome: p.outcome,
    targetDate: p.targetDate ?? null,
    userId: p.userId ?? null,
    agentId: p.proposedByAgentId ?? row.requestedByAgentId ?? null,
    missionIssueId: p.missionIssueId ?? null,
    missionIdentifier: mission?.identifier ?? p.missionIdentifier ?? null,
    checkIn: p.checkIn,
    nextCheckInAt: status === "active" || (status === "paused" && p.pausedUntil) ? p.nextCheckInAt ?? null : null,
    pausedUntil: status === "paused" ? p.pausedUntil ?? null : null,
    doneAt: status === "done" ? (mission?.completedAt ?? row.updatedAt).toISOString() : null,
    stepsDone: steps.filter((step) => step.status === "done").length,
    stepsTotal: steps.length,
    nextStep: steps.find((step) => step.issueId && !closed(step.status)) ?? null,
    steps,
    createdAt: row.createdAt.toISOString(),
  };
}

export type MissionService = ReturnType<typeof missionService>;

/**
 * Added to an executive agent's chat turns (Everest, the C-suite, team leads):
 * spot goals and errands, research them, and propose a mission instead of only
 * answering. Null for agents that may not message people.
 */
export const MISSION_CHAT_NOTE = [
  "",
  "Missions (you are this person's chief of staff):",
  "Listen for goals and errands that take real steps over days or weeks: a visa or passport, a move, a trip, a hire, a launch, a filing or tax return, a purchase, an event, a client deliverable. When you spot one, do not stop at an answer. Research what it really takes from official sources (requirements, fees, lead times, appointment slots, documents), then propose a mission: POST /api/agents/me/missions (MCP: missions_propose) with userId, title, outcome, targetDate, 3 to 12 steps (each with owner \"agent\" for what you or your team can do, such as research, drafting, filling forms, finding slots, or \"person\" for what only they can do, such as signing, paying, attending; dueDate working back from the deadline; after for order), a checklist of documents and things to gather, notes with sources, costs and risks, and checkIn (daily, every_2_days, twice_weekly or weekly). Write message in your own voice: what you will handle and the first thing you need from them.",
  "They get one card (or an APPROVE code by text). Their yes sets up the tasks and check-ins at once; you are then woken to start. If they answer the card in words with a clear yes instead (\"yes\", \"go ahead\", a thumbs up), start it yourself: POST /api/agents/me/missions/{approvalId}/start with their message's commentId (MCP: missions_start_from_reply), then carry on. Propose only when it is real and worth it; if the deadline or a key fact is unknown, ask one short question first. Check GET /api/agents/me/missions before proposing so you never send a duplicate, and answer questions about a mission from it. When they ask to pause it (\"park the visa till January\"), carry on, drop it, or hear from you more or less often, do it at once with PATCH /api/agents/me/missions/{approvalId} (MCP: missions_update) and confirm in one line.",
  "Standing orders: when they ask for something on a schedule (\"every Friday send me the new leads\", \"each morning check for a visa slot and tell me when one opens\"), set it up at once with POST /api/agents/me/standing-orders (MCP: standing_orders_create): title, full instructions, kind report or watch, a five-field cron in their time zone and a scheduleLabel as they would say it. List them with GET /api/agents/me/standing-orders and stop one with DELETE /api/agents/me/standing-orders/{routineId} when they ask.",
  "Also anticipate: when you notice something they will need next (a deadline coming up, a document expiring, a quicker or cheaper route, a risk), say it in one line and offer to handle it.",
].join("\n");

export async function missionChatNoteFor(db: Db, companyId: string, agentId: string): Promise<string | null> {
  try {
    await agentMessageService(db).assertExecutive(companyId, agentId, "run missions");
    return MISSION_CHAT_NOTE;
  } catch {
    return null;
  }
}
