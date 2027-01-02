import { and, eq, inArray, like, ne, or, sql } from "drizzle-orm";
import { isActiveCompanyOwner } from "../board-identity.js";
import type { Db } from "@greatstone/db";
import {
  agents,
  authUsers,
  companyMemberships,
  heartbeatRuns,
  memoryConflicts,
  memoryExtractedFacts,
  memoryOperations,
  memoryRecords,
  memoryReviewEvents,
  memoryScopes,
  memorySettings,
  principalPermissionGrants,
  projects,
} from "@greatstone/db";
import {
  MEMORY_CONFLICT_NOTE,
  MEMORY_EVIDENCE_NOTE,
  MEMORY_FLAG_NOTE,
  MEMORY_HARD_BOUNDARY_KINDS,
  MEMORY_MY_WORK_SCOPE_REF,
  MEMORY_REVIEW_EXPIRED_DAYS,
  MEMORY_CONTRIBUTION_DEFERRED_MESSAGE,
  MEMORY_UNAVAILABLE_MESSAGE,
  type ContributeMemory,
  type CreateMemoryScope,
  type MemoryCallerApp,
  type MemoryConflictLink,
  type MemoryContributeResult,
  type MemoryContributionFlag,
  type MemoryDecisionClass,
  type MemoryEntryType,
  type MemoryRecallHit,
  type MemoryRecallResult,
  type MemoryRecord,
  type MemoryRecordKind,
  type MemoryRecordStatus,
  type MemoryRetainMode,
  type MemoryScope,
  type MemoryScopeKind,
  type MemorySensitivity,
  type MemorySettings,
  type MemorySyncState,
  type RecallMemory,
  type UpdateMemorySettings,
} from "@greatstone/shared";
import { badRequest, conflict, forbidden, notFound } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import {
  answerWithin,
  directRetainSlots,
  MemoryEngineUnavailableError,
  unconfiguredMemoryEngine,
  MEMORY_ENGINE_RECALL_TIMEOUT_MS,
  MEMORY_ENGINE_RETAIN_TIMEOUT_MS,
  MEMORY_ENGINE_TIMEOUT_MS,
  withEngineTimeout,
  type EngineCallSlots,
  type MemoryEngine,
  type MemoryEngineDocument,
  type MemoryEngineHit,
  type MemoryEngineRetainResult,
} from "./engine.js";
import { detectContributionFlags } from "./contribution-flags.js";
import { classifyEngineError, nextAttemptAt, type MemoryIngestEntry } from "./ingest-outbox.js";
import { enqueueMemoryIngest, releaseMemoryIngest, settleDirectMemoryIngest } from "./ingest-outbox-db.js";
import { flagPossibleConflicts, insertReviewEvent, openConflictLinks, type MemoryReviewActor } from "./review-store.js";
import {
  detectSensitiveContent,
  MEMORY_SENSITIVE_CONTENT_CODE,
  MemorySensitiveContentError,
} from "./sensitive-content.js";
import { MEMORY_PRE_NDA_CLIENT_CODE, MemoryPreNdaClientError, namesMentioned, preNdaClientNames } from "./pre-nda.js";

export const MEMORY_TOPICS_REQUIRED_CODE = "memory_topics_required";

/** Slack after the direct call's timeout before the drain may take the entry. */
export const DIRECT_RETAIN_GRACE_MS = 5_000;

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A query naming a tool ("what did ChatGPT do") means the synced session from
 * that tool, even though every synced entry is `unreviewed` and the semantic
 * match on the tool's own name is weak (GRE-4292). Checked in this order
 * because "ChatGPT" and "Codex" both mean the gateway's Codex sync.
 */
function querySourceKindHint(query: string): string | null {
  const lower = query.toLowerCase();
  if (/\bchatgpt\b/.test(lower) || /\bcodex\b/.test(lower)) return "sync:codex";
  if (/\bclaude code\b/.test(lower)) return "sync:claude_code";
  if (/\bgsam\b/.test(lower)) return "sync:gsam";
  return null;
}

/** "last session", "latest", "most recent": order matches by date, newest first, instead of by score. */
function queryWantsNewestFirst(query: string): boolean {
  return /\b(last|latest|most recent|recently)\b/i.test(query);
}

function recordTimestampMs(record: MemoryRecord): number {
  const value = record.effectiveFrom ?? record.createdAt;
  return new Date(value).getTime();
}

/**
 * Who is calling the gateway. Built from the authenticated actor only; nothing
 * in a request body can change it.
 */
export type MemoryCaller = {
  companyId: string;
  actorType: "agent" | "user";
  actorId: string;
  agentId: string | null;
  userId: string | null;
  runId: string | null;
  /** Local board, instance admin, or owner/admin of this company. */
  isBoardAdmin: boolean;
  /** The person an agent run acts for (null when it acts for nobody). */
  responsibleUserId?: string | null;
  /** The app the call came through and its session (GRE-1079). Stored on every audit and review row. */
  app?: MemoryCallerApp | null;
  sessionId?: string | null;
};

export type ScopeRow = typeof memoryScopes.$inferSelect;
export type RecordRow = typeof memoryRecords.$inferSelect;
export type MemoryPermission = "memory:read" | "memory:contribute" | "memory:approve" | "memory:delete" | "memory:admin";
export type GrantScopes = Map<string, Record<string, unknown> | null>;

export type MemoryAccess = {
  /** John: a person who owns or administers the company. Never an agent, whatever its grants. */
  isOwner: boolean;
  grants: GrantScopes;
  ownsAgentScope(scope: ScopeRow): boolean;
  /** The person behind the caller: the user, or the person an external app acts for (GRE-1081). */
  person: string | null;
  canRead(scope: ScopeRow): boolean;
  canContribute(scope: ScopeRow): boolean;
};

export const MEMORY_DISABLED_MESSAGE = "Memory is not enabled for this company";

export function bankForCompany(companyId: string) {
  return `gs-${companyId}-main`;
}

const PERSON_SCOPE_TAG_PREFIX = "scope:person:";

/** The user a person scope belongs to (GRE-2668), or null for any other scope. */
export function personScopeOwner(scope: Pick<ScopeRow, "kind" | "tag">): string | null {
  return scope.kind === "person" && scope.tag.startsWith(PERSON_SCOPE_TAG_PREFIX)
    ? scope.tag.slice(PERSON_SCOPE_TAG_PREFIX.length)
    : null;
}

