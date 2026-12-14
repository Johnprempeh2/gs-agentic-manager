// Alert rules (GRE-8627): "alert me when this person does something big".
// A board user picks a person to watch, the kinds of action that matter and
// who to tell. The server checks each new activity-log row against the rules
// as it is written, so an alert costs no agent run and no AI. Bursts are
// grouped: one message per rule per few minutes, the rest held in
// `pending_events` until the window ends.
import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";

export interface AlertRulePendingEvent {
  action: string;
  group: string;
  line: string;
  link: string | null;
  at: string;
}

export const alertRules = pgTable(
  "alert_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** The person whose actions are watched (a board user id). */
    watchedUserId: text("watched_user_id").notNull(),
    /** Action groups that fire this rule, such as `money` or `website`. */
    actionGroups: jsonb("action_groups").$type<string[]>().notNull().default([]),
    /** The person who is told (a board user id). */
    notifyUserId: text("notify_user_id").notNull(),
    /** Minutes between messages; matches inside the window are grouped into the next one. */
    throttleMinutes: integer("throttle_minutes").notNull().default(5),
    pendingEvents: jsonb("pending_events").$type<AlertRulePendingEvent[]>().notNull().default([]),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
    notifyCount: integer("notify_count").notNull().default(0),
    lastError: text("last_error"),
    createdByUserId: text("created_by_user_id"),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyWatchedIdx: index("alert_rules_company_watched_idx").on(table.companyId, table.watchedUserId),
  }),
);
