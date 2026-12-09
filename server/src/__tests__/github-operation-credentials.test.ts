import { resolveHeartbeatGitHubAccess } from "../services/heartbeat-github-access.js";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createGitRemoteAuthProvider } from "../services/git-credentials.js";
import { createNativeGitHubAccess } from "../services/native-runtime/native-github-access.js";
import express from "express";
import request from "supertest";
import { runtimeConnectionIntentRoutes } from "../routes/connection-intents.js";
import { createRuntimeToolsToken } from "../runtime-tools-token.js";
import { errorHandler } from "../middleware/index.js";
import { logger } from "../middleware/logger.js";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  companySecrets,
  connectionGrantDelegations,
  connectionGrants,
  createDb,
  heartbeatRuns,
  issueComments,
  issueWorkProducts,
  issues,
  projects,
  runIdentityContexts,
  toolAccessAuditEvents,
  toolApplications,
  toolConnectionInstalls,
  toolConnections,
  userSecretDefinitions,
} from "@greatstone/db";
import { LOW_TRUST_REVIEW_PRESET } from "@greatstone/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import {
  initializeRunIdentity,
  reserveSteeredIdentity,
  acceptSteeredIdentity,
} from "../services/run-identity.js";
import { resolveGitHubOperationCredentials } from "../services/github-operation-credentials.js";
import {
  CLIENT_SURVEY_REPO,
  KEYSTONE_AGENT_ID,
  keystonePullRequestUrls,
} from "../services/github-agent-policy.js";
import {
  filterResolvedGitHubConnectionsForRun,
  resolveManagedGitHubIdentitySelection,
} from "../services/git-credentials.js";

