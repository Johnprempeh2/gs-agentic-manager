import { and, eq, inArray, ne } from "drizzle-orm";
import { companySecrets, routines, type Db } from "@greatstone/db";
import { envBindingSecretRefSchema, type RoutineRevisionSnapshotV1 } from "@greatstone/shared";

type RoutineEnv = RoutineRevisionSnapshotV1["routine"]["env"];

/**
 * A routine run pins the revision it started from. When a company secret that
 * revision refers to is deleted, the reference cannot be restored. Use the
 * routine's current (repaired) value for that key, or drop the key, and keep
 * every other pinned value (upstream #24142).
 */
export async function repairPinnedRoutineEnv(
  db: Pick<Db, "select">,
  companyId: string,
  routineId: string,
  pinnedEnv: RoutineEnv,
): Promise<RoutineEnv> {
  if (!pinnedEnv) return pinnedEnv;
  const [routine] = await db.select({ env: routines.env }).from(routines)
    .where(and(eq(routines.companyId, companyId), eq(routines.id, routineId)));
  const current = routine?.env ?? null;
  const candidates = Object.entries(pinnedEnv).flatMap(([key, binding]) => {
    const previous = envBindingSecretRefSchema.safeParse(binding);
    if (!previous.success) return [];
    const latest = envBindingSecretRefSchema.safeParse(current?.[key]);
    if (latest.success && latest.data.secretId === previous.data.secretId) return [];
    return [{ key, secretId: previous.data.secretId }];
  });
  if (candidates.length === 0) return pinnedEnv;

  const retained = await db.select({ id: companySecrets.id }).from(companySecrets)
    .where(and(
      eq(companySecrets.companyId, companyId),
      inArray(companySecrets.id, [...new Set(candidates.map(({ secretId }) => secretId))]),
      ne(companySecrets.status, "deleted"),
    ));
  const existing = new Set(retained.map(({ id }) => id));
  const env = { ...pinnedEnv };
  for (const { key, secretId } of candidates) {
    if (existing.has(secretId)) continue;
    const replacement = current?.[key];
    if (replacement === undefined) delete env[key];
    else env[key] = replacement;
  }
  return env;
}