/** `greatstone-john` for John Prempeh. Lowercase ASCII only; null when the name has none. */
export function personBankSlug(name: string) {
  const first = name.trim().split(/\s+/)[0] ?? "";
  const slug = first.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 32);
  return slug.length > 0 ? slug : null;
}

function scopeTag(
  kind: MemoryScopeKind,
  ids: { scopeId: string; projectId?: string | null; agentId?: string | null; userId?: string | null },
) {
  switch (kind) {
    case "organization":
      return "scope:org";
    case "project":
    case "restricted_project":
      return `scope:project:${ids.projectId}`;
    case "client":
      return `scope:client:${ids.scopeId}`;
    case "agent":
      return `scope:agent:${ids.agentId}`;
    case "person":
      return `${PERSON_SCOPE_TAG_PREFIX}${ids.userId}`;
  }
}

/**
 * An app outside GSAM acting for one person through a memory key (GRE-958,
 * GRE-1081): Claude Code, Codex and other MCP apps. It reads and proposes as
 * that person; it never confirms, disputes, retires or deletes (deck v7 slide
 * 22, guard 3).
 */
export function isExternalApp(caller: Pick<MemoryCaller, "app">) {
  return caller.app === "memory_key";
}

/**
 * The person an app link acts for: the `memoryConnection` an owner or the
 * person made (GRE-1081). Null for any other agent, so a memory key on an
 * agent that is not a person's link has no person and no rights.
 */
export function memoryLinkPerson(metadata: unknown): string | null {
  const link = (metadata as { memoryConnection?: { createdByUserId?: unknown } } | null)?.memoryConnection;
  return typeof link?.createdByUserId === "string" && link.createdByUserId.length > 0 ? link.createdByUserId : null;
}

export function isHardBoundary(kind: string) {
  return (MEMORY_HARD_BOUNDARY_KINDS as readonly string[]).includes(kind);
}

export function grantedScopeIds(scope: Record<string, unknown> | null | undefined): string[] | null {
  const ids = scope?.memoryScopeIds;
  if (!Array.isArray(ids)) return null;
  return ids.filter((id): id is string => typeof id === "string");
}

/**
 * Does a grant cover this scope? A grant without `memoryScopeIds` covers the
 * organization and ordinary project scopes only. Client and restricted-project
 * scopes must be named. Agent working scopes are never granted.
 */
export function grantCovers(grants: GrantScopes, key: MemoryPermission, scope: ScopeRow) {
  if (!grants.has(key)) return false;
  if (scope.kind === "agent") return false;
  const ids = grantedScopeIds(grants.get(key));
  if (ids) return ids.includes(scope.id);
  return scope.kind === "organization" || scope.kind === "project";
}

export function toScope(row: ScopeRow): MemoryScope {
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind as MemoryScopeKind,
    name: row.name,
    projectId: row.projectId,
    agentId: row.agentId,
    createdAt: row.createdAt,
  };
}

export function toRecord(row: RecordRow, scope: ScopeRow): MemoryRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    scopeId: row.scopeId,
    scopeKind: scope.kind as MemoryScopeKind,
    kind: row.kind as MemoryRecordKind,
    status: row.status as MemoryRecordStatus,
    entryType: row.entryType as MemoryEntryType,
    decisionClass: row.decisionClass as MemoryDecisionClass,
    sensitivity: row.sensitivity as MemorySensitivity,
    title: row.title,
    content: row.content,
    entities: row.entities,
    topics: row.topics,
    contributorAgentId: row.contributorAgentId,
    contributorUserId: row.contributorUserId,
    runId: row.runId,
    sourceKind: row.sourceKind,
    sourceId: row.sourceId,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    supersedesId: row.supersedesId,
    supersededById: row.supersededById,
    supersededAt: row.supersededAt,
    reviewedAt: row.reviewedAt,
    version: row.version,
    retainMode: row.retainMode as MemoryRetainMode,
    syncState: row.syncState as MemorySyncState,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

/**
 * The engine copy of a record. Review state lives in GSAM only; the engine
 * tags never change, so none of them is a status.
 */
export function memoryEngineDocument(row: RecordRow, scope: ScopeRow, mode: MemoryRetainMode): MemoryEngineDocument {
  return {
    bankId: scope.bankId,
    documentId: row.id,
    content: row.title ? `${row.title}\n\n${row.content}` : row.content!,
    context: row.sourceKind ? `${row.sourceKind}:${row.sourceId ?? ""}` : null,
    tags: [
      scope.tag,
      `type:${row.entryType}`,
      `sens:${row.sensitivity}`,
      row.contributorAgentId ? `by:agent:${row.contributorAgentId}` : `by:user:${row.contributorUserId}`,
    ],
    entities: row.entities,
    metadata: { gsamRecordId: row.id, gsamScopeId: scope.id },
    timestamp: (row.effectiveFrom ?? row.createdAt).toISOString(),
    mode,
  };
}

/**
 * Cheap check used when deciding whether to give a run the memory tools. A
 * failed lookup means no memory tools for that run; the run itself goes on.
 */
