import { z } from "zod";

/** Kinds of "big action" an alert rule can watch for (GRE-8627). */
export const ALERT_ACTION_GROUPS = [
  "answers",
  "tasks",
  "money",
  "website",
  "agents_connections",
  "outside",
] as const;
export type AlertActionGroup = (typeof ALERT_ACTION_GROUPS)[number];

export const ALERT_ACTION_GROUP_LABELS: Record<AlertActionGroup, string> = {
  answers: "Answers a question card or approval",
  tasks: "Changes a task or project (status, assignee, delete)",
  money: "Touches money: orders, refunds, prices, licences",
  website: "Changes the website: publish, redirects, media",
  agents_connections: "Adds or removes agents or connections",
  outside: "Sends something outside the company (email)",
};

export const ALERT_RULE_THROTTLE_DEFAULT_MINUTES = 5;

const userId = z.string().trim().min(1).max(200);
const actionGroups = z.array(z.enum(ALERT_ACTION_GROUPS)).min(1, "Pick at least one kind of action");
const throttleMinutes = z.number().int().min(0).max(24 * 60);

export const createAlertRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    watchedUserId: userId,
    actionGroups,
    notifyUserId: userId,
    throttleMinutes: throttleMinutes.optional(),
  })
  .strict();
export type CreateAlertRule = z.infer<typeof createAlertRuleSchema>;

export const updateAlertRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    watchedUserId: userId.optional(),
    actionGroups: actionGroups.optional(),
    notifyUserId: userId.optional(),
    throttleMinutes: throttleMinutes.optional(),
    enabled: z.boolean().optional(),
  })
  .strict();
export type UpdateAlertRule = z.infer<typeof updateAlertRuleSchema>;

export interface AlertRuleSummary {
  id: string;
  name: string;
  watchedUserId: string;
  actionGroups: AlertActionGroup[];
  notifyUserId: string;
  throttleMinutes: number;
  enabled: boolean;
  /** Matches held for the next grouped message. */
  pendingCount: number;
  lastNotifiedAt: string | null;
  notifyCount: number;
  lastError: string | null;
  createdAt: string;
}
