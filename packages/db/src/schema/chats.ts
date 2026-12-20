import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

// A chat is its own record (GRE-8959, step 1 of the chat redesign John approved
// on GRE-296). For now it sits on top of today's chat issue: messages, cards,
// files and runs stay on `issue_id`, and the chat holds who it belongs to and
// whether its owner archived it. Migration 0445 adds one row per chat issue;
// its triggers add the row for every new chat issue and keep `last_message_at`.
export const chats = pgTable(
  "chats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"personal" | "team" | "board_question">().notNull(),
    // Like `issues.conversation_user_id`: the local board has no user row.
    ownerUserId: text("owner_user_id"),
    agentId: uuid("agent_id").references(() => agents.id),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => ({
    issueUq: uniqueIndex("chats_issue_uq").on(table.issueId),
    companyOwnerIdx: index("chats_company_owner_idx").on(table.companyId, table.ownerUserId),
    kindCheck: check("chats_kind_check", sql`${table.kind} in ('personal', 'team', 'board_question')`),
  }),
);
