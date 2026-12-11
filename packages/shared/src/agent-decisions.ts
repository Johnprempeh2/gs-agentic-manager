import { z } from "zod";

/**
 * Decision journal (ideas lab, 11 Dec 2026): each real decision with its
 * reasoning; Everest asks how it turned out at 30 and 90 days and learns
 * the person's judgement from the answers.
 */
export const AGENT_DECISION_OUTCOMES = ["good", "mixed", "bad"] as const;
export type AgentDecisionOutcome = (typeof AGENT_DECISION_OUTCOMES)[number];

export const logAgentDecisionSchema = z.object({
  /** The person whose decision it was. */
  userId: z.string().trim().min(1).max(128),
  /** The decision in a line, such as "Price the AI audit at £4,500". */
  title: z.string().trim().min(1).max(300),
  /** Why, in their words, in a line or two. */
  reasoning: z.string().trim().min(1).max(2000),
  /** What they expect to happen if it is right. */
  expected: z.string().trim().max(1000).optional(),
  confidence: z.number().int().min(0).max(100).optional(),
  /** A short tag such as pricing, hiring, client, product, money. */
  category: z.string().trim().toLowerCase().min(1).max(40).optional(),
  approvalId: z.string().uuid().optional(),
  issueId: z.string().uuid().optional(),
  /** When it was decided, if not now (ISO time). */
  decidedAt: z.string().datetime({ offset: true }).optional(),
});
export type LogAgentDecision = z.infer<typeof logAgentDecisionSchema>;

export const reviewAgentDecisionSchema = z.object({
  outcome: z.enum(AGENT_DECISION_OUTCOMES),
  /** What happened and what they would do differently, in their words. */
  note: z.string().trim().max(2000).optional(),
});
export type ReviewAgentDecision = z.infer<typeof reviewAgentDecisionSchema>;

export interface AgentDecision {
  id: string;
  companyId: string;
  agentId: string;
  userId: string;
  title: string;
  reasoning: string;
  expected: string | null;
  confidence: number | null;
  category: string | null;
  approvalId: string | null;
  issueId: string | null;
  decidedAt: string;
  reviewStage: number;
  nextReviewAt: string | null;
  outcome: AgentDecisionOutcome | null;
  outcomeNote: string | null;
  reviewedAt: string | null;
  lastAskedAt: string | null;
}

export interface AgentDecisionLessons {
  logged: number;
  reviewed: number;
  good: number;
  mixed: number;
  bad: number;
  /** How the calls they felt sure about (70+) went, against the rest. */
  sure: { reviewed: number; good: number };
  unsure: { reviewed: number; good: number };
  byCategory: Array<{ category: string; reviewed: number; good: number; bad: number }>;
  /** Notes from calls that went badly or mixed, newest first: what to remember. */
  lessons: Array<{ title: string; outcome: AgentDecisionOutcome; note: string | null; decidedAt: string }>;
  advice: string[];
}
