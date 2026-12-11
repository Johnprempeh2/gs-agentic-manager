import { pgTable, uuid, text, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { issues } from "./issues.js";
import { issueComments } from "./issue_comments.js";

// A quick reaction (an emoji) by a member on one team chat message.
export const teamChatReactions = pgTable(
  "team_chat_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").notNull().references(() => issueComments.id, { onDelete: "cascade" }),
    reactorType: text("reactor_type").$type<"user" | "agent">().notNull(),
    reactorId: text("reactor_id").notNull(),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    oneEach: uniqueIndex("team_chat_reactions_comment_reactor_emoji_uq").on(table.commentId, table.reactorType, table.reactorId, table.emoji),
    issueIdx: index("team_chat_reactions_issue_idx").on(table.issueId),
  }),
);
