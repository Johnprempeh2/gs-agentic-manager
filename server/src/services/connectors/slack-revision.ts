import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  chatEndpointResources,
  chatIdentityLinks,
  connectionGrants,
  toolCatalogEntries,
  toolPolicies,
  toolProfileBindings,
  toolProfileEntries,
  toolProfiles,
  type Db,
} from "@greatstone/db";

/** Only authorization fields participate: receiving messages must not reset sessions. */
export async function slackAuthorizationRevision(
  db: Db,
  companyId: string,
  endpointId: string,
  connectionId: string,
  agentId: string,
  userId: string,
) {
  // Scope profile, entry, policy and binding rows to the ones that can affect
  // this agent and connection, so unrelated bots do not rotate the revision.
  const bindingAppliesToAgent = sql`(${toolProfileBindings.targetType} <> 'agent' or ${toolProfileBindings.targetId} = ${agentId})`;
  const profileBoundToAgent = (profileId: typeof toolProfiles.id | typeof toolProfileEntries.profileId) => sql`exists (
    select 1 from ${toolProfileBindings}
    where ${toolProfileBindings.companyId} = ${companyId}
      and ${toolProfileBindings.profileId} = ${profileId}
      and ${bindingAppliesToAgent}
  )`;
  const selectorAppliesTo = (key: "connectionId" | "agentId", expected: string) => {
    const field = sql.raw(`'${key}'`);
    return sql`(
      coalesce(jsonb_typeof(${toolPolicies.selectors}->${field}), '') <> 'string'
      or ${toolPolicies.selectors}->>${field} = ''
      or ${toolPolicies.selectors}->>${field} = ${expected}
    )`;
  };
  const values = await Promise.all([
    db
      .select({
        id: chatEndpointResources.id,
        available: chatEndpointResources.availability,
        enabled: chatEndpointResources.enabled,
      })
      .from(chatEndpointResources)
      .where(
        and(
          eq(chatEndpointResources.companyId, companyId),
          eq(chatEndpointResources.endpointId, endpointId),
        ),
      )
      .orderBy(chatEndpointResources.id),
    db
      .select({
        id: chatIdentityLinks.id,
        status: chatIdentityLinks.status,
        user: chatIdentityLinks.paperclipUserId,
        updatedAt: chatIdentityLinks.updatedAt,
      })
      .from(chatIdentityLinks)
      .where(
        and(
          eq(chatIdentityLinks.companyId, companyId),
          eq(chatIdentityLinks.endpointId, endpointId),
          eq(chatIdentityLinks.paperclipUserId, userId),
        ),
      )
      .orderBy(chatIdentityLinks.id),
    db
      .select({
        id: connectionGrants.id,
        status: connectionGrants.status,
        updatedAt: connectionGrants.updatedAt,
      })
      .from(connectionGrants)
      .where(
        and(
          eq(connectionGrants.companyId, companyId),
          eq(connectionGrants.connectionId, connectionId),
          eq(connectionGrants.subjectUserId, userId),
        ),
      )
      .orderBy(connectionGrants.id),
    db
      .select({
        id: toolCatalogEntries.id,
        hash: toolCatalogEntries.versionHash,
        status: toolCatalogEntries.status,
        quarantine: toolCatalogEntries.quarantinedAt,
      })
      .from(toolCatalogEntries)
      .where(
        and(
          eq(toolCatalogEntries.companyId, companyId),
          eq(toolCatalogEntries.connectionId, connectionId),
        ),
      )
      .orderBy(toolCatalogEntries.id),
    db
      .select()
      .from(toolPolicies)
      .where(
        and(
          eq(toolPolicies.companyId, companyId),
          selectorAppliesTo("connectionId", connectionId),
          selectorAppliesTo("agentId", agentId),
        ),
      )
      .orderBy(toolPolicies.id),
    db
      .select()
      .from(toolProfiles)
      .where(
        and(
          eq(toolProfiles.companyId, companyId),
          profileBoundToAgent(toolProfiles.id),
        ),
      )
      .orderBy(toolProfiles.id),
    db
      .select()
      .from(toolProfileEntries)
      .where(
        and(
          eq(toolProfileEntries.companyId, companyId),
          sql`(${toolProfileEntries.selectorType} <> 'connection' or ${toolProfileEntries.connectionId} is null or ${toolProfileEntries.connectionId} = ${connectionId})`,
          profileBoundToAgent(toolProfileEntries.profileId),
        ),
      )
      .orderBy(toolProfileEntries.id),
    db
      .select()
      .from(toolProfileBindings)
      .where(
        and(
          eq(toolProfileBindings.companyId, companyId),
          bindingAppliesToAgent,
        ),
      )
      .orderBy(toolProfileBindings.id),
  ]);
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
