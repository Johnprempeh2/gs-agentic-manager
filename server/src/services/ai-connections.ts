import { syncConnectionCredentialBindings } from "./connection-credential-bindings.js";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import {
  type Db,
  authUsers,
  adapterAuthSessions,
  aiConnectionDefaults,
  aiProviderDefaults,
  agents,
  companyMemberships,
  companySecrets,
  userSecretDefinitions,
  connectionGrants,
  connectionGrantMembers,
  heartbeatRuns,
  toolApplications,
  toolConnections,
  toolConnectionInstalls,
} from "@greatstone/db";
import {
  AI_CONNECTION_CAPABILITIES,
  aiConnectionMetadataSchema,
  aiSubscriptionNeedsIsolatedLogin,
  isAiConnectionCompatible,
  type AiConnectionBinding,
  type AiConnectionAttribution,
  type AiConnectionMetadata,
  type AiManagedConnectionSummary,
  type CreateAiConnection,
  type AiConnectionLoginIntent,
  type AiCredentialInfo,
  aiCredentialExpiryState,
  readAiCredentialRecord,
} from "@greatstone/shared";
import { forbidden, notFound, unprocessable } from "../errors.js";
import { logActivity } from "./activity-log.js";
import { secretService } from "./secrets.js";
import { checkAiCredential, type AiCredentialChecker } from "./ai-credential-check.js";

/** Same human audience displayed by the existing Connections identity controls. */
export function canUseCredential(
  grant: { kind: string; subjectUserId: string | null },
  userId: string | null,
  audience: { subjectType: string; subjectId: string }[],
) {
  if (!userId) return false;
  if (grant.kind === "user") return grant.subjectUserId === userId;
  return grant.kind === "organization" && (
    audience.length === 0 || audience.some((member) => member.subjectType === "user" && member.subjectId === userId)
  );
}

/** 0: named on the account. 1: through a team. 2: shared with everyone (empty audience). */
export function sharingRank(
  audience: { subjectType: string; subjectId: string; source?: string | null }[],
  userId: string,
): 0 | 1 | 2 {
  if (audience.length === 0) return 2;
  const row = audience.find((member) => member.subjectType === "user" && member.subjectId === userId);
  return row?.source === "team" ? 1 : 0;
}

