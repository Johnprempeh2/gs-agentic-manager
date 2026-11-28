import { and, asc, eq, inArray } from "drizzle-orm";
import {
  type Db,
  companyMemberships,
  connectionGrantMembers,
  connectionGrantTeams,
  connectionGrants,
  memberTeamMembers,
  memberTeams,
} from "@greatstone/db";
import type { CreateMemberTeam, MemberTeam, UpdateMemberTeam } from "@greatstone/shared";
import { conflict, notFound, unprocessable } from "../errors.js";

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;

/**
 * Teams of people (not agents). A company AI account shared with a team gets
 * that team's active people written into its audience as rows with source
 * "team". Every existing audience check reads those rows unchanged, so a team
 * can never widen access: an empty audience still means "everyone", and these
 * functions refuse any change that would leave a team-shared account empty.
 */

/** Active company members among the people of these teams. */
export async function teamAudienceUserIds(tx: Tx, companyId: string, teamIds: string[]): Promise<string[]> {
  if (teamIds.length === 0) return [];
  const rows = await tx
    .select({ userId: memberTeamMembers.userId })
    .from(memberTeamMembers)
    .innerJoin(
      companyMemberships,
      and(
        eq(companyMemberships.companyId, memberTeamMembers.companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.principalId, memberTeamMembers.userId),
        eq(companyMemberships.status, "active"),
      ),
    )
    .where(and(eq(memberTeamMembers.companyId, companyId), inArray(memberTeamMembers.teamId, teamIds)));
  return [...new Set(rows.map((row) => row.userId))];
}

/** Teams must exist in this company; an unknown id is refused, never ignored. */
export async function assertCompanyTeams(tx: Tx, companyId: string, teamIds: string[]) {
  if (teamIds.length === 0) return;
  const found = await tx
    .select({ id: memberTeams.id })
    .from(memberTeams)
    .where(and(eq(memberTeams.companyId, companyId), inArray(memberTeams.id, teamIds)));
  const known = new Set(found.map((row) => row.id));
  const unknown = teamIds.filter((id) => !known.has(id));
  if (unknown.length) throw unprocessable("Every team must belong to this company", { code: "team_not_in_company", unknownTeamIds: unknown });
}

/**
 * Rewrite a grant's team-sourced audience rows from its current teams.
 * Directly named people are kept. Refuses a result that would be empty while
 * the grant is shared with teams, because zero rows means "everyone".
 */
export async function syncGrantTeamAudience(
  tx: Tx,
  companyId: string,
  grantId: string,
  options: { excludeTeamId?: string; accountLabel?: string } = {},
) {
  await tx.select({ id: connectionGrants.id }).from(connectionGrants)
    .where(and(eq(connectionGrants.companyId, companyId), eq(connectionGrants.id, grantId)))
    .for("update");
  const teamRows = await tx.select({ teamId: connectionGrantTeams.teamId }).from(connectionGrantTeams)
    .where(and(eq(connectionGrantTeams.companyId, companyId), eq(connectionGrantTeams.grantId, grantId)));
  const teamIds = teamRows.map((row) => row.teamId).filter((id) => id !== options.excludeTeamId);
  const direct = await tx.select({ subjectId: connectionGrantMembers.subjectId }).from(connectionGrantMembers)
    .where(and(
      eq(connectionGrantMembers.companyId, companyId),
      eq(connectionGrantMembers.grantId, grantId),
      eq(connectionGrantMembers.source, "direct"),
    ));
  const directIds = new Set(direct.map((row) => row.subjectId));
  const teamUsers = (await teamAudienceUserIds(tx, companyId, teamIds)).filter((id) => !directIds.has(id));
  if (teamRows.length > 0 && directIds.size === 0 && teamUsers.length === 0) {
    throw conflict(
      `This change would leave ${options.accountLabel ?? "a company AI account"} shared with nobody, which means everyone. Add someone to it first.`,
      { code: "team_audience_would_empty", grantId },
    );
  }
  await tx.delete(connectionGrantMembers).where(and(
    eq(connectionGrantMembers.companyId, companyId),
    eq(connectionGrantMembers.grantId, grantId),
    eq(connectionGrantMembers.source, "team"),
  ));
  if (teamUsers.length) {
    await tx.insert(connectionGrantMembers).values(teamUsers.map((subjectId) => ({
      companyId, grantId, subjectType: "user" as const, subjectId, source: "team" as const,
    })));
  }
  await tx.update(connectionGrants).set({ updatedAt: new Date() }).where(eq(connectionGrants.id, grantId));
}

