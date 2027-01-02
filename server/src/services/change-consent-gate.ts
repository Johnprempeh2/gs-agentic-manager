import type { Db } from "@greatstone/db";
import { documentRevisions, issueDocuments, issueThreadInteractions } from "@greatstone/db";
import { and, desc, eq, or, sql } from "drizzle-orm";
import {
  requestConfirmationProofDocumentSchema,
  type RequestConfirmationPayload,
  type RequestConfirmationResult,
} from "@greatstone/shared";
import { forbidden } from "../errors.js";

export const AGENT_PROFILE_CHANGE_CONSENT_FIELDS = ["name", "role", "title", "capabilities"] as const;

type ConsumedRequestConfirmationResult = RequestConfirmationResult & {
  consumedAt?: string | null;
  consumedByRunId?: string | null;
};

export function agentInstructionsChangeTargetKey(agentId: string) {
  return `agent:${agentId}:instructions`;
}

export function agentProfileChangeTargetKey(agentId: string) {
  return `agent:${agentId}:profile`;
}

export function skillChangeTargetKey(skillId: string) {
  return `skill:${skillId}`;
}

export function skillSlugChangeTargetKey(slug: string) {
  return `skill-slug:${slug}`;
}

export function skillImportChangeTargetKey(source: string) {
  return `skill-import:${source}`;
}

export function skillsScanProjectsChangeTargetKey() {
  return "skills:scan-projects";
}

export function touchesAgentProfileChangeConsentFields(patchData: Record<string, unknown>) {
  return AGENT_PROFILE_CHANGE_CONSENT_FIELDS.some((key) =>
    Object.prototype.hasOwnProperty.call(patchData, key),
  );
}

