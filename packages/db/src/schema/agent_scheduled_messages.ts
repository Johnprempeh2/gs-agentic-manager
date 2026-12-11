import { boolean, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Messages an agent has promised to send a person later (John, 11 Dec 2026):
 * "remind me at 5", "check in with me on Friday". Sent through the same path
 * as an agent message at send_at, so they reach Messages and a linked phone.
 */
export const agentScheduledMessages = pgTable(
  "agent_scheduled_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    chatId: uuid("chat_id"),
    body: text("body").notNull(),
    priority: text("priority").notNull().default("normal"),
    subjectKey: text("subject_key"),
    voice: boolean("voice").notNull().default(false),
    sendAt: timestamp("send_at", { withTimezone: true }).notNull(),
    /** pending, sent, cancelled or failed. */
    status: text("status").notNull().default("pending"),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    commentId: uuid("comment_id"),
    createdByRunId: uuid("created_by_run_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    dueIdx: index("agent_scheduled_messages_due_idx").on(table.status, table.sendAt),
    agentIdx: index("agent_scheduled_messages_agent_idx").on(table.companyId, table.agentId, table.status),
  }),
);
