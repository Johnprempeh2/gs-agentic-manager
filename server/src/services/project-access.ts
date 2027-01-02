import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  type Db,
  authUsers,
  companyMemberships,
  decisionTargetIssues,
  executionWorkspaces,
  issues,
  memberTeamMembers,
  memberTeams,
  projectAccessGrants,
  projects,
} from "@greatstone/db";
import type { ProjectAccess, ProjectAccessEntry, ProjectAccessMode, UpdateProjectAccess } from "@greatstone/shared";
import { notFound, unprocessable } from "../errors.js";
import { isCompanyOwnerOrAdminRole } from "./company-member-roles.js";
import { assertCompanyTeams } from "./member-teams.js";

/**
 * Restricted projects (John, 2 Jan 2027: leadership controls who sees what).
 *
 * A project is seen by everyone in the company unless its access mode is
 * "restricted". Then only the people and member teams on its access list see
 * it, its tasks, their comments and documents, in lists, search and by link.
 * Company owners and admins (leadership) always see every project, and so do
 * the local board and instance admins. An agent run acting for a person sees
 * only what that person sees; an agent acting for nobody keeps its own rules.
 *
 * The one place that decides who bypasses the list is
 * `bypassesProjectRestrictions`; change it there and every check follows.
 */
export function bypassesProjectRestrictions(membershipRole: string | null | undefined): boolean {
  return isCompanyOwnerOrAdminRole(membershipRole);
}

/**
 * SQL that keeps a row whose project the viewer may see. `projectIdColumn` is
 * the row's project id (null means no project, always visible). With no
 * viewer (leadership, the local board, agents acting for nobody) it returns
 * undefined so callers add no condition at all.
 */
export function projectVisibleTo(
  projectIdColumn: AnyPgColumn | SQL,
  viewerUserId: string | null | undefined,
): SQL | undefined {
  if (viewerUserId === null || viewerUserId === undefined) return undefined;
  return sql`(${projectIdColumn} IS NULL OR NOT EXISTS (
    SELECT 1 FROM projects restricted_project
    WHERE restricted_project.id = ${projectIdColumn}
      AND restricted_project.access_mode = 'restricted'
      AND NOT ${viewerOnAccessListSql(sql`restricted_project.id`, viewerUserId)}
  ))`;
}

function viewerOnAccessListSql(projectId: SQL, viewerUserId: string): SQL {
  return sql`EXISTS (
    SELECT 1 FROM project_access_grants viewer_grant
    WHERE viewer_grant.project_id = ${projectId}
      AND (
        (viewer_grant.principal_type = 'user' AND viewer_grant.principal_id = ${viewerUserId})
        OR (viewer_grant.principal_type = 'team' AND EXISTS (
          SELECT 1 FROM member_team_members viewer_team
          WHERE viewer_team.company_id = viewer_grant.company_id
            AND viewer_team.team_id::text = viewer_grant.principal_id
            AND viewer_team.user_id = ${viewerUserId}
        ))
      )
  )`;
}

/** Whether this person (not leadership) may see the project. Unknown projects answer true: other checks own existence. */
export async function userCanSeeProject(
  db: Pick<Db, "select">,
  companyId: string,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const rows = await db
    .select({
      accessMode: projects.accessMode,
      onList: sql<boolean>`${viewerOnAccessListSql(sql`${projects.id}`, userId)}`,
    })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)));
  const row = rows[0];
  if (!row) return true;
  if (row.accessMode !== "restricted") return true;
  return Boolean(row.onList);
}

/** Restricted projects in this company that this person is not on. Empty for most people. */
export async function hiddenProjectIdsFor(
  db: Pick<Db, "select">,
  companyId: string,
  viewerUserId: string | null,
): Promise<Set<string>> {
  if (viewerUserId === null) return new Set();
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(
      eq(projects.companyId, companyId),
      eq(projects.accessMode, "restricted"),
      sql`NOT ${viewerOnAccessListSql(sql`${projects.id}`, viewerUserId)}`,
    ));
  return new Set(rows.map((row) => row.id));
}