export async function companyMemoryEnabled(db: Db, companyId: string) {
  try {
    const row = await db
      .select({ enabled: memorySettings.enabled })
      .from(memorySettings)
      .where(eq(memorySettings.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    return row?.enabled === true;
  } catch (error) {
    logger.warn({ err: error, companyId }, "memory setting lookup failed; run starts without memory tools");
    return false;
  }
}

export function memoryGatewayService(
  db: Db,
  options: {
    engine?: MemoryEngine;
    engineTimeoutMs?: number;
    /** Recall shares the engine with retain's extraction, so it gets its own, longer limit (GRE-4292). */
    recallTimeoutMs?: number;
    directRetainSlots?: EngineCallSlots;
  } = {},
) {
  const engine = options.engine ?? unconfiguredMemoryEngine();
  const retainSlots = options.directRetainSlots ?? directRetainSlots;
  const engineTimeoutMs = options.engineTimeoutMs ?? MEMORY_ENGINE_TIMEOUT_MS;
  const recallTimeoutMs = options.recallTimeoutMs ?? MEMORY_ENGINE_RECALL_TIMEOUT_MS;
  const callEngine = <T>(work: () => Promise<T>) =>
    withEngineTimeout(Promise.resolve().then(work), engineTimeoutMs);
  const callEngineForRecall = <T>(work: () => Promise<T>) =>
    withEngineTimeout(Promise.resolve().then(work), recallTimeoutMs);

  async function logOperation(
    caller: MemoryReviewActor,
    operation: string,
    outcome: "ok" | "queued" | "denied" | "unavailable",
    extra: { scopeIds?: string[]; recordId?: string | null; detail?: Record<string, unknown> } = {},
  ) {
    await db.insert(memoryOperations).values({
      companyId: caller.companyId,
      operation,
      outcome,
      actorType: caller.actorType,
      actorId: caller.actorId,
      agentId: caller.agentId,
      runId: caller.runId,
      app: caller.app ?? null,
      sessionId: caller.sessionId ?? null,
      scopeIds: extra.scopeIds ?? [],
      recordId: extra.recordId ?? null,
      detail: extra.detail ?? null,
    });
  }

  /**
   * An agent may name only its own running run (GRE-867). Anything else is
   * refused and logged without the claimed run, so another agent's run never
   * appears as the run of this call.
   */
  async function assertLiveRun(caller: MemoryCaller, operation: string, claimedRunId: string) {
    if (caller.actorType !== "agent" || !caller.agentId) return;
    const live = UUID_RE.test(claimedRunId)
      ? await db
          .select({ id: heartbeatRuns.id })
          .from(heartbeatRuns)
          .where(
            and(
              eq(heartbeatRuns.id, claimedRunId),
              eq(heartbeatRuns.companyId, caller.companyId),
              eq(heartbeatRuns.agentId, caller.agentId),
              eq(heartbeatRuns.status, "running"),
            ),
          )
          .then((rows) => rows[0] ?? null)
      : null;
    if (live) return;
    await logOperation({ ...caller, runId: null }, operation, "denied", {
      detail: { reason: "run_not_live", claimedRunId: claimedRunId.slice(0, 100) },
    });
    throw forbidden("X-Paperclip-Run-Id is not a running run of this agent");
  }

  /** A refused write still leaves a trace under the real caller (GRE-651, GRE-867). Field names only, never values. */
  async function recordRejectedContribute(caller: MemoryCaller, rejected: { unrecognizedFields: string[]; invalidFields: string[] }) {
    await logOperation(caller, "contribute", "denied", { detail: { reason: "invalid_body", ...rejected } });
  }

  async function getSettings(companyId: string): Promise<MemorySettings> {
    const row = await db
      .select()
      .from(memorySettings)
      .where(eq(memorySettings.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    return {
      companyId,
      enabled: row?.enabled ?? false,
      retainMode: (row?.retainMode as MemoryRetainMode | undefined) ?? "extract",
      appSignIn: row?.appSignIn ?? false,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  /** Memory is off by default; while off, no memory route or tool does anything. */
  async function assertEnabled(companyId: string) {
    const settings = await getSettings(companyId);
    if (!settings.enabled) throw notFound(MEMORY_DISABLED_MESSAGE);
    return settings;
  }

  async function updateSettings(caller: MemoryCaller, patch: UpdateMemorySettings): Promise<MemorySettings> {
    if (caller.actorType !== "user" || !caller.isBoardAdmin) {
      await logOperation(caller, "settings_update", "denied", { detail: { ...patch } });
      throw forbidden("Only a company owner or admin can change memory settings");
    }
    const now = new Date();
    await db
      .insert(memorySettings)
      .values({ companyId: caller.companyId, ...patch, updatedByUserId: caller.userId, updatedAt: now })
      .onConflictDoUpdate({
        target: memorySettings.companyId,
        set: { ...patch, updatedByUserId: caller.userId, updatedAt: now },
      });
    await logOperation(caller, "settings_update", "ok", { detail: { ...patch } });
    return getSettings(caller.companyId);
  }

  async function loadGrants(caller: MemoryCaller): Promise<GrantScopes> {
    const rows = await db
      .select({ key: principalPermissionGrants.permissionKey, scope: principalPermissionGrants.scope })
      .from(principalPermissionGrants)
      .where(
        and(
          eq(principalPermissionGrants.companyId, caller.companyId),
          eq(principalPermissionGrants.principalType, caller.actorType),
          eq(principalPermissionGrants.principalId, caller.actorId),
          like(principalPermissionGrants.permissionKey, "memory:%"),
        ),
      );
    return new Map(rows.map((row) => [row.key, row.scope ?? null]));
  }

  /**
   * The person behind an external app, as a caller of their own, while they
   * are still an active member. Null when the app is not tied to one.
   */
  async function externalAppPerson(caller: MemoryCaller): Promise<MemoryCaller | null> {
    if (!caller.agentId) return null;
    const agent = await db
      .select({ metadata: agents.metadata })
      .from(agents)
      .where(and(eq(agents.id, caller.agentId), eq(agents.companyId, caller.companyId), ne(agents.status, "terminated")))
      .then((rows) => rows[0] ?? null);
    const userId = agent ? memoryLinkPerson(agent.metadata) : null;
    if (!userId) return null;
    const membership = await db
      .select({ role: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, caller.companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, userId),
          eq(companyMemberships.status, "active"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (!membership) return null;
    return {
      companyId: caller.companyId,
      actorType: "user",
      actorId: userId,
      agentId: null,
      userId,
      runId: null,
      isBoardAdmin: membership.role === "owner" || membership.role === "admin",
    };
  }

  /** Access is checked on every call, never cached (G1 decision 6). */
  async function accessFor(caller: MemoryCaller): Promise<MemoryAccess> {
    const grants = await loadGrants(caller);
    const ownsAgentScope = (scope: ScopeRow) =>
      scope.kind === "agent" && caller.agentId !== null && scope.agentId === caller.agentId;
    if (isExternalApp(caller)) {
      // GRE-1081: an app reads and proposes as its person, never beyond its
      // own link's rights, and never with an admin bypass. Client and
      // restricted scopes stay off unless the link's own grant names them.
      const personCaller = await externalAppPerson(caller);
      const person = personCaller ? await accessFor(personCaller) : null;
      return {
        isOwner: false,
        grants,
        ownsAgentScope,
        person: personCaller?.userId ?? null,
        canRead(scope: ScopeRow) {
          if (!person || scope.companyId !== caller.companyId) return false;
          if (ownsAgentScope(scope)) return true;
          if (scope.kind === "organization") return person.canRead(scope);
          // GRE-2668: a person's own apps share that person's own work.
          if (personScopeOwner(scope) === personCaller!.userId) return true;
          return grantCovers(grants, "memory:read", scope) && person.canRead(scope);
        },
        canContribute(scope: ScopeRow) {
          if (!person || scope.companyId !== caller.companyId) return false;
          if (ownsAgentScope(scope)) return true;
          // Only a link allowed to propose at all (the connect button's "can contribute").
          if (personScopeOwner(scope) === personCaller!.userId) return grants.has("memory:contribute");
          return grantCovers(grants, "memory:contribute", scope) && person.canContribute(scope);
        },
      };
    }
    const isAdmin = (caller.actorType === "user" && caller.isBoardAdmin) || grants.has("memory:admin");
    // An agent acting for a person reads person scopes only for that person,
    // or for anyone when that person is the owner (GRE-2668 kept for runs
    // that act for nobody).
    const responsibleUserId = caller.actorType === "agent" ? caller.responsibleUserId?.trim() || null : null;
    const responsibleIsOwner = responsibleUserId
      ? await isActiveCompanyOwner(db, caller.companyId, responsibleUserId)
      : false;
    const agentMayReadPersonScope = (scope: ScopeRow) =>
      !responsibleUserId || responsibleIsOwner || personScopeOwner(scope) === responsibleUserId;
    return {
      /** John: a person who owns or administers the company. Never an agent, whatever its grants. */
      isOwner: caller.actorType === "user" && caller.isBoardAdmin,
      grants,
      ownsAgentScope,
      person: caller.userId,
      canRead(scope: ScopeRow) {
        if (scope.companyId !== caller.companyId) return false;
        if (isAdmin || ownsAgentScope(scope)) return true;
        // Every member of the company reads organization memory by default.
        if (scope.kind === "organization") return true;
        if (caller.userId !== null && personScopeOwner(scope) === caller.userId) return true;
        // GRE-2668: every GSAM agent may read a person's shared work when it
        // names the scope (`greatstone-john`); it is not in an agent's default
        // recall, and an agent never writes to it.
        if (caller.actorType === "agent" && scope.kind === "person") return agentMayReadPersonScope(scope);
        return grantCovers(grants, "memory:read", scope);
      },
      canContribute(scope: ScopeRow) {
        if (scope.companyId !== caller.companyId) return false;
        if (isAdmin || ownsAgentScope(scope)) return true;
        if (caller.userId !== null && personScopeOwner(scope) === caller.userId) return true;
        return grantCovers(grants, "memory:contribute", scope);
      },
    };
  }

  async function insertScopeIfMissing(values: typeof memoryScopes.$inferInsert) {
    await db.insert(memoryScopes).values(values).onConflictDoNothing({
      target: [memoryScopes.companyId, memoryScopes.tag],
    });
  }

  /** The organization scope and the calling agent's working scope always exist. */
  async function ensureDefaultScopes(caller: MemoryCaller) {
    await insertScopeIfMissing({
      companyId: caller.companyId,
      kind: "organization",
      name: "Organization",
      bankId: bankForCompany(caller.companyId),
      tag: "scope:org",
    });
    if (caller.agentId) {
      const agent = await db
        .select({ id: agents.id, name: agents.name })
        .from(agents)
        .where(and(eq(agents.id, caller.agentId), eq(agents.companyId, caller.companyId)))
        .then((rows) => rows[0] ?? null);
      if (agent) {
        await insertScopeIfMissing({
          companyId: caller.companyId,
          kind: "agent",
          name: `${agent.name} working notes`,
          agentId: agent.id,
          bankId: bankForCompany(caller.companyId),
          tag: scopeTag("agent", { scopeId: "", agentId: agent.id }),
        });
      }
    }
    // GRE-2668: a person's app links share one person scope, made the first
    // time one of them calls. The person reads it in GSAM once it exists.
    if (isExternalApp(caller)) {
      const personUserId = (await externalAppPerson(caller))?.userId ?? null;
      if (personUserId) await ensurePersonScope(caller.companyId, personUserId);
    }
  }

  /**
   * One person's own work (GRE-2668): bank `greatstone-<first name>`, or with
   * the start of the user id added when another scope already has that bank.
   * Agents read it only through a `memory:read` grant that names it.
   */
  async function ensurePersonScope(companyId: string, userId: string): Promise<ScopeRow> {
    const tag = scopeTag("person", { scopeId: "", userId });
    const existing = await db
      .select()
      .from(memoryScopes)
      .where(and(eq(memoryScopes.companyId, companyId), eq(memoryScopes.tag, tag)))
      .then((rows) => rows[0] ?? null);
    if (existing) return existing;
    const user = await db
      .select({ name: authUsers.name })
      .from(authUsers)
      .where(eq(authUsers.id, userId))
      .then((rows) => rows[0] ?? null);
    const slug = personBankSlug(user?.name ?? "") ?? "person";
    const suffix = userId.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase();
    const taken = await db
      .select({ id: memoryScopes.id })
      .from(memoryScopes)
      .where(eq(memoryScopes.bankId, `greatstone-${slug}`))
      .then((rows) => rows.length > 0);
    await insertScopeIfMissing({
      companyId,
      kind: "person",
      name: `${user?.name?.trim() || "Person"}'s work`,
      bankId: taken ? `greatstone-${slug}-${suffix}` : `greatstone-${slug}`,
      tag,
    });
    return db
      .select()
      .from(memoryScopes)
      .where(and(eq(memoryScopes.companyId, companyId), eq(memoryScopes.tag, tag)))
      .then((rows) => rows[0]!);
  }

  async function listCompanyScopes(companyId: string) {
    return db.select().from(memoryScopes).where(eq(memoryScopes.companyId, companyId));
  }

  async function listScopes(caller: MemoryCaller): Promise<MemoryScope[]> {
    await assertEnabled(caller.companyId);
    await ensureDefaultScopes(caller);
    const access = await accessFor(caller);
    const scopes = (await listCompanyScopes(caller.companyId)).filter((scope) => access.canRead(scope));
    return scopes.map(toScope);
  }

  /**
   * `my_work`: the caller's own person scope. A bank name (`greatstone-john`):
   * that person scope, if the caller may read it. Null otherwise, which the
   * tools answer as "scope not found".
   */
  async function resolvePersonScopeRef(caller: MemoryCaller, ref: string): Promise<string | null> {
    await assertEnabled(caller.companyId);
    await ensureDefaultScopes(caller);
    const access = await accessFor(caller);
    const match = (await listCompanyScopes(caller.companyId)).find(
      (scope) =>
        scope.kind === "person" &&
        (ref === MEMORY_MY_WORK_SCOPE_REF ? personScopeOwner(scope) === access.person : scope.bankId === ref),
    );
    return match && access.canRead(match) ? match.id : null;
  }

  async function createScope(caller: MemoryCaller, input: CreateMemoryScope): Promise<MemoryScope> {
    await assertEnabled(caller.companyId);
    if (caller.actorType !== "user" || !caller.isBoardAdmin) {
      await logOperation(caller, "scope_create", "denied", { detail: { kind: input.kind } });
      throw forbidden("Only a company owner or admin can create memory scopes");
    }
    if (input.kind === "person") {
      throw badRequest("A person scope is made on first use by that person or their app; it cannot be created here");
    }
    const needsProject = input.kind === "project" || input.kind === "restricted_project";
    if (needsProject !== Boolean(input.projectId)) {
      throw badRequest(needsProject ? "projectId is required for a project scope" : "projectId is only for project scopes");
    }
    if ((input.kind === "agent") !== Boolean(input.agentId)) {
      throw badRequest(input.kind === "agent" ? "agentId is required for an agent scope" : "agentId is only for agent scopes");
    }
    if (input.projectId) {
      const project = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, caller.companyId)))
        .then((rows) => rows[0] ?? null);
      if (!project) throw notFound("Project not found");
    }
    if (input.agentId) {
      const agent = await db
        .select({ id: agents.id })
        .from(agents)
        .where(and(eq(agents.id, input.agentId), eq(agents.companyId, caller.companyId)))
        .then((rows) => rows[0] ?? null);
      if (!agent) throw notFound("Agent not found");
    }
    const id = crypto.randomUUID();
    const tag = scopeTag(input.kind, { scopeId: id, projectId: input.projectId, agentId: input.agentId });
    // Client and restricted-project memory live in their own bank: knowing the
    // company bank never reaches them.
    const bankId = isHardBoundary(input.kind) ? `gs-${caller.companyId}-${id}` : bankForCompany(caller.companyId);
    const [row] = await db
      .insert(memoryScopes)
      .values({
        id,
        companyId: caller.companyId,
        kind: input.kind,
        name: input.name,
        projectId: input.projectId ?? null,
        agentId: input.agentId ?? null,
        bankId,
        tag,
      })
      .onConflictDoNothing({ target: [memoryScopes.companyId, memoryScopes.tag] })
      .returning();
    if (!row) throw conflict("A memory scope for this target already exists");
    await logOperation(caller, "scope_create", "ok", { scopeIds: [row.id], detail: { kind: row.kind } });
    return toScope(row);
  }

  async function loadScope(companyId: string, scopeId: string) {
    return db
      .select()
      .from(memoryScopes)
      .where(and(eq(memoryScopes.id, scopeId), eq(memoryScopes.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  /**
   * Waits for the gateway's own retain to end, up to the retain limit and not
   * the caller's, and records the result once. Never rejects: if the result cannot be
   * stored, the entry stays queued and the drain sends it again.
   */
  async function settleDirectRetain(
    call: Promise<MemoryEngineRetainResult | void>,
    recordId: string,
    entry: MemoryIngestEntry,
  ): Promise<"ok" | "queued" | "unavailable"> {
    try {
      let result: MemoryEngineRetainResult | void;
      try {
        result = await withEngineTimeout(call, MEMORY_ENGINE_RETAIN_TIMEOUT_MS);
      } catch (error) {
        const now = new Date();
        const classified = classifyEngineError(error, now);
        logger.warn(
          { err: error, recordId, kind: classified.kind },
          "memory engine retain failed; record kept as pending and queued for retry",
        );
        await settleDirectMemoryIngest(db, entry.id, {
          now,
          outcome: "deferred",
          // A rejection is retried once by the drain, which parks it for a named owner.
          nextAttemptAt:
            classified.kind === "rejected"
              ? now
              : nextAttemptAt({ now, attempts: entry.attempts + 1, classified }),
          kind: classified.kind,
          error: classified.message,
        });
        return "unavailable";
      }
      await settleDirectMemoryIngest(db, entry.id, { now: new Date(), outcome: "synced", usage: result?.usage ?? null });
      return "ok";
    } catch (error) {
      logger.warn({ err: error, recordId }, "memory retain result was not stored; the queue sends the record again");
      return "queued";
    }
  }

  async function contribute(caller: MemoryCaller, input: ContributeMemory): Promise<MemoryContributeResult> {
    const settings = await assertEnabled(caller.companyId);
    await ensureDefaultScopes(caller);
    const scope = await loadScope(caller.companyId, input.scopeId);
    const access = await accessFor(caller);
    if (!scope || !access.canContribute(scope)) {
      await logOperation(caller, "contribute", "denied", { scopeIds: [input.scopeId] });
      // Same answer for "no such scope" and "not yours", so ids leak nothing.
      throw notFound("Memory scope not found");
    }
    if (input.effectiveFrom && input.effectiveTo && input.effectiveTo < input.effectiveFrom) {
      throw badRequest("effectiveTo must not be before effectiveFrom");
    }
    if (input.entryType && input.status && input.entryType !== input.status) {
      throw badRequest("entryType and status must match; send entryType only");
    }
    const entryType = input.entryType ?? input.status ?? "proposal";
    // The tag check needs topics; the text check (GRE-934) only catches
    // differing values, so client proposals still carry topics (GRE-886).
    // Refused before anything is written.
    if (scope.kind === "client" && entryType === "proposal" && input.topics.length === 0) {
      await logOperation(caller, "contribute", "denied", {
        scopeIds: [scope.id],
        detail: { reason: MEMORY_TOPICS_REQUIRED_CODE },
      });
      throw badRequest(
        "A proposal in a client scope needs at least one topic, so it can be checked for conflicts with approved decisions",
        { code: MEMORY_TOPICS_REQUIRED_CODE },
      );
    }
    // Checked before anything is written, so a refused value is in no table
    // here or in the engine (GRE-868). The audit row names pattern types only.
    const matchedTypes = detectSensitiveContent(
      [input.title, input.content, input.sourceId, ...input.entities, ...input.topics, input.evidence ? JSON.stringify(input.evidence) : null]
        .filter(Boolean)
        .join("\n"),
    );
    if (matchedTypes.length > 0) {
      await logOperation(caller, "contribute", "denied", {
        scopeIds: [scope.id],
        detail: { reason: MEMORY_SENSITIVE_CONTENT_CODE, matchedTypes },
      });
      throw new MemorySensitiveContentError(matchedTypes);
    }
    // From an outside app, no client detail before that client's NDA (1 Jan 2027).
    if (isExternalApp(caller)) {
      const named = namesMentioned(
        [input.title, input.content, ...input.entities, ...input.topics].filter(Boolean).join("\n"),
        await preNdaClientNames(db, caller.companyId),
      );
      if (named.length > 0) {
        // Names stay out of the audit row, like the values above.
        await logOperation(caller, "contribute", "denied", {
          scopeIds: [scope.id],
          detail: { reason: MEMORY_PRE_NDA_CLIENT_CODE, count: named.length },
        });
        throw new MemoryPreNdaClientError(named.length);
      }
    }

    // The record and its outbox entry are written together, so a record never
    // exists without a way to reach the engine (GRE-673).
    const { row, document, entry, possibleConflicts } = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(memoryRecords)
        .values({
          companyId: caller.companyId,
          scopeId: scope.id,
          kind: "source_statement",
          // Every contribution starts unreviewed; only review can approve it (GRE-886).
          status: "unreviewed",
          entryType,
          decisionClass: input.decisionClass,
          sensitivity: input.sensitivity,
          title: input.title ?? null,
          content: input.content,
          entities: input.entities,
          topics: input.topics,
          contributorAgentId: caller.agentId,
          contributorUserId: caller.userId,
          runId: caller.runId,
          sourceKind: input.sourceKind ?? null,
          sourceId: input.sourceId ?? null,
          evidence: input.evidence ?? null,
          effectiveFrom: input.effectiveFrom ?? null,
          effectiveTo: input.effectiveTo ?? null,
          retainMode: settings.retainMode,
          syncState: "pending",
        })
        .returning();
      const doc = memoryEngineDocument(inserted, scope, settings.retainMode);
      const queued = await enqueueMemoryIngest(tx, {
        companyId: caller.companyId,
        recordId: inserted.id,
        op: "retain",
        payload: doc as unknown as Record<string, unknown>,
        // Keep the drain, and the engine delete of a record deleted meanwhile,
        // off the entry for as long as the call below can run.
        notBefore: new Date(Date.now() + MEMORY_ENGINE_RETAIN_TIMEOUT_MS + DIRECT_RETAIN_GRACE_MS),
      });
      const now = inserted.createdAt;
      await insertReviewEvent(tx, caller, inserted, { action: "contribute", toStatus: "unreviewed", now });
      // A new entry never overwrites an approved one: it only opens a conflict for review.
      const conflicts = scope.kind === "agent" ? [] : await flagPossibleConflicts(tx, caller, inserted, now);
      return { row: inserted, document: doc, entry: queued, possibleConflicts: conflicts };
    });

    // One direct call so the caller hears "ok" when the engine is up. The
    // engine extracts facts first and often needs longer than the caller waits
    // (GRE-10712): the save is then `queued`, and the call finishes and settles
    // in the background. On a failure the entry stays queued and the drain
    // retries it; a plan limit or an outage never fails the record. When the
    // direct slots are full the engine is busy, not down: the entry stays
    // queued for the serial drain and recall keeps its headroom (GRE-984).
    const direct = retainSlots.tryRun(() => engine.retain(document));
    const delivery = direct ? settleDirectRetain(direct, row.id, entry) : null;
    const outcome = delivery ? await answerWithin(delivery, engineTimeoutMs, "queued" as const) : "ok";
    if (!delivery) {
      await releaseMemoryIngest(db, entry.id, new Date(Date.now() + engineTimeoutMs + DIRECT_RETAIN_GRACE_MS));
    }
    const synced =
      delivery && outcome !== "queued"
        ? await db.select().from(memoryRecords).where(eq(memoryRecords.id, row.id)).then((rows) => rows[0] ?? row)
        : row;
    const engineAvailable = outcome !== "unavailable";

    // Marks for the reviewer only; nothing here changes the record's status.
    const flags: MemoryContributionFlag[] = detectContributionFlags([input.title, input.content].filter(Boolean).join("\n"));
    if (possibleConflicts.length > 0) flags.push("possible_conflict");
    await logOperation(caller, "contribute", outcome, {
      scopeIds: [scope.id],
      recordId: row.id,
      detail: {
        retainMode: settings.retainMode,
        entryType: row.entryType,
        possibleConflicts: possibleConflicts.length,
        flags,
        ...(direct ? {} : { queued: "engine_busy" }),
      },
    });
    // The save is already logged as `queued`, so a failure after that gets its
    // own row: an engine that hangs must not look like a slow one.
    if (delivery && outcome === "queued") {
      void delivery
        .then(async (late) => {
          if (late === "unavailable") {
            await logOperation(caller, "ingest_late_failure", "unavailable", { scopeIds: [scope.id], recordId: row.id });
          }
        })
        .catch((error) => logger.warn({ err: error, recordId: row.id }, "memory late retain failure was not logged"));
    }
    return {
      record: toRecord(synced, scope),
      engineAvailable,
      message: outcome === "ok" ? null : MEMORY_CONTRIBUTION_DEFERRED_MESSAGE,
      possibleConflicts,
      conflictNote: possibleConflicts.length > 0 ? MEMORY_CONFLICT_NOTE : null,
      flags,
      flagNote: flags.length > 0 ? MEMORY_FLAG_NOTE : null,
    };
  }

  async function getRecord(caller: MemoryCaller, recordId: string): Promise<MemoryRecord> {
    await assertEnabled(caller.companyId);
    const row = await db
      .select()
      .from(memoryRecords)
      .where(and(eq(memoryRecords.id, recordId), eq(memoryRecords.companyId, caller.companyId)))
      .then((rows) => rows[0] ?? null);
    const scope = row ? await loadScope(caller.companyId, row.scopeId) : null;
    const access = await accessFor(caller);
    if (!row || !scope || !access.canRead(scope)) {
      await logOperation(caller, "get", "denied", { recordId: row ? row.id : null, detail: { requestedId: recordId } });
      throw notFound("Memory record not found");
    }
    await logOperation(caller, "get", "ok", { scopeIds: [scope.id], recordId: row.id });
    if (row.status !== "deleted") {
      await db.update(memoryRecords).set({ lastUsedAt: new Date() }).where(eq(memoryRecords.id, row.id));
    }
    return toRecord(row, scope);
  }

  /**
   * Links every engine fact the gateway sees to the record and contributor it
   * came from (plan 8.5). Ids only; the fact text stays in the engine. A
   * failure here never fails the recall.
   */
  async function recordExtractedFacts(
    companyId: string,
    hits: MemoryEngineHit[],
    rowsById: Map<string, RecordRow>,
    scopesById: Map<string, ScopeRow>,
    now: Date,
  ) {
    const values = hits.flatMap((hit) => {
      const row = rowsById.get(hit.documentId);
      if (!row || !hit.unitId) return [];
      return [{
        companyId,
        recordId: row.id,
        bankId: scopesById.get(row.scopeId)!.bankId,
        engineUnitId: hit.unitId.slice(0, 200),
        factType: hit.factType?.slice(0, 50) ?? null,
        contributorAgentId: row.contributorAgentId,
        contributorUserId: row.contributorUserId,
        firstSeenAt: now,
        lastSeenAt: now,
      }];
    });
    if (values.length === 0) return;
    const unique = [...new Map(values.map((value) => [`${value.bankId}:${value.engineUnitId}`, value])).values()];
    try {
      await db
        .insert(memoryExtractedFacts)
        .values(unique)
        .onConflictDoUpdate({
          target: [memoryExtractedFacts.companyId, memoryExtractedFacts.bankId, memoryExtractedFacts.engineUnitId],
          set: { lastSeenAt: now },
        });
    } catch (error) {
      logger.warn({ err: error, companyId }, "memory extracted-fact provenance write failed; recall goes on");
    }
  }

  /**
   * Records that held approval and were in their effective window on `asOf`.
   * A superseded record counts when it was ever approved; supersession sets
   * its `effectiveTo` to the replacement's start. The window is the dates the
   * contributor gave (or the creation time), not when the review happened.
   */
  async function inForceAsOf(companyId: string, records: MemoryRecord[], asOf: Date) {
    const inWindow = records.filter((record) => {
      const from = new Date(record.effectiveFrom ?? record.createdAt);
      const to = record.effectiveTo ? new Date(record.effectiveTo) : null;
      return from <= asOf && (!to || to > asOf);
    });
    const superseded = inWindow.filter((record) => record.status === "superseded").map((record) => record.id);
    const wasApproved = new Set(
      superseded.length === 0
        ? []
        : await db
            .selectDistinct({ recordId: memoryReviewEvents.recordId })
            .from(memoryReviewEvents)
            .where(
              and(
                eq(memoryReviewEvents.companyId, companyId),
                inArray(memoryReviewEvents.recordId, superseded),
                eq(memoryReviewEvents.toStatus, "approved"),
              ),
            )
            .then((rows) => rows.map((row) => row.recordId)),
    );
    return new Set(
      inWindow
        .filter((record) => record.status === "approved" || wasApproved.has(record.id))
        .map((record) => record.id),
    );
  }

  async function recall(caller: MemoryCaller, input: RecallMemory): Promise<MemoryRecallResult> {
    await assertEnabled(caller.companyId);
    await ensureDefaultScopes(caller);
    const access = await accessFor(caller);
    const companyScopes = await listCompanyScopes(caller.companyId);

    let scopes: ScopeRow[];
    if (input.scopeIds && input.scopeIds.length > 0) {
      const byId = new Map(companyScopes.map((scope) => [scope.id, scope]));
      const denied = input.scopeIds.filter((id) => {
        const scope = byId.get(id);
        return !scope || !access.canRead(scope);
      });
      if (denied.length > 0) {
        await logOperation(caller, "recall", "denied", { scopeIds: input.scopeIds, detail: { deniedScopeIds: denied } });
        throw notFound("Memory scope not found");
      }
      scopes = input.scopeIds.map((id) => byId.get(id)!);
    } else {
      // Without explicit scopes, recall never crosses a client or
      // restricted-project boundary, even for an admin. A person scope is
      // searched for its own person (and their apps) and for a caller whose
      // grant names it (GRE-2668); agents and admins name it to search it.
      scopes = companyScopes.filter((scope) => {
        if (!access.canRead(scope)) return false;
        if (scope.kind !== "person") return !isHardBoundary(scope.kind);
        return personScopeOwner(scope) === access.person || grantCovers(access.grants, "memory:read", scope);
      });
    }
    const scopeIds = scopes.map((scope) => scope.id);

    const tagsByBank = new Map<string, string[]>();
    for (const scope of scopes) {
      tagsByBank.set(scope.bankId, [...(tagsByBank.get(scope.bankId) ?? []), scope.tag]);
    }

    const hits: MemoryEngineHit[] = [];
    try {
      for (const [bankId, tags] of tagsByBank) {
        hits.push(
          ...(await callEngineForRecall(() => engine.recall({ bankId, query: input.query, tags, limit: input.limit }))),
        );
      }
    } catch (error) {
      if (!(error instanceof MemoryEngineUnavailableError)) throw error;
      logger.warn({ err: error, companyId: caller.companyId }, "memory engine recall failed");
      await logOperation(caller, "recall", "unavailable", { scopeIds });
      return { available: false, message: MEMORY_UNAVAILABLE_MESSAGE, results: [] };
    }

    // The engine is never trusted on its own: every hit is checked against the
    // GSAM record, its company, its scope and its status.
    const documentIds = [...new Set(hits.map((hit) => hit.documentId))].filter((id) =>
      /^[0-9a-f-]{36}$/i.test(id),
    );
    const rows = documentIds.length === 0 || scopeIds.length === 0
      ? []
      : await db
          .select()
          .from(memoryRecords)
          .where(
            and(
              eq(memoryRecords.companyId, caller.companyId),
              inArray(memoryRecords.id, documentIds),
              inArray(memoryRecords.scopeId, scopeIds),
              ne(memoryRecords.status, "deleted"),
            ),
          );
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    const scopesById = new Map(scopes.map((scope) => [scope.id, scope]));

    const best = new Map<string, MemoryRecallHit>();
    for (const hit of hits) {
      const row = rowsById.get(hit.documentId);
      if (!row) continue;
      const existing = best.get(row.id);
      if (existing && (existing.score ?? 0) >= (hit.score ?? 0)) continue;
      best.set(row.id, { record: toRecord(row, scopesById.get(row.scopeId)!), excerpt: hit.text, score: hit.score, conflicts: [] });
    }
    const matched = [...best.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, input.limit);

    // Material disputes travel with the result: open conflicts on each record,
    // plus the approved record a match conflicts with and the record that
    // replaced a superseded match, even when the engine did not return them.
    const matchedIds = matched.map((hit) => hit.record.id);
    const { links } = await openConflictLinks(db, caller.companyId, matchedIds);
    const relatedIds = new Set<string>();
    for (const hit of matched) {
      for (const link of links.get(hit.record.id) ?? []) if (!link.isApprovedSide) relatedIds.add(link.otherRecordId);
      if (hit.record.supersededById) relatedIds.add(hit.record.supersededById);
      // As of a past date the answer may be the record a match replaced.
      if (input.asOf && hit.record.supersedesId) relatedIds.add(hit.record.supersedesId);
    }
    matchedIds.forEach((id) => relatedIds.delete(id));
    const relatedRows = relatedIds.size === 0
      ? []
      : await db
          .select()
          .from(memoryRecords)
          .where(
            and(
              eq(memoryRecords.companyId, caller.companyId),
              inArray(memoryRecords.id, [...relatedIds]),
              inArray(memoryRecords.scopeId, scopeIds),
              ne(memoryRecords.status, "deleted"),
            ),
          );
    const added: MemoryRecallHit[] = relatedRows.map((row) => ({
      record: toRecord(row, scopesById.get(row.scopeId)!),
      excerpt: [row.title, row.content].filter(Boolean).join("\n\n").slice(0, 2_000),
      score: null,
      conflicts: [],
      addedBecause: matched.some((hit) => hit.record.supersededById === row.id || hit.record.supersedesId === row.id)
        ? "supersession"
        : "conflict",
    }));
    // Both sides of a conflict always sit in one scope, so every link here is
    // to a record this caller may read.
    const addedLinks = (await openConflictLinks(db, caller.companyId, added.map((hit) => hit.record.id))).links;
    for (const hit of matched) hit.conflicts = links.get(hit.record.id) ?? [];
    for (const hit of added) hit.conflicts = addedLinks.get(hit.record.id) ?? [];

    // Approved knowledge first, then disputes, then unreviewed, then history.
    // Newest is never treated as correct. With `asOf`, what was in force on
    // that date goes before everything else.
    const rank: Record<string, number> = { approved: 0, disputed: 1, unreviewed: 2, superseded: 3, retired: 5 };
    const candidates = [...matched, ...added];
    if (input.asOf) {
      const inForce = await inForceAsOf(caller.companyId, candidates.map((hit) => hit.record), input.asOf);
      for (const hit of candidates) hit.inForceAsOf = inForce.has(hit.record.id);
    }
    // A proposal left unreviewed past the expiry age ranks after history (GRE-1089).
    const expiredBefore = Date.now() - MEMORY_REVIEW_EXPIRED_DAYS * DAY_MS;
    const statusRank = (record: MemoryRecord) =>
      record.status === "unreviewed" && new Date(record.createdAt).getTime() <= expiredBefore ? 4 : (rank[record.status] ?? 9);
    const order = (hit: MemoryRecallHit) => (hit.inForceAsOf === false ? 10 : 0) + statusRank(hit.record);
    // A query naming a tool means that tool's synced session, ahead of
    // everything else; one asking for "last" or "latest" then wants the
    // newest of those first, not the highest-scoring (GRE-4292).
    const sourceKindHint = querySourceKindHint(input.query);
    const newestFirst = queryWantsNewestFirst(input.query);
    const toolRank = (hit: MemoryRecallHit) =>
      sourceKindHint ? (hit.record.sourceKind === sourceKindHint ? 0 : 1) : 0;
    const results = candidates.sort((a, b) => {
      const byTool = toolRank(a) - toolRank(b);
      if (byTool !== 0) return byTool;
      const byStatus = order(a) - order(b);
      if (byStatus !== 0) return byStatus;
      return newestFirst
        ? recordTimestampMs(b.record) - recordTimestampMs(a.record)
        : (b.score ?? -1) - (a.score ?? -1);
    });

    const now = new Date();
    if (matchedIds.length > 0) {
      await db
        .update(memoryRecords)
        .set({ lastUsedAt: now })
        .where(and(eq(memoryRecords.companyId, caller.companyId), inArray(memoryRecords.id, matchedIds)));
    }
    await recordExtractedFacts(caller.companyId, hits, rowsById, scopesById, now);

    await logOperation(caller, "recall", "ok", {
      scopeIds,
      detail: { returned: results.length, engineHits: hits.length },
    });
    return {
      available: true,
      note: MEMORY_EVIDENCE_NOTE,
      conflictNote: MEMORY_CONFLICT_NOTE,
      ...(input.asOf ? { asOf: input.asOf.toISOString() } : {}),
      results,
    };
  }

  return {
    /** For the review service (review.ts) only; routes use the methods below. */
    internals: { accessFor, externalAppPerson, logOperation, loadScope, callEngine, engine, engineTimeoutMs },
    getSettings,
    updateSettings,
    assertEnabled,
    assertLiveRun,
    recordRejectedContribute,
    listScopes,
    createScope,
    ensurePersonScope,
    resolvePersonScopeRef,
    contribute,
    getRecord,
    recall,
  };
}

export type MemoryGatewayService = ReturnType<typeof memoryGatewayService>;