export function memberTeamService(db: Db) {
  async function list(companyId: string): Promise<MemberTeam[]> {
    const [teams, members] = await Promise.all([
      db.select().from(memberTeams).where(eq(memberTeams.companyId, companyId)).orderBy(asc(memberTeams.name)),
      db.select().from(memberTeamMembers).where(eq(memberTeamMembers.companyId, companyId)),
    ]);
    return teams.map((team) => ({
      id: team.id,
      companyId: team.companyId,
      name: team.name,
      memberUserIds: members.filter((member) => member.teamId === team.id).map((member) => member.userId).sort(),
      createdAt: team.createdAt.toISOString(),
      updatedAt: team.updatedAt.toISOString(),
    }));
  }

  async function assertActiveMembers(tx: Tx, companyId: string, userIds: string[]) {
    if (userIds.length === 0) return;
    const rows = await tx.select({ principalId: companyMemberships.principalId }).from(companyMemberships)
      .where(and(
        eq(companyMemberships.companyId, companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.status, "active"),
        inArray(companyMemberships.principalId, userIds),
      ));
    const active = new Set(rows.map((row) => row.principalId));
    const unknown = userIds.filter((id) => !active.has(id));
    if (unknown.length) throw unprocessable("Every team member must be an active member of this company", { code: "team_member_not_in_company", unknownUserIds: unknown });
  }

  async function nameTaken(tx: Tx, companyId: string, name: string, exceptId?: string) {
    const rows = await tx.select({ id: memberTeams.id, name: memberTeams.name }).from(memberTeams).where(eq(memberTeams.companyId, companyId));
    return rows.some((row) => row.id !== exceptId && row.name.toLowerCase() === name.toLowerCase());
  }

  async function linkedGrantIds(tx: Tx, companyId: string, teamId: string) {
    const rows = await tx.select({ grantId: connectionGrantTeams.grantId }).from(connectionGrantTeams)
      .where(and(eq(connectionGrantTeams.companyId, companyId), eq(connectionGrantTeams.teamId, teamId)));
    return rows.map((row) => row.grantId);
  }

  async function get(companyId: string, teamId: string) {
    const team = (await list(companyId)).find((row) => row.id === teamId);
    if (!team) throw notFound("Team not found");
    return team;
  }

  async function create(companyId: string, input: CreateMemberTeam, actorUserId: string | null) {
    const memberUserIds = [...new Set(input.memberUserIds)];
    const id = await db.transaction(async (tx) => {
      if (await nameTaken(tx, companyId, input.name)) throw conflict("A team with this name already exists", { code: "team_name_taken" });
      await assertActiveMembers(tx, companyId, memberUserIds);
      const [team] = await tx.insert(memberTeams).values({ companyId, name: input.name, createdByUserId: actorUserId }).returning();
      if (memberUserIds.length)
        await tx.insert(memberTeamMembers).values(memberUserIds.map((userId) => ({ companyId, teamId: team!.id, userId })));
      return team!.id;
    });
    return get(companyId, id);
  }

  async function update(companyId: string, teamId: string, input: UpdateMemberTeam) {
    await db.transaction(async (tx) => {
      const [team] = await tx.select().from(memberTeams)
        .where(and(eq(memberTeams.companyId, companyId), eq(memberTeams.id, teamId))).for("update");
      if (!team) throw notFound("Team not found");
      if (input.name !== undefined) {
        if (await nameTaken(tx, companyId, input.name, teamId)) throw conflict("A team with this name already exists", { code: "team_name_taken" });
        await tx.update(memberTeams).set({ name: input.name, updatedAt: new Date() }).where(eq(memberTeams.id, teamId));
      }
      if (input.memberUserIds !== undefined) {
        const memberUserIds = [...new Set(input.memberUserIds)];
        await assertActiveMembers(tx, companyId, memberUserIds);
        await tx.delete(memberTeamMembers).where(and(eq(memberTeamMembers.companyId, companyId), eq(memberTeamMembers.teamId, teamId)));
        if (memberUserIds.length)
          await tx.insert(memberTeamMembers).values(memberUserIds.map((userId) => ({ companyId, teamId, userId })));
        await tx.update(memberTeams).set({ updatedAt: new Date() }).where(eq(memberTeams.id, teamId));
        for (const grantId of await linkedGrantIds(tx, companyId, teamId))
          await syncGrantTeamAudience(tx, companyId, grantId);
      }
    });
    return get(companyId, teamId);
  }

  async function remove(companyId: string, teamId: string) {
    await db.transaction(async (tx) => {
      const [team] = await tx.select().from(memberTeams)
        .where(and(eq(memberTeams.companyId, companyId), eq(memberTeams.id, teamId))).for("update");
      if (!team) throw notFound("Team not found");
      for (const grantId of await linkedGrantIds(tx, companyId, teamId))
        await syncGrantTeamAudience(tx, companyId, grantId, { excludeTeamId: teamId });
      // Cascades remove the team's people and its grant links.
      await tx.delete(memberTeams).where(eq(memberTeams.id, teamId));
    });
  }

  return { list, get, create, update, remove };
}