/**
 * Drop activity rows about a hidden project or a task in one. Rows about
 * anything else pass through unchanged.
 */
export async function filterActivityForProjectViewer<T extends { entityType: string; entityId: string }>(
  db: Pick<Db, "select">,
  companyId: string,
  viewerUserId: string | null,
  rows: T[],
): Promise<T[]> {
  const hidden = await hiddenProjectIdsFor(db, companyId, viewerUserId);
  if (hidden.size === 0) return rows;
  const issueIds = [...new Set(rows.filter((row) => row.entityType === "issue").map((row) => row.entityId))];
  const issueProject = new Map<string, string | null>();
  if (issueIds.length) {
    const found = await db.select({ id: issues.id, projectId: issues.projectId }).from(issues)
      .where(and(eq(issues.companyId, companyId), inArray(issues.id, issueIds)));
    for (const row of found) issueProject.set(row.id, row.projectId);
  }
  // Work folders carry the task title in their branch name, so they follow their project.
  const workspaceIds = [...new Set(rows.filter((row) => row.entityType === "execution_workspace").map((row) => row.entityId))];
  const workspaceProject = new Map<string, string | null>();
  if (workspaceIds.length) {
    const found = await db.select({ id: executionWorkspaces.id, projectId: executionWorkspaces.projectId }).from(executionWorkspaces)
      .where(and(eq(executionWorkspaces.companyId, companyId), inArray(executionWorkspaces.id, workspaceIds)));
    for (const row of found) workspaceProject.set(row.id, row.projectId);
  }
  return rows.filter((row) => {
    if (row.entityType === "project") return !hidden.has(row.entityId);
    if (row.entityType === "issue") {
      const projectId = issueProject.get(row.entityId);
      return !projectId || !hidden.has(projectId);
    }
    if (row.entityType === "execution_workspace") {
      const projectId = workspaceProject.get(row.entityId);
      return !projectId || !hidden.has(projectId);
    }
    return true;
  });
}

/**
 * Drop decisions that act on a task in a restricted project this person is
 * not on. A decision with no task target passes through.
 */
export async function filterDecisionsForProjectViewer<T extends { id: string }>(
  db: Pick<Db, "select">,
  companyId: string,
  viewerUserId: string | null,
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const hidden = await hiddenProjectIdsFor(db, companyId, viewerUserId);
  if (hidden.size === 0) return rows;
  const targets = await db
    .select({ decisionId: decisionTargetIssues.decisionId, projectId: issues.projectId })
    .from(decisionTargetIssues)
    .innerJoin(issues, and(eq(issues.companyId, companyId), eq(issues.id, decisionTargetIssues.issueId)))
    .where(and(eq(decisionTargetIssues.companyId, companyId), inArray(decisionTargetIssues.decisionId, rows.map((row) => row.id))));
  const blocked = new Set(targets.filter((target) => target.projectId && hidden.has(target.projectId)).map((target) => target.decisionId));
  return blocked.size === 0 ? rows : rows.filter((row) => !blocked.has(row.id));
}

