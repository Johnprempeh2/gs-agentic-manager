import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Meeting autopilot (ideas lab, 11 Dec 2026). A person gives Everest the
 * private iCal link of their calendar (Google, Outlook or Apple; read only,
 * no keys). The server reads it every 15 minutes with plain code, and wakes
 * the agent to send a three-line brief before each meeting and to offer the
 * follow-up after it.
 */
export const personCalendars = pgTable(
  "person_calendars",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** Whose calendar it is, and who gets the briefs. */
    userId: text("user_id").notNull(),
    /** The agent that briefs them (Everest or an executive). */
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    label: text("label").notNull().default("Calendar"),
    /** The private iCal link. A secret: never returned whole by the API. */
    url: text("url").notNull(),
    leadMinutes: integer("lead_minutes").notNull().default(15),
    followUps: boolean("follow_ups").notNull().default(true),
    status: text("status").$type<"active" | "failing">().notNull().default("active"),
    /** Meetings in the next day or so, from the last read. */
    events: jsonb("events").$type<Array<Record<string, unknown>>>().notNull().default([]),
    /** Briefs and follow-ups already started, by event and start time. */
    handled: jsonb("handled").$type<string[]>().notNull().default([]),
    lastFetchedAt: timestamp("last_fetched_at", { withTimezone: true }),
    nextFetchAt: timestamp("next_fetch_at", { withTimezone: true }).notNull().defaultNow(),
    failureCount: integer("failure_count").notNull().default(0),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    fetchDueIdx: index("person_calendars_fetch_due_idx").on(table.nextFetchAt),
    companyAgentIdx: index("person_calendars_company_agent_idx").on(table.companyId, table.agentId),
    personUrlUq: uniqueIndex("person_calendars_company_user_url_uq").on(table.companyId, table.userId, table.url),
    statusCheck: check("person_calendars_status_check", sql`${table.status} in ('active', 'failing')`),
    leadCheck: check("person_calendars_lead_minutes_check", sql`${table.leadMinutes} between 0 and 120`),
  }),
);
