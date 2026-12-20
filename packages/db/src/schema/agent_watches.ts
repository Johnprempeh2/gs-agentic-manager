import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Watches (ideas lab, 11 Dec 2026): "keep an eye on it". An agent asks the
 * server to check something on a schedule (a public page, a task, a deal).
 * The check is plain code with no AI cost; the agent is only woken, or the
 * person only messaged, when what it watches has changed. An "attention" watch
 * (GRE-9094) is not polled: company events queue on it and it wakes the agent.
 */
export const agentWatches = pgTable(
  "agent_watches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    /** The person it is for: who to tell, and whose chat a "message" watch posts in. */
    userId: text("user_id"),
    label: text("label").notNull(),
    kind: text("kind").$type<"page" | "task" | "deal" | "attention">().notNull(),
    target: jsonb("target").$type<Record<string, unknown>>().notNull().default({}),
    /** wake: the agent is woken with what changed. message: the person gets a short note, no AI. */
    onChange: text("on_change").$type<"wake" | "message">().notNull().default("wake"),
    /** What the agent asked to be done when it fires, passed back on the wake. */
    instructions: text("instructions"),
    everyMinutes: integer("every_minutes").notNull().default(30),
    once: boolean("once").notNull().default(false),
    status: text("status").$type<"active" | "done" | "cancelled" | "failing">().notNull().default("active"),
    fingerprint: text("fingerprint"),
    lastSnapshot: jsonb("last_snapshot").$type<Record<string, unknown>>(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull().defaultNow(),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true }),
    fireCount: integer("fire_count").notNull().default(0),
    failureCount: integer("failure_count").notNull().default(0),
    lastError: text("last_error"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    dueIdx: index("agent_watches_due_idx").on(table.status, table.nextCheckAt),
    companyAgentIdx: index("agent_watches_company_agent_idx").on(table.companyId, table.agentId),
    kindCheck: check("agent_watches_kind_check", sql`${table.kind} in ('page', 'task', 'deal', 'attention')`),
    onChangeCheck: check("agent_watches_on_change_check", sql`${table.onChange} in ('wake', 'message')`),
    statusCheck: check("agent_watches_status_check", sql`${table.status} in ('active', 'done', 'cancelled', 'failing')`),
  }),
);
