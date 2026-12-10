import { createHash } from "node:crypto";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { heartbeatRuns } from "@greatstone/db";
import { addLiveRunSecretValue } from "@greatstone/adapter-utils/run-secret-values";
import { REDACTED_EVENT_VALUE } from "../redaction.js";
import { getSecretProvider } from "../secrets/provider-registry.js";
import type { StoredSecretVersionMaterial } from "../secrets/types.js";
import { readRunFailureCause, withoutSqlStatementText } from "@greatstone/shared";

/**
 * A run row's `error` without SQL statement text. A run error can carry a
 * Drizzle `Failed query:` statement and its parameters; every run read that
 * passes through here drops them.
 */
function withoutSqlRunError<T>(value: T): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (typeof record.error !== "string") return value;
  const error = withoutSqlStatementText(record.error, readRunFailureCause(record.resultJson));
  return error === record.error ? value : { ...record, error } as T;
}

const REGISTRY_KEY = "paperclipSecretRedactions";
// Project only the registry: run contexts can contain megabytes of prompt data.
const registrySnapshot = sql`jsonb_build_object('paperclipSecretRedactions', ${heartbeatRuns.contextSnapshot} -> 'paperclipSecretRedactions')`;

type RegistryEntry = {
  fingerprintSha256: string;
  material: StoredSecretVersionMaterial;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function registryEntries(contextSnapshot: unknown): RegistryEntry[] {
  const context = asRecord(contextSnapshot);
  const raw = context?.[REGISTRY_KEY];
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value) => {
    const entry = asRecord(value);
    const material = asRecord(entry?.material);
    return typeof entry?.fingerprintSha256 === "string" && material
      ? [{ fingerprintSha256: entry.fingerprintSha256, material }]
      : [];
  });
}

function redactText(input: string, values: string[]) {
  // Historical transcripts may predate identity-material registration. Scrub
  // whole PEM blocks, including JSON-escaped text, and bare Ed25519 PKCS#8 DER.
  input = input
    .replace(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/g, REDACTED_EVENT_VALUE)
    .replace(/MC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/]{43}/g, REDACTED_EVENT_VALUE);
  const expanded = values.flatMap((value) => /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(value)
    ? [value, value.trim(), JSON.stringify(value).slice(1, -1), ...value.split(/\r?\n/).filter((line) => line && !line.startsWith("-----"))]
    : [value]).sort((left, right) => right.length - left.length);
  return expanded.reduce(
    (result, value) => value.length > 0 ? result.split(value).join(REDACTED_EVENT_VALUE) : result,
    input,
  );
}

// A copied preview deliberately lacks the live encryption key. If a stored
// redaction value cannot be resolved, no free-text field on that run is safe
// to return: the value might occur anywhere in it. Keep only trusted run
// identity/state fields so the list stays usable and marks the loss clearly.
const UNAVAILABLE_RUN_SAFE_FIELDS = new Set([
  "id", "companyId", "agentId", "status", "invocationSource",
  "startedAt", "finishedAt", "createdAt", "updatedAt",
  "logCompressed", "lastOutputSeq", "processLossRetryCount", "continuationAttempt",
]);

function unavailableRunProjection<T extends { id: string }>(run: T): T {
  return {
    ...Object.fromEntries(Object.entries(run).map(([key, value]) => [
      key, UNAVAILABLE_RUN_SAFE_FIELDS.has(key) ? value : null,
    ])),
    secretRedactionState: "unavailable",
  } as unknown as T;
}

// The same failure on a single run or issue-wide payload (comments, run log,
// wake context) has no fixed shape, so mask every string except identity,
// time and enum keys. Strings stay strings so callers and the UI still render.
const UNAVAILABLE_SAFE_KEY = /^(id|identifier|status|state|kind|type|priority|role)$|(Id|Ids|At)$/;

function maskUnresolvedText<T>(input: T, key: string | null): T {
  if (typeof input === "string") {
    return (key && UNAVAILABLE_SAFE_KEY.test(key) ? input : REDACTED_EVENT_VALUE) as T;
  }
  if (Array.isArray(input)) return input.map((value) => maskUnresolvedText(value, key)) as T;
  if (input instanceof Date) return input;
  const record = asRecord(input);
  if (!record) return input;
  return Object.fromEntries(
    Object.entries(record)
      .filter(([entryKey]) => entryKey !== REGISTRY_KEY)
      .map(([entryKey, value]) => [entryKey, maskUnresolvedText(value, entryKey)]),
  ) as T;
}

function unavailableProjection<T>(value: T): T {
  const mark = (item: unknown) => {
    const record = item instanceof Date ? null : asRecord(item);
    return record
      ? { ...maskUnresolvedText(record, null), secretRedactionState: "unavailable" }
      : maskUnresolvedText(item, null);
  };
  return (Array.isArray(value) ? value.map(mark) : mark(value)) as T;
}