/** Short fingerprint of a credential value; runs record it in their AI connection identity. */
export function aiCredentialGeneration(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function credentialExpiredMessage(provider: string, expiresAt: string) {
  return provider === "anthropic"
    ? `This Claude token expired at ${expiresAt}. Reconnect it. \`claude setup-token\` gives a token that lasts about a year.`
    : `This credential expired at ${expiresAt}. Reconnect it.`;
}

/** A second unconfirmed refusal inside this window marks the connection. */
export const AI_CREDENTIAL_REPEAT_WINDOW_MS = 15 * 60_000;

export const AI_CREDENTIAL_REJECTED_MESSAGE =
  "The provider rejected this account's login during a run. Reconnect it to resume work.";

/**
 * Plain wording for a hello probe the provider refused on the saved sign-in.
 * Shown on the Connectors account and as the agent-switch error, so it names
 * the fault and the fix. The status appears only when the probe reported it.
 */
export function aiSignInRefusedMessage(provider: AiConnectionMetadata["provider"], evidence: string) {
  const status = /\b401\b/.test(evidence) ? " (401)" : "";
  return `${AI_CONNECTION_CAPABILITIES[provider].name} refused the saved sign-in${status}. Reconnect it in Connectors.`;
}

export function aiConnectionService(
  db: Db,
  options: { checkCredential?: AiCredentialChecker } = {},
) {
  const checkCredential = options.checkCredential ?? checkAiCredential;
  const secrets = secretService(db);
  async function membership(companyId: string, userId: string | null) {
    if (!userId) return false;
    return Boolean(
      (
        await db
          .select({ id: companyMemberships.id })
          .from(companyMemberships)
          .where(
            and(
              eq(companyMemberships.companyId, companyId),
              eq(companyMemberships.principalType, "user"),
              eq(companyMemberships.principalId, userId),
              eq(companyMemberships.status, "active"),
            ),
          )
          .limit(1)
      )[0],
    );
  }
  async function rows(companyId: string) {
    return db
      .select({ connection: toolConnections, grant: connectionGrants })
      .from(toolConnections)
      .innerJoin(
        connectionGrants,
        and(
          eq(connectionGrants.companyId, toolConnections.companyId),
          eq(connectionGrants.connectionId, toolConnections.id),
        ),
      )
      .where(
        and(
          eq(toolConnections.companyId, companyId),
          eq(toolConnections.connectionPurpose, "ai"),
        ),
      );
  }
  async function list(
    companyId: string,
    userId: string,
    _agentId?: string,
  ): Promise<AiManagedConnectionSummary[]> {
    const [accounts, defaults, members, owners] =
      await Promise.all([
        rows(companyId),
        db
          .select()
          .from(aiProviderDefaults)
          .where(
            and(
              eq(aiProviderDefaults.companyId, companyId),
              eq(aiProviderDefaults.userId, userId),
            ),
          ),
        db
          .select()
          .from(connectionGrantMembers)
          .where(eq(connectionGrantMembers.companyId, companyId)),
        db
          .select({ id: authUsers.id, name: authUsers.name })
          .from(authUsers)
          .innerJoin(
            companyMemberships,
            and(
              eq(companyMemberships.principalId, authUsers.id),
              eq(companyMemberships.companyId, companyId),
              eq(companyMemberships.principalType, "user"),
            ),
          ),
      ]);
    return accounts.flatMap(({ connection, grant }) => {
      const metadata = aiConnectionMetadataSchema.safeParse(
        connection.config.ai,
      );
      if (!metadata.success) return [];
      const needsReconnect = aiSubscriptionNeedsIsolatedLogin(connection.config);
      if (!canUseCredential(grant, userId, members.filter((m) => m.grantId === grant.id)))
        return [];
      const credential = readAiCredentialRecord(connection.config);
      const credentialExpired = aiCredentialExpiryState(credential?.expiresAt) === "expired";
      const unavailableReason = needsReconnect
        ? "Reconnect with a separate sign-in to protect your existing terminal login."
        : credentialExpired
          ? credentialExpiredMessage(metadata.data.provider, credential!.expiresAt!)
          : connection.healthStatus !== "ok" && connection.healthMessage
            ? connection.healthMessage
            : undefined;
      return [
        {
          id: connection.id,
          grantId: grant.id,
          companyId,
          ...metadata.data,
          name: connection.name,
          accountLabel: grant.providerTenant?.name,
          ...(unavailableReason ? { unavailableReason } : {}),
          ...(credential ? { credential: { source: credential.source, expiresAt: credential.expiresAt } } : {}),
          ownership:
            grant.kind === "user" ? ("personal" as const) : ("shared" as const),
          ownerUserId: grant.subjectUserId ?? undefined,
          ownerName:
            owners.find((owner) => owner.id === grant.subjectUserId)?.name ??
            (grant.subjectUserId === userId ? "You" : "Account owner"),
          isDefault: defaults.some((d) => d.grantId === grant.id),
          status:
            grant.status === "revoked"
              ? ("revoked" as const)
              : grant.status === "expired"
                ? ("expired" as const)
                : grant.status !== "active" ||
                    !connection.enabled ||
                    connection.status !== "active" ||
                    connection.healthStatus !== "ok" || needsReconnect || credentialExpired
                  ? ("needs_attention" as const)
                  : ("connected" as const),
        },
      ];
    });
  }
  async function setDefault(
    companyId: string,
    userId: string,
    grantId: string,
  ) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select({ connection: toolConnections, grant: connectionGrants })
        .from(connectionGrants)
        .innerJoin(
          toolConnections,
          eq(toolConnections.id, connectionGrants.connectionId),
        )
        .where(
          and(
            eq(connectionGrants.companyId, companyId),
            eq(connectionGrants.id, grantId),
            eq(connectionGrants.subjectUserId, userId),
            eq(connectionGrants.kind, "user"),
          ),
        )
        .for("update");
      if (!row)
        throw forbidden("Only the owner can choose their personal default");
      if (
        row.connection.connectionPurpose !== "ai" ||
        row.grant.status !== "active" ||
        !row.connection.enabled ||
        row.connection.healthStatus !== "ok"
      )
        throw unprocessable(
          "Reconnect this account before making it your default",
        );
      const metadata = aiConnectionMetadataSchema.parse(
        row.connection.config.ai,
      );
      // Keep old servers' method preferences intact during an additive rollout.
      await tx.insert(aiConnectionDefaults)
        .values({ companyId, userId, ...metadata, grantId })
        .onConflictDoUpdate({
          target: [aiConnectionDefaults.companyId, aiConnectionDefaults.userId, aiConnectionDefaults.provider, aiConnectionDefaults.method],
          set: { grantId, updatedAt: new Date() },
        });
      await tx.insert(aiProviderDefaults)
        .values({ companyId, userId, provider: metadata.provider, grantId })
        .onConflictDoUpdate({
          target: [aiProviderDefaults.companyId, aiProviderDefaults.userId, aiProviderDefaults.provider],
          set: { grantId, updatedAt: new Date() },
        });
    });
  }
  /**
   * The company-shared account a member without a personal default falls back
   * to: an active, healthy organisation grant for the provider that the member
   * may use and that is permitted for this agent. The marked company default
   * wins, then the oldest, so every run picks the same account. Credentials
   * stay in company secrets and are never returned to the member.
   */
  async function companySharedFallbackGrantId(input: {
    companyId: string;
    userId: string;
    agentId: string;
    adapterType: string;
    model?: unknown;
    runnerProvider?: unknown;
    acpxAgent?: unknown;
    allowUninstalledShared?: boolean;
    binding: AiConnectionBinding;
  }): Promise<string | undefined> {
    const candidates = (await rows(input.companyId))
      .filter(({ connection, grant }) => {
        if (grant.kind !== "organization" || grant.status !== "active") return false;
        if (!connection.enabled || connection.status !== "active" || connection.healthStatus !== "ok") return false;
        const metadata = aiConnectionMetadataSchema.safeParse(connection.config.ai);
        if (!metadata.success || metadata.data.provider !== input.binding.provider) return false;
        if (!isAiConnectionCompatible(metadata.data, input.adapterType, input.model, input.runnerProvider, input.acpxAgent)) return false;
        if (aiSubscriptionNeedsIsolatedLogin(connection.config)) return false;
        return aiCredentialExpiryState(readAiCredentialRecord(connection.config)?.expiresAt) !== "expired";
      })
      .sort((a, b) =>
        Number(b.grant.isDefault) - Number(a.grant.isDefault) ||
        a.grant.createdAt.getTime() - b.grant.createdAt.getTime() ||
        a.grant.id.localeCompare(b.grant.id));
    if (!candidates.length) return undefined;
    const grantIds = candidates.map(({ grant }) => grant.id);
    const connectionIds = candidates.map(({ connection }) => connection.id);
    const [audience, installs] = await Promise.all([
      db.select().from(connectionGrantMembers).where(and(
        eq(connectionGrantMembers.companyId, input.companyId),
        inArray(connectionGrantMembers.grantId, grantIds),
      )),
      db.select().from(toolConnectionInstalls).where(and(
        eq(toolConnectionInstalls.companyId, input.companyId),
        inArray(toolConnectionInstalls.connectionId, connectionIds),
        or(
          and(eq(toolConnectionInstalls.targetType, "company"), eq(toolConnectionInstalls.targetId, input.companyId)),
          and(eq(toolConnectionInstalls.targetType, "agent"), eq(toolConnectionInstalls.targetId, input.agentId)),
        ),
      )),
    ]);
    // Most specific sharing wins: named on the account, then through a team,
    // then shared with everyone. Within a level the order above applies.
    const ranked = candidates.flatMap(({ connection, grant }) => {
      const grantAudience = audience.filter((member) => member.grantId === grant.id);
      if (!canUseCredential(grant, input.userId, grantAudience)) return [];
      if (!input.allowUninstalledShared && !installs.some((install) => install.connectionId === connection.id)) return [];
      return [{ grantId: grant.id, rank: sharingRank(grantAudience, input.userId) }];
    });
    return ranked.sort((a, b) => a.rank - b.rank)[0]?.grantId;
  }
  async function select(input: {
    companyId: string;
    userId: string | null;
    agentId: string;
    adapterType: string;
    model?: unknown;
    runnerProvider?: unknown;
    acpxAgent?: unknown;
    allowUninstalledPersonal?: boolean;
    allowUninstalledShared?: boolean;
    allowLegacyValidation?: boolean;
    binding: AiConnectionBinding;
  }) {
    const { companyId, userId, agentId, binding } = input;
    // The grant-kind checks below cover only these three modes. Callers parse
    // the binding first, but an unknown mode must never skip those checks.
    if (binding.mode !== "responsible_user" && binding.mode !== "shared" && binding.mode !== "delegated")
      throw unprocessable("Select a supported AI connection mode", { code: "ai_connection_incompatible" });
    if (
      !isAiConnectionCompatible(
        binding,
        input.adapterType,
        input.model,
        input.runnerProvider,
        input.acpxAgent,
      )
    )
      throw unprocessable(
        "Select an AI connection compatible with this harness and model",
        { code: "ai_connection_incompatible" },
      );
    if (binding.mode === "responsible_user" && !userId)
      throw unprocessable(
        "This run needs a responsible user to select an AI connection",
        { code: "ai_connection_responsible_user_missing" },
      );
    if (userId && !(await membership(companyId, userId)))
      throw forbidden("The responsible user is not an active company member");
    const defaultRow =
      binding.mode === "responsible_user"
        ? (
            await db
              .select()
              .from(aiProviderDefaults)
              .where(
                and(
                  eq(aiProviderDefaults.companyId, companyId),
                  eq(aiProviderDefaults.userId, userId!),
                  eq(aiProviderDefaults.provider, binding.provider),
                ),
              )
              .limit(1)
          )[0]
        : null;
    // A member with no personal default for this provider uses the company's
    // shared account, so a new teammate can prompt agents from first sign-in
    // without being sent a key. Their own default always wins when set.
    const companyFallbackGrantId =
      binding.mode === "responsible_user" && !defaultRow
        ? await companySharedFallbackGrantId({ ...input, userId: userId! })
        : undefined;
    const grantId =
      binding.mode === "responsible_user"
        ? defaultRow?.grantId ?? companyFallbackGrantId
        : binding.grantId;
    if (!grantId)
      throw unprocessable(
        "Connect an account and choose your personal default, or ask an admin to add a company AI key in Settings > Integrations",
        { code: "ai_connection_default_missing" },
      );
    const row = (await rows(companyId)).find(
      (r) =>
        r.grant.id === grantId &&
        (binding.mode === "responsible_user" ||
          r.connection.id === binding.connectionId),
    );
    if (!row)
      throw unprocessable("The selected AI connection is unavailable", {
        code: "ai_connection_missing",
      });
    const { connection, grant } = row;
    const metadata = aiConnectionMetadataSchema.safeParse(connection.config.ai);
    if (
      !metadata.success ||
      metadata.data.provider !== binding.provider ||
      (binding.mode !== "responsible_user" && metadata.data.method !== binding.method) ||
      !isAiConnectionCompatible(metadata.data, input.adapterType, input.model, input.runnerProvider, input.acpxAgent)
    )
      throw unprocessable("The selected AI connection is incompatible", {
        code: "ai_connection_incompatible",
      });
    if (aiSubscriptionNeedsIsolatedLogin(connection.config))
      throw unprocessable("Reconnect this subscription with a separate sign-in to protect your existing terminal login.", {
        code: "ai_connection_unavailable", connectionId: connection.id,
      });
    // Refuse a known-expired credential before any provider call, so the run
    // becomes a board-owned configuration blocker instead of a retried failure.
    const credentialRecord = readAiCredentialRecord(connection.config);
    if (aiCredentialExpiryState(credentialRecord?.expiresAt) === "expired")
      throw unprocessable(credentialExpiredMessage(metadata.data.provider, credentialRecord!.expiresAt!), {
        code: "ai_connection_unavailable", connectionId: connection.id,
      });
    if (
      grant.status !== "active" ||
      !connection.enabled ||
      connection.status !== "active" ||
      (connection.healthStatus !== "ok" &&
        !(
          input.allowLegacyValidation &&
          connection.config.aiLegacyAdoption === true
        ))
    )
      // A recorded refusal names its own fix; say that rather than the generic.
      throw unprocessable(grant.status === "active" && connection.enabled && connection.status === "active" && connection.healthMessage ? connection.healthMessage : "Reconnect or validate the selected AI account", {
        code: "ai_connection_unavailable",
        connectionId: connection.id,
      });
    if (
      grant.kind === "user" &&
      !(await membership(companyId, grant.subjectUserId))
    )
      throw forbidden(
        "The account owner is no longer an active company member",
      );
    if (
      binding.mode === "responsible_user" &&
      !companyFallbackGrantId &&
      (grant.kind !== "user" || grant.subjectUserId !== userId)
    )
      throw forbidden("The default must belong to the responsible user");
    if (companyFallbackGrantId && grant.kind !== "organization")
      throw forbidden("Select a company-shared account");
    if (binding.mode === "shared" && grant.kind !== "organization")
      throw forbidden("Select a company-shared account");
    if (binding.mode === "delegated" && grant.kind !== "user")
      throw forbidden("Select a personal account");
    const audience = await db
      .select()
      .from(connectionGrantMembers)
      .where(and(
        eq(connectionGrantMembers.companyId, companyId),
        eq(connectionGrantMembers.grantId, grant.id),
      ));
    // The existing human-access permission is authoritative for every binding,
    // including old explicit personal selections. Agent delegation cannot bypass it.
    if (!canUseCredential(grant, userId, audience))
      throw forbidden("This credential is not shared with the responsible user");
    const installs = await db
      .select()
      .from(toolConnectionInstalls)
      .where(
        and(
          eq(toolConnectionInstalls.companyId, companyId),
          eq(toolConnectionInstalls.connectionId, connection.id),
          or(
            and(
              eq(toolConnectionInstalls.targetType, "company"),
              eq(toolConnectionInstalls.targetId, companyId),
            ),
            and(
              eq(toolConnectionInstalls.targetType, "agent"),
              eq(toolConnectionInstalls.targetId, agentId),
            ),
          ),
        ),
      );
    if (
      !installs.length &&
      !(
        (input.allowUninstalledPersonal &&
          binding.mode === "responsible_user" && grant.subjectUserId === userId) ||
        (input.allowUninstalledShared && (binding.mode === "shared" || companyFallbackGrantId) && grant.kind === "organization")
      )
    )
      throw forbidden("This connection is not permitted for this agent");
    return {
      ...row,
      attribution: {
        connectionId: connection.id,
        grantId: grant.id,
        provider: binding.provider,
        method: metadata.data.method,
        // Record the account actually used: a company fallback is a shared run.
        mode: companyFallbackGrantId ? "shared" : binding.mode,
        responsibleUserId: userId,
      } satisfies AiConnectionAttribution,
    };
  }
  async function credential(row: Awaited<ReturnType<typeof select>>) {
    const ref = row.grant.credentialSecretRefs.find(
      (r) => r.configPath === "ai.credential",
    );
    if (!ref)
      throw unprocessable("Reconnect this AI account", {
        code: "ai_connection_credential_missing",
      });
    const [secret] = await db
      .select()
      .from(companySecrets)
      .where(
        and(
          eq(companySecrets.id, ref.secretId),
          eq(companySecrets.companyId, row.connection.companyId),
        ),
      );
    if (!secret)
      throw unprocessable("Reconnect this AI account", {
        code: "ai_connection_credential_missing",
      });
    const context = {
      consumerType: "tool_connection" as const,
      consumerId: row.connection.id,
      configPath: ref.configPath,
      responsibleUserId: row.grant.subjectUserId,
      actorType: "system" as const,
    };
    if (secret.scope === "user") {
      if (
        secret.ownerUserId !== row.grant.subjectUserId ||
        !secret.userSecretDefinitionId
      )
        throw forbidden("Credential ownership mismatch");
      const result = await secrets.resolveUserSecretValue(
        row.connection.companyId,
        {
          definitionId: secret.userSecretDefinitionId,
          responsibleUserId: secret.ownerUserId,
          required: true,
          version: "latest",
        },
        context,
      );
      if (!result) throw unprocessable("Reconnect this AI account");
      return result.value;
    }
    return secrets.resolveSecretValue(
      row.connection.companyId,
      secret.id,
      "latest",
      context,
    );
  }
  async function save(
    companyId: string,
    userId: string,
    input: CreateAiConnection | AiConnectionLoginIntent,
    verifiedCredential: string,
    sessionId?: string,
    attemptStartedAt = new Date(),
    credentialInfo?: AiCredentialInfo,
  ) {
    // Where the credential came from and when it stops working. Never the value.
    const credentialSource = credentialInfo ??
      (input.method === "api_key" ? { source: "pasted" as const, expiresAt: null } : undefined);
    const aiCredential = credentialSource
      ? { ...credentialSource, recordedAt: new Date().toISOString() }
      : undefined;
    if (!(await membership(companyId, userId)))
      throw forbidden("An active company member must own this connection");
    const reconnect = input.connectionId
      ? (await rows(companyId)).find(
          (r) => r.connection.id === input.connectionId,
        )
      : undefined;
    if (input.connectionId && !reconnect)
      throw notFound("AI connection not found");
    if (
      reconnect &&
      (reconnect.grant.createdByUserId !== userId ||
        (reconnect.grant.kind === "user" &&
          reconnect.grant.subjectUserId !== userId))
    )
      throw forbidden("Only the account owner can reconnect it");
    if (
      reconnect &&
      (reconnect.connection.config.ai as AiConnectionMetadata).provider !==
        input.provider
    )
      throw unprocessable("Reconnect cannot change providers");
    if (
      reconnect &&
      ((reconnect.connection.config.ai as AiConnectionMetadata).method !==
        input.method ||
        (reconnect.grant.kind === "user") !== (input.ownership === "personal"))
    )
      throw unprocessable(
        "Reconnect cannot change the sign-in method or ownership",
      );
    const id = reconnect?.connection.id ?? randomUUID();
    const grantId = reconnect?.grant.id ?? randomUUID();
    return db.transaction(async (tx) => {
      const secrets = secretService(tx);
      if (sessionId) {
        const [session] = await tx
          .select()
          .from(adapterAuthSessions)
          .where(
            and(
              input.provider === "anthropic"
                ? eq(adapterAuthSessions.publicSessionId, sessionId)
                : eq(adapterAuthSessions.id, sessionId),
              eq(adapterAuthSessions.companyId, companyId),
              eq(adapterAuthSessions.startedByUserId, userId),
            ),
          )
          .for("update");
        if (!session) throw forbidden("Login session ownership mismatch");
        attemptStartedAt = session.createdAt;

        if (session.connectionId && session.connectionGrantId)
          return {
            connectionId: session.connectionId,
            grantId: session.connectionGrantId,
          };
        if (
          !["promoting", "submitting", "awaiting_code"].includes(
            session.status,
          ) ||
          (session.expiresAt && session.expiresAt.getTime() <= Date.now())
        )
          throw unprocessable("The login attempt is no longer active");
        if (
          !session.aiConnection ||
          session.aiConnection.provider !== input.provider ||
          session.aiConnection.method !== input.method ||
          session.aiConnection.connectionId !== input.connectionId ||
          session.aiConnection.ownership !== input.ownership ||
          session.aiConnection.allAgents !== input.allAgents ||
          JSON.stringify(session.aiConnection.agentIds) !==
            JSON.stringify(input.agentIds)
        )
          throw forbidden("Login target mismatch");
      }
      if (reconnect) {
        const [current] = await tx
          .select()
          .from(connectionGrants)
          .where(eq(connectionGrants.id, grantId))
          .for("update");
        if (
          !current ||
          current.updatedAt.getTime() !== reconnect.grant.updatedAt.getTime() ||
          current.updatedAt.getTime() > attemptStartedAt.getTime()
        )
          throw unprocessable("The connection changed. Start reconnect again.");
      }
      let secretId = reconnect?.grant.credentialSecretRefs.find(
        (r) => r.configPath === "ai.credential",
      )?.secretId;
      // Adoption indexes existing credentials without transferring ownership.
      // Only rotate the private slot created for this grant. A reconnect of an
      // indexed credential must leave every legacy consumer's value untouched,
      // even after adoption has cleared the connection's validation marker.
      if (secretId) {
        const [source] = await tx.select({ name: companySecrets.name, key: userSecretDefinitions.key })
          .from(companySecrets)
          .leftJoin(userSecretDefinitions, eq(userSecretDefinitions.id, companySecrets.userSecretDefinitionId))
          .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.id, secretId)));
        const privateSlot = input.ownership === "personal"
          ? source?.key === `ai_${grantId.replaceAll("-", "_")}`
          : source?.name === `ai-${grantId}`;
        if (!privateSlot) secretId = undefined;
      }
      if (secretId)
        await secrets.rotate(
          secretId,
          { value: verifiedCredential },
          { userId },
        );
      else if (input.ownership === "personal") {
        const definition = await secrets.createUserSecretDefinition(
          companyId,
          {
            key: `ai_${grantId.replaceAll("-", "_")}`,
            name: input.name,
            provider: "local_encrypted",
          },
          { userId },
        );
        const secret = await secrets.createCurrentUserSecretValue(
          companyId,
          userId,
          { definitionId: definition.id, value: verifiedCredential },
          { userId },
        );
        secretId = secret.id;
      } else
        secretId = (
          await secrets.create(
            companyId,
            {
              name: `ai-${grantId}`,
              provider: "local_encrypted",
              value: verifiedCredential,
            },
            { userId },
          )
        ).id;
      if (input.agentIds.length) {
        const targets = await tx
          .select({ id: agents.id })
          .from(agents)
          .where(
            and(
              eq(agents.companyId, companyId),
              inArray(agents.id, input.agentIds),
            ),
          );
        if (targets.length !== new Set(input.agentIds).size)
          throw forbidden("Agent does not belong to this company");
      }
      const key = `app-gallery:${input.provider}`;
      await tx
        .insert(toolApplications)
        .values({
          companyId,
          applicationKey: key,
          name: AI_CONNECTION_CAPABILITIES[input.provider].name,
          type: "mcp_http",
          metadata: { sourceTemplateKey: input.provider },
          ownerUserId: userId,
        })
        .onConflictDoNothing();
      const [app] = await tx
        .select()
        .from(toolApplications)
        .where(
          and(
            eq(toolApplications.companyId, companyId),
            or(
              eq(toolApplications.applicationKey, key),
              eq(
                toolApplications.name,
                AI_CONNECTION_CAPABILITIES[input.provider].name,
              ),
            ),
          ),
        );
      if (!app) throw unprocessable("Could not find the provider application");
      if (reconnect)
        await tx
          .update(toolConnections)
          .set({
            enabled: true,
            status: "active",
            healthStatus: "ok",
            healthMessage: null,
            // A rotation replaces the credential record; one without a known
            // source drops the stale record rather than keep an old expiry.
            config: { ...reconnect.connection.config, aiIsolatedSubscription: input.method === "subscription" && input.provider !== "anthropic", aiCredential },
            updatedAt: new Date(),
          })
          .where(eq(toolConnections.id, id));
      else
        await tx
          .insert(toolConnections)
          .values({
            id,
            companyId,
            applicationId: app.id,
            name: input.name,
            uid: `ai-${id}`,
            connectionPurpose: "ai",
            transport: "runtime_auth",
            authKind: input.method === "api_key" ? "api_key" : "oauth",
            credentialPolicy:
              input.ownership === "personal" ? "per_user" : "shared",
            status: "active",
            enabled: true,
            healthStatus: "ok",
            config: {
              sourceTemplateKey: input.provider,
              ai: { provider: input.provider, method: input.method },
              aiIsolatedSubscription: input.method === "subscription" && input.provider !== "anthropic",
              ...(aiCredential ? { aiCredential } : {}),
            },
            createdByUserId: userId,
          });
      let accountLabel: string | undefined;
      if (input.method === "subscription" && input.provider !== "anthropic") {
        try {
          const credential = JSON.parse(verifiedCredential);
          const claims = credential.tokens?.id_token
            ? JSON.parse(
                Buffer.from(
                  credential.tokens.id_token.split(".")[1],
                  "base64url",
                ).toString(),
              )
            : credential;
          const email = claims.email ?? claims.user?.email;
          if (
            typeof email === "string" &&
            /^[^\s@/\\]{1,100}@[^\s@/\\]{1,100}\.[^\s@/\\]{2,40}$/.test(email)
          )
            accountLabel = email;
        } catch {
          /* Safe account identity is optional. */
        }
      }
      const refs = [
        {
          secretId: secretId!,
          configPath: "ai.credential",
          required: true,
          versionSelector: "latest" as const,
        },
      ];
      if (reconnect)
        await tx
          .update(connectionGrants)
          .set({
            status: "active",
            providerTenant: accountLabel ? { name: accountLabel } : {},
            credentialSecretRefs: refs,
            revokedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(connectionGrants.id, grantId));
      else
        await tx
          .insert(connectionGrants)
          .values({
            id: grantId,
            companyId,
            connectionId: id,
            kind: input.ownership === "personal" ? "user" : "organization",
            subjectUserId: input.ownership === "personal" ? userId : null,
            isDefault: input.ownership === "shared",
            providerTenant: accountLabel ? { name: accountLabel } : {},
            credentialSecretRefs: refs,
            createdByUserId: userId,
          });
      const [savedConnection] = await tx
        .select()
        .from(toolConnections)
        .where(eq(toolConnections.id, id));
      await syncConnectionCredentialBindings(tx, savedConnection, refs);
      if (input.ownership === "personal") {
        await tx
          .insert(aiConnectionDefaults)
          .values({
            companyId,
            userId,
            provider: input.provider,
            method: input.method,
            grantId,
          })
          .onConflictDoNothing();
        await tx.insert(aiProviderDefaults).values({ companyId, userId, provider: input.provider, grantId }).onConflictDoNothing();
      }
      if (!reconnect) {
        const installs = input.allAgents
          ? [{ targetType: "company" as const, targetId: companyId }]
          : input.agentIds.map((targetId) => ({
              targetType: "agent" as const,
              targetId,
            }));
        if (installs.length)
          await tx
            .insert(toolConnectionInstalls)
            .values(
              installs.map((i) => ({
                ...i,
                companyId,
                connectionId: id,
                createdByUserId: userId,
              })),
            );
      }
      if (sessionId)
        await tx
          .update(adapterAuthSessions)
          .set({
            connectionId: id,
            connectionGrantId: grantId,
            connectionMethod: input.method,
            ...(input.provider === "anthropic"
              ? { status: "stored" as const }
              : {}),
          })
          .where(
            input.provider === "anthropic"
              ? eq(adapterAuthSessions.publicSessionId, sessionId)
              : eq(adapterAuthSessions.id, sessionId),
          );
      await logActivity(tx as unknown as Db, {
        companyId,
        actorType: "user",
        actorId: userId,
        action: reconnect
          ? "ai_connection.reconnected"
          : "ai_connection.connected",
        entityType: "tool_connection",
        entityId: id,
        details: {
          provider: input.provider,
          method: input.method,
          grantId,
          ...(credentialSource
            ? { credentialSource: credentialSource.source, credentialExpiresAt: credentialSource.expiresAt }
            : {}),
        },
      });
      return { connectionId: id, grantId };
    });
  }
  async function rejectable(
    tx: Db,
    input: { companyId: string; connectionId: string; grantId: string; identity: string },
    lock: boolean,
  ) {
    const query = tx
      .select({ connection: toolConnections, grant: connectionGrants })
      .from(toolConnections)
      .innerJoin(
        connectionGrants,
        and(
          eq(connectionGrants.companyId, toolConnections.companyId),
          eq(connectionGrants.connectionId, toolConnections.id),
        ),
      )
      .where(
        and(
          eq(toolConnections.companyId, input.companyId),
          eq(toolConnections.id, input.connectionId),
          eq(toolConnections.connectionPurpose, "ai"),
          eq(connectionGrants.id, input.grantId),
        ),
      );
    const [row] = lock ? await query.for("update") : await query;
    if (!row || row.grant.status !== "active" || row.connection.healthStatus !== "ok") return null;
    const current = await aiConnectionService(tx)
      .credential(row as Awaited<ReturnType<typeof select>>)
      .catch(() => null);
    if (!current || !input.identity.endsWith(`:${aiCredentialGeneration(current)}`)) return null;
    return { ...row, current };
  }
  /** Another run on this connection failed the same way a short time ago. */
  async function recentRejection(input: { companyId: string; connectionId: string; runId: string }) {
    const since = new Date(Date.now() - AI_CREDENTIAL_REPEAT_WINDOW_MS);
    const [other] = await db
      .select({ id: heartbeatRuns.id })
      .from(heartbeatRuns)
      .where(
        and(
          eq(heartbeatRuns.companyId, input.companyId),
          ne(heartbeatRuns.id, input.runId),
          eq(heartbeatRuns.status, "failed"),
          sql`${heartbeatRuns.errorCode} ~ '^[a-z]+_auth_required$'`,
          sql`coalesce(${heartbeatRuns.finishedAt}, ${heartbeatRuns.updatedAt}) >= ${since.toISOString()}::timestamptz`,
          sql`${heartbeatRuns.contextSnapshot}->'aiConnection'->>'connectionId' = ${input.connectionId}`,
        ),
      )
      .limit(1);
    return Boolean(other);
  }
  /**
   * A run failed because the provider refused this connection's credential.
   * One refusal is not proof: the ACP "access" category also covers refusals
   * that a working token can get. Before the shared connection stops every
   * agent, ask the provider about the stored credential. Mark the connection
   * as needing attention only when the provider rejects it, or, when the check
   * cannot tell, when the refusal came before any output or repeats within a
   * short window. Mark it only while that credential is still the stored one:
   * a reconnect during the run must not be undone by the old run's failure.
   * Returns true only for the call that changed it, so repeated failures
   * notify once.
   */
  async function recordCredentialRejected(input: {
    companyId: string;
    connectionId: string;
    grantId: string;
    identity: string;
    runId: string;
    /** The failed turn had already produced provider output. */
    afterOutput?: boolean;
  }) {
    // Check outside the transaction so the provider call holds no row lock.
    const candidate = await rejectable(db, input, false);
    if (!candidate) return false;
    const metadata = candidate.connection.config.ai as AiConnectionMetadata;
    const check = await checkCredential(metadata, candidate.current).catch(() => "unknown" as const);
    const confirmed =
      check === "rejected" ||
      (check === "unknown" && (!input.afterOutput || (await recentRejection(input))));
    if (!confirmed) {
      await logActivity(db, {
        companyId: input.companyId,
        actorType: "system",
        actorId: "ai-connection-runtime",
        action: "ai_connection.credential_rejection_unconfirmed",
        entityType: "tool_connection",
        entityId: candidate.connection.id,
        runId: input.runId,
        details: { grantId: candidate.grant.id, check, afterOutput: Boolean(input.afterOutput) },
      });
      return false;
    }
    return db.transaction(async (tx) => {
      const row = await rejectable(tx as unknown as Db, input, true);
      if (!row) return false;
      await tx
        .update(toolConnections)
        .set({
          healthStatus: "error",
          healthMessage: AI_CREDENTIAL_REJECTED_MESSAGE,
          healthCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(toolConnections.id, row.connection.id), eq(toolConnections.healthStatus, "ok")));
      await logActivity(tx as unknown as Db, {
        companyId: input.companyId,
        actorType: "system",
        actorId: "ai-connection-runtime",
        action: "ai_connection.credential_rejected",
        entityType: "tool_connection",
        entityId: row.connection.id,
        runId: input.runId,
        details: { grantId: row.grant.id, check, afterOutput: Boolean(input.afterOutput) },
      });
      return true;
    });
  }
  /**
   * An agent test ran the provider's own CLI with the stored sign-in, and the
   * provider refused it before any output (GRE-8963). For a ChatGPT or Grok
   * subscription that hello probe is the only live check there is, so record
   * its result on the connection: Connectors then shows the account as
   * needing a new sign-in instead of "Connected". A direct provider check that
   * still accepts the credential overrules the probe. Like a run's refusal,
   * only the credential the probe used can be marked, and only once.
   */
  async function recordSignInRefused(input: {
    companyId: string;
    connectionId: string;
    grantId: string;
    identity: string;
    message: string;
  }) {
    const candidate = await rejectable(db, input, false);
    if (!candidate) return false;
    const metadata = candidate.connection.config.ai as AiConnectionMetadata;
    const check = await checkCredential(metadata, candidate.current).catch(() => "unknown" as const);
    if (check === "valid") return false;
    return db.transaction(async (tx) => {
      const row = await rejectable(tx as unknown as Db, input, true);
      if (!row) return false;
      await tx
        .update(toolConnections)
        .set({
          healthStatus: "error",
          healthMessage: input.message,
          healthCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(toolConnections.id, row.connection.id), eq(toolConnections.healthStatus, "ok")));
      await logActivity(tx as unknown as Db, {
        companyId: input.companyId,
        actorType: "system",
        actorId: "ai-connection-runtime",
        action: "ai_connection.credential_rejected",
        entityType: "tool_connection",
        entityId: row.connection.id,
        details: { grantId: row.grant.id, check, source: "hello_probe" },
      });
      return true;
    });
  }
  return { list, select, credential, save, setDefault, membership, recordCredentialRejected, recordSignInRefused };
}
