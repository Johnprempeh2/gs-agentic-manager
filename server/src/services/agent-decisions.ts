import { and, desc, eq, isNotNull, isNull, lt, lte, or } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agentDecisions } from "@greatstone/db";
import type { AgentDecision, AgentDecisionLessons, AgentDecisionOutcome, LogAgentDecision, ReviewAgentDecision } from "@greatstone/shared";
import { notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import { agentMessageService } from "./agent-messages.js";

/**
 * Decision journal (ideas lab, 11 Dec 2026). Everest logs each real decision
 * a person makes with the reasoning and what they expect. At 30 and 90 days
 * the server sends one short message asking how it turned out (plain code, no
 * AI run); the person's reply comes back to Everest in the chat, which records
 * the outcome. The lessons view turns those answers into judgement Everest can
 * use: which kinds of call hold up, and whether their gut is well calibrated.
 */

const DAY = 24 * 60 * 60 * 1000;
export const DECISION_REVIEW_DAYS = [30, 90] as const;
const SWEEP_BATCH = 20;
const SURE = 70;

type DecisionRow = typeof agentDecisions.$inferSelect;

function toApi(row: DecisionRow): AgentDecision {
  return {
    id: row.id,
    companyId: row.companyId,
    agentId: row.agentId,
    userId: row.userId,
    title: row.title,
    reasoning: row.reasoning,
    expected: row.expected,
    confidence: row.confidence,
    category: row.category,
    approvalId: row.approvalId,
    issueId: row.issueId,
    decidedAt: row.decidedAt.toISOString(),
    reviewStage: row.reviewStage,
    nextReviewAt: row.nextReviewAt?.toISOString() ?? null,
    outcome: row.outcome,
    outcomeNote: row.outcomeNote,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    lastAskedAt: row.lastAskedAt?.toISOString() ?? null,
  };
}

/** When the next "how did it turn out?" is due after `stage` asks, or null when done. */
export function nextReviewAfter(decidedAt: Date, stage: number): Date | null {
  const days = DECISION_REVIEW_DAYS[stage];
  return days === undefined ? null : new Date(decidedAt.getTime() + days * DAY);
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** The check-in text: what they decided, why, and one easy way to answer. */
export function reviewPrompt(row: Pick<DecisionRow, "title" | "reasoning" | "expected" | "decidedAt">, now: Date): string {
  const days = Math.max(1, Math.round((now.getTime() - row.decidedAt.getTime()) / DAY));
  const when = days >= 85 ? "Three months ago" : days >= 28 ? "A month ago" : `${days} days ago`;
  const lines = [`${when} you decided: ${clip(row.title, 200)}.`, `Your reason: ${clip(row.reasoning, 280)}`];
  if (row.expected) lines.push(`You expected: ${clip(row.expected, 200)}`);
  lines.push("How did it turn out? Reply good, mixed or bad, with a line on why. I'll learn from it.");
  return lines.join("\n");
}

const pct = (good: number, total: number) => `${good} of ${total}`;

/** Pure: what the reviewed decisions say about the person's judgement. */
export function summariseDecisions(rows: DecisionRow[]): AgentDecisionLessons {
  const reviewed = rows.filter((row) => row.outcome);
  const tally = (list: DecisionRow[]) => ({ reviewed: list.length, good: list.filter((row) => row.outcome === "good").length });
  const sureRows = reviewed.filter((row) => (row.confidence ?? -1) >= SURE);
  const unsureRows = reviewed.filter((row) => row.confidence !== null && row.confidence < SURE);
  const categories = new Map<string, DecisionRow[]>();
  for (const row of reviewed) {
    if (!row.category) continue;
    categories.set(row.category, [...(categories.get(row.category) ?? []), row]);
  }
  const byCategory = [...categories.entries()]
    .map(([category, list]) => ({
      category,
      reviewed: list.length,
      good: list.filter((row) => row.outcome === "good").length,
      bad: list.filter((row) => row.outcome === "bad").length,
    }))
    .sort((a, b) => b.reviewed - a.reviewed || a.category.localeCompare(b.category));
  const lessons = reviewed
    .filter((row) => row.outcome !== "good")
    .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime())
    .slice(0, 8)
    .map((row) => ({ title: row.title, outcome: row.outcome as AgentDecisionOutcome, note: row.outcomeNote, decidedAt: row.decidedAt.toISOString() }));

  const good = reviewed.filter((row) => row.outcome === "good").length;
  const advice: string[] = [];
  if (reviewed.length < 3) {
    advice.push("Too few decisions reviewed to see a pattern yet. Keep logging real decisions and asking how they went.");
  } else {
    advice.push(`${pct(good, reviewed.length)} reviewed decisions went well.`);
    const sure = tally(sureRows);
    const unsure = tally(unsureRows);
    if (sure.reviewed >= 3) {
      const rate = sure.good / sure.reviewed;
      if (rate >= 0.75) advice.push(`Their confident calls hold up (${pct(sure.good, sure.reviewed)}): when they are sure, move fast and do not over-check.`);
      else if (rate < 0.5) advice.push(`Their confident calls hold up less than they feel (${pct(sure.good, sure.reviewed)}): on a sure call, give the case against before they commit.`);
    }
    if (unsure.reviewed >= 3 && unsure.good / unsure.reviewed >= 0.75) {
      advice.push(`Even their unsure calls mostly work out (${pct(unsure.good, unsure.reviewed)}): encourage them to decide sooner.`);
    }
    for (const entry of byCategory) {
      if (entry.reviewed < 2) continue;
      if (entry.bad / entry.reviewed >= 0.5) advice.push(`${entry.category} decisions often go badly (${entry.bad} of ${entry.reviewed}): slow down there and bring the red team.`);
      else if (entry.good === entry.reviewed) advice.push(`${entry.category} decisions have all gone well (${entry.reviewed}): pre-decide small ${entry.category} calls their way and tell them after.`);
    }
  }
  return {
    logged: rows.length,
    reviewed: reviewed.length,
    good,
    mixed: reviewed.filter((row) => row.outcome === "mixed").length,
    bad: reviewed.filter((row) => row.outcome === "bad").length,
    sure: tally(sureRows),
    unsure: tally(unsureRows),
    byCategory,
    lessons,
    advice,
  };
}

export interface AgentDecisionDeps {
  sendMessage?: (companyId: string, agentId: string, input: { userId: string; body: string; subjectKey: string }) => Promise<unknown>;
  /** Throws unless the agent may message this person. */
  assertMayMessage?: (companyId: string, agentId: string, userId: string) => Promise<unknown>;
  now?: () => Date;
}

export function agentDecisionService(db: Db, deps: AgentDecisionDeps = {}) {
  const now = deps.now ?? (() => new Date());
  const assertMayMessage = deps.assertMayMessage
    ?? ((companyId: string, agentId: string, userId: string) => agentMessageService(db).listChats(companyId, agentId, userId));
  const sendMessage = deps.sendMessage
    ?? ((companyId, agentId, input) =>
      agentMessageService(db).send(companyId, agentId, { userId: input.userId, body: input.body, priority: "normal", subjectKey: input.subjectKey }));

  async function mine(companyId: string, agentId: string, decisionId: string): Promise<DecisionRow> {
    const [row] = await db.select().from(agentDecisions)
      .where(and(eq(agentDecisions.companyId, companyId), eq(agentDecisions.agentId, agentId), eq(agentDecisions.id, decisionId)))
      .limit(1);
    if (!row) throw notFound("No decision with that id in your journal");
    return row;
  }

  return {
    async log(companyId: string, agentId: string, input: LogAgentDecision, meta: { runId?: string | null } = {}): Promise<AgentDecision> {
      // Also checks the agent is an executive who may talk to this person.
      await assertMayMessage(companyId, agentId, input.userId);
      const at = now();
      const decidedAt = input.decidedAt ? new Date(input.decidedAt) : at;
      if (decidedAt.getTime() > at.getTime() + 60_000) throw unprocessable("decidedAt cannot be in the future");
      const [row] = await db.insert(agentDecisions).values({
        companyId,
        agentId,
        userId: input.userId,
        title: input.title,
        reasoning: input.reasoning,
        expected: input.expected ?? null,
        confidence: input.confidence ?? null,
        category: input.category ?? null,
        approvalId: input.approvalId ?? null,
        issueId: input.issueId ?? null,
        decidedAt,
        nextReviewAt: nextReviewAfter(decidedAt, 0),
      }).returning();
      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "agent.decision_logged", entityType: "agent", entityId: agentId,
        details: { decisionId: row!.id, title: input.title, category: input.category ?? null },
      });
      return toApi(row!);
    },

    async list(companyId: string, agentId: string, opts: { userId?: string; awaiting?: boolean; limit?: number } = {}): Promise<AgentDecision[]> {
      const rows = await db.select().from(agentDecisions)
        .where(and(
          eq(agentDecisions.companyId, companyId),
          eq(agentDecisions.agentId, agentId),
          ...(opts.userId ? [eq(agentDecisions.userId, opts.userId)] : []),
          // Asked at least once and not yet answered: what a reply in the chat is most likely about.
          ...(opts.awaiting
            ? [isNotNull(agentDecisions.lastAskedAt), or(isNull(agentDecisions.reviewedAt), lt(agentDecisions.reviewedAt, agentDecisions.lastAskedAt))!]
            : []),
        ))
        .orderBy(desc(agentDecisions.decidedAt))
        .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
      return rows.map(toApi);
    },

    /** Record how it turned out. A later answer replaces an earlier one (90 days can change the verdict). */
    async review(companyId: string, agentId: string, decisionId: string, input: ReviewAgentDecision, meta: { runId?: string | null } = {}): Promise<AgentDecision> {
      const row = await mine(companyId, agentId, decisionId);
      const at = now();
      // An early or 30 day answer still gets the 90 day look back (unless it is already past);
      // after the 90 day answer nothing more is asked.
      const ninety = nextReviewAfter(row.decidedAt, 1)!;
      const reviewStage = Math.max(row.reviewStage, 1);
      const nextReviewAt = row.reviewStage >= 2 || ninety <= at ? null : ninety;
      const [updated] = await db.update(agentDecisions)
        .set({ outcome: input.outcome, outcomeNote: input.note ?? null, reviewedAt: at, reviewStage, nextReviewAt, updatedAt: at })
        .where(eq(agentDecisions.id, row.id))
        .returning();
      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "agent.decision_reviewed", entityType: "agent", entityId: agentId,
        details: { decisionId, outcome: input.outcome },
      });
      return toApi(updated!);
    },

    async lessons(companyId: string, agentId: string, opts: { userId?: string } = {}): Promise<AgentDecisionLessons> {
      const rows = await db.select().from(agentDecisions)
        .where(and(
          eq(agentDecisions.companyId, companyId),
          eq(agentDecisions.agentId, agentId),
          ...(opts.userId ? [eq(agentDecisions.userId, opts.userId)] : []),
        ))
        .orderBy(desc(agentDecisions.decidedAt))
        .limit(500);
      return summariseDecisions(rows);
    },

    /** Send the 30 and 90 day check-ins that are due. Returns how many were sent. */
    async sweep(): Promise<{ asked: number; failed: number }> {
      const at = now();
      const due = await db.select().from(agentDecisions)
        .where(and(isNotNull(agentDecisions.nextReviewAt), lte(agentDecisions.nextReviewAt, at)))
        .orderBy(agentDecisions.nextReviewAt)
        .limit(SWEEP_BATCH);
      let asked = 0;
      let failed = 0;
      for (const row of due) {
        const stage = row.reviewStage + 1;
        // At 90 days, ask again only if the 30 day answer was not a clear "good".
        const skip = stage === 2 && row.outcome === "good";
        // Claim it first so two sweeps never ask twice.
        const [claimed] = await db.update(agentDecisions)
          .set({
            reviewStage: stage,
            nextReviewAt: skip ? null : nextReviewAfter(row.decidedAt, stage),
            ...(skip ? {} : { lastAskedAt: at }),
            updatedAt: at,
          })
          .where(and(eq(agentDecisions.id, row.id), eq(agentDecisions.reviewStage, row.reviewStage)))
          .returning({ id: agentDecisions.id });
        if (!claimed || skip) continue;
        try {
          await sendMessage(row.companyId, row.agentId, { userId: row.userId, body: reviewPrompt(row, at), subjectKey: `decision:${row.id}` });
          asked += 1;
        } catch (err) {
          failed += 1;
          logger.warn({ err, decisionId: row.id }, "decision check-in could not be sent");
        }
      }
      return { asked, failed };
    },
  };
}

export type AgentDecisionService = ReturnType<typeof agentDecisionService>;
