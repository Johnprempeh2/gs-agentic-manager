import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  type Db,
  agents,
  authUsers,
  companyMemberships,
  decisionTargetIssues,
  executionWorkspaces,
  heartbeatRuns,
  issueParticipants,
  issues,
  memberTeamMembers,
  memberTeams,
  projectAccessGrants,
  projects,
} from "@greatstone/db";
import { TEAM_CHAT_ORIGIN_KIND } from "@greatstone/shared";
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
 * Who a request sees restricted projects as. Every person in `userIds` must be
 * on the project's list, and `agentId`, when set, must be working on it (on
 * its list, its lead, or assigned a task in it). Null means no wall
 * (leadership, the local board). A plain string is one person.
 */
export type ProjectViewer = { userIds: string[]; agentId: string | null };
export type ProjectViewerInput = ProjectViewer | string | null | undefined;

function normalizeViewer(viewer: ProjectViewerInput): ProjectViewer | null {
  if (viewer === null || viewer === undefined) return null;
  if (typeof viewer === "string") return { userIds: [viewer], agentId: null };
  const userIds = [...new Set(viewer.userIds)];
  if (userIds.length === 0 && !viewer.agentId) return null;
  return { userIds, agentId: viewer.agentId };
}

/** SQL true when the viewer may see the (restricted) project `projectId`. */
function viewerAllowedSql(projectId: SQL, viewer: ProjectViewer): SQL {
  const parts = viewer.userIds.map((userId) => personOnAccessListSql(projectId, userId));
  if (viewer.agentId) parts.push(agentOnProjectSql(projectId, viewer.agentId));
  return sql`(${sql.join(parts, sql` AND `)})`;
}

/**
 * SQL that keeps a row whose project the viewer may see. `projectIdColumn` is
 * the row's project id (null means no project, always visible). With no
 * viewer it returns undefined so callers add no condition at all.
 */
export function projectVisibleTo(
  projectIdColumn: AnyPgColumn | SQL,
  viewerInput: ProjectViewerInput,
): SQL | undefined {
  const viewer = normalizeViewer(viewerInput);
  if (!viewer) return undefined;
  return sql`(${projectIdColumn} IS NULL OR NOT EXISTS (
    SELECT 1 FROM projects restricted_project
    WHERE restricted_project.id = ${projectIdColumn}
      AND restricted_project.access_mode = 'restricted'
      AND NOT ${viewerAllowedSql(sql`restricted_project.id`, viewer)}
  ))`;
}

function personOnAccessListSql(projectId: SQL, viewerUserId: string): SQL {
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

/** An agent works on a project when leadership listed it, it leads the project, or it has a task there. */
function agentOnProjectSql(projectId: SQL, agentId: string): SQL {
  return sql`(
    EXISTS (
      SELECT 1 FROM project_access_grants agent_grant
      WHERE agent_grant.project_id = ${projectId}
        AND agent_grant.principal_type = 'agent' AND agent_grant.principal_id = ${agentId}
    )
    OR EXISTS (
      SELECT 1 FROM projects lead_project
      WHERE lead_project.id = ${projectId} AND lead_project.lead_agent_id::text = ${agentId}
    )
    OR EXISTS (
      SELECT 1 FROM issues agent_task
      WHERE agent_task.project_id = ${projectId} AND agent_task.assignee_agent_id::text = ${agentId}
    )
  )`;
}

/** Whether the viewer may see the project. Unknown projects answer true: other checks own existence. */
export async function viewerCanSeeProject(
  db: Pick<Db, "select">,
  companyId: string,
  projectId: string,
  viewerInput: ProjectViewerInput,
): Promise<boolean> {
  const viewer = normalizeViewer(viewerInput);
  if (!viewer) return true;
  const rows = await db
    .select({
      accessMode: projects.accessMode,
      allowed: sql<boolean>`${viewerAllowedSql(sql`${projects.id}`, viewer)}`,
    })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)));
  const row = rows[0];
  if (!row) return true;
  if (row.accessMode !== "restricted") return true;
  return Boolean(row.allowed);
}

/** Whether this person (not leadership) may see the project. */
export function userCanSeeProject(db: Pick<Db, "select">, companyId: string, projectId: string, userId: string) {
  return viewerCanSeeProject(db, companyId, projectId, userId);
}

/** Whether the project is restricted (cheap check before resolving a viewer). */
export async function isRestrictedProject(db: Pick<Db, "select">, companyId: string, projectId: string) {
  const [row] = await db.select({ accessMode: projects.accessMode }).from(projects)
    .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)));
  return row?.accessMode === "restricted";
}

