import { z } from "zod";

/**
 * Standing orders (11 Dec 2026): a person tells Everest in chat to do
 * something on a schedule ("every Friday at 5, send me the week's new
 * leads"; "each morning, check visa slots and tell me when one opens").
 * Everest sets it up in one call: a routine it runs for that person, whose
 * result comes back to their chat. "Stop the Friday summary" archives it.
 */
export const STANDING_ORDER_ORIGIN_KIND = "standing_order" as const;

export const STANDING_ORDER_KINDS = ["report", "watch"] as const;
export type StandingOrderKind = (typeof STANDING_ORDER_KINDS)[number];

export const createStandingOrderSchema = z
  .object({
    /** The person it is for (from GET /agents/me/messages/people). */
    userId: z.string().trim().min(1).max(128),
    /** Short name they would use to stop it, such as "Friday leads summary". */
    title: z.string().trim().min(1).max(120),
    /** What to do each time, in full: sources, what to include, the bar for "worth telling". */
    instructions: z.string().trim().min(1).max(4000),
    /** report: always send a result. watch: send only when the condition is met. */
    kind: z.enum(STANDING_ORDER_KINDS).default("report"),
    /** Five-field cron, such as "0 17 * * 5" for Fridays at 17:00. */
    cron: z.string().trim().min(9).max(120),
    /** IANA time zone the cron reads in; the person's own. */
    timezone: z.string().trim().min(1).max(64).default("Europe/London"),
    /** How the schedule reads to a person, such as "Fridays at 5pm". */
    scheduleLabel: z.string().trim().min(1).max(80),
    /** Your confirmation in your own voice; a standard one is sent when left out. */
    message: z.string().trim().min(1).max(2000).optional(),
  })
  .strict();
export type CreateStandingOrder = z.infer<typeof createStandingOrderSchema>;

export interface StandingOrderSummary {
  routineId: string;
  title: string;
  kind: StandingOrderKind;
  scheduleLabel: string | null;
  userId: string | null;
  agentId: string | null;
  status: string;
  nextRunAt: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
}
