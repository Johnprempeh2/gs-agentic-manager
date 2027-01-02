import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  aiProviderDefaults,
  agentWakeupRequests,
  issueComments,
  companies,
  companyMemberships,
  companySecretBindings,
  companySecrets,
  connectionGrantDelegations,
  connectionGrants,
  createDb,
  goals,
  heartbeatRuns,
  issueThreadInteractions,
  issues,
  toolApplications,
  toolCatalogEntries,
  connectionIntentDeliveries,
  toolConnectionInstalls,
  toolConnections,
  toolProfileBindings,
  toolProfiles,
  userSecretDefinitions,
} from "@greatstone/db";
import type { RuntimeToolsTokenClaims } from "../runtime-tools-token.js";
import { wakeConnectionIntentAfterResolution } from "../routes/connection-intents.js";
import { connectionIntentDeliveryService } from "../services/connection-intent-delivery.js";
import { issueThreadInteractionService } from "../services/issue-thread-interactions.js";
import { PaperclipRunnerToolAuthority } from "../services/native-runtime/paperclip-runner-tool-authority.js";
import { materializeNativeInteractionResponses } from "../services/native-runtime/native-interaction-bridge.js";
import { connectionIntentService } from "../services/connection-intents.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describe("wakeConnectionIntentAfterResolution", () => {
  it("preserves resolved interaction evidence in the queued run snapshot", async () => {
    const wakeup = vi.fn().mockResolvedValue(null);
    await wakeConnectionIntentAfterResolution(
      { wakeup } as Parameters<typeof wakeConnectionIntentAfterResolution>[0],
      {
        loaded: {
          issue: { id: "issue-1", assigneeAgentId: "agent-1", status: "in_progress" },
          interaction: {
            id: "interaction-1",
            resolvedAt: "2026-08-28T13:30:00.000Z",
          },
        },
        status: "accepted",
        actorId: "user-1",
      },
    );

    expect(wakeup).toHaveBeenCalledWith("agent-1", expect.objectContaining({
      contextSnapshot: expect.objectContaining({
        interactionId: "interaction-1",
        interactionKind: "connection_intent",
        interactionStatus: "accepted",
        interactionResolvedAt: "2026-08-28T13:30:00.000Z",
        mutation: "interaction",
        wakeReason: "issue_commented",
      }),
    }));
  });
});