function readNonEmptyString(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function payloadHasDisplayedDiff(payload: RequestConfirmationPayload) {
  const details = readNonEmptyString(payload.detailsMarkdown);
  if (!details) return false;
  if (/```diff\b/i.test(details)) return true;
  // Without a hunk header, "- text" is a plain bullet, not a removed line.
  if (/(^|\n)@@ [^\n]*@@/.test(details)) return /(^|\n)[+-][^\n]+/.test(details);
  return /(^|\n)[+-][^\s+-][^\n]*/.test(details);
}

/** True when the text has a ```diff block with at least one added or removed line. */
export function markdownHasDiffBlock(markdown: string) {
  let fence: { indent: string; marker: string } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (!fence) {
      const open = /^(\s*)(`{3,}|~{3,})diff\b/i.exec(line);
      if (open) fence = { indent: open[1]!, marker: open[2]! };
      continue;
    }
    const text = line.startsWith(fence.indent) ? line.slice(fence.indent.length) : line;
    if (text.startsWith(fence.marker) && /^(`+|~+)\s*$/.test(text)) {
      fence = null;
      continue;
    }
    if (/^[+-]\s*\S/.test(text) && !/^(\+\+\+|---)(\s|$)/.test(text)) return true;
  }
  return false;
}

/**
 * The exact saved revision of a document on this issue, or null. Revisions are
 * never rewritten, so a later edit cannot change what the card points at.
 */
export async function getProofDocumentRevision(
  db: Db,
  input: { companyId: string; issueId: string; key: string; revisionId: string },
) {
  const [revision] = await db
    .select({ id: documentRevisions.id, body: documentRevisions.body })
    .from(documentRevisions)
    .innerJoin(issueDocuments, eq(issueDocuments.documentId, documentRevisions.documentId))
    .where(and(
      eq(documentRevisions.id, input.revisionId),
      eq(documentRevisions.companyId, input.companyId),
      eq(issueDocuments.companyId, input.companyId),
      eq(issueDocuments.issueId, input.issueId),
      eq(issueDocuments.key, input.key),
    ))
    .limit(1);
  return revision ?? null;
}

async function cardShowsDiff(
  db: Db,
  input: { companyId: string; issueId: string; payload: RequestConfirmationPayload },
) {
  // A card that names a proof document stands or falls on that document.
  if (input.payload.proofDocument == null) return payloadHasDisplayedDiff(input.payload);
  const proof = requestConfirmationProofDocumentSchema.safeParse(input.payload.proofDocument);
  if (!proof.success) return false;
  const revision = await getProofDocumentRevision(db, {
    companyId: input.companyId,
    issueId: input.issueId,
    ...proof.data,
  });
  return revision !== null && markdownHasDiffBlock(revision.body);
}

function requestConfirmationResultConsumed(result: RequestConfirmationResult | null) {
  const consumed = result as ConsumedRequestConfirmationResult | null;
  return Boolean(readNonEmptyString(consumed?.consumedByRunId) || readNonEmptyString(consumed?.consumedAt));
}

function markRequestConfirmationResultConsumed(
  result: RequestConfirmationResult,
  actorRunId: string,
  consumedAt: Date,
): ConsumedRequestConfirmationResult {
  return {
    ...result,
    consumedAt: consumedAt.toISOString(),
    consumedByRunId: actorRunId,
  };
}

function legacyTargetKeysFor(targetKey: string) {
  if (targetKey.startsWith("agent:") && targetKey.endsWith(":instructions")) {
    const agentId = targetKey.slice("agent:".length, -":instructions".length);
    if (agentId) return [`reflection-coach:agent-instructions:${agentId}`];
  }
  if (targetKey.startsWith("agent:") && targetKey.endsWith(":profile")) {
    const agentId = targetKey.slice("agent:".length, -":profile".length);
    if (agentId) return [`reflection-coach:agent-description:${agentId}`];
  }
  if (targetKey.startsWith("skill:")) {
    const skillId = targetKey.slice("skill:".length);
    if (skillId) return [`reflection-coach:company-skill:${skillId}`];
  }
  if (targetKey.startsWith("skill-slug:")) {
    const slug = targetKey.slice("skill-slug:".length);
    if (slug) return [`reflection-coach:company-skill-slug:${slug}`];
  }
  if (targetKey.startsWith("skill-import:")) {
    const source = targetKey.slice("skill-import:".length);
    if (source) {
      return [
        `reflection-coach:company-skill-import:${source}`,
        `reflection-coach:company-skill-catalog:${source}`,
      ];
    }
  }
  if (targetKey === "skills:scan-projects") {
    return ["reflection-coach:company-skills:scan-projects"];
  }
  return [];
}

function expandTargetKeysForLegacyCompatibility(targetKeys: string[]) {
  const expanded = new Set<string>();
  for (const targetKey of targetKeys) {
    expanded.add(targetKey);
    for (const legacyTargetKey of legacyTargetKeysFor(targetKey)) {
      expanded.add(legacyTargetKey);
    }
  }
  return [...expanded];
}

export function changeConsentGateService(db: Db) {
  return {
    assertConsented: async (input: {
      companyId: string;
      actorAgentId: string | null | undefined;
      actorRunId: string | null | undefined;
      targetKeys: string[];
    }): Promise<boolean> => {
      const actorAgentId = readNonEmptyString(input.actorAgentId);
      if (!actorAgentId) return false;

      const actorRunId = readNonEmptyString(input.actorRunId);
      if (!actorRunId) {
        throw forbidden("Reflection Coach mutations require a run id", {
          code: "reflection_coach_mutation_run_id_required",
        });
      }

      const targetKeys = [...new Set(input.targetKeys.map(readNonEmptyString).filter((key): key is string => Boolean(key)))];
      if (targetKeys.length === 0) {
        throw forbidden("Reflection Coach mutation target is not gateable", {
          code: "reflection_coach_mutation_target_required",
        });
      }
      const queryTargetKeys = expandTargetKeysForLegacyCompatibility(targetKeys);

      const targetKeyPredicate = or(
        ...queryTargetKeys.map((targetKey) =>
          sql`${issueThreadInteractions.payload}->'target'->>'key' = ${targetKey}`,
        ),
      );

      const rows = await db
        .select({
          id: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          sourceRunId: issueThreadInteractions.sourceRunId,
          resolvedByUserId: issueThreadInteractions.resolvedByUserId,
          resolvedByAgentId: issueThreadInteractions.resolvedByAgentId,
          payload: issueThreadInteractions.payload,
          result: issueThreadInteractions.result,
        })
        .from(issueThreadInteractions)
        .where(and(
          eq(issueThreadInteractions.companyId, input.companyId),
          eq(issueThreadInteractions.createdByAgentId, actorAgentId),
          eq(issueThreadInteractions.kind, "request_confirmation"),
          eq(issueThreadInteractions.status, "accepted"),
          targetKeyPredicate,
        ))
        .orderBy(desc(issueThreadInteractions.resolvedAt), desc(issueThreadInteractions.createdAt))
        .limit(10);

      const candidates = rows.filter((row) => {
        const payload = row.payload as RequestConfirmationPayload;
        const result = row.result as RequestConfirmationResult | null;
        return payload.target?.type === "custom"
          && queryTargetKeys.includes(payload.target.key)
          && result?.outcome === "accepted"
          && !requestConfirmationResultConsumed(result)
          && Boolean(row.resolvedByUserId)
          && !row.resolvedByAgentId
          && Boolean(row.sourceRunId)
          && row.sourceRunId !== actorRunId;
      });
      let accepted: (typeof candidates)[number] | undefined;
      for (const row of candidates) {
        const payload = row.payload as RequestConfirmationPayload;
        if (await cardShowsDiff(db, { companyId: input.companyId, issueId: row.issueId, payload })) {
          accepted = row;
          break;
        }
      }

      if (!accepted) {
        throw forbidden(
          "Reflection Coach mutations require an accepted request_confirmation with a displayed diff for this target, "
            + "on the card or in the exact document revision it names, accepted by a person, created in a previous run and not already consumed.",
          {
            code: "reflection_coach_mutation_gate_required",
            targetKeys,
          },
        );
      }

      const acceptedResult = accepted.result as RequestConfirmationResult | null;
      if (!acceptedResult) {
        throw forbidden(
          "Reflection Coach mutations require an accepted request_confirmation with a displayed diff for this target, "
            + "on the card or in the exact document revision it names, accepted by a person, created in a previous run and not already consumed.",
          {
            code: "reflection_coach_mutation_gate_required",
            targetKeys,
          },
        );
      }

      const now = new Date();
      const [consumed] = await db
        .update(issueThreadInteractions)
        .set({
          result: markRequestConfirmationResultConsumed(acceptedResult, actorRunId, now),
          updatedAt: now,
        })
        .where(and(
          eq(issueThreadInteractions.id, accepted.id),
          eq(issueThreadInteractions.companyId, input.companyId),
          eq(issueThreadInteractions.createdByAgentId, actorAgentId),
          eq(issueThreadInteractions.kind, "request_confirmation"),
          eq(issueThreadInteractions.status, "accepted"),
          sql`${issueThreadInteractions.result}->>'outcome' = 'accepted'`,
          sql`coalesce(${issueThreadInteractions.result}->>'consumedByRunId', ${issueThreadInteractions.result}->>'consumedAt') is null`,
        ))
        .returning({ id: issueThreadInteractions.id });

      if (!consumed) {
        throw forbidden(
          "Reflection Coach mutations require an accepted request_confirmation with a displayed diff for this target, "
            + "on the card or in the exact document revision it names, accepted by a person, created in a previous run and not already consumed.",
          {
            code: "reflection_coach_mutation_gate_required",
            targetKeys,
          },
        );
      }

      return true;
    },
  };
}
