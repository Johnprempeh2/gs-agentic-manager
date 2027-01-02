import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { companies, organisations, pipelineCases } from "@greatstone/db";
import { HttpError } from "../../errors.js";

/**
 * Client detail stays out of memory from outside apps until the client's NDA
 * is on file (John, 1 Jan 2027). A save from Claude.ai, ChatGPT or another
 * connected app that names a client whose NDA is still `required` is refused,
 * so the person adds it in GSAM after the NDA instead. Saves made inside GSAM
 * are not checked here: they already follow the client scope rules.
 */

export const MEMORY_PRE_NDA_CLIENT_CODE = "memory_pre_nda_client";

/**
 * The names, as whole words, that appear in `text`. Case and spacing are
 * ignored, except that a one-word name only counts where it is written with
 * a capital letter, so a client called "Projects" or "Leadership" is not
 * found in ordinary prose (2 Jan 2027: a note about leadership and projects
 * was refused).
 */
export function namesMentioned(text: string, names: string[]) {
  const found = new Set<string>();
  for (const name of names) {
    const trimmed = name.trim();
    if (trimmed.length < 3) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
    const oneWord = !/\s/.test(trimmed);
    for (const match of text.matchAll(pattern)) {
      if (oneWord && !/^\p{Lu}/u.test(match[0]) && !/^\p{N}/u.test(match[0])) continue;
      found.add(trimmed);
      break;
    }
  }
  return [...found];
}

/** The company's own names, which are never a client: its name, each word of it, its task prefix and the product name. */
export function ownNames(company: { name: string; issuePrefix: string | null } | undefined) {
  const own = new Set<string>(["gsam", "greatstone agentic manager"]);
  if (company) {
    own.add(company.name.trim().toLowerCase());
    for (const word of company.name.split(/\s+/)) if (word.length >= 3) own.add(word.toLowerCase());
    if (company.issuePrefix) own.add(company.issuePrefix.trim().toLowerCase());
  }
  return own;
}

/**
 * Clients in the company whose NDA is still required. A case with an
 * organisation is known by the organisation's name; a case without one by
 * its title. Deal titles are often ordinary words ("Website", "GSAM pilot"),
 * so a title is not used where the real client name is on file, and the
 * company's own names are never treated as a client.
 */
export async function preNdaClientNames(db: Db, companyId: string): Promise<string[]> {
  const [company] = await db
    .select({ name: companies.name, issuePrefix: companies.issuePrefix })
    .from(companies)
    .where(eq(companies.id, companyId));
  const own = ownNames(company);
  const rows = await db
    .select({ title: pipelineCases.title, organisation: organisations.name })
    .from(pipelineCases)
    .leftJoin(organisations, eq(organisations.id, pipelineCases.organisationId))
    .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.ndaStatus, "required"), isNull(pipelineCases.retiredAt)));
  const names = new Set<string>();
  for (const row of rows) {
    const name = (row.organisation ?? row.title)?.trim();
    if (name && !own.has(name.toLowerCase())) names.add(name);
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
