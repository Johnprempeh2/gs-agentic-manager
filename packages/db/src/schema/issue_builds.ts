import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

// Builds (John, 30 Nov): a project or client holds builds, and a build holds
// tasks. A build is a task marked as one: a prototype, a demo or a portal we
// build. Its tasks are its subtasks. A task that owns a prototype deliverable
// is a build without a row here. `state` "not_build" keeps such a task off
// the list after a person removes it.
export const issueBuilds = pgTable(
  "issue_builds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    state: text("state").notNull().default("build"),
    /** person, agent or backfill */
    source: text("source").notNull().default("person"),
    createdByUserId: text("created_by_user_id"),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("issue_builds_company_issue_uq").on(table.companyId, table.issueId),
    index("issue_builds_issue_idx").on(table.issueId),
  ],
);