export function redactRegisteredSecretValues<T>(input: T, values: string[]): T {
  if (typeof input === "string") return redactText(input, values) as T;
  if (Array.isArray(input)) return input.map((value) => redactRegisteredSecretValues(value, values)) as T;
  // Dates carry no redactable text; rebuilding them via Object.entries would
  // collapse them to `{}` and break every timestamp in redacted responses.
  if (input instanceof Date) return input;
  const record = asRecord(input);
  if (!record) return input;
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => key !== REGISTRY_KEY)
      .map(([key, value]) => [key, redactRegisteredSecretValues(value, values)]),
  ) as T;
}

export function createRunSecretRedactionRegistry(db: Db) {
  const provider = getSecretProvider("local_encrypted");

  // Returns null when any registered value cannot be decrypted (GRE-4827).
  async function valuesForRuns(rows: Array<{ contextSnapshot: unknown }>): Promise<string[] | null> {
    const entries = rows.flatMap((row) => registryEntries(row.contextSnapshot));
    const unique = new Map(entries.map((entry) => [entry.fingerprintSha256, entry]));
    try {
      const values = await Promise.all(
        [...unique.values()].map((entry) => provider.resolveVersion({
          material: entry.material,
          externalRef: null,
        })),
      );
      return values.sort((left, right) => right.length - left.length);
    } catch {
      return null;
    }
  }

  function redactOrMask<T>(value: T, values: string[] | null): T {
    return values === null ? unavailableProjection(value) : redactRegisteredSecretValues(value, values);
  }

  async function valuesForRun(companyId: string, runId: string) {
    const rows = await db.select({ contextSnapshot: registrySnapshot })
      .from(heartbeatRuns)
      .where(and(eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.id, runId)));
    return valuesForRuns(rows);
  }

  async function valuesForIssue(companyId: string, issueId: string) {
    const rows = await db.select({ contextSnapshot: registrySnapshot })
      .from(heartbeatRuns)
      .where(and(
        eq(heartbeatRuns.companyId, companyId),
        or(
          sql`${heartbeatRuns.contextSnapshot} ->> 'issueId' = ${issueId}`,
          sql`${heartbeatRuns.contextSnapshot} -> 'paperclipIssue' ->> 'id' = ${issueId}`,
        ),
      ));
    return valuesForRuns(rows);
  }

  return {
    register: async (companyId: string, runId: string, value: string) => {
      const fingerprintSha256 = createHash("sha256").update(value).digest("hex");
      await db.transaction(async (tx) => {
        const row = await tx.select({ contextSnapshot: heartbeatRuns.contextSnapshot })
          .from(heartbeatRuns)
          .where(and(eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.id, runId)))
          .for("update")
          .then((rows) => rows[0] ?? null);
        if (!row) throw new Error("Heartbeat run redaction registration failed");
        if (registryEntries(row.contextSnapshot).some((entry) => entry.fingerprintSha256 === fingerprintSha256)) {
          return;
        }
        const prepared = await provider.createSecret({ value });
        const entry: RegistryEntry = { fingerprintSha256, material: prepared.material };
        const contextSnapshot = asRecord(row.contextSnapshot) ?? {};
        const currentEntries = Array.isArray(contextSnapshot[REGISTRY_KEY])
          ? contextSnapshot[REGISTRY_KEY]
          : [];
        await tx.update(heartbeatRuns)
          .set({
            contextSnapshot: { ...contextSnapshot, [REGISTRY_KEY]: [...currentEntries, entry] },
            updatedAt: new Date(),
          })
          .where(and(eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.id, runId)));
      });
      // The stored registry redacts API reads. The live run also writes the
      // value to its log file and ACP session record as it prints, so hand it
      // to the in-process writers too (GRE-6519).
      addLiveRunSecretValue(runId, value);
    },
    redactForRuns: async <T extends { id: string }>(companyId: string, runs: T[]): Promise<T[]> => {
      if (runs.length === 0) return [];
      const rows = await db.select({ id: heartbeatRuns.id, contextSnapshot: registrySnapshot })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.id, runs.map((run) => run.id))));
      // Resolve each encrypted value once per request, but apply only each run's
      // own registry. Do not retain plaintext secrets across requests.
      const resolved = new Map<string, Promise<string>>();
      const valuesByRun = new Map(await Promise.all(rows.map(async (row) => {
        try {
          const values = await Promise.all(registryEntries(row.contextSnapshot).map((entry) => {
            let value = resolved.get(entry.fingerprintSha256);
            if (!value) {
              value = provider.resolveVersion({ material: entry.material, externalRef: null });
              resolved.set(entry.fingerprintSha256, value);
            }
            return value;
          }));
          return [row.id, values.sort((a, b) => b.length - a.length)] as const;
        } catch {
          return [row.id, null] as const;
        }
      })));
      return runs.map((run) => {
        const values = valuesByRun.get(run.id);
        return values === null
          ? unavailableRunProjection(withoutSqlRunError(run))
          : redactRegisteredSecretValues(withoutSqlRunError(run), values ?? []);
      });
    },
    redactForRun: async <T>(companyId: string, runId: string, value: T): Promise<T> =>
      redactOrMask(withoutSqlRunError(value), await valuesForRun(companyId, runId)),
    redactForIssue: async <T>(companyId: string, issueId: string, value: T): Promise<T> =>
      redactOrMask(value, await valuesForIssue(companyId, issueId)),
  };
}