describeEmbeddedPostgres("connectionIntentService", () => {
  let db!: ReturnType<typeof createDb>;
  let connectionString!: string;
  let cleanup: (() => Promise<void>) | undefined;
  let claims!: RuntimeToolsTokenClaims;
  let runId!: string;

  beforeAll(async () => {
    const tempDb = await startEmbeddedPostgresTestDatabase("paperclip-connection-intents-");
    cleanup = tempDb.cleanup;
    connectionString = tempDb.connectionString;
    db = createDb(connectionString);
    const companyId = randomUUID();
    const agentId = randomUUID();
    const goalId = randomUUID();
    const issueId = randomUUID();
    runId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Connection tests",
      issuePrefix: "CONN",
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: "responsible-user",
      status: "active",
      membershipRole: "member",
    });
    await db.insert(goals).values({
      id: goalId,
      companyId,
      title: "Connect a service",
      level: "task",
      status: "active",
    });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Researcher",
      role: "researcher",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    await db.insert(issues).values({
      id: issueId,
      companyId,
      goalId,
      title: "Read Notion",
      status: "in_progress",
      priority: "medium",
      assigneeAgentId: agentId,
    });
    await db.insert(heartbeatRuns).values({
      id: runId,
      companyId,
      agentId,
      status: "running",
      responsibleUserId: "responsible-user",
      contextSnapshot: { issueId },
    });
    claims = {
      sub: agentId,
      company_id: companyId,
      run_id: runId,
      responsible_user_id: "responsible-user",
      scope: "connection_intents",
      iat: 1,
      exp: 2,
      instance_id: "test",
    };
  });

  afterAll(async () => {
    await cleanup?.();
  });

  async function waitForBlockedMembershipLock() {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const [waiting] = await db.execute<{ waiting: boolean }>(sql`
        SELECT EXISTS (
          SELECT 1
          FROM pg_stat_activity
          WHERE state = 'active'
            AND wait_event_type = 'Lock'
            AND query ILIKE '%company_memberships%'
            AND query ILIKE '%for update%'
        ) AS waiting
      `);
      if (waiting?.waiting) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return false;
  }

  it("searches first-party definitions without leaking run identity", async () => {
    const result = await connectionIntentService(db).search(claims, "notion");
    expect(result.results).toEqual([
      expect.objectContaining({ service: "notion", state: "available" }),
    ]);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("responsible-user");
    expect(serialized).not.toContain(claims.sub);
  });

  it("creates one addressed request, resolves after install, and then reports ready for the responsible user", async () => {
    const service = connectionIntentService(db);
    const first = await service.request(claims, "notion");
    const repeated = await service.request(claims, "notion");
    expect(repeated.interactionId).toBe(first.interactionId);
    const [row] = await db.select().from(issueThreadInteractions)
      .where(eq(issueThreadInteractions.id, first.interactionId!));
    expect(row).toMatchObject({
      kind: "connection_intent",
      addresseeUserId: "responsible-user",
      sourceRunId: runId,
      status: "pending",
    });

    const [application] = await db.insert(toolApplications).values({
      companyId: claims.company_id,
      applicationKey: `notion-${randomUUID()}`,
      name: "Notion",
      type: "mcp_http",
      status: "active",
      metadata: { sourceTemplateKey: "notion" },
    }).returning();
    const [connection] = await db.insert(toolConnections).values({
      companyId: claims.company_id,
      applicationId: application!.id,
      name: "Responsible user's Notion",
      uid: `notion/${randomUUID()}`,
      transport: "mcp_remote",
      authKind: "api_key",
      credentialPolicy: "per_user",
      status: "active",
      enabled: true,
      healthStatus: "ok",
      config: { sourceTemplateKey: "notion" },
      transportConfig: { sourceTemplateKey: "notion" },
    }).returning();
    const [grant] = await db.insert(connectionGrants).values({
      companyId: claims.company_id,
      connectionId: connection!.id,
      kind: "user",
      subjectUserId: claims.responsible_user_id,
      status: "active",
      isDefault: false,
    }).returning();
    const [otherAgent] = await db.insert(agents).values({
      companyId: claims.company_id,
      name: "Existing Notion user",
      role: "researcher",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    }).returning();
    await db.insert(toolConnectionInstalls).values({
      companyId: claims.company_id,
      connectionId: connection!.id,
      targetType: "agent",
      targetId: otherAgent!.id,
    });

    await expect(service.complete(first.interactionId!, connection!.id, "someone-else"))
      .rejects.toThrow("Only the addressed user");
    expect(await db.select().from(connectionGrantDelegations)).toHaveLength(0);
    expect(await db.select().from(issueThreadInteractions).where(
      eq(issueThreadInteractions.id, first.interactionId!),
    )).toEqual([expect.objectContaining({ status: "pending" })]);

    const [profile] = await db.insert(toolProfiles).values({ companyId: claims.company_id, name: "Notion reads", profileKey: "notion-reads", defaultAction: "allow", status: "active" }).returning();
    await db.insert(toolProfileBindings).values({ companyId: claims.company_id, profileId: profile!.id, targetType: "agent", targetId: claims.sub });
    await db.insert(toolCatalogEntries).values({ companyId: claims.company_id, connectionId: connection!.id, toolName: "notion-read", name: "notion-read", versionHash: "fixture-v1", status: "active", entryKind: "tool" });
    const resolved = await service.complete(
      first.interactionId!,
      connection!.id,
      claims.responsible_user_id,
    );
    expect(resolved).toMatchObject({
      status: "accepted",
      result: { outcome: "connected", connectionId: connection!.id },
    });
    expect(await db.select().from(connectionGrantDelegations).where(
      eq(connectionGrantDelegations.grantId, grant!.id),
    )).toEqual([
      expect.objectContaining({
        agentId: claims.sub,
        createdByUserId: claims.responsible_user_id,
      }),
    ]);
    const installs = await db.select().from(toolConnectionInstalls).where(
      eq(toolConnectionInstalls.connectionId, connection!.id),
    );
    expect(installs).toHaveLength(2);
    expect(installs).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetType: "agent", targetId: claims.sub }),
      expect.objectContaining({ targetType: "agent", targetId: otherAgent!.id }),
    ]));

    // A task-bound run already carries the responsible user's identity. The
    // standing delegation created by an agent-initiated setup is only needed
    // for future automated runs that have no responsible user.
    await db.delete(connectionGrantDelegations).where(eq(connectionGrantDelegations.grantId, grant!.id));

    const continuationRunId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: continuationRunId,
      companyId: claims.company_id,
      agentId: claims.sub,
      status: "running",
      responsibleUserId: claims.responsible_user_id,
      contextSnapshot: { issueId: row!.issueId },
    });
    const continuationClaims: RuntimeToolsTokenClaims = {
      ...claims,
      run_id: continuationRunId,
    };
    const readySearch = await service.search(continuationClaims, "notion");
    expect(readySearch.results).toEqual([
      expect.objectContaining({ service: "notion", state: "ready", connectionId: connection!.id }),
    ]);

    const [dedicatedConnection] = await db.insert(toolConnections).values({
      companyId: claims.company_id,
      applicationId: application!.id,
      name: "Researcher's dedicated Notion",
      uid: `notion/${randomUUID()}`,
      transport: "mcp_remote",
      authKind: "api_key",
      credentialPolicy: "per_agent",
      status: "active",
      enabled: true,
      healthStatus: "ok",
      config: { sourceTemplateKey: "notion" },
      transportConfig: { sourceTemplateKey: "notion" },
    }).returning();
    await db.insert(connectionGrants).values({
      companyId: claims.company_id,
      connectionId: dedicatedConnection!.id,
      kind: "agent",
      subjectAgentId: claims.sub,
      status: "active",
      isDefault: false,
    });
    await db.insert(toolConnectionInstalls).values({
      companyId: claims.company_id,
      connectionId: dedicatedConnection!.id,
      targetType: "agent",
      targetId: claims.sub,
    });

    await db.insert(toolCatalogEntries).values({ companyId: claims.company_id, connectionId: dedicatedConnection!.id, toolName: "notion-read", name: "notion-read", versionHash: "fixture-v1", status: "active", entryKind: "tool" });
    const dedicatedSearch = await service.search(continuationClaims, "notion");
    expect(dedicatedSearch.results).toEqual([
      expect.objectContaining({ service: "notion", state: "ready", connectionId: dedicatedConnection!.id }),
    ]);
    const readyRequest = await service.request(continuationClaims, "notion");
    expect(readyRequest).toMatchObject({
      state: "ready",
      interactionId: null,
      connectionId: dedicatedConnection!.id,
    });
    expect(await db.select().from(issueThreadInteractions)).toHaveLength(1);
    await expect(service.complete(first.interactionId!, connection!.id, claims.responsible_user_id)).resolves.toMatchObject({ status: "accepted" });
    expect(await db.select().from(connectionIntentDeliveries).where(eq(connectionIntentDeliveries.interactionId, first.interactionId!))).toHaveLength(1);
    await expect(service.request(claims, "unknown-service"))
      .rejects.toThrow("was not found");
    expect((await service.search(claims, "github")).results).toEqual([
      expect.objectContaining({ service: "github", state: "available" }),
    ]);
    await expect(service.request(claims, "github")).resolves.toMatchObject({
      state: "needs_user_action",
      connectionId: null,
    });
  });

  // Upstream #19352 and #19327 (GRE-5527): we keep our own design, so prove a
  // company connection still reaches only the requesting agent, and only with
  // authority and permitted tools.
  it("keeps a company connection's audience to the requesting agent and never widens it", async () => {
    // The fixture company is shared, so use a fresh agent, task and run.
    const [agent] = await db.insert(agents).values({
      companyId: claims.company_id, name: `Notion requester ${randomUUID()}`, role: "researcher", status: "active",
      adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    }).returning();
    const [issue] = await db.insert(issues).values({
      companyId: claims.company_id, title: "Read company Notion", status: "in_progress", priority: "medium", assigneeAgentId: agent!.id,
    }).returning();
    const requestRunId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: requestRunId, companyId: claims.company_id, agentId: agent!.id, status: "running",
      responsibleUserId: claims.responsible_user_id, contextSnapshot: { issueId: issue!.id },
    });
    const requester: RuntimeToolsTokenClaims = { ...claims, sub: agent!.id, run_id: requestRunId };
    const service = connectionIntentService(db);
    const first = await service.request(requester, "notion");
    expect(first.interactionId).toBeTruthy();
    const [application] = await db.insert(toolApplications).values({
      companyId: claims.company_id, applicationKey: `notion-${randomUUID()}`, name: `Notion ${randomUUID()}`,
      type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "notion" },
    }).returning();
    const [connection] = await db.insert(toolConnections).values({
      companyId: claims.company_id, applicationId: application!.id, name: "Company Notion",
      uid: `notion/${randomUUID()}`, transport: "mcp_remote", authKind: "api_key", credentialPolicy: "shared",
      status: "active", enabled: true, healthStatus: "ok",
      config: { sourceTemplateKey: "notion" }, transportConfig: { sourceTemplateKey: "notion" },
    }).returning();
    await db.insert(connectionGrants).values({
      companyId: claims.company_id, connectionId: connection!.id, kind: "organization", status: "active", isDefault: true,
    });
    await db.insert(toolCatalogEntries).values({ companyId: claims.company_id, connectionId: connection!.id, toolName: "notion-read", name: "notion-read", versionHash: "fixture-v1", status: "active", entryKind: "tool" });
    const installs = () => db.select().from(toolConnectionInstalls).where(eq(toolConnectionInstalls.connectionId, connection!.id));

    // Sharing a company identity needs connection-management authority.
    await expect(service.complete(first.interactionId!, connection!.id, claims.responsible_user_id))
      .rejects.toThrow("Sharing a company connection requires connection-management authority");
    expect(await installs()).toEqual([]);

    // Authority alone grants nothing when no tool is permitted for this agent.
    await expect(service.complete(first.interactionId!, connection!.id, claims.responsible_user_id, { canManageOrganizationGrant: true }))
      .rejects.toThrow("This connection has no permitted tools");
    expect(await installs()).toEqual([]);

    const [profile] = await db.insert(toolProfiles).values({ companyId: claims.company_id, name: `Notion reads ${randomUUID()}`, profileKey: `notion-reads-${randomUUID()}`, defaultAction: "allow", status: "active" }).returning();
    await db.insert(toolProfileBindings).values({ companyId: claims.company_id, profileId: profile!.id, targetType: "agent", targetId: agent!.id });
    await expect(service.complete(first.interactionId!, connection!.id, claims.responsible_user_id, { canManageOrganizationGrant: true }))
      .resolves.toMatchObject({ status: "accepted", result: { outcome: "connected", connectionId: connection!.id } });
    expect(await installs()).toEqual([expect.objectContaining({ targetType: "agent", targetId: agent!.id })]);
    expect(await db.select().from(connectionGrantDelegations).where(eq(connectionGrantDelegations.agentId, agent!.id))).toHaveLength(0);
  });

  // Upstream paperclip 933f30272 (#27130): a low-trust agent, or a run with a
  // low-trust policy, is never offered or given a company-wide connection.
  describe("low-trust requesters and company-wide connections", () => {
    const lowTrustPolicy = () => ({
      trustPreset: "low_trust_review",
      authorizationPolicy: {
        trustBoundary: { mode: "low_trust_review", projectIds: [], rootIssueId: randomUUID() },
      },
    });
    const lowTrustMessage = "You can't grant a low-trust agent access to a company-wide connection. Instead, create a dedicated Notion connection and assign it explicitly to this agent.";

    async function lowTrustFixture(input: { agentPermissions?: Record<string, unknown>; runPolicy?: Record<string, unknown> }) {
      const [agent] = await db.insert(agents).values({
        companyId: claims.company_id, name: `Low-trust requester ${randomUUID()}`, role: "researcher", status: "active",
        adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: input.agentPermissions ?? {},
      }).returning();
      const [issue] = await db.insert(issues).values({
        companyId: claims.company_id, title: "Read Notion under review", status: "in_progress", priority: "medium", assigneeAgentId: agent!.id,
      }).returning();
      const requestRunId = randomUUID();
      await db.insert(heartbeatRuns).values({
        id: requestRunId, companyId: claims.company_id, agentId: agent!.id, status: "running",
        responsibleUserId: claims.responsible_user_id,
        contextSnapshot: { issueId: issue!.id, ...(input.runPolicy ? { executionPolicy: input.runPolicy } : {}) },
      });
      const requester: RuntimeToolsTokenClaims = { ...claims, sub: agent!.id, run_id: requestRunId };
      const [application] = await db.insert(toolApplications).values({
        companyId: claims.company_id, applicationKey: `notion-${randomUUID()}`, name: `Notion ${randomUUID()}`,
        type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "notion" },
      }).returning();
      const insertConnection = async (name: string, grant: { kind: "organization" } | { kind: "agent"; subjectAgentId: string }) => {
        const [connection] = await db.insert(toolConnections).values({
          companyId: claims.company_id, applicationId: application!.id, name,
          uid: `notion/${randomUUID()}`, transport: "mcp_remote", authKind: "api_key", credentialPolicy: "shared",
          status: "active", enabled: true, healthStatus: "ok",
          config: { sourceTemplateKey: "notion" }, transportConfig: { sourceTemplateKey: "notion" },
        }).returning();
        await db.insert(connectionGrants).values({ companyId: claims.company_id, connectionId: connection!.id, status: "active", isDefault: false, ...grant });
        await db.insert(toolCatalogEntries).values({ companyId: claims.company_id, connectionId: connection!.id, toolName: "notion-read", name: "notion-read", versionHash: "fixture-v1", status: "active", entryKind: "tool" });
        return connection!;
      };
      const companyWide = await insertConnection("Company Notion", { kind: "organization" });
      await db.insert(toolConnectionInstalls).values({ companyId: claims.company_id, connectionId: companyWide.id, targetType: "company", targetId: claims.company_id });
      const [profile] = await db.insert(toolProfiles).values({ companyId: claims.company_id, name: `Notion reads ${randomUUID()}`, profileKey: `notion-reads-${randomUUID()}`, defaultAction: "allow", status: "active" }).returning();
      await db.insert(toolProfileBindings).values({ companyId: claims.company_id, profileId: profile!.id, targetType: "agent", targetId: agent!.id });
      // The fixture company is shared, so look only at this fixture's connections.
      const ownIds = (options: { existingConnections: Array<{ id: string; applicationId: string }> }) =>
        options.existingConnections.filter((connection) => connection.applicationId === application!.id).map((connection) => connection.id);
      return { agent: agent!, requester, companyWide, insertConnection, ownIds };
    }

    // Runs first: each fixture adds a company-wide Notion connection, and two
    // company-wide identities are ambiguous for a standard agent.
    it("still uses the company-wide connection for a standard agent and run", async () => {
      const f = await lowTrustFixture({});
      await expect(connectionIntentService(db).request(f.requester, "notion"))
        .resolves.toMatchObject({ state: "ready", connectionId: f.companyWide.id });
    });

    it("hides and refuses a company-wide connection for a low-trust agent, then accepts a dedicated one", async () => {
      const f = await lowTrustFixture({ agentPermissions: lowTrustPolicy() });
      const service = connectionIntentService(db);
      const installs = (connectionId: string) => db.select().from(toolConnectionInstalls).where(eq(toolConnectionInstalls.connectionId, connectionId));

      // The company-wide install is not ready for this agent, so it gets a card.
      const card = await service.request(f.requester, "notion");
      expect(card).toMatchObject({ state: "needs_user_action" });

      const options = await service.setupOptions(card.interactionId!, { canManageOrganizationGrant: true });
      expect(options.requestedAgentLowTrust).toBe(true);
      expect(f.ownIds(options)).toEqual([]);

      await expect(service.complete(card.interactionId!, f.companyWide.id, claims.responsible_user_id, { canManageOrganizationGrant: true }))
        .rejects.toMatchObject({ status: 409, message: lowTrustMessage });
      expect(await installs(f.companyWide.id)).toEqual([expect.objectContaining({ targetType: "company" })]);

      const dedicated = await f.insertConnection("Researcher's dedicated Notion", { kind: "agent", subjectAgentId: f.agent.id });
      const withDedicated = await service.setupOptions(card.interactionId!, { canManageOrganizationGrant: true });
      expect(f.ownIds(withDedicated)).toEqual([dedicated.id]);
      await expect(service.complete(card.interactionId!, dedicated.id, claims.responsible_user_id, { canManageOrganizationGrant: true }))
        .resolves.toMatchObject({ status: "accepted", result: { outcome: "connected", connectionId: dedicated.id } });
      expect(await installs(dedicated.id)).toEqual([expect.objectContaining({ targetType: "agent", targetId: f.agent.id })]);
    });

    it("applies the same rule to a standard agent whose run has a low-trust policy", async () => {
      const f = await lowTrustFixture({ runPolicy: lowTrustPolicy() });
      const service = connectionIntentService(db);

      const card = await service.request(f.requester, "notion");
      expect(card).toMatchObject({ state: "needs_user_action" });
      const options = await service.setupOptions(card.interactionId!, { canManageOrganizationGrant: true });
      expect(options.requestedAgentLowTrust).toBe(true);
      expect(f.ownIds(options)).toEqual([]);
      await expect(service.complete(card.interactionId!, f.companyWide.id, claims.responsible_user_id, { canManageOrganizationGrant: true }))
        .rejects.toMatchObject({ status: 409, message: lowTrustMessage });
    });
  });

  it("only advertises GitHub tool methods in search and setup options", async () => {
    const service = connectionIntentService(db);
    const search = await service.search(claims, "github");
    const github = search.results.find((result) => result.service === "github");
    expect(github).toEqual(
      expect.objectContaining({
        methods: [
          expect.objectContaining({
            key: "mcp-key",
            label: "Personal access token (advanced)",
            auth: "api_key",
          }),
        ],
      }),
    );
    expect(github?.methods.map((method) => method.key)).not.toContain(
      "chat-agent",
    );

    await expect(service.request(claims, "discord")).rejects.toThrow(
      "is not available",
    );

    const request = await service.request(claims, "github");
    const setup = await service.setupOptions(request.interactionId!);
    expect(setup.service.methods).toEqual([
      expect.objectContaining({
        key: "mcp-key",
        label: "Personal access token (advanced)",
        auth: "api_key",
      }),
    ]);
    expect(setup.service.methods.map((method) => method.key)).not.toContain(
      "chat-agent",
    );
  });

  it("serializes OAuth intent completion behind addressed-user membership revocation", async () => {
    const raceCompanyId = randomUUID();
    const raceAgentId = randomUUID();
    const raceGoalId = randomUUID();
    const raceIssueId = randomUUID();
    const raceRunId = randomUUID();
    const raceUserId = `race-user-${randomUUID()}`;
    await db.insert(companies).values({
      id: raceCompanyId,
      name: "Connection intent authority race",
      issuePrefix: `RACE${randomUUID().slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(companyMemberships).values({
      companyId: raceCompanyId,
      principalType: "user",
      principalId: raceUserId,
      status: "active",
      membershipRole: "member",
    });
    await db.insert(goals).values({
      id: raceGoalId,
      companyId: raceCompanyId,
      title: "Connect Notion during authority race",
      level: "task",
      status: "active",
    });
    await db.insert(agents).values({
      id: raceAgentId,
      companyId: raceCompanyId,
      name: "Race agent",
      role: "researcher",
      status: "active",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    await db.insert(issues).values({
      id: raceIssueId,
      companyId: raceCompanyId,
      goalId: raceGoalId,
      title: "Use Notion",
      status: "in_progress",
      priority: "medium",
      assigneeAgentId: raceAgentId,
    });
    await db.insert(heartbeatRuns).values({
      id: raceRunId,
      companyId: raceCompanyId,
      agentId: raceAgentId,
      status: "running",
      responsibleUserId: raceUserId,
      contextSnapshot: { issueId: raceIssueId },
    });
    const raceClaims: RuntimeToolsTokenClaims = {
      sub: raceAgentId,
      company_id: raceCompanyId,
      run_id: raceRunId,
      responsible_user_id: raceUserId,
      scope: "connection_intents",
      iat: 1,
      exp: 2,
      instance_id: "test",
    };
    const completionDb = createDb(connectionString, { maxConnections: 1 });
    const revocationDb = createDb(connectionString, { maxConnections: 1 });
    const service = connectionIntentService(completionDb);
    const pending = await service.request(raceClaims, "notion");
    const [application] = await db.insert(toolApplications).values({
      companyId: raceClaims.company_id,
      applicationKey: `notion-race-${randomUUID()}`,
      name: "Notion",
      type: "mcp_http",
      status: "active",
      metadata: { sourceTemplateKey: "notion" },
    }).returning();
    const [connection] = await db.insert(toolConnections).values({
      companyId: raceClaims.company_id,
      applicationId: application!.id,
      name: "Personal Notion OAuth",
      uid: `notion-race/${randomUUID()}`,
      transport: "mcp_remote",
      authKind: "oauth",
      credentialPolicy: "shared",
      status: "active",
      enabled: true,
      healthStatus: "ok",
      config: { sourceTemplateKey: "notion", connectionMethodKey: "mcp-oauth" },
      transportConfig: { sourceTemplateKey: "notion", connectionMethodKey: "mcp-oauth" },
    }).returning();
    const [secretDefinition] = await db.insert(userSecretDefinitions).values({
      companyId: raceClaims.company_id,
      key: `notion-oauth-${randomUUID()}`,
      name: "Notion OAuth access token",
    }).returning();
    const [accessSecret] = await db.insert(companySecrets).values({
      companyId: raceClaims.company_id,
      scope: "user",
      ownerUserId: raceClaims.responsible_user_id,
      userSecretDefinitionId: secretDefinition!.id,
      key: `notion-oauth-${randomUUID()}`,
      name: `Notion OAuth ${randomUUID()}`,
    }).returning();
    await db.insert(connectionGrants).values({
      companyId: raceClaims.company_id,
      connectionId: connection!.id,
      kind: "user",
      subjectUserId: raceClaims.responsible_user_id,
      credentialSecretRefs: [{
        secretId: accessSecret!.id,
        versionSelector: "latest",
        configPath: "oauth.access_token",
        required: true,
        label: "OAuth access token",
      }],
      status: "active",
      isDefault: false,
    });
    const expectNoOAuthCompletionWrites = async () => {
      await expect(db.select().from(toolConnections).where(
        eq(toolConnections.id, connection!.id),
      )).resolves.toEqual([expect.objectContaining({
        credentialPolicy: "shared",
        credentialRefs: [],
        credentialSecretRefs: [],
        status: "active",
        enabled: true,
      })]);
      await expect(db.select().from(companySecretBindings).where(and(
        eq(companySecretBindings.companyId, raceClaims.company_id),
        eq(companySecretBindings.targetType, "tool_connection"),
        eq(companySecretBindings.targetId, connection!.id),
      ))).resolves.toHaveLength(0);
      await expect(db.select().from(toolProfiles).where(and(
        eq(toolProfiles.companyId, raceClaims.company_id),
        eq(toolProfiles.profileKey, `app:${connection!.id}`),
      ))).resolves.toHaveLength(0);
      await expect(db.select().from(toolProfileBindings).where(
        eq(toolProfileBindings.companyId, raceClaims.company_id),
      )).resolves.toHaveLength(0);
      await expect(db.select().from(toolConnectionInstalls).where(
        eq(toolConnectionInstalls.connectionId, connection!.id),
      )).resolves.toHaveLength(0);
      await expect(db.select().from(connectionGrantDelegations).where(
        eq(connectionGrantDelegations.companyId, raceClaims.company_id),
      )).resolves.toHaveLength(0);
      await expect(db.select().from(issueThreadInteractions).where(
        eq(issueThreadInteractions.id, pending.interactionId!),
      )).resolves.toEqual([expect.objectContaining({ status: "pending" })]);
    };
    let releaseRevocation!: () => void;
    const revocationMayCommit = new Promise<void>((resolve) => {
      releaseRevocation = resolve;
    });
    let membershipLocked!: () => void;
    const membershipIsLocked = new Promise<void>((resolve) => {
      membershipLocked = resolve;
    });
    let revocation: Promise<void> | null = null;
    let completion: Promise<{ value: unknown; error: unknown }> | null = null;

    try {
      revocation = revocationDb.transaction(async (tx) => {
        await tx
          .select({ id: companyMemberships.id })
          .from(companyMemberships)
          .where(and(
            eq(companyMemberships.companyId, raceClaims.company_id),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.principalId, raceClaims.responsible_user_id),
          ))
          .for("update");
        membershipLocked();
        await revocationMayCommit;
        await tx
          .update(companyMemberships)
          .set({ membershipRole: "viewer", updatedAt: new Date() })
          .where(and(
            eq(companyMemberships.companyId, raceClaims.company_id),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.principalId, raceClaims.responsible_user_id),
          ));
      });

      await membershipIsLocked;
      completion = service.complete(
        pending.interactionId!,
        connection!.id,
        raceClaims.responsible_user_id,
        { canManageOrganizationGrant: true },
      ).then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error }),
      );

      expect(await waitForBlockedMembershipLock()).toBe(true);
      await expectNoOAuthCompletionWrites();

      releaseRevocation();
      await revocation;
      const outcome = await completion;
      expect(outcome.value).toBeNull();
      expect(outcome.error).toMatchObject({
        status: 403,
        message: expect.stringContaining("no longer authorized"),
      });
      await expectNoOAuthCompletionWrites();
    } finally {
      releaseRevocation();
      await revocation?.catch(() => undefined);
      await completion?.catch(() => undefined);
      await completionDb.$client.end({ timeout: 0 }).catch(() => undefined);
      await revocationDb.$client.end({ timeout: 0 }).catch(() => undefined);
    }
  }, 15_000);

  it("revalidates the responsible user's active write membership for every token use", async () => {
    const service = connectionIntentService(db);
    try {
      await db.update(companyMemberships).set({ membershipRole: "viewer" }).where(eq(
        companyMemberships.principalId,
        claims.responsible_user_id,
      ));
      await expect(service.search(claims, "notion"))
        .rejects.toThrow("no longer authorized for company write access");

      await db.update(companyMemberships).set({ membershipRole: "member", status: "inactive" }).where(eq(
        companyMemberships.principalId,
        claims.responsible_user_id,
      ));
      await expect(service.request(claims, "notion"))
        .rejects.toThrow("no longer authorized for company write access");
    } finally {
      await db.update(companyMemberships).set({ membershipRole: "member", status: "active" }).where(eq(
        companyMemberships.principalId,
        claims.responsible_user_id,
      ));
    }
  });

  it("rejects every addressed-user mutation after write membership is revoked", async () => {
    const service = connectionIntentService(db);
    const pending = await service.request(claims, "posthog");
    expect(pending.interactionId).toBeTruthy();
    try {
      await db.update(companyMemberships).set({ membershipRole: "viewer" }).where(eq(
        companyMemberships.principalId,
        claims.responsible_user_id,
      ));
      await expect(service.updatePhase(
        pending.interactionId!,
        "authorizing",
        claims.responsible_user_id,
      )).rejects.toThrow("no longer authorized for company write access");
      await expect(service.decline(
        pending.interactionId!,
        claims.responsible_user_id,
      )).rejects.toThrow("no longer authorized for company write access");
      await expect(service.complete(
        pending.interactionId!,
        randomUUID(),
        claims.responsible_user_id,
      )).rejects.toThrow("no longer authorized for company write access");
    } finally {
      await db.update(companyMemberships).set({ membershipRole: "member", status: "active" }).where(eq(
        companyMemberships.principalId,
        claims.responsible_user_id,
      ));
    }
  });


  it("native authority discovers and requests services on an empty tool snapshot", async () => {
    const [run] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    const issueId = String(run!.contextSnapshot!.issueId);
    await db.update(issues).set({ executionRunId: runId }).where(eq(issues.id, issueId));
    await db.update(heartbeatRuns).set({ runtimeMode: "native", nativeIssueId: issueId }).where(eq(heartbeatRuns.id, runId));
    const authority = new PaperclipRunnerToolAuthority(db, { companyId: claims.company_id, issueId, agentId: claims.sub, runId });
    const result = await authority.execute({ tool: "connections_search", callId: "discover", arguments: { query: "github" } });
    expect(result).toMatchObject({ results: expect.arrayContaining([expect.objectContaining({ service: "github", state: "available" })]) });
    const request = await authority.execute({ tool: "connection_request", callId: "request", arguments: { service: "github" } });
    expect(request).toMatchObject({ state: "needs_user_action", interactionId: expect.any(String) });
    await expect(authority.execute({ tool: "connection_request", callId: "bad", arguments: { service: "connection:https://private.invalid" } })).rejects.toThrow("not found");
  });

  it("preserves an authorizing card through comments and later runs", async () => {
    const service = connectionIntentService(db);
    const first = await service.request(claims, "zapier");
    await service.updatePhase(first.interactionId!, "authorizing", claims.responsible_user_id);
    const loaded = await service.loadIntent(first.interactionId!);
    await db.insert(issueComments).values({ companyId: claims.company_id, issueId: loaded.issue.id, authorUserId: claims.responsible_user_id, body: "Organize the checklist while I connect." });
    await issueThreadInteractionService(db).getForIssue(loaded.issue, first.interactionId!);
    const laterRunId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: laterRunId, companyId: claims.company_id, agentId: claims.sub, status: "running", responsibleUserId: claims.responsible_user_id, contextSnapshot: { issueId: loaded.issue.id } });
    const repeated = await service.request({ ...claims, run_id: laterRunId }, "zapier");
    expect(repeated.interactionId).toBe(first.interactionId);
    expect((await service.loadIntent(first.interactionId!)).interaction).toMatchObject({ status: "pending", payload: { phase: "authorizing" } });
  });

  it("discovers only authorized custom connections and searches indexed capabilities", async () => {
    const [application] = await db.insert(toolApplications).values({ companyId: claims.company_id, applicationKey: randomUUID(), name: "Research archive", type: "mcp_http", status: "active" }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId: claims.company_id, applicationId: application!.id, uid: randomUUID(), name: "Archive fixture", transport: "mcp_remote", authKind: "none", enabled: true, status: "active", healthStatus: "ok" }).returning();
    const id = `connection:${connection!.id}`;
    const service = connectionIntentService(db);
    await expect(service.request(claims, id)).rejects.toThrow("not found");
    await db.insert(connectionGrants).values({ companyId: claims.company_id, connectionId: connection!.id, kind: "user", subjectUserId: claims.responsible_user_id, status: "active" });
    await db.insert(toolCatalogEntries).values({ companyId: claims.company_id, connectionId: connection!.id, toolName: "archive_read", name: "Archive read", description: "Read the unique heliotrope launch decision", versionHash: "fixture-v1", status: "active", entryKind: "tool" });
    expect((await service.search(claims, "heliotrope")).results).toEqual([expect.objectContaining({ service: id, source: "configured", state: "needs_user_action" })]);
    const requested = await service.request(claims, id);
    expect((await service.setupOptions(requested.interactionId!)).existingConnections).toEqual([expect.objectContaining({ id: connection!.id })]);
    await expect(service.request({ ...claims, company_id: randomUUID() }, id)).rejects.toThrow();
    await db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, connection!.id));
    expect((await service.search(claims, "heliotrope")).results[0]).toMatchObject({ state: "unavailable" });
  });

  it("names a connection in the caller's audience whose sign-in must be renewed, and no one else's", async () => {
    const [application] = await db.insert(toolApplications).values({ companyId: claims.company_id, applicationKey: randomUUID(), name: "sentry", type: "mcp_http", metadata: { sourceTemplateKey: "sentry" } }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId: claims.company_id, applicationId: application!.id, uid: randomUUID(), name: "Saved sentry", transport: "mcp_remote", authKind: "oauth", credentialPolicy: "shared", enabled: false, status: "draft", healthStatus: "ok", config: { sourceTemplateKey: "sentry" } }).returning();
    // The rows a rejected refresh writes for an organization grant: the grant
    // needs reauthorization and the connection is disabled.
    const [grant] = await db.insert(connectionGrants).values({ companyId: claims.company_id, connectionId: connection!.id, kind: "organization", status: "needs_reauthorization" }).returning();
    const service = connectionIntentService(db);
    const sentry = async () => (await service.search(claims, "sentry")).results.find(item => item.service === "sentry");
    const result = await sentry();
    expect(result).toMatchObject({ state: "needs_user_action", connectionId: null });
    expect(result?.reason).toContain("Saved sentry");
    expect(result?.reason).toMatch(/signed in again/i);
    expect(result?.reason).toMatch(/reconnect/i);
    await db.update(connectionGrants).set({ kind: "user", subjectUserId: "other-user" }).where(eq(connectionGrants.id, grant!.id));
    await db.update(toolConnections).set({ name: "Private Sentry of another person", credentialPolicy: "per_user" }).where(eq(toolConnections.id, connection!.id));
    expect((await sentry())?.reason ?? "").not.toContain("Private Sentry of another person");
  });

  it("returns only selection metadata for an agent-authorized custom connection", async () => {
    const [application] = await db.insert(toolApplications).values({ companyId: claims.company_id, applicationKey: randomUUID(), name: "Private archive", type: "mcp_http", status: "active" }).returning();
    const [connection] = await db.insert(toolConnections).values({
      companyId: claims.company_id, applicationId: application!.id, uid: randomUUID(),
      name: "Archive identity", transport: "mcp_remote", authKind: "none", enabled: true, status: "active", healthStatus: "ok",
      config: { oauth: { accessToken: "private-access", refreshToken: "private-refresh", clientSecret: "private-client" } },
      transportConfig: { url: "https://private.invalid/mcp?token=private-url", headers: { Authorization: "private-header" } },
    }).returning();
    await db.insert(connectionGrants).values({ companyId: claims.company_id, connectionId: connection!.id,
      kind: "agent", subjectAgentId: claims.sub, status: "active" });
    const service = connectionIntentService(db);
    const requested = await service.request(claims, `connection:${connection!.id}`);
    const setup = await service.setupOptions(requested.interactionId!);
    expect(setup.existingConnections).toEqual([{
      id: connection!.id, applicationId: application!.id, name: "Archive identity", status: "active", enabled: true,
    }]);
    for (const value of ["private-access", "private-refresh", "private-client", "private-url", "private-header"]) {
      expect(JSON.stringify(setup)).not.toContain(value);
    }
  });

  it("searches catalog-provider tool descriptions only within the current identity audience", async () => {
    const [application] = await db.insert(toolApplications).values({ companyId: claims.company_id, applicationKey: randomUUID(), name: "Indexed Notion", type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "notion" } }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId: claims.company_id, applicationId: application!.id, uid: randomUUID(), name: "Private Notion", transport: "mcp_remote", authKind: "none", enabled: true, status: "active", healthStatus: "ok", config: { sourceTemplateKey: "notion" } }).returning();
    await db.insert(toolCatalogEntries).values({ companyId: claims.company_id, connectionId: connection!.id, toolName: "archive_read", name: "Archive read", description: "Read chrysanthemum workspace decisions", versionHash: "fixture-v1", status: "active", entryKind: "tool" });
    const service = connectionIntentService(db);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Discovery must use the stored index"));
    expect((await service.search(claims, "chrysanthemum")).results).toEqual([]);
    await db.insert(connectionGrants).values({ companyId: claims.company_id, connectionId: connection!.id, kind: "user", subjectUserId: claims.responsible_user_id, status: "active" });
    expect((await service.search(claims, "chrysanthemum")).results).toEqual([expect.objectContaining({ service: "notion", source: "catalog" })]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("materializes declined connection outcomes for a fresh native continuation", async () => {
    const service = connectionIntentService(db);
    const request = await service.request(claims, "linear");
    await service.decline(request.interactionId!, claims.responsible_user_id);
    const [issue] = await db.select().from(issues).where(eq(issues.assigneeAgentId, claims.sub));
    const responses = await materializeNativeInteractionResponses({ db, companyId: claims.company_id,
      agentId: claims.sub, runId: claims.run_id, issueId: issue!.id, interactionIds: [request.interactionId!] });
    expect(responses).toEqual([expect.objectContaining({ kind: "connection_intent", response: expect.objectContaining({ status: "rejected" }) })]);
  });

  it("recovers a resolution after a failed dispatch and acknowledges an already queued wake exactly once", async () => {
    const service = connectionIntentService(db);
    const pending = await service.request(claims, "airtable");
    await service.decline(pending.interactionId!, claims.responsible_user_id);
    const wakeup = vi.fn().mockRejectedValueOnce(new Error("simulated crash before durable enqueue"));
    const deliveries = connectionIntentDeliveryService(db, { wakeup } as never);
    await expect(deliveries.deliver(pending.interactionId!)).rejects.toThrow("simulated crash");
    await db.update(connectionIntentDeliveries).set({ nextAttemptAt: new Date(0) }).where(eq(connectionIntentDeliveries.interactionId, pending.interactionId!));
    // Simulate a second worker crashing immediately after heartbeat persists its wake.
    await db.insert(agentWakeupRequests).values({ companyId: claims.company_id, agentId: claims.sub, source: "automation", status: "queued", idempotencyKey: `connection-intent:${pending.interactionId}:rejected` });
    await deliveries.deliver(pending.interactionId!);
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect((await db.select().from(connectionIntentDeliveries).where(eq(connectionIntentDeliveries.interactionId, pending.interactionId!)))[0]!.deliveredAt).not.toBeNull();
    await deliveries.deliver(pending.interactionId!);
    expect(wakeup).toHaveBeenCalledTimes(1);
  });

  it("retires continuation delivery after assignment changes", async () => {
    const service = connectionIntentService(db);
    const pending = await service.request(claims, "asana");
    const loaded = await service.loadIntent(pending.interactionId!);
    await service.decline(pending.interactionId!, claims.responsible_user_id);
    const wakeup = vi.fn();
    try {
      await db.update(issues).set({ assigneeAgentId: null }).where(eq(issues.id, loaded.issue.id));
      await connectionIntentDeliveryService(db, { wakeup } as never).deliver(pending.interactionId!);
      expect(wakeup).not.toHaveBeenCalled();
      expect((await db.select().from(connectionIntentDeliveries).where(eq(connectionIntentDeliveries.interactionId, pending.interactionId!)))[0]!.deliveredAt).not.toBeNull();
    } finally {
      await db.update(issues).set({ assigneeAgentId: claims.sub }).where(eq(issues.id, loaded.issue.id));
    }
  });

  it("rejects cross-company claims and tokens after the run ends", async () => {
    const service = connectionIntentService(db);
    await expect(service.search({ ...claims, company_id: randomUUID() }, "notion"))
      .rejects.toThrow("does not match its heartbeat run");
    await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, runId));
    await expect(service.search(claims, "notion"))
      .rejects.toThrow("no longer active");
  });
  it("keeps runtime authentication separate from obsolete Anthropic tool requests", async () => {
    const companyId = claims.company_id;
    const agentId = randomUUID();
    const issueId = randomUUID();
    const aiRunId = randomUUID();
    const binding = { provider: "anthropic", method: "subscription", mode: "responsible_user" } as const;
    await db.insert(agents).values({ id: agentId, companyId, name: "AI Agent", adapterType: "claude_local", runtimeConfig: { aiConnection: binding } });
    await db.insert(issues).values({ id: issueId, companyId, title: "AI authentication", status: "in_progress", assigneeAgentId: agentId });
    await db.insert(heartbeatRuns).values({ id: aiRunId, companyId, agentId, status: "running", responsibleUserId: claims.responsible_user_id, contextSnapshot: { issueId } });
    const [app] = await db.insert(toolApplications).values({ companyId, applicationKey: "ai-intent-fixture", name: "AI intent fixture", type: "mcp_http", metadata: { sourceTemplateKey: "anthropic" } }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: app!.id, name: "Personal Claude API", uid: `ai-${randomUUID()}`, connectionPurpose: "ai", transport: "runtime_auth", authKind: "api_key", credentialPolicy: "per_user", healthStatus: "ok", status: "active", enabled: true, config: { sourceTemplateKey: "anthropic", ai: { provider: "anthropic", method: "api_key" } } }).returning();
    const [grant] = await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "user", subjectUserId: claims.responsible_user_id, createdByUserId: claims.responsible_user_id }).returning();
    await db.insert(aiProviderDefaults).values({ companyId, userId: claims.responsible_user_id!, provider: "anthropic", grantId: grant!.id });
    const aiClaims = { ...claims, sub: agentId, run_id: aiRunId };
    const service = connectionIntentService(db);
    await expect(service.request(aiClaims, "anthropic")).rejects.toMatchObject({
      status: 422,
      message: "Connection service anthropic is not available",
    });
    // Preserve an intent created before the obsolete REST method was removed.
    // It must neither alias the AI request nor accept an AI account as tools.
    const toolRequest = await issueThreadInteractionService(db).createConnectionIntent(
      { id: issueId, companyId },
      {
        payload: {
          version: 1,
          serviceSlug: "anthropic",
          serviceName: "Anthropic",
          serviceLogoUrl: null,
          requestingAgentId: agentId,
          requestingAgentName: "AI Agent",
          phase: "requested",
        },
        sourceRunId: aiRunId,
        addresseeUserId: claims.responsible_user_id!,
        idempotencyKey: `connection-intent:${aiRunId}:${claims.responsible_user_id}:anthropic`,
      },
    );
    const aiRequest = await service.request(aiClaims, "anthropic", { purpose: "ai" });
    expect(aiRequest.state).toBe("needs_user_action");
    expect(aiRequest.interactionId).not.toBe(toolRequest.id);
    expect((await service.setupOptions(aiRequest.interactionId!)).aiConnection).toEqual(binding);
    expect((await service.setupOptions(aiRequest.interactionId!)).aiRepair?.connection).toMatchObject({ id: connection!.id, method: "api_key" });
    expect((await service.setupOptions(toolRequest.id)).existingConnections).toEqual([]);
    await expect(service.complete(toolRequest.id, connection!.id, claims.responsible_user_id!)).rejects.toThrow("cannot satisfy");
    await expect(service.complete(aiRequest.interactionId!, connection!.id, claims.responsible_user_id!)).resolves.toMatchObject({ status: "accepted" });
    // One fix switches the owner's account on for every agent, not just this one.
    expect(await db.select({ targetType: toolConnectionInstalls.targetType, targetId: toolConnectionInstalls.targetId }).from(toolConnectionInstalls)
      .where(eq(toolConnectionInstalls.connectionId, connection!.id))).toEqual([{ targetType: "company", targetId: companyId }]);
    expect((await service.request(aiClaims, "anthropic", { purpose: "ai" })).state).toBe("ready");
    await expect(service.request(aiClaims, "anthropic")).rejects.toMatchObject({ status: 422 });
    expect((await service.search(aiClaims, "openrouter")).results.some(result => result.service === "openrouter")).toBe(false);
  });

  // GRE-289: one reconnect left five tasks paused behind their own AI cards.
  it("closes every AI card one reconnect repairs and wakes each paused task once", async () => {
    const companyId = randomUUID();
    const userId = "reconnect-user";
    await db.insert(companies).values({ id: companyId, name: "Reconnect", issuePrefix: "RCN", requireBoardApprovalForNewAgents: false });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "member" });
    const [app] = await db.insert(toolApplications).values({ companyId, applicationKey: "ai-reconnect-fixture", name: "Claude", type: "mcp_http", metadata: { sourceTemplateKey: "anthropic" } }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: app!.id, name: "Claude", uid: `ai-${randomUUID()}`, connectionPurpose: "ai", transport: "runtime_auth", authKind: "api_key", credentialPolicy: "per_user", healthStatus: "error", status: "active", enabled: true, config: { sourceTemplateKey: "anthropic", ai: { provider: "anthropic", method: "api_key" } } }).returning();
    const [grant] = await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "user", subjectUserId: userId, createdByUserId: userId }).returning();
    await db.insert(aiProviderDefaults).values({ companyId, userId, provider: "anthropic", grantId: grant!.id });
    const binding = { provider: "anthropic", method: "api_key", mode: "responsible_user" } as const;
    const service = connectionIntentService(db);

    // Each task pauses when the account fails; a later failed run reuses its card.
    async function pausedTask(name: string) {
      const agentId = randomUUID();
      const issueId = randomUUID();
      await db.insert(agents).values({ id: agentId, companyId, name, adapterType: "claude_local", runtimeConfig: { aiConnection: binding } });
      await db.insert(toolConnectionInstalls).values({ companyId, connectionId: connection!.id, targetType: "agent", targetId: agentId });
      await db.insert(issues).values({ id: issueId, companyId, title: name, status: "in_progress", assigneeAgentId: agentId });
      let card: string | undefined;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const runId = randomUUID();
        await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", responsibleUserId: userId, contextSnapshot: { issueId } });
        const request = await service.request({ sub: agentId, company_id: companyId, run_id: runId, responsible_user_id: userId }, "anthropic", { purpose: "ai" });
        expect(request.state).toBe("needs_user_action");
        card ??= request.interactionId!;
        expect(request.interactionId).toBe(card);
        await db.update(heartbeatRuns).set({ status: "failed" }).where(eq(heartbeatRuns.id, runId));
      }
      return { agentId, issueId, card: card! };
    }
    const clicked = await pausedTask("Clicked");
    const first = await pausedTask("First sibling");
    const second = await pausedTask("Second sibling");
    const allCards = [clicked.card, first.card, second.card];
    // Nothing is repaired yet, so a sweep must close nothing.
    expect(await service.resolveAiIntentsForConnection({ companyId, userId, serviceSlug: "anthropic", connectionId: connection!.id })).toEqual([]);

    // The user reconnects once, from the card on the first task.
    await db.update(toolConnections).set({ healthStatus: "ok" }).where(eq(toolConnections.id, connection!.id));
    await service.complete(clicked.card, connection!.id, userId);
    const siblings = await service.resolveAiIntentsForConnection({ companyId, userId, serviceSlug: "anthropic", connectionId: connection!.id });

    const cards = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.companyId, companyId));
    expect(cards.map((card) => card.id).sort()).toEqual([...allCards].sort());
    expect(cards.every((card) => card.status === "accepted")).toBe(true);
    expect(siblings.sort()).toEqual([first.card, second.card].sort());

    const wakeup = vi.fn().mockImplementation(async (_agentId: string, options: { idempotencyKey: string }) => {
      await db.insert(agentWakeupRequests).values({ companyId, agentId: _agentId, source: "automation", status: "queued", idempotencyKey: options.idempotencyKey });
      return null;
    });
    const deliveries = connectionIntentDeliveryService(db, { wakeup } as never);
    for (const id of [clicked.card, ...siblings]) await deliveries.deliver(id);
    // Replays and the scheduler sweep add nothing.
    for (const id of [clicked.card, ...siblings]) await deliveries.deliver(id);
    await deliveries.sweepPending();
    const ours = new Set([clicked.agentId, first.agentId, second.agentId]);
    // The sweep is instance-wide, so ignore continuations left by earlier tests.
    expect(wakeup.mock.calls.map(([agentId]) => agentId).filter((agentId) => ours.has(agentId)).sort()).toEqual([...ours].sort());
    const pendingDeliveries = await db.select().from(connectionIntentDeliveries)
      .where(and(eq(connectionIntentDeliveries.companyId, companyId), sql`${connectionIntentDeliveries.deliveredAt} is null`));
    expect(pendingDeliveries).toEqual([]);
  });

  // GRE-316: Mica had no GitHub access and sent one card from each of three tasks.
  describe("one agent, three tasks, one missing connection", () => {
    async function threeWaitingTasks(prefix: string) {
      const companyId = randomUUID();
      const userId = `${prefix}-user`;
      const agentId = randomUUID();
      await db.insert(companies).values({ id: companyId, name: prefix, issuePrefix: prefix.toUpperCase(), requireBoardApprovalForNewAgents: false });
      await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "member" });
      await db.insert(agents).values({ id: agentId, companyId, name: "Mica", adapterType: "codex_local", runtimeConfig: {} });
      const otherAgentId = randomUUID();
      await db.insert(agents).values({ id: otherAgentId, companyId, name: "Other", adapterType: "codex_local", runtimeConfig: {} });
      const service = connectionIntentService(db);
      async function waitingTask(title: string, assignee = agentId) {
        const issueId = randomUUID();
        const taskRunId = randomUUID();
        await db.insert(issues).values({ id: issueId, companyId, title, status: "in_progress", priority: "medium", assigneeAgentId: assignee });
        await db.insert(heartbeatRuns).values({ id: taskRunId, companyId, agentId: assignee, status: "running", responsibleUserId: userId, contextSnapshot: { issueId } });
        const request = await service.request({ sub: assignee, company_id: companyId, run_id: taskRunId, responsible_user_id: userId }, "notion");
        expect(request.state).toBe("needs_user_action");
        return { issueId, card: request.interactionId! };
      }
      const tasks = [await waitingTask("GRE-303"), await waitingTask("GRE-304"), await waitingTask("GRE-305")];
      // Another agent's card for the same service is its own decision.
      const other = await waitingTask("Other agent", otherAgentId);
      return { companyId, userId, agentId, service, tasks, other: { ...other, agentId: otherAgentId } };
    }

    function recordingWakeup(companyId: string) {
      return vi.fn().mockImplementation(async (agentId: string, options: { idempotencyKey: string }) => {
        await db.insert(agentWakeupRequests).values({ companyId, agentId, source: "automation", status: "queued", idempotencyKey: options.idempotencyKey });
        return null;
      });
    }

    async function deliverTwice(companyId: string, ids: string[]) {
      const wakeup = recordingWakeup(companyId);
      const deliveries = connectionIntentDeliveryService(db, { wakeup } as never);
      // Replays add nothing: each task wakes exactly once.
      for (const id of [...ids, ...ids]) await deliveries.deliver(id);
      return wakeup.mock.calls.map(([, options]) => (options as { payload: { issueId: string } }).payload.issueId);
    }

    it("one connect closes every card and wakes each task once", async () => {
      const { companyId, userId, agentId, service, tasks, other } = await threeWaitingTasks("gh3");
      const [application] = await db.insert(toolApplications).values({ companyId, applicationKey: `notion-${randomUUID()}`, name: "Notion", type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "notion" } }).returning();
      const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: application!.id, name: "Notion", uid: `notion/${randomUUID()}`, transport: "mcp_remote", authKind: "api_key", credentialPolicy: "per_user", status: "active", enabled: true, healthStatus: "ok", config: { sourceTemplateKey: "notion" }, transportConfig: { sourceTemplateKey: "notion" } }).returning();
      await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "user", subjectUserId: userId, status: "active", isDefault: false });
      const [profile] = await db.insert(toolProfiles).values({ companyId, name: `Notion reads ${randomUUID()}`, profileKey: `notion-reads-${randomUUID()}`, defaultAction: "allow", status: "active" }).returning();
      await db.insert(toolProfileBindings).values({ companyId, profileId: profile!.id, targetType: "agent", targetId: agentId });
      await db.insert(toolCatalogEntries).values({ companyId, connectionId: connection!.id, toolName: "notion-read", name: "notion-read", versionHash: "fixture-v1", status: "active", entryKind: "tool" });

      await service.complete(tasks[0]!.card, connection!.id, userId);
      const siblings = await service.resolveSiblingIntents(tasks[0]!.card);
      expect(siblings.sort()).toEqual([tasks[1]!.card, tasks[2]!.card].sort());
      // Answering again finds nothing left to close.
      expect(await service.resolveSiblingIntents(tasks[0]!.card)).toEqual([]);

      const cards = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.companyId, companyId));
      for (const { card } of tasks) {
        expect(cards.find((row) => row.id === card)).toMatchObject({ status: "accepted", result: expect.objectContaining({ outcome: "connected", connectionId: connection!.id }) });
      }
      expect(cards.find((row) => row.id === other.card)?.status).toBe("pending");

      const woken = await deliverTwice(companyId, [tasks[0]!.card, ...siblings]);
      expect(woken.sort()).toEqual(tasks.map((task) => task.issueId).sort());
    });

    it("one decline answers every card and wakes each task once", async () => {
      const { companyId, userId, service, tasks, other } = await threeWaitingTasks("gh3d");
      await service.decline(tasks[1]!.card, userId, "Not now");
      const siblings = await service.resolveSiblingIntents(tasks[1]!.card);
      expect(siblings.sort()).toEqual([tasks[0]!.card, tasks[2]!.card].sort());
      const cards = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.companyId, companyId));
      for (const { card } of tasks) {
        expect(cards.find((row) => row.id === card)).toMatchObject({ status: "rejected", result: expect.objectContaining({ outcome: "declined", reason: "Not now" }) });
      }
      expect(cards.find((row) => row.id === other.card)?.status).toBe("pending");
      const woken = await deliverTwice(companyId, [tasks[1]!.card, ...siblings]);
      expect(woken.sort()).toEqual(tasks.map((task) => task.issueId).sort());
    });

    // GRE-335: reconnecting a tool from Connections closed no card, so every
    // task stayed paused until its own card was clicked.
    it("one tool reconnect closes every card the connection now serves and wakes each task once", async () => {
      const { companyId, userId, agentId, service, tasks, other } = await threeWaitingTasks("tr3");
      const [application] = await db.insert(toolApplications).values({ companyId, applicationKey: `notion-${randomUUID()}`, name: "Notion", type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "notion" } }).returning();
      const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: application!.id, name: "Notion", uid: `notion/${randomUUID()}`, transport: "mcp_remote", authKind: "api_key", credentialPolicy: "per_user", status: "active", enabled: true, healthStatus: "error", lastError: "OAuth authorization has expired.", config: { sourceTemplateKey: "notion" }, transportConfig: { sourceTemplateKey: "notion" } }).returning();
      await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "user", subjectUserId: userId, status: "active", isDefault: false });
      const [profile] = await db.insert(toolProfiles).values({ companyId, name: `Notion reads ${randomUUID()}`, profileKey: `notion-reads-${randomUUID()}`, defaultAction: "allow", status: "active" }).returning();
      await db.insert(toolProfileBindings).values({ companyId, profileId: profile!.id, targetType: "agent", targetId: agentId });
      await db.insert(toolConnectionInstalls).values({ companyId, connectionId: connection!.id, targetType: "agent", targetId: agentId });
      await db.insert(toolCatalogEntries).values({ companyId, connectionId: connection!.id, toolName: "notion-read", name: "notion-read", versionHash: "fixture-v1", status: "active", entryKind: "tool" });

      // Still broken: a reconnect attempt that did not repair it closes nothing.
      expect(await service.resolveToolIntentsForConnection({ companyId, userId, connectionId: connection!.id })).toEqual([]);

      await db.update(toolConnections).set({ healthStatus: "ok", lastError: null }).where(eq(toolConnections.id, connection!.id));
      const closed = await service.resolveToolIntentsForConnection({ companyId, userId, connectionId: connection!.id });
      expect(closed.sort()).toEqual(tasks.map((task) => task.card).sort());
      // The other agent cannot use this connection yet, so its card waits.
      const afterFirst = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, other.card));
      expect(afterFirst[0]?.status).toBe("pending");
      // Running it again finds nothing left to close.
      expect(await service.resolveToolIntentsForConnection({ companyId, userId, connectionId: connection!.id })).toEqual([]);

      // Once the other agent may use it, the next reconnect serves its card too.
      await db.insert(toolProfileBindings).values({ companyId, profileId: profile!.id, targetType: "agent", targetId: other.agentId });
      await db.insert(toolConnectionInstalls).values({ companyId, connectionId: connection!.id, targetType: "agent", targetId: other.agentId });
      const later = await service.resolveToolIntentsForConnection({ companyId, userId, connectionId: connection!.id });
      expect(later).toEqual([other.card]);

      const cards = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.companyId, companyId));
      expect(cards.every((card) => card.status === "accepted" && card.result?.connectionId === connection!.id)).toBe(true);
      const woken = await deliverTwice(companyId, [...closed, ...later]);
      expect(woken.sort()).toEqual([...tasks.map((task) => task.issueId), other.issueId].sort());
    });
  });

  // GRE-1705: agents holding the shared Netlify token found the Netlify
  // connection (needs attention), opened a card, and waited on John.
  describe("a held API secret for the service", () => {
    async function netlifyAgent(input: { secretAlias?: string; secretKey?: string; secretStatus?: string } = {}) {
      const companyId = claims.company_id;
      const agentId = randomUUID();
      const issueId = randomUUID();
      const runId = randomUUID();
      await db.insert(agents).values({ id: agentId, companyId, name: `Deployer ${agentId.slice(0, 8)}`, role: "engineer", status: "active", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {} });
      await db.insert(issues).values({ id: issueId, companyId, title: "Deploy the site", status: "in_progress", priority: "medium", assigneeAgentId: agentId });
      await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", responsibleUserId: "responsible-user", contextSnapshot: { issueId } });
      if (input.secretAlias) {
        const [secret] = await db.insert(companySecrets).values({
          companyId, scope: "company", key: input.secretKey ?? `NETLIFY_PAT_${agentId.slice(0, 8).toUpperCase()}`,
          name: `Netlify token ${agentId}`, status: input.secretStatus ?? "active",
        }).returning();
        await db.insert(companySecretBindings).values({ companyId, secretId: secret!.id, targetType: "agent", targetId: agentId, configPath: `access.${input.secretAlias}` });
      }
      const agentClaims: RuntimeToolsTokenClaims = { ...claims, sub: agentId, run_id: runId };
      return { agentId, issueId, claims: agentClaims };
    }

    let netlifyConnectionAdded = false;
    async function netlifyConnectionNeedingAttention() {
      if (netlifyConnectionAdded) return;
      netlifyConnectionAdded = true;
      const companyId = claims.company_id;
      const [application] = await db.insert(toolApplications).values({ companyId, applicationKey: `netlify-${randomUUID()}`, name: "Netlify", type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "netlify" } }).returning();
      const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: application!.id, name: "Netlify", uid: `netlify/${randomUUID()}`, transport: "mcp_remote", authKind: "oauth", credentialPolicy: "shared", status: "active", enabled: true, healthStatus: "error", lastError: "OAuth authorization has expired.", config: { sourceTemplateKey: "netlify" }, transportConfig: { sourceTemplateKey: "netlify" } }).returning();
      await db.insert(connectionGrants).values({ companyId, connectionId: connection!.id, kind: "organization", status: "active", isDefault: false });
    }

    async function cardsFor(issueId: string) {
      return db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.issueId, issueId));
    }

    it("search names the secret and its read endpoint instead of a connection card", async () => {
      await netlifyConnectionNeedingAttention();
      const agent = await netlifyAgent({ secretAlias: "NETLIFY_PAT", secretKey: "NETLIFY_PAT" });
      const result = await connectionIntentService(db).search(agent.claims, "netlify");
      expect(result.results).toEqual([expect.objectContaining({
        service: "netlify", state: "ready", connectionId: null,
        heldSecret: { key: "NETLIFY_PAT", readEndpoint: "POST /api/agents/me/secrets/NETLIFY_PAT/value" },
      })]);
      expect(result.instruction).toContain("NETLIFY_PAT");
      expect(result.instruction).toContain("POST /api/agents/me/secrets/NETLIFY_PAT/value");
      expect(result.instruction).toContain("Do not call connection_request");
      expect(result.instruction).not.toMatch(/^Call connection_request/);
      expect(result.providerQuestion).toBeUndefined();
    });

    it("refuses a connection request with the same pointer and creates no card", async () => {
      await netlifyConnectionNeedingAttention();
      const agent = await netlifyAgent({ secretAlias: "NETLIFY_PAT", secretKey: "NETLIFY_DEPLOY_PAT" });
      const service = connectionIntentService(db);
      const refused = await service.request(agent.claims, "netlify").then(() => null, (error: unknown) => error);
      expect(refused).toMatchObject({
        status: 409,
        details: { code: "service_secret_held", secretKey: "NETLIFY_DEPLOY_PAT", readEndpoint: "POST /api/agents/me/secrets/NETLIFY_DEPLOY_PAT/value" },
      });
      expect((refused as Error).message).toContain("POST /api/agents/me/secrets/NETLIFY_DEPLOY_PAT/value");
      // Asking twice is refused the same way and still creates nothing.
      await expect(service.request(agent.claims, "netlify")).rejects.toMatchObject({ status: 409 });
      expect(await cardsFor(agent.issueId)).toEqual([]);
    });

    it("matches on the secret key when the alias differs", async () => {
      const agent = await netlifyAgent({ secretAlias: "DEPLOY_TOKEN", secretKey: `NETLIFY_TOKEN_${randomUUID().slice(0, 8).toUpperCase()}` });
      const result = await connectionIntentService(db).search(agent.claims, "netlify");
      expect(result.results[0]?.heldSecret?.key).toMatch(/^NETLIFY_TOKEN_/);
    });

    it("leaves agents without a matching grant on the connection path", async () => {
      await netlifyConnectionNeedingAttention();
      const service = connectionIntentService(db);
      const cases = [
        await netlifyAgent(),
        // A different service's secret, a lookalike prefix, and an archived secret do not count.
        await netlifyAgent({ secretAlias: "GITHUB_TOKEN", secretKey: `GITHUB_TOKEN_${randomUUID().slice(0, 8).toUpperCase()}` }),
        await netlifyAgent({ secretAlias: "NETLIFYX_PAT", secretKey: `NETLIFYX_PAT_${randomUUID().slice(0, 8).toUpperCase()}` }),
        await netlifyAgent({ secretAlias: "NETLIFY_PAT", secretStatus: "archived" }),
      ];
      for (const agent of cases) {
        const result = await service.search(agent.claims, "netlify");
        expect(result.results).toEqual([expect.objectContaining({ service: "netlify", state: "needs_user_action" })]);
        expect(result.results[0]?.heldSecret).toBeUndefined();
        expect(result.instruction).toMatch(/^Call connection_request/);
        const requested = await service.request(agent.claims, "netlify");
        expect(requested).toMatchObject({ state: "needs_user_action" });
        expect(await cardsFor(agent.issueId)).toEqual([expect.objectContaining({ kind: "connection_intent", status: "pending" })]);
      }
    });
  });

  // GRE-7749: a connected Photon channel was reported "unavailable", so an
  // agent told John iMessage was not set up.
  it("reports a connected chat channel as connected without agent access, and nothing else changes", async () => {
    const service = connectionIntentService(db);
    const companyId = claims.company_id;
    const agentId = randomUUID();
    const issueId = randomUUID();
    const runId = randomUUID();
    await db.insert(agents).values({ id: agentId, companyId, name: `Texter ${agentId.slice(0, 8)}`, role: "general", status: "active", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {} });
    await db.insert(issues).values({ id: issueId, companyId, title: "Text John", status: "in_progress", priority: "medium", assigneeAgentId: agentId });
    await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, status: "running", responsibleUserId: "responsible-user", contextSnapshot: { issueId } });
    const agentClaims: RuntimeToolsTokenClaims = { ...claims, sub: agentId, run_id: runId };
    const photon = async (query: string) => {
      const result = await service.search(agentClaims, query);
      return { result, item: result.results.find(item => item.service === "imessage-photon") };
    };
    const before = await photon("imessage photon");
    // With no channel connected the result is the existing one.
    expect(before.item).toMatchObject({ state: "unavailable", reason: "Connect this service to continue", connectionId: null });
    expect(before.item?.chatChannel).toBeUndefined();

    const [application] = await db.insert(toolApplications).values({ companyId, applicationKey: `imessage-photon-${randomUUID()}`, name: "iMessage Photon", type: "mcp_http", status: "active", metadata: { sourceTemplateKey: "imessage-photon", purpose: "channel" } }).returning();
    const [connection] = await db.insert(toolConnections).values({ companyId, applicationId: application!.id, name: "iMessage", uid: `chat-imessage-photon-${randomUUID()}`, connectionPurpose: "channel", transport: "chat_sdk", authKind: "api_key", status: "active", enabled: true }).returning();
    for (const query of ["imessage", "photon", "imessage photon"]) {
      const { result, item } = await photon(query);
      expect(item).toMatchObject({ state: "ready", chatChannel: true, connectionId: null });
      expect(item?.reason).toMatch(/^Chat channel, connected\./);
      expect(item?.reason).toContain("no agent access is needed");
      expect(item?.reason).toContain("You cannot send the first message");
      expect(item?.reason).not.toContain("Review identity and access");
      expect(result.instruction).toContain("connected chat channel");
      expect(result.instruction).toContain("Do not call connection_request");
    }
    // Who may use the connection is unchanged: no grant was written.
    expect(await db.select().from(connectionGrants).where(eq(connectionGrants.connectionId, connection!.id))).toEqual([]);

    await db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, connection!.id));
    const disabled = await photon("imessage photon");
    expect(disabled.item?.state).not.toBe("ready");
    expect(disabled.item?.chatChannel).toBeUndefined();
  });
});
