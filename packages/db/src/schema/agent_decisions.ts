import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Decision journal (ideas lab, 11 Dec 2026). Everest writes down each real
 * decision a person makes, with the reasoning and what they expect. 30 and 90
 * days later it asks "how did that turn out?" and keeps the answer, so it
 * learns the person's judgement and can pre-decide small things their way.
 */
export const agentDecisions = pgTable(
  "agent_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    /** Whose decision it was: the person Everest asks later. */
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    reasoning: text("reasoning").notNull(),
    expected: text("expected"),
    /** How sure they were, 0 to 100, when they said so. */
    confidence: integer("confidence"),
    category: text("category"),
    /** The approval or task the decision came from, if any. */
    approvalId: uuid("approval_id"),
    issueId: uuid("issue_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
    /** 0: not asked yet. 1: asked at 30 days. 2: asked at 90 days. */
    reviewStage: integer("review_stage").notNull().default(0),
    nextReviewAt: timestamp("next_review_at", { withTimezone: true }),
    /** When the last "how did it turn out?" was sent. */
    lastAskedAt: timestamp("last_asked_at", { withTimezone: true }),
    outcome: text("outcome").$type<"good" | "mixed" | "bad">(),
    outcomeNote: text("outcome_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    reviewDueIdx: index("agent_decisions_review_due_idx").on(table.nextReviewAt),
    companyAgentIdx: index("agent_decisions_company_agent_idx").on(table.companyId, table.agentId, table.decidedAt),
    outcomeCheck: check("agent_decisions_outcome_check", sql`${table.outcome} is null or ${table.outcome} in ('good', 'mixed', 'bad')`),
    confidenceCheck: check("agent_decisions_confidence_check", sql`${table.confidence} is null or (${table.confidence} between 0 and 100)`),
  }),
);
