import { and, eq, inArray } from "drizzle-orm";
import {
  type Db,
  aiProviderDefaults,
  authUsers,
  companyMemberships,
  connectionGrantMembers,
  connectionGrantTeams,
  connectionGrants,
  memberTeamMembers,
  toolConnectionInstalls,
  toolConnections,
} from "@greatstone/db";
import {
  aiConnectionMetadataSchema,
  aiCredentialExpiryState,
  readAiCredentialRecord,
  type AiProvider,
  type CompanyAiAccessOverview,
  type MemberAiAccessEntry,
} from "@greatstone/shared";
import { canUseCredential, sharingRank } from "./ai-connections.js";
import { memberTeamService } from "./member-teams.js";

const ALWAYS_SHOWN: AiProvider[] = ["anthropic", "openai"];

/**
 * For each active member, the AI account their agent runs use per provider,
 * following the same order runs do: their own default, then a company account
 * shared with them by name, then through a team, then with everyone. Names
 * only; no credential material is read.
 */
export async function companyAiAccessOverview(db: Db, companyId: string): Promise<CompanyAiAccessOverview> {
  const [people, defaults, accounts, teams, teamPeople] = await Promise.all([
    db.select({ userId: companyMemberships.principalId, name: authUsers.name, email: authUsers.email })
      .from(companyMemberships)
      .leftJoin(authUsers, eq(authUsers.id, companyMemberships.principalId))
      .where(and(
        eq(companyMemberships.companyId, companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.status, "active"),
      )),
    db.select().from(aiProviderDefaults).where(eq(aiProviderDefaults.companyId, companyId)),
    db.select({ connection: toolConnections, grant: connectionGrants })
      .from(toolConnections)
      .innerJoin(connectionGrants, and(
        eq(connectionGrants.companyId, toolConnections.companyId),
        eq(connectionGrants.connectionId, toolConnections.id),
      ))
      .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.connectionPurpose, "ai"))),
    memberTeamService(db).list(companyId),
    db.select().from(memberTeamMembers).where(eq(memberTeamMembers.companyId, companyId)),
  ]);
  const usable = accounts.flatMap(({ connection, grant }) => {
    const metadata = aiConnectionMetadataSchema.safeParse(connection.config.ai);
    if (!metadata.success || grant.status !== "active" || !connection.enabled || connection.status !== "active" || connection.healthStatus !== "ok") return [];
    if (aiCredentialExpiryState(readAiCredentialRecord(connection.config)?.expiresAt) === "expired") return [];
    return [{ connection, grant, provider: metadata.data.provider }];
  });
  const shared = usable.filter(({ grant }) => grant.kind === "organization")
    .sort((a, b) =>
      Number(b.grant.isDefault) - Number(a.grant.isDefault) ||
      a.grant.createdAt.getTime() - b.grant.createdAt.getTime() ||
      a.grant.id.localeCompare(b.grant.id));
  const sharedGrantIds = shared.map(({ grant }) => grant.id);
  const sharedConnectionIds = shared.map(({ connection }) => connection.id);
  const [audience, grantTeams, installs] = sharedGrantIds.length === 0 ? [[], [], []] : await Promise.all([
    db.select().from(connectionGrantMembers).where(and(
      eq(connectionGrantMembers.companyId, companyId), inArray(connectionGrantMembers.grantId, sharedGrantIds))),
    db.select().from(connectionGrantTeams).where(and(
      eq(connectionGrantTeams.companyId, companyId), inArray(connectionGrantTeams.grantId, sharedGrantIds))),
    db.select().from(toolConnectionInstalls).where(and(
      eq(toolConnectionInstalls.companyId, companyId), inArray(toolConnectionInstalls.connectionId, sharedConnectionIds))),
  ]);
  const providers = [...new Set<AiProvider>([...ALWAYS_SHOWN, ...usable.map((row) => row.provider)])];
  const sources = ["named", "team", "everyone"] as const;

  const members = people.map((person) => {
    const myTeams = teams.filter((team) => teamPeople.some((row) => row.teamId === team.id && row.userId === person.userId));
    const access = providers.map((provider): MemberAiAccessEntry => {
      const own = defaults.find((row) => row.userId === person.userId && row.provider === provider);
      const ownAccount = own && usable.find(({ grant }) => grant.id === own.grantId && grant.kind === "user" && grant.subjectUserId === person.userId);
      if (ownAccount)
        return { provider, source: "personal", connectionId: ownAccount.connection.id, accountName: ownAccount.connection.name, teamName: null, selectedAgentsOnly: false };
      const options = shared.flatMap(({ connection, grant, provider: accountProvider }) => {
        if (accountProvider !== provider) return [];
        const grantAudience = audience.filter((row) => row.grantId === grant.id);
        if (!canUseCredential(grant, person.userId, grantAudience)) return [];
        const accountInstalls = installs.filter((row) => row.connectionId === connection.id);
        if (accountInstalls.length === 0) return [];
        return [{ connection, grant, rank: sharingRank(grantAudience, person.userId), selectedAgentsOnly: !accountInstalls.some((row) => row.targetType === "company") }];
      }).sort((a, b) => a.rank - b.rank);
      const chosen = options[0];
      if (!chosen) return { provider, source: "none", connectionId: null, accountName: null, teamName: null, selectedAgentsOnly: false };
      const teamName = chosen.rank === 1
        ? myTeams.find((team) => grantTeams.some((row) => row.grantId === chosen.grant.id && row.teamId === team.id))?.name ?? null
        : null;
      return { provider, source: sources[chosen.rank], connectionId: chosen.connection.id, accountName: chosen.connection.name, teamName, selectedAgentsOnly: chosen.selectedAgentsOnly };
    });
    return {
      userId: person.userId,
      name: person.name ?? null,
      email: person.email ?? null,
      teams: myTeams.map(({ id, name }) => ({ id, name })),
      access,
    };
  }).sort((a, b) => (a.name ?? a.email ?? a.userId).localeCompare(b.name ?? b.email ?? b.userId));
  return { members, teams };
}
