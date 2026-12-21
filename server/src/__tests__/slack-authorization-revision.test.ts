import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  agents, chatEndpointResources, chatEndpoints, chatExternalPrincipals, chatIdentityLinks,
  companies, connectionGrants, createDb, toolApplications, toolCatalogEntries, toolConnections,
  toolPolicies, toolProfileBindings, toolProfileEntries, toolProfiles,
} from "@greatstone/db";
import { slackAuthorizationRevision } from "../services/connectors/slack-revision.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

const support = await getEmbeddedPostgresTestSupport();
const describeDatabase = support.supported ? describe : describe.skip;

describeDatabase("Slack authorization revision", () => {
  let db: ReturnType<typeof createDb>;
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  const companyIds: string[] = [];

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("gsam-slack-revision-");
    db = createDb(database.connectionString);
  }, 20_000);

  afterEach(async () => {
    for (const companyId of companyIds.splice(0)) {
      await db.delete(chatEndpoints).where(eq(chatEndpoints.companyId, companyId));
      await db.delete(agents).where(eq(agents.companyId, companyId));
      await db.delete(companies).where(eq(companies.id, companyId));
    }
  });
  afterAll(async () => { await database?.cleanup(); });

  async function fixture() {
    const [company] = await db.insert(companies).values({ name: `Revision ${randomUUID()}`, issuePrefix: `SR${randomUUID().slice(0, 6).toUpperCase()}` }).returning();
    companyIds.push(company.id);
    const [agent] = await db.insert(agents).values({ companyId: company.id, name: "Revision agent" }).returning();
    const [application] = await db.insert(toolApplications).values({ companyId: company.id, name: "Slack", type: "mcp_http" }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId: company.id, applicationId: application.id, name: "Slack", uid: randomUUID(), transport: "mcp_remote" }).returning();
    const [endpoint] = await db.insert(chatEndpoints).values({ companyId: company.id, connectionId: connection.id, assignedAgentId: agent.id, provider: "slack", publicId: randomUUID(), status: "active" }).returning();
    const [resource] = await db.insert(chatEndpointResources).values({ companyId: company.id, endpointId: endpoint.id, type: "channel", providerResourceId: randomUUID(), label: "Allowed channel", enabled: true }).returning();
    const [principal] = await db.insert(chatExternalPrincipals).values({ companyId: company.id, provider: "slack", providerAccountId: randomUUID(), externalId: randomUUID() }).returning();
    const userId = randomUUID();
    const [link] = await db.insert(chatIdentityLinks).values({ companyId: company.id, endpointId: endpoint.id, principalId: principal.id, paperclipUserId: userId, status: "linked" }).returning();
    const [grant] = await db.insert(connectionGrants).values({ companyId: company.id, connectionId: connection.id, subjectUserId: userId, kind: "user" }).returning();
    const [catalog] = await db.insert(toolCatalogEntries).values({ companyId: company.id, connectionId: connection.id, name: "Read", toolName: "read", versionHash: "version-one" }).returning();
    const [profile] = await db.insert(toolProfiles).values({ companyId: company.id, profileKey: randomUUID(), name: "Allowed tools" }).returning();
    const [entry] = await db.insert(toolProfileEntries).values({ companyId: company.id, profileId: profile.id, selectorType: "connection", connectionId: connection.id, effect: "include" }).returning();
    const [binding] = await db.insert(toolProfileBindings).values({ companyId: company.id, profileId: profile.id, targetType: "agent", targetId: agent.id }).returning();
    const [policy] = await db.insert(toolPolicies).values({ companyId: company.id, name: "Read policy", policyType: "allow", selectors: { connectionId: connection.id } }).returning();
    const revision = (reader = db) => slackAuthorizationRevision(reader, company.id, endpoint.id, connection.id, agent.id, userId);
    return { company, agent, connection, endpoint, resource, link, grant, catalog, profile, entry, binding, policy, userId, revision };
  }

  it.each(["resource", "identity", "grant", "catalog", "policy", "profile", "entry", "binding"] as const)("invalidates after a %s authorization change", async kind => {
    const f = await fixture();
    const before = await f.revision();
    const changes = {
      resource: () => db.update(chatEndpointResources).set({ enabled: false }).where(eq(chatEndpointResources.id, f.resource.id)),
      identity: () => db.update(chatIdentityLinks).set({ status: "revoked" }).where(eq(chatIdentityLinks.id, f.link.id)),
      grant: () => db.update(connectionGrants).set({ status: "revoked" }).where(eq(connectionGrants.id, f.grant.id)),
      catalog: () => db.update(toolCatalogEntries).set({ quarantinedAt: new Date() }).where(eq(toolCatalogEntries.id, f.catalog.id)),
      policy: () => db.update(toolPolicies).set({ enabled: false }).where(eq(toolPolicies.id, f.policy.id)),
      profile: () => db.update(toolProfiles).set({ defaultAction: "allow" }).where(eq(toolProfiles.id, f.profile.id)),
      entry: () => db.update(toolProfileEntries).set({ effect: "exclude" }).where(eq(toolProfileEntries.id, f.entry.id)),
      binding: () => db.update(toolProfileBindings).set({ priority: 1 }).where(eq(toolProfileBindings.id, f.binding.id)),
    };
    await changes[kind]();
    expect(await f.revision()).not.toBe(before);
  });

  it("ignores another company, other users, and unrelated bots' profiles, entries, and policies", async () => {
    const own = await fixture();
    const before = await own.revision();
    const foreign = await fixture();
    await db.update(toolProfiles).set({ metadata: { changed: true } }).where(eq(toolProfiles.id, foreign.profile.id));
    const [otherPrincipal] = await db.insert(chatExternalPrincipals).values({ companyId: own.company.id, provider: "slack", providerAccountId: randomUUID(), externalId: randomUUID() }).returning();
    const otherUserId = randomUUID();
    await db.insert(chatIdentityLinks).values({ companyId: own.company.id, endpointId: own.endpoint.id, principalId: otherPrincipal.id, paperclipUserId: otherUserId, status: "linked" });
    await db.insert(connectionGrants).values({ companyId: own.company.id, connectionId: own.connection.id, subjectUserId: otherUserId, kind: "user" });
    await db.insert(toolProfileBindings).values({ companyId: own.company.id, profileId: own.profile.id, targetType: "agent", targetId: randomUUID() });

    const [otherAgent] = await db.insert(agents).values({ companyId: own.company.id, name: "Other bot agent" }).returning();
    const [otherApp] = await db.insert(toolApplications).values({ companyId: own.company.id, name: "GitHub", type: "mcp_http" }).returning();
    const [otherConnection] = await db.insert(toolConnections).values({ companyId: own.company.id, applicationId: otherApp.id, name: "GitHub", uid: randomUUID(), transport: "mcp_remote" }).returning();
    const [otherProfile] = await db.insert(toolProfiles).values({ companyId: own.company.id, profileKey: `github-bot:${randomUUID()}`, name: `GitHub bot ${randomUUID()}` }).returning();
    await db.insert(toolProfileBindings).values({ companyId: own.company.id, profileId: otherProfile.id, targetType: "agent", targetId: otherAgent.id });
    await db.insert(toolProfileEntries).values({ companyId: own.company.id, profileId: otherProfile.id, selectorType: "connection", connectionId: otherConnection.id, effect: "include" });
    await db.insert(toolProfileEntries).values({ companyId: own.company.id, profileId: own.profile.id, selectorType: "connection", connectionId: otherConnection.id, effect: "include" });
    await db.insert(toolPolicies).values({ companyId: own.company.id, name: `Other policy ${randomUUID()}`, policyType: "allow", selectors: { connectionId: otherConnection.id } });
    await db.insert(toolPolicies).values({ companyId: own.company.id, name: `Other agent policy ${randomUUID()}`, policyType: "allow", selectors: { agentId: otherAgent.id } });
    await db.update(toolProfiles).set({ metadata: { syncedAt: "2026-12-16T04:44:29.752Z" } }).where(eq(toolProfiles.id, otherProfile.id));

    expect(await own.revision()).toBe(before);
  });

  it("invalidates when a company-wide profile or company-wide policy changes", async () => {
    const own = await fixture();
    const [companyProfile] = await db.insert(toolProfiles).values({ companyId: own.company.id, profileKey: `company-default:${randomUUID()}`, name: `Company default ${randomUUID()}` }).returning();
    await db.insert(toolProfileBindings).values({ companyId: own.company.id, profileId: companyProfile.id, targetType: "company", targetId: own.company.id });
    const [companyEntry] = await db.insert(toolProfileEntries).values({ companyId: own.company.id, profileId: companyProfile.id, selectorType: "connection", connectionId: own.connection.id, effect: "include" }).returning();
    const [companyPolicy] = await db.insert(toolPolicies).values({ companyId: own.company.id, name: `Company wildcard ${randomUUID()}`, policyType: "allow", selectors: {} }).returning();

    const beforeProfile = await own.revision();
    await db.update(toolProfiles).set({ defaultAction: "allow" }).where(eq(toolProfiles.id, companyProfile.id));
    const afterProfile = await own.revision();
    expect(afterProfile).not.toBe(beforeProfile);

    await db.update(toolProfileEntries).set({ effect: "exclude" }).where(eq(toolProfileEntries.id, companyEntry.id));
    const afterEntry = await own.revision();
    expect(afterEntry).not.toBe(afterProfile);

    await db.update(toolPolicies).set({ enabled: false }).where(eq(toolPolicies.id, companyPolicy.id));
    expect(await own.revision()).not.toBe(afterEntry);
  });

  it("invalidates on empty-string or non-string policy selectors and non-connection entries carrying another connectionId", async () => {
    const own = await fixture();
    const [otherApp] = await db.insert(toolApplications).values({ companyId: own.company.id, name: "Other", type: "mcp_http" }).returning();
    const [otherConnection] = await db.insert(toolConnections).values({ companyId: own.company.id, applicationId: otherApp.id, name: "Other", uid: randomUUID(), transport: "mcp_remote" }).returning();

    const beforeEmptyPolicy = await own.revision();
    const [emptyConnectionPolicy] = await db.insert(toolPolicies).values({
      companyId: own.company.id,
      name: `Empty selector ${randomUUID()}`,
      policyType: "block",
      selectors: { connectionId: "", agentIds: [own.agent.id] },
    }).returning();
    const afterEmptyPolicy = await own.revision();
    expect(afterEmptyPolicy).not.toBe(beforeEmptyPolicy);

    await db.update(toolPolicies).set({ enabled: false }).where(eq(toolPolicies.id, emptyConnectionPolicy.id));
    const afterEmptyPolicyToggle = await own.revision();
    expect(afterEmptyPolicyToggle).not.toBe(afterEmptyPolicy);

    const [nonStringPolicy] = await db.insert(toolPolicies).values({
      companyId: own.company.id,
      name: `Array selector ${randomUUID()}`,
      policyType: "block",
      selectors: { connectionId: [otherConnection.id], agentId: "" },
    }).returning();
    const afterNonStringPolicy = await own.revision();
    expect(afterNonStringPolicy).not.toBe(afterEmptyPolicyToggle);

    await db.delete(toolPolicies).where(eq(toolPolicies.id, nonStringPolicy.id));
    const afterNonStringDelete = await own.revision();
    expect(afterNonStringDelete).not.toBe(afterNonStringPolicy);

    const [toolNameEntry] = await db.insert(toolProfileEntries).values({
      companyId: own.company.id,
      profileId: own.profile.id,
      selectorType: "tool_name",
      toolName: "slack.post_message",
      connectionId: otherConnection.id,
      effect: "include",
    }).returning();
    const afterToolNameInsert = await own.revision();
    expect(afterToolNameInsert).not.toBe(afterNonStringDelete);

    await db.update(toolProfileEntries).set({ effect: "exclude" }).where(eq(toolProfileEntries.id, toolNameEntry.id));
    expect(await own.revision()).not.toBe(afterToolNameInsert);
  });

  it("ignores message activity that cannot change authorization", async () => {
    const f = await fixture();
    const before = await f.revision();
    await db.update(chatEndpoints).set({ lastEventAt: new Date(), lastPublicationAt: new Date() }).where(eq(chatEndpoints.id, f.endpoint.id));
    await db.update(chatEndpointResources).set({ label: "Renamed channel", updatedAt: new Date() }).where(eq(chatEndpointResources.id, f.resource.id));
    expect(await f.revision()).toBe(before);
  });
});
