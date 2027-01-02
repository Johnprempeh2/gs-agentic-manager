import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { projects } from "./projects.js";

// Who may see a restricted project: named people ("user") or member teams
// ("team"). Company owners and admins always see every project, so they never
// need a row. A project whose access_mode is "everyone" ignores these rows.
export const projectAccessGrants = pgTable(
  "project_access_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    principalType: text("principal_type").notNull(),
    principalId: text("principal_id").notNull(),
    createdByUserId: text("created_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("project_access_grants_project_principal_uq").on(table.projectId, table.principalType, table.principalId),
    index("project_access_grants_company_principal_idx").on(table.companyId, table.principalType, table.principalId),
  ],
);
