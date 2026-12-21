import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";
import { agents, companySecretBindings, environments, projects, routines, type Db } from "@greatstone/db";
import { isUuidLike, secretRuntimeBindingPath } from "@greatstone/shared";
import { reviseRoutineAfterSecretRemoval } from "./routine-revision-writes.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Upstream keeps this in its agent-lifecycle module, which our tree does not have.
async function detachDeletedSecretFromAgentConfig(
  tx: DbTransaction,
  companyId: string,
  agentId: string,
  configPath: string[],
  secretId: string,
) {
  const ref = JSON.stringify({ type: "secret_ref", secretId });
  const path = sql`array[${sql.join(configPath.map((key) => sql`${key}::text`), sql`, `)}]`;
  const [updated] = await tx.update(agents)
    .set({ adapterConfig: sql`${agents.adapterConfig} #- ${path}`, updatedAt: new Date() })
    .where(and(
      eq(agents.companyId, companyId),
      eq(agents.id, agentId),
      sql`(${agents.adapterConfig} #> ${path}) @> ${ref}::jsonb`,
    ))
    .returning({ id: agents.id });
  return Boolean(updated);
}

export async function listSecretRuntimeBindings(db: Db | DbTransaction, companyId: string, secretId: string) {
  const bindings = await db.select({
    id: companySecretBindings.id,
    targetType: companySecretBindings.targetType,
    targetId: companySecretBindings.targetId,
    configPath: companySecretBindings.configPath,
  }).from(companySecretBindings)
    .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.secretId, secretId)))
    .orderBy(companySecretBindings.targetType, companySecretBindings.targetId, companySecretBindings.configPath);
  return bindings.filter(({ targetType, targetId, configPath }) =>
    isUuidLike(targetId) && secretRuntimeBindingPath(targetType, configPath));
}

type IndexedRuntimeBindings = Awaited<ReturnType<typeof listSecretRuntimeBindings>>;
export type SecretRuntimeBindings = Array<Omit<IndexedRuntimeBindings[number], "id">>;

export function secretRuntimeTargetKey(binding: SecretRuntimeBindings[number]) {
  return `${binding.targetType}:${binding.targetId}`;
}

export async function lockSecretRuntimeTargets(tx: DbTransaction, companyId: string, bindings: IndexedRuntimeBindings) {
  // Agent settings are already locked by the secret removal transaction.
  const tables = { environment: environments, project: projects, routine: routines };
  for (const [targetType, table] of Object.entries(tables)) {
    const ids = [...new Set(bindings.filter((binding) => binding.targetType === targetType).map((binding) => binding.targetId))];
    if (ids.length === 0) continue;
    await tx.select({ id: table.id }).from(table)
      .where(and(inArray(table.id, ids), "companyId" in table ? eq(table.companyId, companyId) : undefined))
      .orderBy(table.id).for("no key update");
  }
}

export async function removeSecretRuntimeBindings(
  tx: DbTransaction, companyId: string, secretId: string, bindings: IndexedRuntimeBindings,
) {
  const removed: SecretRuntimeBindings = [];
  const changedRoutines = new Map<string, typeof routines.$inferSelect>();
  const ref = JSON.stringify({ type: "secret_ref", secretId });
  for (const { id: _id, ...binding } of bindings) {
    const { configPath, targetId, targetType } = binding;
    const path = secretRuntimeBindingPath(targetType, configPath);
    if (!path) continue;
    if (targetType === "agent") {
      if (await detachDeletedSecretFromAgentConfig(tx, companyId, targetId, path, secretId)) {
        removed.push(binding);
      }
      continue;
    }
    const [envKey] = path;
    // Match the saved ref in the UPDATE itself. The indexed binding can be
    // stale if the variable was edited while deletion was in progress.
    const matches = (env: SQLWrapper) =>
      sql`(${env} -> ${envKey}::text) @> ${ref}::jsonb`;
    const updatedAt = new Date();

    if (targetType === "project") {
      const result = await tx.update(projects)
        .set({ env: sql`${projects.env} - ${envKey}::text`, updatedAt })
        .where(and(eq(projects.companyId, companyId), eq(projects.id, targetId), matches(projects.env)))
        .returning({ id: projects.id });
      if (result.length) removed.push(binding);
    } else if (targetType === "routine") {
      const [updated] = await tx.update(routines)
        .set({ env: sql`${routines.env} - ${envKey}::text`, updatedAt })
        .where(and(eq(routines.companyId, companyId), eq(routines.id, targetId), matches(routines.env)))
        .returning();
      if (updated) {
        changedRoutines.set(updated.id, updated);
        removed.push(binding);
      }
    } else if (targetType === "environment") {
      // Environments are instance-wide. The company-scoped index above
      // establishes which environment refers to this company's secret.
      const result = await tx.update(environments)
        .set({ envVars: sql`${environments.envVars} - ${envKey}::text`, updatedAt })
        .where(and(eq(environments.id, targetId), matches(environments.envVars)))
        .returning({ id: environments.id });
      if (result.length) removed.push(binding);
    }
  }
  for (const routine of changedRoutines.values()) await reviseRoutineAfterSecretRemoval(tx, routine);
  if (bindings.length) {
    await tx.delete(companySecretBindings)
      .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.secretId, secretId),
        inArray(companySecretBindings.id, bindings.map(({ id }) => id))));
  }
  return removed;
}
