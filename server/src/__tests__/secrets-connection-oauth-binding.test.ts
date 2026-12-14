import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agents,
  companies,
  companyMemberships,
  connectionGrants,
  createDb,
  toolApplications,
  toolConnections,
} from "@greatstone/db";
import { connectionOAuthTokenReadAllowed, secretService } from "../services/secrets.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

// Ported from upstream d880ef9f73 (#24550) and 295976c396 (#24554). This tree
// has no `systemPurpose` column, so the tag, list-hiding and backfill tests do
// not apply; a token is found by the connection or grant that references it.

describe("connectionOAuthTokenReadAllowed", () => {
  const tool = { consumerType: "tool_connection", consumerId: "connection-1" };
  const gitCredential = { consumerType: "system", consumerId: "workspace-git-credential" };
  const probe = { consumerType: "system", consumerId: "environment-probe-config" };
  const agent = { consumerType: "agent", consumerId: "agent-1" };
  const agentApi = { consumerType: "agent_api", consumerId: "agent-1" };
  it.each([
    [[undefined], true],
    [[tool], true],
    [[tool, tool], true],
    [[gitCredential], true],
    [[probe], false],
    [[agent, agentApi], false],
    [[tool, agentApi], false],
    [[{ consumerType: "environment", consumerId: "env-1" }], false],
    [[{ consumerType: "plugin", consumerId: "plugin-1" }], false],
  ] as const)("consumers %j -> %s", (consumers, expected) => {
    expect(connectionOAuthTokenReadAllowed(consumers)).toBe(expected);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("connection OAuth token secrets", () => {
  let stopDb: (() => Promise<void>) | null = null;
  let db!: ReturnType<typeof createDb>;
  const previousKeyFile = process.env.GSAM_SECRETS_MASTER_KEY_FILE;
  const secretsTmpDir = path.join(os.tmpdir(), `gsam-connection-oauth-binding-${randomUUID()}`);

  beforeAll(async () => {
    mkdirSync(secretsTmpDir, { recursive: true });
    process.env.GSAM_SECRETS_MASTER_KEY_FILE = path.join(secretsTmpDir, "master.key");
    const started = await startEmbeddedPostgresTestDatabase("connection-oauth-binding");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
  }, 30_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 1 });
    await stopDb?.();
    if (previousKeyFile === undefined) delete process.env.GSAM_SECRETS_MASTER_KEY_FILE;
    else process.env.GSAM_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(secretsTmpDir, { recursive: true, force: true });
  });

  async function seed() {
    const companyId = randomUUID();
    const agentId = randomUUID();
    await db.insert(companies).values({
      id: companyId, name: "Connection OAuth", issuePrefix: `C${companyId.slice(0, 7)}`.toUpperCase(), status: "active",
    });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Worker", role: "engineer", adapterType: "codex_local",
      adapterConfig: {}, permissions: {}, status: "idle",
    });
    const [application] = await db.insert(toolApplications).values({
      companyId, name: "Workspace app", type: "rest_api",
    }).returning();
    const [connection] = await db.insert(toolConnections).values({
      companyId, applicationId: application!.id, name: "Workspace", uid: `workspace-${randomUUID()}`,
      transport: "rest_api", authKind: "api_key",
    }).returning();
    return { companyId, agentId, connectionId: connection!.id };
  }

  async function createSecret(companyId: string, name: string, value: string) {
    return secretService(db).create(companyId, {
      name, key: `${name.toLowerCase().replaceAll(" ", "_")}_${randomUUID().slice(0, 8)}`, provider: "local_encrypted", value,
    });
  }

  it("refuses to bind an organization grant's OAuth tokens to an agent", async () => {
    const { companyId, agentId, connectionId } = await seed();
    const svc = secretService(db);
    const access = await createSecret(companyId, "Access", "fixture-access-value");
    const refresh = await createSecret(companyId, "Refresh", "fixture-refresh-value");
    const ordinary = await createSecret(companyId, "Ordinary", "fixture-ordinary-value");
    await db.insert(connectionGrants).values({
      companyId, connectionId, kind: "organization", isDefault: true,
      credentialSecretRefs: [
        { secretId: access.id, versionSelector: "latest", configPath: "oauth.access_token", required: true },
        { secretId: refresh.id, versionSelector: "latest", configPath: "oauth.refresh_token", required: false },
      ],
    });

    for (const secret of [access, refresh]) {
      await expect(svc.createBinding({ companyId, secretId: secret.id, targetType: "agent", targetId: agentId,
        configPath: "env.SIGN_IN_TOKEN" })).rejects.toMatchObject({ status: 403 });
      await expect(svc.normalizeAdapterConfigForPersistence(companyId, {
        env: { SIGN_IN_TOKEN: { type: "secret_ref", secretId: secret.id, version: "latest" } },
      })).rejects.toMatchObject({ status: 403 });
      await expect(svc.syncSecretRefsForTarget(companyId, { targetType: "plugin", targetId: randomUUID() },
        [{ secretId: secret.id, configPath: "config.apiKey" }])).rejects.toMatchObject({ status: 403 });
      await expect(svc.replaceSecretRefsForInstanceTarget({ targetType: "environment", targetId: randomUUID() },
        [{ secretId: secret.id, configPath: "config.apiKey" }])).rejects.toMatchObject({ status: 403 });
    }
    await expect(svc.createBinding({ companyId, secretId: ordinary.id, targetType: "agent", targetId: agentId,
      configPath: "env.ORDINARY" })).resolves.toBeTruthy();
  });

  it("refuses to bind OAuth tokens that a connection stores directly", async () => {
    const { companyId, agentId, connectionId } = await seed();
    const svc = secretService(db);
    const access = await createSecret(companyId, "Direct access", "fixture-direct-value");
    await db.update(toolConnections).set({
      credentialSecretRefs: [{ secretId: access.id, versionSelector: "latest", configPath: "oauth.access_token", required: true }],
    }).where(eq(toolConnections.id, connectionId));
    await expect(svc.createBinding({ companyId, secretId: access.id, targetType: "agent", targetId: agentId,
      configPath: "env.SIGN_IN_TOKEN" })).rejects.toMatchObject({ status: 403 });
  });

  it("keeps a connection's non-token credentials bindable", async () => {
    const { companyId, agentId, connectionId } = await seed();
    const svc = secretService(db);
    const clientSecret = await createSecret(companyId, "Client secret", "fixture-client-secret");
    await db.insert(connectionGrants).values({
      companyId, connectionId, kind: "organization",
      credentialSecretRefs: [{ secretId: clientSecret.id, versionSelector: "latest", configPath: "oauth.client_secret" }],
    });
    await expect(svc.createBinding({ companyId, secretId: clientSecret.id, targetType: "agent", targetId: agentId,
      configPath: "env.CLIENT_SECRET" })).resolves.toBeTruthy();
  });

  it("stops an agent binding that existed before the token joined a connection", async () => {
    const { companyId, agentId, connectionId } = await seed();
    const svc = secretService(db);
    const access = await createSecret(companyId, "Old binding", "fixture-old-binding");
    await svc.createBinding({ companyId, secretId: access.id, targetType: "agent", targetId: agentId,
      configPath: "env.SIGN_IN_TOKEN" });
    const agentContext = {
      consumerType: "agent" as const, consumerId: agentId, configPath: "env.SIGN_IN_TOKEN", actorType: "agent" as const, actorId: agentId,
    };
    await expect(svc.resolveSecretValue(companyId, access.id, "latest", agentContext)).resolves.toBe("fixture-old-binding");

    await db.insert(connectionGrants).values({
      companyId, connectionId, kind: "organization",
      credentialSecretRefs: [{ secretId: access.id, versionSelector: "latest", configPath: "oauth.access_token" }],
    });
    await expect(svc.resolveSecretValue(companyId, access.id, "latest", agentContext)).rejects.toMatchObject({
      status: 403, details: { code: "secret_connection_oauth" },
    });
    await expect(svc.resolveSecretValue(companyId, access.id, "latest", {
      accessContext: { consumerType: "tool_connection", consumerId: connectionId, configPath: "oauth.access_token", actorType: "system", actorId: null },
    })).resolves.toBe("fixture-old-binding");
  });

  it("refuses user-directed system reads of a connection's OAuth token", async () => {
    const { companyId, connectionId } = await seed();
    const svc = secretService(db);
    const access = await createSecret(companyId, "Probe access", "fixture-probe-value");
    const ordinary = await createSecret(companyId, "Probe ordinary", "fixture-probe-ordinary");
    await db.insert(connectionGrants).values({
      companyId, connectionId, kind: "organization",
      credentialSecretRefs: [{ secretId: access.id, versionSelector: "latest", configPath: "oauth.access_token" }],
    });
    const probeContext = { consumerType: "system" as const, consumerId: "environment-probe-config", actorType: "system" as const, actorId: null };
    await expect(svc.resolveSecretValue(companyId, access.id, "latest", { accessContext: probeContext }))
      .rejects.toMatchObject({ status: 403 });
    await expect(svc.resolveSecretValue(companyId, ordinary.id, "latest", { accessContext: probeContext }))
      .resolves.toBe("fixture-probe-ordinary");
    await expect(svc.resolveSecretValue(companyId, access.id, "latest", {
      accessContext: { consumerType: "system", consumerId: "workspace-git-credential", actorType: "system", actorId: null },
    })).resolves.toBe("fixture-probe-value");
    await expect(svc.resolveSecretValue(companyId, access.id, "latest", {
      accessContext: { consumerType: "tool_connection", consumerId: connectionId, configPath: "oauth.access_token", actorType: "system", actorId: null },
    })).resolves.toBe("fixture-probe-value");
  });

  it("refuses a draft environment probe that names a connection's OAuth token", async () => {
    const { companyId, connectionId } = await seed();
    const svc = secretService(db);
    const userId = `probe-owner-${randomUUID()}`;
    await db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: userId, status: "active", membershipRole: "owner",
    });
    const access = await createSecret(companyId, "Draft probe", "fixture-draft-value");
    const ordinary = await createSecret(companyId, "Draft ordinary", "fixture-draft-ordinary");
    await db.insert(connectionGrants).values({
      companyId, connectionId, kind: "organization",
      credentialSecretRefs: [{ secretId: access.id, versionSelector: "latest", configPath: "oauth.access_token" }],
    });
    const probe = {
      consumerType: "system" as const, consumerId: "environment-probe-config", configPath: "config.apiKey",
      actorType: "user" as const, actorId: userId, actorSource: "session" as const,
    };
    await expect(svc.resolveSecretValueForEphemeralAccess(companyId, ordinary.id, "latest", probe)).resolves.toBe("fixture-draft-ordinary");
    await expect(svc.resolveSecretValueForEphemeralAccess(companyId, access.id, "latest", probe)).rejects.toMatchObject({ status: 403 });
  });

  // Heartbeat runs and agent routes always pass the agent as the consumer.
  it("refuses an agent's adapter env reference to a connection's OAuth token at run time", async () => {
    const { companyId, agentId, connectionId } = await seed();
    const svc = secretService(db);
    const access = await createSecret(companyId, "Runtime access", "fixture-runtime-value");
    await db.insert(connectionGrants).values({
      companyId, connectionId, kind: "organization",
      credentialSecretRefs: [{ secretId: access.id, versionSelector: "latest", configPath: "oauth.access_token" }],
    });
    await expect(svc.resolveAdapterConfigForRuntime(companyId, {
      env: { SIGN_IN_TOKEN: { type: "secret_ref", secretId: access.id, version: "latest" } },
    }, { consumerType: "agent", consumerId: agentId, actorType: "agent", actorId: agentId }))
      .rejects.toMatchObject({ status: 403 });
  });
});
