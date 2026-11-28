import { foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { connectionGrants } from "./tool_access.js";

// A named group of people in a company, such as Sales or Clients. Admins share
// a company AI account with a team instead of naming each person. A team never
// grants access by itself: sharing writes the team's people into the account's
// audience, so every existing audience check keeps working unchanged.
export const memberTeams = pgTable(
  "member_teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdByUserId: text("created_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("member_teams_company_idx").on(table.companyId),
    uniqueIndex("member_teams_company_name_uq").on(table.companyId, table.name),
    unique("member_teams_company_id_uq").on(table.companyId, table.id),
  ],
);

export const memberTeamMembers = pgTable(
  "member_team_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    teamId: uuid("team_id").notNull(),
    userId: text("user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.companyId, table.teamId],
      foreignColumns: [memberTeams.companyId, memberTeams.id],
      name: "member_team_members_company_team_fk",
    }).onDelete("cascade"),
    uniqueIndex("member_team_members_team_user_uq").on(table.teamId, table.userId),
    index("member_team_members_company_user_idx").on(table.companyId, table.userId),
  ],
);

/** The teams an organisation grant is shared with. Its people are written into the grant audience. */
export const connectionGrantTeams = pgTable(
  "connection_grant_teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id").notNull(),
    teamId: uuid("team_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.companyId, table.grantId],
      foreignColumns: [connectionGrants.companyId, connectionGrants.id],
      name: "connection_grant_teams_company_grant_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.companyId, table.teamId],
      foreignColumns: [memberTeams.companyId, memberTeams.id],
      name: "connection_grant_teams_company_team_fk",
    }).onDelete("cascade"),
    uniqueIndex("connection_grant_teams_grant_team_uq").on(table.grantId, table.teamId),
    index("connection_grant_teams_company_team_idx").on(table.companyId, table.teamId),
  ],
);
