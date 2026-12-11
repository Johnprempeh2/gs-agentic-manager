import { z } from "zod";

/**
 * Watches (ideas lab, 11 Dec 2026): "keep an eye on it". An agent asks the
 * server to check something cheaply on a schedule and to wake it, or tell the
 * person, only when it changes.
 */
export const AGENT_WATCH_KINDS = ["page", "task", "deal"] as const;
export type AgentWatchKind = (typeof AGENT_WATCH_KINDS)[number];
export const AGENT_WATCH_MAX_ACTIVE_PER_AGENT = 50;

const pageTarget = z.object({
  url: z.string().trim().url().max(2000).refine((value) => /^https?:\/\//i.test(value), "url must be http or https"),
  /** Fire when this text appears on the page (case ignored), such as "Landed" or "Sold out". */
  contains: z.string().trim().min(1).max(200).optional(),
});
const taskTarget = z.object({ issueId: z.string().uuid() });
const dealTarget = z.object({ caseId: z.string().uuid() });

export const createAgentWatchSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    kind: z.enum(AGENT_WATCH_KINDS),
    target: z.record(z.string(), z.unknown()),
    /** wake (default): you are woken with what changed. message: the person gets a short note with no AI run. */
    onChange: z.enum(["wake", "message"]).default("wake"),
    /** The person it is for. Required for onChange "message". */
    userId: z.string().trim().min(1).max(128).optional(),
    /** What to do when it fires, handed back to you on the wake. */
    instructions: z.string().trim().max(2000).optional(),
    everyMinutes: z.number().int().min(5).max(24 * 60).default(30),
    /** Stop after the first change, as in "tell me when it merges". */
    once: z.boolean().default(false),
    /** When to stop watching. Defaults to 14 days. */
    expiresAt: z.string().datetime({ offset: true }).optional(),
  })
  .superRefine((value, ctx) => {
    const schema = value.kind === "page" ? pageTarget : value.kind === "task" ? taskTarget : dealTarget;
    const parsed = schema.safeParse(value.target);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: "custom", path: ["target", ...issue.path.map(String)], message: issue.message });
      }
    }
    if (value.kind === "page" && value.everyMinutes < 10) {
      ctx.addIssue({ code: "custom", path: ["everyMinutes"], message: "A page is checked at most every 10 minutes" });
    }
    if (value.onChange === "message" && !value.userId) {
      ctx.addIssue({ code: "custom", path: ["userId"], message: "userId is required when onChange is message" });
    }
  });
export type CreateAgentWatch = z.infer<typeof createAgentWatchSchema>;

export interface AgentWatch {
  id: string;
  label: string;
  kind: AgentWatchKind;
  target: Record<string, unknown>;
  onChange: "wake" | "message";
  userId: string | null;
  instructions: string | null;
  everyMinutes: number;
  once: boolean;
  status: "active" | "done" | "cancelled" | "failing";
  lastCheckedAt: string | null;
  nextCheckAt: string;
  lastFiredAt: string | null;
  fireCount: number;
  lastError: string | null;
  expiresAt: string | null;
  createdAt: string;
}
