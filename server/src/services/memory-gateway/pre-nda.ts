import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { organisations, pipelineCases } from "@greatstone/db";
import { HttpError } from "../../errors.js";

/**
 * Client detail stays out of memory from outside apps until the client's NDA
 * is on file (John, 1 Jan 2027). A save from Claude.ai, ChatGPT or another
 * connected app that names a client whose NDA is still `required` is refused,
 * so the person adds it in GSAM after the NDA instead. Saves made inside GSAM
 * are not checked here: they already follow the client scope rules.
 */

export const MEMORY_PRE_NDA_CLIENT_CODE = "memory_pre_nda_client";

/** The names, as whole words, case ignored, that appear in `text`. */
export function namesMentioned(text: string, names: string[]) {
  const found = new Set<string>();
  for (const name of names) {
    const trimmed = name.trim();
    if (trimmed.length < 3) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    if (new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text)) found.add(trimmed);
  }
  return [...found];
}

/** Clients in the company whose NDA is still required: each live case's title and its organisation's name. */
export async function preNdaClientNames(db: Db, companyId: string): Promise<string[]> {
  const rows = await db
    .select({ title: pipelineCases.title, organisation: organisations.name })
    .from(pipelineCases)
    .leftJoin(organisations, eq(organisations.id, pipelineCases.organisationId))
    .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.ndaStatus, "required"), isNull(pipelineCases.retiredAt)));
  const names = new Set<string>();
  for (const row of rows) {
    if (row.title) names.add(row.title);
    if (row.organisation) names.add(row.organisation);
  }
  return [...names];
}

export class MemoryPreNdaClientError extends HttpError {
  constructor(count: number) {
    super(
      422,
      `Not stored: this names ${count === 1 ? "a client" : `${count} clients`} whose NDA is not on file yet. ` +
        "Leave the client out, or add it in GSAM once the NDA is signed.",
      { code: MEMORY_PRE_NDA_CLIENT_CODE, count },
    );
  }
}