/**
 * Agents and restricted projects (2 Jan 2027). An agent run that is not in a
 * person's own chat or a group chat sees a restricted project only when it
 * works on it: leadership listed it, it leads the project, or it has a task
 * there. Set to false to let such runs keep company-wide reach.
 */
export const AGENTS_NEED_PROJECT_ACCESS = true;

/**
 * What an agent run sees restricted projects as, from where it is running:
 * - in a person's own chat with the agent: what that person sees;
 * - in a group chat: only what every person in the chat can see;
 * - anywhere else (routines, task work, the night shift): only projects the
 *   agent works on.
 * Null means no wall from the run itself (the responsible-person rule still
 * applies). An agent key used with no run, or naming a run that is not this
 * agent's, gets the agent rule too, so leaving the run out opens nothing.
 */
export async function agentRunProjectViewer(
  db: Pick<Db, "select">,
  input: { companyId: string; agentId: string; runId?: string | null },
): Promise<ProjectViewer | null> {
  const agentOnly: ProjectViewer | null = AGENTS_NEED_PROJECT_ACCESS ? { userIds: [], agentId: input.agentId } : null;
  if (!input.runId) return agentOnly;
  const [run] = await db
    .select({ issueId: sql<string | null>`${heartbeatRuns.contextSnapshot} ->> 'issueId'` })
    .from(heartbeatRuns)
    .where(and(
      eq(heartbeatRuns.companyId, input.companyId),
      eq(heartbeatRuns.id, input.runId),
      eq(heartbeatRuns.agentId, input.agentId),
    ));
  const issueId = run?.issueId && /^[0-9a-f-]{36}$/i.test(run.issueId) ? run.issueId : null;
  if (!issueId) return agentOnly;
  const [issue] = await db
    .select({
      originKind: issues.originKind,
      conversationAgentId: issues.conversationAgentId,
      conversationUserId: issues.conversationUserId,
    })
    .from(issues)
    .where(and(eq(issues.companyId, input.companyId), eq(issues.id, issueId)));
  if (!issue) return agentOnly;
  const rolesOf = async (userIds: string[]) => {
    if (userIds.length === 0) return new Map<string, string | null>();
    const rows = await db
      .select({ userId: companyMemberships.principalId, role: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(and(
        eq(companyMemberships.companyId, input.companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.status, "active"),
        inArray(companyMemberships.principalId, userIds),
      ));
    return new Map(rows.map((row) => [row.userId, row.role]));
  };
  if (issue.conversationAgentId && issue.conversationUserId) {
    const roles = await rolesOf([issue.conversationUserId]);
    return bypassesProjectRestrictions(roles.get(issue.conversationUserId)) ? null : { userIds: [issue.conversationUserId], agentId: null };
  }
  if (issue.originKind === TEAM_CHAT_ORIGIN_KIND) {
    const people = await db
      .select({ userId: issueParticipants.principalId })
      .from(issueParticipants)
      .where(and(
        eq(issueParticipants.companyId, input.companyId),
        eq(issueParticipants.issueId, issueId),
        eq(issueParticipants.principalType, "user"),
      ));
    const userIds = people.map((row) => row.userId);
    const roles = await rolesOf(userIds);
    // A person who left the company still counts: they may still read the chat.
    const walled = userIds.filter((userId) => !bypassesProjectRestrictions(roles.get(userId)));
    return walled.length ? { userIds: walled, agentId: null } : null;
  }
  return agentOnly;
}

/** Join two viewers: someone must pass both. */
export function combineProjectViewers(a: ProjectViewerInput, b: ProjectViewerInput): ProjectViewer | null {
  const left = normalizeViewer(a);
  const right = normalizeViewer(b);
  if (!left) return right;
  if (!right) return left;
  return { userIds: [...new Set([...left.userIds, ...right.userIds])], agentId: left.agentId ?? right.agentId };
}

/** Restricted projects in this company that this person is not on. Empty for most people. */
export async function hiddenProjectIdsFor(
  db: Pick<Db, "select">,
  companyId: string,
  viewerInput: ProjectViewerInput,
): Promise<Set<string>> {
  const viewer = normalizeViewer(viewerInput);
  if (!viewer) return new Set();
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(
      eq(projects.companyId, companyId),
      eq(projects.accessMode, "restricted"),
      sql`NOT ${viewerAllowedSql(sql`${projects.id}`, viewer)}`,
    ));
  return new Set(rows.map((row) => row.id));
}

/** Restricted projects hidden from a company member, checking their role (leadership sees all). */
export async function hiddenProjectIdsForMember(
  db: Pick<Db, "select">,
  companyId: string,
  userId: string | null | undefined,
): Promise<Set<string>> {
  if (!userId) return new Set();
  const [membership] = await db
    .select({ role: companyMemberships.membershipRole })
    .from(companyMemberships)
    .where(and(
      eq(companyMemberships.companyId, companyId),
      eq(companyMemberships.principalType, "user"),
      eq(companyMemberships.principalId, userId),
      eq(companyMemberships.status, "active"),
    ));
  if (bypassesProjectRestrictions(membership?.role)) return new Set();
  return hiddenProjectIdsFor(db, companyId, userId);
}

/**
 * Drop activity rows about a hidden project or a task in one. Rows about
 * anything else pass through unchanged.
 */
export async function filterActivityForProjectViewer<T extends { entityType: string; entityId: string }>(
  db: Pick<Db, "select">,
  companyId: string,
  viewer: ProjectViewerInput,
  rows: T[],
): Promise<T[]> {
  const hidden = await hiddenProjectIdsFor(db, companyId, viewer);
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
 * Goals this person should not see: goals linked to at least one project, all
 * of which are restricted projects they are not on. A goal with no project,
 * or with any project they can see, stays visible (goals are company strategy).
 */
export async function hiddenGoalIdsFor(
  db: Pick<Db, "execute">,
  companyId: string,
  viewerInput: ProjectViewerInput,
): Promise<Set<string>> {
  const visible = projectVisibleTo(sql`links.project_id`, viewerInput);
  if (!visible) return new Set();
  const rows = await db.execute<{ goal_id: string }>(sql`
    WITH links AS (
      SELECT pg.goal_id, pg.project_id FROM project_goals pg
      JOIN projects p ON p.id = pg.project_id WHERE p.company_id = ${companyId}
      UNION
      SELECT p.goal_id, p.id FROM projects p WHERE p.company_id = ${companyId} AND p.goal_id IS NOT NULL
    )
    SELECT links.goal_id AS goal_id FROM links
    GROUP BY links.goal_id
    HAVING bool_and(NOT ${visible})
  `);
  return new Set([...rows].map((row) => row.goal_id));
}

/**
 * Drop decisions that act on a task in a restricted project this person is
 * not on. A decision with no task target passes through.
 */
export async function filterDecisionsForProjectViewer<T extends { id: string }>(
  db: Pick<Db, "select">,
  companyId: string,
  viewer: ProjectViewerInput,
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const hidden = await hiddenProjectIdsFor(db, companyId, viewer);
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
    const agentIds = grants.filter((grant) => grant.principalType === "agent").map((grant) => grant.principalId);
    const [users, teams, teamMembers, agentRows] = await Promise.all([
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
      agentIds.length
        ? db.select({ id: agents.id, name: agents.name }).from(agents)
          .where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)))
        : Promise.resolve([]),
    ]);
    const agentById = new Map(agentRows.map((agent) => [agent.id, agent]));
    const userById = new Map(users.map((user) => [user.id, user]));
    const teamById = new Map(teams.map((team) => [team.id, team]));
    const entries: ProjectAccessEntry[] = grants.map((grant) => {
      if (grant.principalType === "agent") {
        return { principalType: "agent", principalId: grant.principalId, name: agentById.get(grant.principalId)?.name ?? null, memberCount: null };
      }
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
    const order = { team: 0, user: 1, agent: 2 } as const;
    entries.sort((a, b) =>
      a.principalType === b.principalType
        ? (a.name ?? "").localeCompare(b.name ?? "")
        : order[a.principalType] - order[b.principalType],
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
  ): Promise<{ previousMode: ProjectAccessMode; mode: ProjectAccessMode; userIds: string[]; teamIds: string[]; agentIds: string[] }> {
    const userIds = [...new Set(input.userIds)];
    const teamIds = [...new Set(input.teamIds)];
    const agentIds = [...new Set(input.agentIds ?? [])];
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
      if (agentIds.length) {
        const found = await tx.select({ id: agents.id }).from(agents)
          .where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)));
        const known = new Set(found.map((row) => row.id));
        const unknown = agentIds.filter((id) => !known.has(id));
        if (unknown.length) {
          throw unprocessable("Every agent must belong to this company", { code: "project_access_agent_not_in_company", unknownAgentIds: unknown });
        }
      }
      await tx.delete(projectAccessGrants)
        .where(and(eq(projectAccessGrants.companyId, companyId), eq(projectAccessGrants.projectId, projectId)));
      const rows = [
        ...userIds.map((principalId) => ({ principalType: "user", principalId })),
        ...teamIds.map((principalId) => ({ principalType: "team", principalId })),
        ...agentIds.map((principalId) => ({ principalType: "agent", principalId })),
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
        agentIds,
      };
    });
  }

  return { get, set };
}
