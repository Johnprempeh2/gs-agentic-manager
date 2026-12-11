import { pgTable, uuid, text, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { issues } from "./issues.js";
import { issueComments } from "./issue_comments.js";

// One member's choice on one team chat poll (a comment whose metadata.poll is set).
export const teamChatPollVotes = pgTable(
  "team_chat_poll_votes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").notNull().references(() => issueComments.id, { onDelete: "cascade" }),
    voterType: text("voter_type").$type<"user" | "agent">().notNull(),
    voterId: text("voter_id").notNull(),
    optionIds: jsonb("option_ids").$type<string[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    commentVoterUq: uniqueIndex("team_chat_poll_votes_comment_voter_uq").on(table.commentId, table.voterType, table.voterId),
    issueIdx: index("team_chat_poll_votes_issue_idx").on(table.issueId),
  }),
);