const vault = vi.hoisted(() => ({
  resolveUserSecretValue: vi.fn(
    async (_company: string, input: { responsibleUserId: string }) => ({
      value: `test-token-${input.responsibleUserId}`,
    }),
  ),
  resolveSecretValue: vi.fn(async () => "test-dedicated-token"),
}));
vi.mock("../services/secrets.js", () => ({ secretService: () => vault }));
const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)(
  "operation-time GitHub credential resolution",
  () => {
    let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>,
      db: ReturnType<typeof createDb>;
    beforeAll(async () => {
      vi.stubEnv(
        "GSAM_AGENT_JWT_SECRET",
        "test-github-broker-signing-secret",
      );
      database = await startEmbeddedPostgresTestDatabase(
        "paperclip-github-operation-",
      );
      db = createDb(database.connectionString);
    });
    afterAll(async () => {
      await database?.cleanup();
      vi.unstubAllEnvs();
    }, 60_000);
    async function seed() {
      const companyId = randomUUID(),
        agentId = randomUUID(),
        runId = randomUUID(),
        issueId = randomUUID();
      await db.insert(companies).values({
        id: companyId,
        name: companyId,
        issuePrefix: companyId.slice(0, 8),
      });
      await db.insert(agents).values({
        id: agentId,
        companyId,
        name: "Shared",
        role: "engineer",
        adapterType: "codex_local",
      });
      await db
        .insert(issues)
        .values({ id: issueId, companyId, title: "Identity test" });
      await db.insert(heartbeatRuns).values({
        id: runId,
        companyId,
        agentId,
        status: "running",
        contextSnapshot: { issueId },
      });
      await db.insert(companyMemberships).values(
        ["A", "B"].map((principalId) => ({
          companyId,
          principalType: "user",
          principalId,
          status: "active",
          membershipRole: "member",
        })),
      );
      await initializeRunIdentity(db, {
        companyId,
        runId,
        responsibleUserId: "A",
        cause: "instruction",
      });
      return { companyId, agentId, runId, issueId };
    }
    async function grant(
      input: Awaited<ReturnType<typeof seed>>,
      user: string,
      dedicated = false,
    ) {
      const applicationId = randomUUID(),
        connectionId = randomUUID(),
        secretId = randomUUID(),
        definitionId = randomUUID(),
        id = randomUUID();
      await db.insert(toolApplications).values({
        id: applicationId,
        companyId: input.companyId,
        name: applicationId,
        type: "mcp_http",
      });
      await db.insert(toolConnections).values({
        id: connectionId,
        companyId: input.companyId,
        applicationId,
        name: connectionId,
        uid: connectionId,
        transport: "mcp_remote",
        status: "active",
        enabled: true,
        credentialPolicy: dedicated ? "per_agent" : "per_user",
        config: { sourceTemplateKey: "github", oauth: { connectorProfile: "github.code" } },
      });
      await db.insert(toolConnectionInstalls).values({
        companyId: input.companyId,
        connectionId,
        targetType: "agent",
        targetId: input.agentId,
      });
      if (!dedicated)
        await db.insert(userSecretDefinitions).values({
          id: definitionId,
          companyId: input.companyId,
          key: definitionId,
          name: "Test GitHub",
        });
      await db.insert(companySecrets).values({
        id: secretId,
        companyId: input.companyId,
        key: secretId,
        name: `Test token ${secretId}`,
        scope: dedicated ? "company" : "user",
        ownerUserId: dedicated ? null : user,
        userSecretDefinitionId: dedicated ? null : definitionId,
      });
      await db.insert(connectionGrants).values({
        id,
        companyId: input.companyId,
        connectionId,
        kind: dedicated ? "agent" : "user",
        subjectUserId: dedicated ? null : user,
        subjectAgentId: dedicated ? input.agentId : null,
        status: "active",
        credentialSecretRefs: [
          {
            secretId,
            configPath: "oauth.access_token",
            versionSelector: "latest",
          },
        ],
        providerTenant: {
          github: {
            userId: user,
            login: user,
            installationCount: 1,
            repositoryCount: 1,
            repositorySelection: "selected",
            installationIds: ["1"],
            installationOwnerLogins: [user],
          },
        },
      });
      return { id, connectionId, secretId, definitionId };
    }
    async function switchTo(
      input: Awaited<ReturnType<typeof seed>>,
      user: string,
    ) {
      const id = randomUUID();
      await db.insert(issueComments).values({
        id,
        companyId: input.companyId,
        issueId: input.issueId,
        authorUserId: user,
        body: "Next instruction",
      });
      const context = await reserveSteeredIdentity(db, {
        ...input,
        messageId: id,
      });
      await acceptSteeredIdentity(db, context!);
    }
    // GRE-7990: Flint may merge a survey pull request only when a Keystone run
    // recorded it; another agent's record, or another repository, does not count.
    it("lists the survey pull requests Keystone's runs recorded", async () => {
      const input = await seed();
      const keystoneRunId = randomUUID();
      await db.insert(agents).values({
        id: KEYSTONE_AGENT_ID,
        companyId: input.companyId,
        name: "Keystone",
        role: "engineer",
        adapterType: "codex_local",
      });
      await db.insert(heartbeatRuns).values({
        id: keystoneRunId,
        companyId: input.companyId,
        agentId: KEYSTONE_AGENT_ID,
        status: "running",
      });
      const product = (url: string, createdByRunId: string | null) => ({
        companyId: input.companyId,
        issueId: input.issueId,
        type: "pull_request",
        provider: "github",
        title: url,
        url,
        status: "active",
        createdByRunId,
      });
      await db.insert(issueWorkProducts).values([
        product(`https://github.com/${CLIENT_SURVEY_REPO}/pull/40`, keystoneRunId),
        product("https://github.com/Johnprempeh2/gs-agentic-manager/pull/1424", keystoneRunId),
        product(`https://github.com/${CLIENT_SURVEY_REPO}/pull/41`, input.runId),
        product(`https://github.com/${CLIENT_SURVEY_REPO}/pull/42`, null),
      ]);
      expect(await keystonePullRequestUrls(db, input.companyId)).toEqual([
        `https://github.com/${CLIENT_SURVEY_REPO}/pull/40`,
      ]);
      expect(await keystonePullRequestUrls(db, randomUUID())).toEqual([]);
    });
    it("resolves A → B → A without retaining tokens, and records only redacted diagnostics", async () => {
      const input = await seed();
      await grant(input, "A");
      await grant(input, "B");
      for (const user of ["A", "B", "A"]) {
        await switchTo(input, user);
        const result = await resolveGitHubOperationCredentials(db, input);
        expect(result).toMatchObject({
          status: "available",
          login: user,
          source: "personal",
        });
        expect(result.env.GH_TOKEN).toBe(`test-token-${user}`);
        expect(result.env.GIT_AUTHOR_EMAIL).toBe(
          `${user}+${user}@users.noreply.github.com`,
        );
      }
      const history = await db
        .select()
        .from(runIdentityContexts)
        .where(eq(runIdentityContexts.runId, input.runId));
      expect(JSON.stringify(history)).not.toContain("test-token-");
    });
    it("returns no credential for unconnected users, removed membership, or ambiguous personal accounts", async () => {
      const input = await seed();
      await grant(input, "A");
      await switchTo(input, "B");
      expect((await resolveGitHubOperationCredentials(db, input)).env).toEqual(
        {},
      );
      await switchTo(input, "A");
      await db
        .update(companyMemberships)
        .set({ status: "inactive" })
        .where(eq(companyMemberships.companyId, input.companyId));
      expect((await resolveGitHubOperationCredentials(db, input)).status).toBe(
        "unavailable",
      );
      await db
        .update(companyMemberships)
        .set({ status: "active" })
        .where(eq(companyMemberships.companyId, input.companyId));
      const differentAccount = await grant(input, "A");
      await db
        .update(connectionGrants)
        .set({
          providerTenant: {
            github: {
              userId: "other-github-id",
              login: "A",
              installationCount: 1,
              repositoryCount: 1,
              repositorySelection: "selected",
              installationIds: ["1"],
              installationOwnerLogins: ["A"],
            },
          },
        })
        .where(eq(connectionGrants.id, differentAccount.id));
      expect(
        (await resolveGitHubOperationCredentials(db, input)).reason,
      ).toMatch(/More than one/);
      await expect(
        resolveGitHubOperationCredentials(db, {
          ...input,
          companyId: randomUUID(),
        }),
      ).rejects.toThrow();
    });
    it.each([true, false])(
      "prefers the healthy duplicate regardless of grant age (%s)",
      async (healthyNewer) => {
        const input = await seed();
        const healthy = await grant(input, "A");
        const broken = await grant(input, "A");
        await db
          .update(toolConnections)
          .set({ healthStatus: "ok" })
          .where(eq(toolConnections.id, healthy.connectionId));
        await db
          .update(toolConnections)
          .set({
            healthStatus: "error",
            healthMessage: "GitHub access changed during refresh. Try again.",
          })
          .where(eq(toolConnections.id, broken.connectionId));
        await db
          .update(connectionGrants)
          .set({
            createdAt: new Date(healthyNewer ? "2026-02-01" : "2026-01-01"),
          })
          .where(eq(connectionGrants.id, healthy.id));
        await db
          .update(connectionGrants)
          .set({
            createdAt: new Date(healthyNewer ? "2026-01-01" : "2026-02-01"),
          })
          .where(eq(connectionGrants.id, broken.id));
        expect(
          await resolveGitHubOperationCredentials(db, input),
        ).toMatchObject({
          status: "available",
          connectionId: healthy.connectionId,
          grantId: healthy.id,
          authenticationMode: "managed",
        });
      },
    );

    it("retries credential acquisition once using another grant for the same account", async () => {
      const input = await seed();
      const older = await grant(input, "A");
      const newer = await grant(input, "A");
      await db
        .update(connectionGrants)
        .set({ createdAt: new Date("2026-01-01") })
        .where(eq(connectionGrants.id, older.id));
      await db
        .update(connectionGrants)
        .set({ createdAt: new Date("2026-02-01") })
        .where(eq(connectionGrants.id, newer.id));
      vault.resolveUserSecretValue.mockRejectedValueOnce(
        new Error("secret provider failed"),
      );
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "available",
        grantId: older.id,
      });
    });

    it("uses one stable grant when the same person connects the same GitHub account twice", async () => {
      const input = await seed();
      const first = await grant(input, "A");
      const second = await grant(input, "A");
      await db
        .update(connectionGrants)
        .set({
          createdAt: new Date("2026-01-01"),
          updatedAt: new Date("2027-01-01"),
        })
        .where(eq(connectionGrants.id, first.id));
      await db
        .update(connectionGrants)
        .set({ createdAt: new Date("2026-02-01") })
        .where(eq(connectionGrants.id, second.id));
      const context = { ...input, responsibleUserId: "A" };
      expect(
        (
          await resolveManagedGitHubIdentitySelection(
            db,
            input.companyId,
            context,
          )
        ).grant?.id,
      ).toBe(second.id);
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "available",
        login: "A",
        source: "personal",
      });
      const connections = [first, second].map((row) => ({
        id: row.connectionId,
        config: { sourceTemplateKey: "github" },
      }));
      expect(
        await filterResolvedGitHubConnectionsForRun({
          db,
          ...context,
          connections,
        }),
      ).toEqual([connections[1]]);
      // A newer webhook on the old connection must not change the selected policy.
      await db
        .update(connectionGrants)
        .set({ updatedAt: new Date("2028-01-01") })
        .where(eq(connectionGrants.id, first.id));
      expect(
        (
          await resolveManagedGitHubIdentitySelection(
            db,
            input.companyId,
            context,
          )
        ).grant?.id,
      ).toBe(second.id);
      await db
        .update(connectionGrants)
        .set({ status: "revoked" })
        .where(eq(connectionGrants.id, second.id));
      expect(
        (
          await resolveManagedGitHubIdentitySelection(
            db,
            input.companyId,
            context,
          )
        ).grant?.id,
      ).toBe(first.id);
      await db
        .update(toolConnections)
        .set({ enabled: false })
        .where(eq(toolConnections.id, first.connectionId));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "unavailable",
        env: {},
      });
    });
    it("does not conflate missing GitHub account IDs or another agent's connection audience", async () => {
      const input = await seed();
      const first = await grant(input, "A");
      const duplicate = await grant(input, "A");
      await db
        .update(connectionGrants)
        .set({ providerTenant: null })
        .where(eq(connectionGrants.id, duplicate.id));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "unavailable",
        env: {},
      });
      await db
        .update(toolConnectionInstalls)
        .set({ targetId: randomUUID() })
        .where(eq(toolConnectionInstalls.connectionId, duplicate.connectionId));
      expect(
        (
          await resolveManagedGitHubIdentitySelection(db, input.companyId, {
            ...input,
            responsibleUserId: "A",
          })
        ).grant?.id,
      ).toBe(first.id);
      await switchTo(input, "B");
      expect((await resolveGitHubOperationCredentials(db, input)).env).toEqual(
        {},
      );
    });
    it.each([
      "missing-ref",
      "disabled-secret",
      "missing-secret",
      "wrong-owner",
      "disabled-definition",
      "no-repositories",
    ])(
      "ignores an incomplete newer duplicate when the same account has an eligible grant (%s)",
      async (problem) => {
        const input = await seed();
        const first = await grant(input, "A");
        const second = await grant(input, "A");
        await db
          .update(connectionGrants)
          .set({ createdAt: new Date("2026-01-01") })
          .where(eq(connectionGrants.id, first.id));
        await db
          .update(connectionGrants)
          .set({ createdAt: new Date("2026-02-01") })
          .where(eq(connectionGrants.id, second.id));
        if (problem === "missing-ref")
          await db
            .update(connectionGrants)
            .set({ credentialSecretRefs: [] })
            .where(eq(connectionGrants.id, second.id));
        if (problem === "disabled-secret")
          await db
            .update(companySecrets)
            .set({ status: "disabled" })
            .where(eq(companySecrets.id, second.secretId));
        if (problem === "disabled-definition")
          await db
            .update(userSecretDefinitions)
            .set({ status: "disabled" })
            .where(eq(userSecretDefinitions.id, second.definitionId));
        if (problem === "missing-secret")
          await db
            .delete(companySecrets)
            .where(eq(companySecrets.id, second.secretId));
        if (problem === "wrong-owner")
          await db
            .update(companySecrets)
            .set({ ownerUserId: "B" })
            .where(eq(companySecrets.id, second.secretId));
        if (problem === "no-repositories")
          await db
            .update(connectionGrants)
            .set({
              providerTenant: {
                github: {
                  userId: "A",
                  login: "A",
                  installationCount: 0,
                  repositoryCount: 0,
                  repositorySelection: "none",
                  installationIds: [],
                  installationOwnerLogins: [],
                },
              },
            })
            .where(eq(connectionGrants.id, second.id));
        expect(
          (
            await resolveManagedGitHubIdentitySelection(db, input.companyId, {
              ...input,
              responsibleUserId: "A",
            })
          ).grant?.id,
        ).toBe(first.id);
        expect(
          await resolveGitHubOperationCredentials(db, input),
        ).toMatchObject({ status: "available", login: "A" });
        const connections = [first, second].map((row) => ({
          id: row.connectionId,
          config: { sourceTemplateKey: "github" },
        }));
        expect(
          await filterResolvedGitHubConnectionsForRun({
            db,
            ...input,
            responsibleUserId: "A",
            connections,
          }),
        ).toEqual([connections[0]]);
      },
    );
    it("retains dedicated override semantics when the dedicated account has duplicate grants", async () => {
      const input = await seed();
      await grant(input, "A");
      const first = await grant(input, "robot", true);
      const second = await grant(input, "robot", true);
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "available",
        source: "dedicated",
        login: "robot",
      });
      await db
        .update(connectionGrants)
        .set({ status: "revoked" })
        .where(eq(connectionGrants.id, first.id));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "available",
        source: "dedicated",
        login: "robot",
      });
      await db
        .update(connectionGrants)
        .set({ status: "revoked" })
        .where(eq(connectionGrants.id, second.id));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "unavailable",
        source: "dedicated",
        env: {},
      });
    });
    it("honors dedicated overrides and never substitutes personal credentials when revoked or disabled", async () => {
      const input = await seed();
      await grant(input, "A");
      const dedicated = await grant(input, "robot", true);
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "available",
        source: "dedicated",
        login: "robot",
      });
      await db
        .update(connectionGrants)
        .set({ status: "revoked" })
        .where(eq(connectionGrants.id, dedicated.id));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "unavailable",
        source: "dedicated",
        env: {},
      });
      await db
        .update(connectionGrants)
        .set({ status: "active" })
        .where(eq(connectionGrants.id, dedicated.id));
      await db
        .update(toolConnections)
        .set({ enabled: false })
        .where(eq(toolConnections.id, dedicated.connectionId));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "unavailable",
        source: "dedicated",
        env: {},
      });
    });
    it("does not resolve the company default person's GitHub", async () => {
      const input = await seed();
      await grant(input, "A");
      await db
        .update(runIdentityContexts)
        .set({ cause: "company_default" })
        .where(eq(runIdentityContexts.runId, input.runId));
      expect((await resolveGitHubOperationCredentials(db, input)).env).toEqual(
        {},
      );
    });
    describe("Share with agents (standing delegation)", () => {
      async function companyDefault(input: Awaited<ReturnType<typeof seed>>) {
        await db
          .update(runIdentityContexts)
          .set({ cause: "company_default" })
          .where(eq(runIdentityContexts.runId, input.runId));
      }
      const share = (input: Awaited<ReturnType<typeof seed>>, grantId: string, user: string) =>
        db.insert(connectionGrantDelegations).values({
          companyId: input.companyId, grantId, agentId: input.agentId, createdByUserId: user,
        }).returning().then((rows) => rows[0]!);

      it("gives company_default work the grant shared with this agent and audits the delegation", async () => {
        const input = await seed();
        await grant(input, "A");
        const b = await grant(input, "B");
        await companyDefault(input);
        const delegation = await share(input, b.id, "B");
        const result = await resolveGitHubOperationCredentials(db, input);
        expect(result).toMatchObject({ status: "available", login: "B", source: "personal", grantId: b.id });
        expect(result.env.GH_TOKEN).toBe("test-token-B");
        const used = await db.select().from(toolAccessAuditEvents)
          .where(eq(toolAccessAuditEvents.companyId, input.companyId));
        expect(used).toEqual([expect.objectContaining({
          action: "connection_grant.delegation_used", actorType: "agent", actorId: input.agentId,
          connectionId: b.connectionId,
          details: expect.objectContaining({
            grantId: b.id, delegationId: delegation.id, grantOwnerUserId: "B",
            heartbeatRunId: input.runId, consumer: "git_credential",
          }),
        })]);
      });

      it("never uses an undelegated personal grant for company_default work and says how to share", async () => {
        const input = await seed();
        await grant(input, "A");
        const other = await seed();
        const otherGrant = await grant(other, "A");
        await companyDefault(input);
        // A delegation to another agent is not a delegation to this one.
        await share(other, otherGrant.id, "A");
        vault.resolveUserSecretValue.mockClear();
        expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
          status: "unavailable",
          env: {},
          reason: "No GitHub login is shared with this agent. In Apps, open GitHub and use Share with agents.",
        });
        expect(vault.resolveUserSecretValue).not.toHaveBeenCalled();
      });

      it("keeps human-caused runs on their responsible person's own grant", async () => {
        const input = await seed();
        const a = await grant(input, "A");
        const b = await grant(input, "B");
        await share(input, b.id, "B");
        expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({ status: "available", login: "A", grantId: a.id });
        expect(await db.select().from(toolAccessAuditEvents)
          .where(eq(toolAccessAuditEvents.companyId, input.companyId))).toEqual([]);
      });

      it("falls back to the shared grant when the responsible person has no GitHub grant, and audits it", async () => {
        const input = await seed();
        const b = await grant(input, "B");
        const delegation = await share(input, b.id, "B");
        await switchTo(input, "C");
        const result = await resolveGitHubOperationCredentials(db, input);
        expect(result).toMatchObject({ status: "available", login: "B", grantId: b.id });
        expect(result.env.GH_TOKEN).toBe("test-token-B");
        expect(await db.select().from(toolAccessAuditEvents)
          .where(eq(toolAccessAuditEvents.companyId, input.companyId))).toEqual([expect.objectContaining({
          action: "connection_grant.delegation_used",
          details: expect.objectContaining({
            delegationId: delegation.id, grantOwnerUserId: "B", responsibleUserId: "C", personFallback: true,
          }),
        })]);
        await db.insert(authUsers).values(["B", "C"].map((id) => ({
          id, name: id === "B" ? "John Owner" : "Ben Person", email: `${id}-${input.companyId}@example.test`,
          createdAt: new Date(), updatedAt: new Date(),
        }))).onConflictDoNothing();
        const access = await resolveHeartbeatGitHubAccess(db, {
          ...input, cause: "instruction", responsibleUserId: "C", trustKind: "standard", environmentDriver: "local",
        });
        expect(access.githubSelection.grant?.id).toBe(b.id);
        expect(access.githubAccessNote).toEqual({
          message: "GitHub: using shared access delegated by John Owner because Ben Person has no GitHub connection",
          grantOwnerUserId: "B", responsibleUserId: "C", grantId: b.id,
        });
      });

      it("names both fixes when the responsible person has no grant and nothing is shared", async () => {
        const input = await seed();
        await grant(input, "B");
        await switchTo(input, "C");
        vault.resolveUserSecretValue.mockClear();
        const result = await resolveGitHubOperationCredentials(db, input);
        expect(result.status).toBe("unavailable");
        expect(result.env).toEqual({});
        expect(result.reason).toContain("Connect your own GitHub in Apps (Connect as me), or ask the GitHub owner to share access with this agent");
        expect(vault.resolveUserSecretValue).not.toHaveBeenCalled();
      });

      it("never uses a revoked delegation for a person with no grant", async () => {
        const input = await seed();
        const b = await grant(input, "B");
        const delegation = await share(input, b.id, "B");
        // Revoking Share with agents deletes the delegation row.
        await db.delete(connectionGrantDelegations).where(eq(connectionGrantDelegations.id, delegation.id));
        await switchTo(input, "C");
        const access = await resolveHeartbeatGitHubAccess(db, {
          ...input, cause: "instruction", responsibleUserId: "C", trustKind: "standard", environmentDriver: "local",
        });
        expect(access.githubSelection.grant).toBeUndefined();
        expect(access.githubAccessNote).toBeNull();
        expect((await resolveGitHubOperationCredentials(db, input)).env).toEqual({});
      });

      it("never uses a shared grant that was revoked for a person with no grant", async () => {
        const input = await seed();
        const b = await grant(input, "B");
        await share(input, b.id, "B");
        await db.update(connectionGrants).set({ status: "revoked" }).where(eq(connectionGrants.id, b.id));
        await switchTo(input, "C");
        expect((await resolveGitHubOperationCredentials(db, input)).env).toEqual({});
      });

      it("lets a dedicated agent grant win over a shared personal grant", async () => {
        const input = await seed();
        const a = await grant(input, "A");
        await grant(input, "robot", true);
        await companyDefault(input);
        await share(input, a.id, "A");
        expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({ status: "available", source: "dedicated", login: "robot" });
      });

      it("names the accounts when grants for different GitHub accounts are shared with one agent", async () => {
        const input = await seed();
        const a = await grant(input, "A");
        const b = await grant(input, "B");
        await companyDefault(input);
        await share(input, a.id, "A");
        await share(input, b.id, "B");
        expect((await resolveGitHubOperationCredentials(db, input)).reason)
          .toBe("More than one GitHub login is shared with this agent (A, B). In Apps, keep Share with agents on for one GitHub account only.");
      });

      it("falls back instead of failing when the only shared grant has no OAuth token", async () => {
        const input = await seed();
        const a = await grant(input, "A");
        await db.update(connectionGrants).set({
          credentialSecretRefs: [{ secretId: a.secretId, configPath: "credentials.authorization" }],
          providerTenant: {},
        }).where(eq(connectionGrants.id, a.id));
        await companyDefault(input);
        await share(input, a.id, "A");
        expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({ status: "absent", env: {} });
      });

      it("still withholds a shared grant from low-trust work", async () => {
        const input = await seed();
        const a = await grant(input, "A");
        await companyDefault(input);
        await share(input, a.id, "A");
        await db.update(issues).set({ sourceTrust: {
          preset: LOW_TRUST_REVIEW_PRESET, disposition: "quarantined", sourceIssueId: input.issueId,
        } }).where(eq(issues.id, input.issueId));
        vault.resolveUserSecretValue.mockClear();
        expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
          status: "unavailable", env: {}, reason: expect.stringContaining("low-trust"),
        });
        expect(vault.resolveUserSecretValue).not.toHaveBeenCalled();
      });
    });
    it("heartbeat permits host fallback for a grant with a token but no usable GitHub details", async () => {
      const input = await seed();
      const a = await grant(input, "A");
      await db.update(toolConnections).set({
        config: { sourceTemplateKey: "github", oauth: { connectorProfile: "github.other" } },
      }).where(eq(toolConnections.id, a.connectionId));
      await db.update(connectionGrants).set({ providerTenant: {} }).where(eq(connectionGrants.id, a.id));
      for (const environmentDriver of ["local", "ssh", "daytona"]) {
        for (const trustKind of ["standard", "low_trust_review"]) {
          const result = await resolveHeartbeatGitHubAccess(db, {
            ...input, cause: "instruction", responsibleUserId: "A", trustKind, environmentDriver,
          });
          expect(result.githubSelection).toEqual({ configured: false });
          expect(result.useHostGitHub).toBe(trustKind === "standard" && environmentDriver !== "daytona");
        }
      }
      // MCP still selects this OAuth token without needing git account metadata.
      expect(await resolveManagedGitHubIdentitySelection(db, input.companyId, {
        agentId: input.agentId, responsibleUserId: "A", allowStandingDelegation: false,
      })).toMatchObject({ configured: true, grant: { id: a.id } });
    });

    it.each(["revoked", "disabled"])("heartbeat does not bypass a %s managed identity with missing details", async (state) => {
      const input = await seed();
      const a = await grant(input, "A");
      await db.update(toolConnections).set({
        config: { sourceTemplateKey: "github", oauth: { connectorProfile: "github.other" } },
        enabled: state !== "disabled",
      }).where(eq(toolConnections.id, a.connectionId));
      await db.update(connectionGrants).set({
        providerTenant: {}, status: state === "revoked" ? "revoked" : "active",
      }).where(eq(connectionGrants.id, a.id));
      const result = await resolveHeartbeatGitHubAccess(db, {
        ...input, cause: "instruction", responsibleUserId: "A", trustKind: "standard", environmentDriver: "local",
      });
      expect(result.useHostGitHub).toBe(false);
      expect(result.githubSelection).toMatchObject({ configured: true, error: expect.any(String) });
    });

    it("treats a token-only GitHub connection as no managed identity so git can fall back", async () => {
      const input = await seed();
      const applicationId = randomUUID(),
        connectionId = randomUUID();
      await db.insert(toolApplications).values({
        id: applicationId,
        companyId: input.companyId,
        name: applicationId,
        type: "mcp_http",
      });
      await db.insert(toolConnections).values({
        id: connectionId,
        companyId: input.companyId,
        applicationId,
        name: "GitHub PAT",
        uid: connectionId,
        transport: "mcp_remote",
        status: "active",
        enabled: true,
        credentialPolicy: "shared",
        config: { sourceTemplateKey: "github", connectionMethodKey: "mcp-key" },
      });
      await db.insert(toolConnectionInstalls).values({
        companyId: input.companyId,
        connectionId,
        targetType: "company",
        targetId: input.companyId,
      });
      await db.insert(connectionGrants).values({
        companyId: input.companyId,
        connectionId,
        kind: "organization",
        status: "active",
        isDefault: true,
        credentialSecretRefs: [
          { secretId: randomUUID(), configPath: "credentials.authorization" },
        ],
      });
      expect(
        await resolveManagedGitHubIdentitySelection(db, input.companyId, {
          agentId: input.agentId,
          responsibleUserId: "A",
        }),
      ).toEqual({ configured: false });
      // "absent" lets the git provider use the company secret / server env
      // fallback instead of failing every run closed.
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "absent",
        env: {},
      });
    });
    it("falls back instead of failing when a person-started run's only grant has no OAuth token", async () => {
      const input = await seed();
      const pasted = await grant(input, "A");
      await db.update(connectionGrants).set({
        credentialSecretRefs: [{ secretId: pasted.secretId, configPath: "credentials.authorization" }],
        providerTenant: {},
      }).where(eq(connectionGrants.id, pasted.id));
      // Same selection the heartbeat uses to decide on the host `gh` fallback.
      expect(
        await resolveManagedGitHubIdentitySelection(db, input.companyId, {
          agentId: input.agentId,
          responsibleUserId: "A",
          requireGitToken: true,
        }),
      ).toEqual({ configured: false });
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "absent",
        env: {},
      });
    });
    it("uses the person's OAuth grant when they also have a token-only grant", async () => {
      const input = await seed();
      await grant(input, "A");
      const pasted = await grant(input, "A");
      await db.update(connectionGrants).set({
        credentialSecretRefs: [{ secretId: pasted.secretId, configPath: "credentials.authorization" }],
        providerTenant: {},
      }).where(eq(connectionGrants.id, pasted.id));
      const result = await resolveGitHubOperationCredentials(db, input);
      expect(result).toMatchObject({ status: "available", login: "A", source: "personal" });
      expect(result.env.GH_TOKEN).toBe("test-token-A");
    });
    it.each([false, true])(
      "withholds sponsor and dedicated credentials from every low-trust policy source (dedicated=%s)",
      async (dedicated) => {
        for (const source of [
          "issue",
          "run",
          "agent",
          "project",
          "quarantined",
          "invalid",
          "missing_issue",
        ] as const) {
          const input = await seed();
          await grant(input, "A");
          if (dedicated) await grant(input, "robot", true);
          // Sponsor attribution is deliberately retained: it must not become a
          // credential grant just because the shared agent was dispatched for them.
          await db
            .update(issues)
            .set({
              originKind: "chat_channel",
              responsibleUserId: "A",
              createdByUserId: "A",
            })
            .where(eq(issues.id, input.issueId));
          const policy = {
            authorizationPolicy: {
              trustPreset: LOW_TRUST_REVIEW_PRESET,
              trustBoundary: {
                mode: LOW_TRUST_REVIEW_PRESET,
                companyId: input.companyId,
                rootIssueId: input.issueId,
                issueIds: [input.issueId],
                allowedAgentIds: [input.agentId],
                allowedToolClasses: ["git.read", "github.pr.read"],
              },
            },
          };
          if (source === "issue")
            await db
              .update(issues)
              .set({ executionPolicy: policy })
              .where(eq(issues.id, input.issueId));
          if (source === "run")
            await db
              .update(heartbeatRuns)
              .set({
                contextSnapshot: {
                  issueId: input.issueId,
                  executionPolicy: policy,
                },
              })
              .where(eq(heartbeatRuns.id, input.runId));
          if (source === "agent")
            await db
              .update(agents)
              .set({ permissions: policy })
              .where(eq(agents.id, input.agentId));
          if (source === "project") {
            const projectId = randomUUID();
            await db.insert(projects).values({
              id: projectId,
              companyId: input.companyId,
              name: "Restricted",
              executionWorkspacePolicy: policy,
            });
            await db
              .update(issues)
              .set({ projectId })
              .where(eq(issues.id, input.issueId));
          }
          if (source === "quarantined")
            await db
              .update(issues)
              .set({
                sourceTrust: {
                  preset: LOW_TRUST_REVIEW_PRESET,
                  disposition: "quarantined",
                  sourceIssueId: input.issueId,
                },
              })
              .where(eq(issues.id, input.issueId));
          if (source === "invalid")
            await db
              .update(heartbeatRuns)
              .set({
                contextSnapshot: {
                  issueId: input.issueId,
                  executionPolicy: {
                    authorizationPolicy: { trustPreset: "unknown" },
                  },
                },
              })
              .where(eq(heartbeatRuns.id, input.runId));
          if (source === "missing_issue")
            await db
              .update(heartbeatRuns)
              .set({ contextSnapshot: { issueId: randomUUID() } })
              .where(eq(heartbeatRuns.id, input.runId));
          vault.resolveSecretValue.mockClear();
          vault.resolveUserSecretValue.mockClear();
          expect(
            await resolveGitHubOperationCredentials(db, input),
            source,
          ).toMatchObject({
            status: "unavailable",
            env: {},
            reason: expect.stringContaining("low-trust"),
          });
          expect(vault.resolveSecretValue, source).not.toHaveBeenCalled();
          expect(vault.resolveUserSecretValue, source).not.toHaveBeenCalled();
          const [history] = await db
            .select()
            .from(runIdentityContexts)
            .where(eq(runIdentityContexts.runId, input.runId));
          expect(history.github, source).toMatchObject({
            status: "unavailable",
          });
          expect(JSON.stringify(history), source).not.toContain("test-token-");
        }
      },
    );
    it("rechecks a taskless run's current project policy before exporting credentials", async () => {
      const input = await seed();
      await grant(input, "A");
      const projectId = randomUUID();
      await db.insert(projects).values({
        id: projectId,
        companyId: input.companyId,
        name: "Taskless project",
      });
      await db
        .update(heartbeatRuns)
        .set({ contextSnapshot: { projectId } })
        .where(eq(heartbeatRuns.id, input.runId));
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "available",
        login: "A",
      });
      await db
        .update(projects)
        .set({
          executionWorkspacePolicy: {
            authorizationPolicy: {
              trustPreset: LOW_TRUST_REVIEW_PRESET,
              trustBoundary: {
                mode: LOW_TRUST_REVIEW_PRESET,
                companyId: input.companyId,
                projectIds: [projectId],
                allowedAgentIds: [input.agentId],
              },
            },
          },
        })
        .where(eq(projects.id, projectId));
      vault.resolveSecretValue.mockClear();
      vault.resolveUserSecretValue.mockClear();
      expect(await resolveGitHubOperationCredentials(db, input)).toMatchObject({
        status: "unavailable",
        env: {},
      });
      expect(vault.resolveSecretValue).not.toHaveBeenCalled();
      expect(vault.resolveUserSecretValue).not.toHaveBeenCalled();
    });

    it("fails closed for missing or malformed bound task/project references", async () => {
      const input = await seed();
      await grant(input, "A");
      for (const contextSnapshot of [
        { projectId: randomUUID() },
        { projectId: "" },
        { projectId: false },
        { issueId: "" },
        { issueId: false },
      ]) {
        await db
          .update(heartbeatRuns)
          .set({ contextSnapshot })
          .where(eq(heartbeatRuns.id, input.runId));
        vault.resolveUserSecretValue.mockClear();
        if (Object.hasOwn(contextSnapshot, "issueId")) {
          await expect(
            resolveGitHubOperationCredentials(db, input),
          ).rejects.toMatchObject({
            status: 403,
            message: "Run task identity is invalid",
          });
        } else {
          expect(
            await resolveGitHubOperationCredentials(db, input),
          ).toMatchObject({ status: "unavailable", env: {} });
        }
        expect(vault.resolveUserSecretValue).not.toHaveBeenCalled();
      }
    });

    it("reuses a session broker across runs while rechecking live-run identity and revocation", async () => {
      const input = await seed();
      await grant(input, "A");
      await grant(input, "B");
      const broker = await createNativeGitHubAccess({
        scope: input, target: null, cwd: process.cwd(), env: { PATH: process.env.PATH },
        resolveCredentials: (binding) => resolveGitHubOperationCredentials(db, binding),
      });
      const post = () => fetch(`${broker.env.GSAM_GITHUB_BROKER_URL}/runtime-tools/github/credentials`, {
        method: "POST", headers: { authorization: `Bearer ${broker.env.GSAM_GITHUB_BRIDGE_TOKEN}` },
      });
      try {
        const releaseA = broker.activate(input);
        const a = await post();
        expect(a.status).toBe(200);
        expect((await a.json()).login).toBe("A");
        await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, input.runId));
        // Even a delayed controller release cannot authorize a finished DB run.
        expect((await post()).status).toBe(403);
        releaseA();
        const next = { ...input, runId: randomUUID() };
        await db.insert(heartbeatRuns).values({ id: next.runId, companyId: next.companyId, agentId: next.agentId, status: "running", contextSnapshot: { issueId: input.issueId } });
        await initializeRunIdentity(db, { companyId: input.companyId, runId: next.runId, responsibleUserId: "B", cause: "instruction" });
        broker.activate(next);
        const b = await post();
        expect(b.status).toBe(200);
        expect((await b.json()).login).toBe("B");
        await db.update(connectionGrants).set({ status: "revoked" }).where(eq(connectionGrants.companyId, input.companyId));
        const revoked = await post();
        expect((await revoked.json()).env).toEqual({});
      } finally { await broker.stop(); }
    });

    it("requires a run-scoped runtime capability and never accepts browser authentication or supplied identities", async () => {
      const input = await seed();
      await grant(input, "A");
      const app = express();
      app.use(express.json());
      app.use(runtimeConnectionIntentRoutes(db));
      app.use(errorHandler);
      const tokenInput = {
        ...input,
        responsibleUserId: "A",
        scope: "github_credentials" as const,
      };
      const token = createRuntimeToolsToken(tokenInput)!.token;
      const post = () => request(app).post("/runtime-tools/github/credentials");
      const a = await post()
        .set("Authorization", `Bearer ${token}`)
        .send({ responsibleUserId: "B" });
      expect(
        (
          await post()
            .set("Authorization", `Bearer ${token}`)
            .set("Sec-Fetch-Mode", "cors")
        ).status,
      ).toBe(200);
      expect(a.status).toBe(200);
      expect(a.body.login).toBe("A");
      expect(a.headers["cache-control"]).toBe("no-store");
      for (const [header, value] of [
        ["Origin", "http://127.0.0.1"],
        ["Cookie", "session=test"],
        ["Sec-Fetch-Site", "same-origin"],
      ]) {
        expect(
          (
            await post()
              .set("Authorization", `Bearer ${token}`)
              .set(header!, value!)
          ).status,
        ).toBe(403);
      }
      const wrongScope = createRuntimeToolsToken({
        ...tokenInput,
        scope: "connection_intents",
      })!.token;
      expect(
        (await post().set("Authorization", `Bearer ${wrongScope}`)).status,
      ).toBe(401);
      const wrongAgent = createRuntimeToolsToken({
        ...tokenInput,
        agentId: randomUUID(),
      })!.token;
      expect(
        (await post().set("Authorization", `Bearer ${wrongAgent}`)).status,
      ).toBe(403);
      // The runner bridge replaces Authorization, but forwards the separate run capability.
      expect(
        (
          await post()
            .set("Authorization", "Bearer bridge-host-token")
            .set("x-paperclip-github-capability", token)
        ).status,
      ).toBe(200);
      await switchTo(input, "B");
      const b = await post().set("Authorization", `Bearer ${token}`);
      expect(b.status).toBe(200);
      expect(b.body.env).toEqual({});
      await db
        .update(heartbeatRuns)
        .set({ status: "succeeded" })
        .where(eq(heartbeatRuns.id, input.runId));
      expect(
        (await post().set("Authorization", `Bearer ${token}`)).status,
      ).toBe(403);
    });


    it.each(["person", "agent"])("Flint controlled credential and local remote: %s token-only fallback", async (starter) => {
      const input = await seed();
      const a = await grant(input, "A");
      await db.update(connectionGrants).set({
        credentialSecretRefs: [{secretId:a.secretId,configPath:"credentials.authorization"}], providerTenant:{}
      }).where(eq(connectionGrants.id,a.id));
      if(starter==="agent") {
        await db.update(runIdentityContexts).set({cause:"company_default"}).where(eq(runIdentityContexts.runId,input.runId));
        await db.insert(connectionGrantDelegations).values({companyId:input.companyId,grantId:a.id,agentId:input.agentId,createdByUserId:"A"});
      }
      const dependencies = {
        secrets: {getByName: async (company:string) => {expect(company).toBe(input.companyId); return {id:a.secretId};},
          resolveSecretValue:async(company:string)=>{expect(company).toBe(input.companyId);return "synthetic-fallback-only";}},
        env: {}
      };
      const provider=createGitRemoteAuthProvider(db,input.companyId,{...input,heartbeatRunId:input.runId,responsibleUserId:starter==="person"?"A":null},dependencies);
      const auth=await provider("https://github.com/synthetic/repo.git");
      expect(auth?.env.GSAM_GIT_TOKEN).toBe("synthetic-fallback-only");
      const dir=mkdtempSync(join(process.env.GSAM_RUN_SCRATCH_DIR ?? tmpdir(), "git-probe-"));
      const base={PATH:"/usr/bin:/bin",GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_SYSTEM:"/dev/null",GIT_TERMINAL_PROMPT:"0"};
      const git=(args:string[],env:Record<string,string>=base,stdin?:string)=>spawnSync("/usr/bin/git",args,{cwd:dir,env,input:stdin,encoding:"utf8"});
      try {
        const fill=git(["credential","fill"],{...base,...auth!.env},"protocol=https\nhost=github.com\n\n");
        expect(fill.status,fill.stderr).toBe(0);
        expect(fill.stdout).toContain("password=synthetic-fallback-only");
        const denied=git(["credential","fill"],{...base,...auth!.env},"protocol=http\nhost=127.0.0.1\n\n".replaceAll("\\n","\n"));
        expect(denied.status).not.toBe(0);
        expect(denied.stdout).not.toContain("synthetic-fallback-only");
        expect(git(["init","--bare","remote.git"]).status).toBe(0);
        expect(git(["init","client"]).status).toBe(0);
        expect(git(["-C","client","-c","user.name=Flint","-c","user.email=flint@example.test","commit","--allow-empty","-m","synthetic"]).status).toBe(0);
        expect(git(["-C","client","push","../remote.git","HEAD:refs/heads/check"],{...base,...auth!.env}).status).toBe(0);
        console.log("FLINT",starter,"credential fill PASS; localhost credential denial PASS; local bare push PASS");
        await db.update(issues).set({sourceTrust:{preset:LOW_TRUST_REVIEW_PRESET,disposition:"quarantined",sourceIssueId:input.issueId}}).where(eq(issues.id,input.issueId));
        const deniedAuth=await provider("https://github.com/synthetic/repo.git");
        expect(deniedAuth?.env.GSAM_GIT_TOKEN).toBe("");
        console.log("FLINT",starter,"low-trust fallback withheld PASS");
      } finally {rmSync(dir,{recursive:true,force:true});}
    });


    it.each([
      ["person", "grant"], ["agent", "grant"],
      ["person", "mcp-key"], ["agent", "mcp-key"],
    ])("Flint no fallback gives actionable guidance: %s %s", async(starter, method)=>{
      const input=await seed(); const a=await grant(input,"A");
      await db.update(connectionGrants).set({credentialSecretRefs:[{secretId:a.secretId,configPath:"credentials.authorization"}],providerTenant:{}}).where(eq(connectionGrants.id,a.id));
      if(starter==="agent"){
        await db.update(runIdentityContexts).set({cause:"company_default"}).where(eq(runIdentityContexts.runId,input.runId));
        await db.insert(connectionGrantDelegations).values({companyId:input.companyId,grantId:a.id,agentId:input.agentId,createdByUserId:"A"});
      }
      const provider=createGitRemoteAuthProvider(db,input.companyId,{...input,heartbeatRunId:input.runId,responsibleUserId:starter==="person"?"A":null},
        {secrets:{getByName:async()=>null,resolveSecretValue:async()=>{throw Error("must not read");}},env:{}});
      if (method === "mcp-key") {
        await db.update(toolConnections).set({
          config: { sourceTemplateKey: "github", connectionMethodKey: "mcp-key" },
        }).where(eq(toolConnections.id, a.connectionId));
      }
      const auth=await provider("https://github.com/synthetic/repo.git");
      expect(auth).toBeNull();
      const remote=createServer((_req,res)=>{res.writeHead(401,{"www-authenticate":'Basic realm="synthetic"'});res.end();});
      await new Promise<void>(resolve=>remote.listen(0,"127.0.0.1",resolve));
      const broker = await createNativeGitHubAccess({
        scope: input, target: null, cwd: process.cwd(), env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
        resolveCredentials: (binding) => resolveGitHubOperationCredentials(db, binding),
      });
      broker.activate(input);
      try{
        const port=(remote.address() as { port: number }).port;
        const result=await promisify(execFile)(`${broker.env.GSAM_GITHUB_LAUNCHER_DIR}/git`,["ls-remote",`http://127.0.0.1:${port}/synthetic.git`],{
          env:{PATH:`${dirname(process.execPath)}:/usr/bin:/bin`,GIT_CONFIG_GLOBAL:"/dev/null",GIT_CONFIG_SYSTEM:"/dev/null",GIT_TERMINAL_PROMPT:"0",...broker.env}
        }).then(r=>({stderr:r.stderr,code:0}),e=>({stderr:e.stderr,code:e.code}));
        expect(result.code).not.toBe(0);
        expect(result.stderr).toContain("cannot supply git credentials");
        expect(result.stderr).toContain("Agents cannot push with a GitHub personal access token");
        const summary=await resolveGitHubOperationCredentials(db,input);
        expect(summary).toMatchObject({ status: "absent", env: {} });
        expect(summary.reason).toContain("cannot supply git credentials");
        expect(summary.reason).toContain("Add account, then Use this connection as an agent tool");
        expect({reason:summary.reason,stderr:result.stderr}).toEqual(expect.objectContaining({
          reason:expect.stringMatching(/Apps|connect.*GitHub|configure.*token|share/i)
        }));
      }finally{await broker.stop(); await new Promise<void>(resolve=>remote.close(()=>resolve()));}
    });

    // Live, 4 Oct 2026: nine refusals in the second a run ended. The provider
    // was still running `git status` as it exited. The refusal and the log
    // must say the run had ended, and name the run.
    it("explains a refusal for a run that has already ended", async () => {
      const input = await seed();
      await grant(input, "A");
      const app = express();
      app.use(express.json());
      app.use(runtimeConnectionIntentRoutes(db));
      app.use(errorHandler);
      const token = createRuntimeToolsToken({
        ...input,
        responsibleUserId: "A",
        scope: "github_credentials",
      })!.token;
      await db
        .update(heartbeatRuns)
        .set({ status: "succeeded" })
        .where(eq(heartbeatRuns.id, input.runId));
      const info = vi.spyOn(logger, "info");
      try {
        const refused = await request(app)
          .post("/runtime-tools/github/credentials")
          .set("Authorization", `Bearer ${token}`);
        expect(refused.status).toBe(403);
        expect(refused.body).toMatchObject({
          error: "Credential acquisition requires this agent's active run",
          code: "run_not_active",
        });
        expect(JSON.stringify(refused.body)).not.toContain(token);
        const logged = info.mock.calls.find(([, message]) =>
          String(message).startsWith("GitHub credentials refused"));
        expect(logged?.[0]).toEqual({
          runId: input.runId,
          agentId: input.agentId,
          status: 403,
          code: "run_not_active",
          reason: "Credential acquisition requires this agent's active run",
        });
        expect(logged?.[1]).toContain("the run had already ended");
        expect(JSON.stringify(logged)).not.toContain(token);
        expect(vault.resolveUserSecretValue).not.toHaveBeenCalledWith(
          input.companyId, expect.anything(), expect.objectContaining({ heartbeatRunId: input.runId }),
        );
      } finally {
        info.mockRestore();
      }
    });
  },
);