export function projectAccessService(db: Db) {
  async function get(companyId: string, projectId: string, canManage: boolean): Promise<ProjectAccess> {
    const [project] = await db
      .select({ id: projects.id, accessMode: projects.accessMode })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)));
    if (!project) throw notFound("Project not found");
    const grants = await db
      .select()
      .from(projectAccessGrants)
      .where(and(eq(projectAccessGrants.companyId, companyId), eq(projectAccessGrants.projectId, projectId)));
    const userIds = grants.filter((grant) => grant.principalType === "user").map((grant) => grant.principalId);
    const teamIds = grants.filter((grant) => grant.principalType === "team").map((grant) => grant.principalId);
    const [users, teams, teamMembers] = await Promise.all([
      userIds.length
        ? db.select({ id: authUsers.id, name: authUsers.name, email: authUsers.email }).from(authUsers).where(inArray(authUsers.id, userIds))
        : Promise.resolve([]),
      teamIds.length
        ? db.select({ id: memberTeams.id, name: memberTeams.name }).from(memberTeams)
          .where(and(eq(memberTeams.companyId, companyId), inArray(memberTeams.id, teamIds)))
        : Promise.resolve([]),
      teamIds.length
        ? db.select({ teamId: memberTeamMembers.teamId }).from(memberTeamMembers)
          .where(and(eq(memberTeamMembers.companyId, companyId), inArray(memberTeamMembers.teamId, teamIds)))
        : Promise.resolve([]),
    ]);
    const userById = new Map(users.map((user) => [user.id, user]));
    const teamById = new Map(teams.map((team) => [team.id, team]));
    const entries: ProjectAccessEntry[] = grants.map((grant) => {
      if (grant.principalType === "team") {
        return {
          principalType: "team",
          principalId: grant.principalId,
          name: teamById.get(grant.principalId)?.name ?? null,
          memberCount: teamMembers.filter((member) => member.teamId === grant.principalId).length,
        };
      }
      const user = userById.get(grant.principalId);
      return {
        principalType: "user",
        principalId: grant.principalId,
        name: user?.name || user?.email || null,
        memberCount: null,
      };
    });
    entries.sort((a, b) =>
      a.principalType === b.principalType
        ? (a.name ?? "").localeCompare(b.name ?? "")
        : a.principalType === "team" ? -1 : 1,
    );
    return {
      projectId,
      mode: project.accessMode === "restricted" ? "restricted" : "everyone",
      entries,
      canManage,
    };
  }

  /** Replace a project's access mode and list. Callers check the actor is leadership first. */
  async function set(
    companyId: string,
    projectId: string,
    input: UpdateProjectAccess,
    actorUserId: string | null,
  ): Promise<{ previousMode: ProjectAccessMode; mode: ProjectAccessMode; userIds: string[]; teamIds: string[] }> {
    const userIds = [...new Set(input.userIds)];
    const teamIds = [...new Set(input.teamIds)];
    return db.transaction(async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, accessMode: projects.accessMode })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
        .for("update");
      if (!project) throw notFound("Project not found");
      await assertCompanyTeams(tx, companyId, teamIds);
      if (userIds.length) {
        const rows = await tx
          .select({ principalId: companyMemberships.principalId })
          .from(companyMemberships)
          .where(and(
            eq(companyMemberships.companyId, companyId),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.status, "active"),
            inArray(companyMemberships.principalId, userIds),
          ));
        const active = new Set(rows.map((row) => row.principalId));
        const unknown = userIds.filter((id) => !active.has(id));
        if (unknown.length) {
          throw unprocessable("Every person must be an active member of this company", {
            code: "project_access_user_not_in_company",
            unknownUserIds: unknown,
          });
        }
      }
      await tx.delete(projectAccessGrants)
        .where(and(eq(projectAccessGrants.companyId, companyId), eq(projectAccessGrants.projectId, projectId)));
      const rows = [
        ...userIds.map((principalId) => ({ principalType: "user", principalId })),
        ...teamIds.map((principalId) => ({ principalType: "team", principalId })),
      ];
      if (rows.length) {
        await tx.insert(projectAccessGrants).values(rows.map((row) => ({
          companyId,
          projectId,
          principalType: row.principalType,
          principalId: row.principalId,
          createdByUserId: actorUserId,
        })));
      }
      await tx.update(projects)
        .set({ accessMode: input.mode, updatedAt: new Date() })
        .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)));
      return {
        previousMode: project.accessMode === "restricted" ? "restricted" : "everyone",
        mode: input.mode,
        userIds,
        teamIds,
      };
    });
  }

  return { get, set };
}
