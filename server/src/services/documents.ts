import { randomUUID } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { documentRevisions, documents, issueDocumentLinks, issueDocuments, issues } from "@greatstone/db";
import { isSystemIssueDocumentKey, issueDocumentKeySchema, type IssueDocumentLink } from "@greatstone/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { isUniqueViolation } from "../db-errors.js";
import { insertRowsInChunks } from "./batch-insert.js";
import type { ImportIssueDocumentRow } from "./import-write-types.js";
import {
  resolveDocumentRestoreSourceTrust,
  resolveDocumentWriteSourceTrust,
} from "./document-source-trust.js";

/**
 * Locks a document row and returns its current revision head.
 *
 * Writers first read the document with no row lock, so that snapshot can be
 * stale by the time they insert a revision. Re-reading the
 * head under `FOR UPDATE` serializes writers on the document: a second writer
 * sees the first writer's committed revision instead of reusing its number.
 */
async function lockDocumentRevisionHead(tx: Pick<Db, "select">, documentId: string) {
  return tx
    .select({
      latestRevisionId: documents.latestRevisionId,
      latestRevisionNumber: documents.latestRevisionNumber,
      lockedAt: documents.lockedAt,
      lockedByAgentId: documents.lockedByAgentId,
      lockedByUserId: documents.lockedByUserId,
    })
    .from(documents)
    .where(eq(documents.id, documentId))
    .for("update")
    .then((rows) => rows[0] ?? null);
}

const UUID_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function normalizeDocumentKey(key: string) {
  const normalized = key.trim().toLowerCase();
  const parsed = issueDocumentKeySchema.safeParse(normalized);
  if (!parsed.success) {
    throw unprocessable("Invalid document key", parsed.error.issues);
  }
  return parsed.data;
}

function nextAvailableDocumentKey(sourceKey: string, existingKeys: string[]) {
  const usedKeys = new Set(existingKeys);
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `-${index}`;
    const baseMaxLength = 64 - suffix.length;
    const base = sourceKey.slice(0, baseMaxLength).replace(/[-_]+$/g, "") || "document";
    const candidate = `${base}${suffix}`;
    if (!usedKeys.has(candidate) && issueDocumentKeySchema.safeParse(candidate).success) {
      return candidate;
    }
  }
  throw conflict("Unable to choose a new document key for locked document", { key: sourceKey });
}

export function extractLegacyPlanBody(description: string | null | undefined) {
  if (!description) return null;
  const match = /<plan>\s*([\s\S]*?)\s*<\/plan>/i.exec(description);
  if (!match) return null;
  const body = match[1]?.trim();
  return body ? body : null;
}

export function mapIssueDocumentRow(
  row: {
    id: string;
    companyId: string;
    issueId: string;
    key: string;
    title: string | null;
    format: string;
    latestBody: string;
    latestRevisionId: string | null;
    latestRevisionNumber: number;
    createdByAgentId: string | null;
    createdByUserId: string | null;
    updatedByAgentId: string | null;
    updatedByUserId: string | null;
    lockedAt: Date | null;
    lockedByAgentId: string | null;
    lockedByUserId: string | null;
    sourceTrust: typeof documents.$inferSelect.sourceTrust;
    makerAgentId?: string | null;
    approvedRevisionId?: string | null;
    approvedRevisionNumber?: number | null;
    approvedAt?: Date | null;
    approvedByAgentId?: string | null;
    approvedByUserId?: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  includeBody: boolean,
) {
  return {
    id: row.id,
    companyId: row.companyId,
    issueId: row.issueId,
    key: row.key,
    title: row.title,
    format: row.format,
    ...(includeBody ? { body: row.latestBody } : {}),
    latestRevisionId: row.latestRevisionId ?? null,
    latestRevisionNumber: row.latestRevisionNumber,
    createdByAgentId: row.createdByAgentId,
    createdByUserId: row.createdByUserId,
    updatedByAgentId: row.updatedByAgentId,
    updatedByUserId: row.updatedByUserId,
    lockedAt: row.lockedAt,
    lockedByAgentId: row.lockedByAgentId,
    lockedByUserId: row.lockedByUserId,
    sourceTrust: row.sourceTrust ?? null,
    makerAgentId: row.makerAgentId ?? null,
    approvedRevisionId: row.approvedRevisionId ?? null,
    approvedRevisionNumber: row.approvedRevisionNumber ?? null,
    approvedAt: row.approvedAt ?? null,
    approvedByAgentId: row.approvedByAgentId ?? null,
    approvedByUserId: row.approvedByUserId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const issueDocumentSelect = {
  id: documents.id,
  companyId: documents.companyId,
  issueId: issueDocuments.issueId,
  key: issueDocuments.key,
  title: documents.title,
  format: documents.format,
  latestBody: documents.latestBody,
  latestRevisionId: documents.latestRevisionId,
  latestRevisionNumber: documents.latestRevisionNumber,
  createdByAgentId: documents.createdByAgentId,
  createdByUserId: documents.createdByUserId,
  updatedByAgentId: documents.updatedByAgentId,
  updatedByUserId: documents.updatedByUserId,
  lockedAt: documents.lockedAt,
  lockedByAgentId: documents.lockedByAgentId,
  lockedByUserId: documents.lockedByUserId,
  sourceTrust: documents.sourceTrust,
  makerAgentId: issueDocuments.makerAgentId,
  approvedRevisionId: documents.approvedRevisionId,
  approvedRevisionNumber: documents.approvedRevisionNumber,
  approvedAt: documents.approvedAt,
  approvedByAgentId: documents.approvedByAgentId,
  approvedByUserId: documents.approvedByUserId,
  createdAt: documents.createdAt,
  updatedAt: documents.updatedAt,
};

export function documentService(db: Db) {
  const filterSystemDocuments = <T extends { key: string }>(rows: T[], includeSystem: boolean) =>
    includeSystem ? rows : rows.filter((row) => !isSystemIssueDocumentKey(row.key));

  // GRE-10567: a writer that passes a document's id where its key belongs
  // would otherwise create a second document keyed by that id (how the
  // GRE-5107 cost-log got a shadow copy). Refuse and name the real key.
  async function assertKeyIsNotSiblingDocumentId(issueId: string, key: string) {
    if (!UUID_KEY_PATTERN.test(key)) return;
    const sibling = await db
      .select({ key: issueDocuments.key })
      .from(issueDocuments)
      .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.documentId, key)))
      .then((rows) => rows[0] ?? null);
    if (sibling && sibling.key !== key) {
      throw unprocessable(
        `Document key "${key}" is the id of the "${sibling.key}" document on this issue. Use the key "${sibling.key}" instead.`,
        { key, documentKey: sibling.key },
      );
    }
  }

  return {
    getIssueDocumentPayload: async (
      issue: { id: string; description: string | null },
      options: { includeSystem?: boolean } = {},
    ) => {
      const [planDocument, documentSummaries] = await Promise.all([
        db
          .select(issueDocumentSelect)
          .from(issueDocuments)
          .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
          .where(and(eq(issueDocuments.issueId, issue.id), eq(issueDocuments.key, "plan")))
          .then((rows) => rows[0] ?? null),
        db
          .select(issueDocumentSelect)
          .from(issueDocuments)
          .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
          .where(eq(issueDocuments.issueId, issue.id))
          .orderBy(asc(issueDocuments.key), desc(documents.updatedAt)),
      ]);

      const legacyPlanBody = planDocument ? null : extractLegacyPlanBody(issue.description);

      return {
        planDocument: planDocument ? mapIssueDocumentRow(planDocument, true) : null,
        documentSummaries: filterSystemDocuments(documentSummaries, options.includeSystem ?? false)
          .map((row) => mapIssueDocumentRow(row, false)),
        legacyPlanDocument: legacyPlanBody
          ? {
              key: "plan" as const,
              body: legacyPlanBody,
              source: "issue_description" as const,
            }
          : null,
      };
    },

    listIssueDocuments: async (issueId: string, options: { includeSystem?: boolean } = {}) => {
      const rows = await db
        .select(issueDocumentSelect)
        .from(issueDocuments)
        .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
        .where(eq(issueDocuments.issueId, issueId))
        .orderBy(asc(issueDocuments.key), desc(documents.updatedAt));
      return filterSystemDocuments(rows, options.includeSystem ?? false).map((row) => mapIssueDocumentRow(row, true));
    },

    getIssueDocumentByKey: async (issueId: string, rawKey: string) => {
      const key = normalizeDocumentKey(rawKey);
      const row = await db
        .select(issueDocumentSelect)
        .from(issueDocuments)
        .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
        .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.key, key)))
        .then((rows) => rows[0] ?? null);
      return row ? mapIssueDocumentRow(row, true) : null;
    },

    // Read by the document id the list endpoint returns (GRE-7556). Scoped to
    // the issue, so an id from another issue's document is not found.
    getIssueDocumentById: async (issueId: string, documentId: string) => {
      const row = await db
        .select(issueDocumentSelect)
        .from(issueDocuments)
        .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
        .where(and(eq(issueDocuments.issueId, issueId), eq(documents.id, documentId)))
        .then((rows) => rows[0] ?? null);
      return row ? mapIssueDocumentRow(row, true) : null;
    },

    listIssueDocumentRevisions: async (issueId: string, rawKey: string) => {
      const key = normalizeDocumentKey(rawKey);
      return db
        .select({
          id: documentRevisions.id,
          companyId: documentRevisions.companyId,
          documentId: documentRevisions.documentId,
          issueId: issueDocuments.issueId,
          key: issueDocuments.key,
          revisionNumber: documentRevisions.revisionNumber,
          title: documentRevisions.title,
          format: documentRevisions.format,
          body: documentRevisions.body,
          changeSummary: documentRevisions.changeSummary,
          createdByAgentId: documentRevisions.createdByAgentId,
          createdByUserId: documentRevisions.createdByUserId,
          createdAt: documentRevisions.createdAt,
          sourceTrust: documents.sourceTrust,
        })
        .from(issueDocuments)
        .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
        .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
        .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.key, key)))
        .orderBy(desc(documentRevisions.revisionNumber));
    },

    upsertIssueDocument: async (input: {
      issueId: string;
      key: string;
      title?: string | null;
      format: string;
      body: string;
      changeSummary?: string | null;
      baseRevisionId?: string | null;
      createdByAgentId?: string | null;
      createdByUserId?: string | null;
      createdByRunId?: string | null;
      sourceTrust?: typeof documents.$inferInsert.sourceTrust;
      lockedDocumentStrategy?: "conflict" | "create_new_document";
    }) => {
      const key = normalizeDocumentKey(input.key);
      const issue = await db
        .select({
          id: issues.id,
          companyId: issues.companyId,
          projectId: issues.projectId,
          executionPolicy: issues.executionPolicy,
        })
        .from(issues)
        .where(eq(issues.id, input.issueId))
        .then((rows) => rows[0] ?? null);
      if (!issue) throw notFound("Issue not found");
      await assertKeyIsNotSiblingDocumentId(issue.id, key);

      const maxAttempts = input.lockedDocumentStrategy === "create_new_document" ? 3 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          return await db.transaction(async (tx) => {
          const now = new Date();
          const snapshot = await tx
            .select({
              id: documents.id,
              companyId: documents.companyId,
              issueId: issueDocuments.issueId,
              key: issueDocuments.key,
              title: documents.title,
              format: documents.format,
              latestBody: documents.latestBody,
              latestRevisionId: documents.latestRevisionId,
              latestRevisionNumber: documents.latestRevisionNumber,
              createdByAgentId: documents.createdByAgentId,
              createdByUserId: documents.createdByUserId,
              updatedByAgentId: documents.updatedByAgentId,
              updatedByUserId: documents.updatedByUserId,
              lockedAt: documents.lockedAt,
              lockedByAgentId: documents.lockedByAgentId,
              lockedByUserId: documents.lockedByUserId,
              sourceTrust: documents.sourceTrust,
              makerAgentId: issueDocuments.makerAgentId,
              approvedRevisionId: documents.approvedRevisionId,
              approvedRevisionNumber: documents.approvedRevisionNumber,
              approvedAt: documents.approvedAt,
              approvedByAgentId: documents.approvedByAgentId,
              approvedByUserId: documents.approvedByUserId,
              createdAt: documents.createdAt,
              updatedAt: documents.updatedAt,
            })
            .from(issueDocuments)
            .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
            .where(and(eq(issueDocuments.issueId, issue.id), eq(issueDocuments.key, key)))
            .then((rows) => rows[0] ?? null);

          let existing = snapshot;
          if (snapshot) {
            const head = await lockDocumentRevisionHead(tx, snapshot.id);
            if (!head) {
              throw conflict("Document was updated by someone else", { currentRevisionId: null });
            }
            existing = { ...snapshot, ...head };
          }

          const { createdByRunId, sourceTrust: resolvedSourceTrust } = await resolveDocumentWriteSourceTrust({
            db: tx as unknown as Db,
            issue,
            createdByAgentId: input.createdByAgentId,
            createdByRunId: input.createdByRunId,
            explicitSourceTrust: input.sourceTrust,
          });

          if (existing) {
            if (existing.lockedAt) {
              if (input.lockedDocumentStrategy === "create_new_document") {
                const issueDocumentKeys = await tx
                  .select({ key: issueDocuments.key })
                  .from(issueDocuments)
                  .where(eq(issueDocuments.issueId, issue.id));
                const fallbackKey = nextAvailableDocumentKey(key, issueDocumentKeys.map((row) => row.key));

                const [document] = await tx
                  .insert(documents)
                  .values({
                    companyId: issue.companyId,
                    title: input.title ?? null,
                    format: input.format,
                    latestBody: input.body,
                    latestRevisionId: null,
                    latestRevisionNumber: 1,
                    createdByAgentId: input.createdByAgentId ?? null,
                    createdByUserId: input.createdByUserId ?? null,
                    updatedByAgentId: input.createdByAgentId ?? null,
                    updatedByUserId: input.createdByUserId ?? null,
                    lockedAt: null,
                    lockedByAgentId: null,
                    lockedByUserId: null,
                    sourceTrust: resolvedSourceTrust ?? null,
                    createdAt: now,
                    updatedAt: now,
                  })
                  .returning();

                const [revision] = await tx
                  .insert(documentRevisions)
                  .values({
                    companyId: issue.companyId,
                    documentId: document.id,
                    revisionNumber: 1,
                    title: input.title ?? null,
                    format: input.format,
                    body: input.body,
                    changeSummary: input.changeSummary ?? null,
                    createdByAgentId: input.createdByAgentId ?? null,
                    createdByUserId: input.createdByUserId ?? null,
                    createdByRunId,
                    createdAt: now,
                  })
                  .returning();

                await tx
                  .update(documents)
                  .set({ latestRevisionId: revision.id })
                  .where(eq(documents.id, document.id));

                await tx.insert(issueDocuments).values({
                  companyId: issue.companyId,
                  issueId: issue.id,
                  documentId: document.id,
                  key: fallbackKey,
                  createdAt: now,
                  updatedAt: now,
                });

                return {
                  created: true as const,
                  redirectedFromLockedDocument: {
                    id: existing.id,
                    key: existing.key,
                  },
                  document: {
                    id: document.id,
                    companyId: issue.companyId,
                    issueId: issue.id,
                    key: fallbackKey,
                    title: document.title,
                    format: document.format,
                    body: document.latestBody,
                    latestRevisionId: revision.id,
                    latestRevisionNumber: 1,
                    createdByAgentId: document.createdByAgentId,
                    createdByUserId: document.createdByUserId,
                    updatedByAgentId: document.updatedByAgentId,
                    updatedByUserId: document.updatedByUserId,
                    lockedAt: null,
                    lockedByAgentId: null,
                    lockedByUserId: null,
                    sourceTrust: document.sourceTrust ?? null,
                    makerAgentId: null,
                    approvedRevisionId: null,
                    approvedRevisionNumber: null,
                    approvedAt: null,
                    approvedByAgentId: null,
                    approvedByUserId: null,
                    createdAt: document.createdAt,
                    updatedAt: document.updatedAt,
                  },
                };
              }

              throw conflict("Document is locked", {
                key: existing.key,
                documentId: existing.id,
                lockedAt: existing.lockedAt,
              });
            }

            if (!input.baseRevisionId) {
              throw conflict("Document update requires baseRevisionId. GET the current document, read its body and latestRevisionId, then set baseRevisionId to that latestRevisionId when updating.", {
                currentRevisionId: existing.latestRevisionId,
              });
            }
            if (input.baseRevisionId !== existing.latestRevisionId) {
              throw conflict("Document was updated by someone else", {
                currentRevisionId: existing.latestRevisionId,
              });
            }

            const nextRevisionNumber = existing.latestRevisionNumber + 1;
            const [revision] = await tx
              .insert(documentRevisions)
              .values({
                companyId: issue.companyId,
                documentId: existing.id,
                revisionNumber: nextRevisionNumber,
                title: input.title ?? null,
                format: input.format,
                body: input.body,
                changeSummary: input.changeSummary ?? null,
                createdByAgentId: input.createdByAgentId ?? null,
                createdByUserId: input.createdByUserId ?? null,
                createdByRunId,
                createdAt: now,
              })
              .returning();

            await tx
              .update(documents)
              .set({
                title: input.title ?? null,
                format: input.format,
                latestBody: input.body,
                latestRevisionId: revision.id,
                latestRevisionNumber: nextRevisionNumber,
                updatedByAgentId: input.createdByAgentId ?? null,
                updatedByUserId: input.createdByUserId ?? null,
                sourceTrust: resolvedSourceTrust ?? null,
                updatedAt: now,
              })
              .where(eq(documents.id, existing.id));

            await tx
              .update(issueDocuments)
              .set({ updatedAt: now })
              .where(eq(issueDocuments.documentId, existing.id));

            const { latestBody: _previousBody, ...existingMetadata } = existing;
            return {
              created: false as const,
              document: {
                ...existingMetadata,
                title: input.title ?? null,
                format: input.format,
                body: input.body,
                latestRevisionId: revision.id,
                latestRevisionNumber: nextRevisionNumber,
                updatedByAgentId: input.createdByAgentId ?? null,
                updatedByUserId: input.createdByUserId ?? null,
                lockedAt: existing.lockedAt,
                lockedByAgentId: existing.lockedByAgentId,
                lockedByUserId: existing.lockedByUserId,
                sourceTrust: resolvedSourceTrust ?? null,
                updatedAt: now,
              },
            };
          }

          if (input.baseRevisionId) {
            throw conflict("Document does not exist yet", { key });
          }

          const [document] = await tx
            .insert(documents)
            .values({
              companyId: issue.companyId,
              title: input.title ?? null,
              format: input.format,
              latestBody: input.body,
              latestRevisionId: null,
              latestRevisionNumber: 1,
              createdByAgentId: input.createdByAgentId ?? null,
              createdByUserId: input.createdByUserId ?? null,
              updatedByAgentId: input.createdByAgentId ?? null,
              updatedByUserId: input.createdByUserId ?? null,
              lockedAt: null,
              lockedByAgentId: null,
              lockedByUserId: null,
              sourceTrust: resolvedSourceTrust ?? null,
              createdAt: now,
              updatedAt: now,
            })
            .returning();

          const [revision] = await tx
            .insert(documentRevisions)
            .values({
              companyId: issue.companyId,
              documentId: document.id,
              revisionNumber: 1,
              title: input.title ?? null,
              format: input.format,
              body: input.body,
              changeSummary: input.changeSummary ?? null,
              createdByAgentId: input.createdByAgentId ?? null,
              createdByUserId: input.createdByUserId ?? null,
              createdByRunId,
              createdAt: now,
            })
            .returning();

          await tx
            .update(documents)
            .set({ latestRevisionId: revision.id })
            .where(eq(documents.id, document.id));

          await tx.insert(issueDocuments).values({
            companyId: issue.companyId,
            issueId: issue.id,
            documentId: document.id,
            key,
            createdAt: now,
            updatedAt: now,
          });

          return {
            created: true as const,
            document: {
              id: document.id,
              companyId: issue.companyId,
              issueId: issue.id,
              key,
              title: document.title,
              format: document.format,
              body: document.latestBody,
              latestRevisionId: revision.id,
              latestRevisionNumber: 1,
              createdByAgentId: document.createdByAgentId,
              createdByUserId: document.createdByUserId,
              updatedByAgentId: document.updatedByAgentId,
              updatedByUserId: document.updatedByUserId,
              lockedAt: document.lockedAt,
              lockedByAgentId: document.lockedByAgentId,
              lockedByUserId: document.lockedByUserId,
              sourceTrust: document.sourceTrust ?? null,
              makerAgentId: null,
              approvedRevisionId: null,
              approvedRevisionNumber: null,
              approvedAt: null,
              approvedByAgentId: null,
              approvedByUserId: null,
              createdAt: document.createdAt,
              updatedAt: document.updatedAt,
            },
          };
          });
        } catch (error) {
          if (isUniqueViolation(error, "issue_documents_company_issue_key_uq")) {
            if (input.lockedDocumentStrategy === "create_new_document" && attempt < maxAttempts - 1) {
              continue;
            }
            throw conflict("Document key already exists on this issue", { key });
          }
          throw error;
        }
      }

      throw conflict("Unable to choose a new document key for locked document", { key });
    },

    /**
     * Batched issue-document insert for company import.
     *
     * Every imported document is a fresh create (the issue is brand new), so we
     * skip {@link upsertIssueDocument}'s per-row existence/lock/base-revision
     * dance and the follow-up latest-revision update: ids are pre-generated so
     * `latest_revision_id` can be written inline. Documents, their initial
     * revisions, and the issue links are each inserted in chunked statements.
     */
    createIssueDocumentsForImport: async (rows: ImportIssueDocumentRow[]): Promise<void> => {
      if (rows.length === 0) return;
      const now = new Date();
      const documentRows: Array<Record<string, unknown>> = [];
      const revisionRows: Array<Record<string, unknown>> = [];
      const linkRows: Array<Record<string, unknown>> = [];
      for (const row of rows) {
        const key = normalizeDocumentKey(row.key);
        const documentId = randomUUID();
        const revisionId = randomUUID();
        documentRows.push({
          id: documentId,
          companyId: row.companyId,
          title: row.title ?? null,
          format: row.format,
          latestBody: row.body,
          latestRevisionId: revisionId,
          latestRevisionNumber: 1,
          createdByAgentId: row.createdByAgentId ?? null,
          createdByUserId: row.createdByUserId ?? null,
          updatedByAgentId: row.createdByAgentId ?? null,
          updatedByUserId: row.createdByUserId ?? null,
          lockedAt: null,
          lockedByAgentId: null,
          lockedByUserId: null,
          sourceTrust: row.sourceTrust ?? null,
          createdAt: now,
          updatedAt: now,
        });
        revisionRows.push({
          id: revisionId,
          companyId: row.companyId,
          documentId,
          revisionNumber: 1,
          title: row.title ?? null,
          format: row.format,
          body: row.body,
          changeSummary: null,
          createdByAgentId: row.createdByAgentId ?? null,
          createdByUserId: row.createdByUserId ?? null,
          createdByRunId: row.createdByRunId ?? null,
          createdAt: now,
        });
        linkRows.push({
          companyId: row.companyId,
          issueId: row.issueId,
          documentId,
          key,
          createdAt: now,
          updatedAt: now,
        });
      }
      await db.transaction(async (tx) => {
        await insertRowsInChunks(tx, documents, documentRows);
        await insertRowsInChunks(tx, documentRevisions, revisionRows);
        await insertRowsInChunks(tx, issueDocuments, linkRows);
      });
    },

    restoreIssueDocumentRevision: async (input: {
      issueId: string;
      key: string;
      revisionId: string;
      createdByAgentId?: string | null;
      createdByUserId?: string | null;
      createdByRunId?: string | null;
    }) => {
      const key = normalizeDocumentKey(input.key);
      return db.transaction(async (tx) => {
        const [existing, issue] = await Promise.all([
          tx
            .select(issueDocumentSelect)
            .from(issueDocuments)
            .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
            .where(and(eq(issueDocuments.issueId, input.issueId), eq(issueDocuments.key, key)))
            .then((rows) => rows[0] ?? null),
          tx
            .select({
              id: issues.id,
              companyId: issues.companyId,
              projectId: issues.projectId,
              executionPolicy: issues.executionPolicy,
            })
            .from(issues)
            .where(eq(issues.id, input.issueId))
            .then((rows) => rows[0] ?? null),
        ]);

        if (!existing || !issue) throw notFound("Document not found");
        if (existing.lockedAt) {
          throw conflict("Document is locked", {
            key: existing.key,
            documentId: existing.id,
            lockedAt: existing.lockedAt,
          });
        }

        const revision = await tx
          .select({
            id: documentRevisions.id,
            companyId: documentRevisions.companyId,
            documentId: documentRevisions.documentId,
            revisionNumber: documentRevisions.revisionNumber,
            title: documentRevisions.title,
            format: documentRevisions.format,
            body: documentRevisions.body,
            createdByAgentId: documentRevisions.createdByAgentId,
            createdByRunId: documentRevisions.createdByRunId,
          })
          .from(documentRevisions)
          .where(and(eq(documentRevisions.id, input.revisionId), eq(documentRevisions.documentId, existing.id)))
          .then((rows) => rows[0] ?? null);

        if (!revision) throw notFound("Document revision not found");
        const head = await lockDocumentRevisionHead(tx, existing.id);
        if (!head) throw notFound("Document not found");
        Object.assign(existing, head);
        if (existing.lockedAt) {
          throw conflict("Document is locked", {
            key: existing.key,
            documentId: existing.id,
            lockedAt: existing.lockedAt,
          });
        }
        if (existing.latestRevisionId === revision.id) {
          throw conflict("Selected revision is already the latest revision", {
            currentRevisionId: existing.latestRevisionId,
          });
        }

        const restoreTrust = await resolveDocumentRestoreSourceTrust({
          db: tx as unknown as Db,
          issue,
          restoringAgentId: input.createdByAgentId,
          restoringUserId: input.createdByUserId,
          restoringRunId: input.createdByRunId,
          originalRevisionAgentId: revision.createdByAgentId,
          originalRevisionRunId: revision.createdByRunId,
        });

        const now = new Date();
        const nextRevisionNumber = existing.latestRevisionNumber + 1;
        const [restoredRevision] = await tx
          .insert(documentRevisions)
          .values({
            companyId: existing.companyId,
            documentId: existing.id,
            revisionNumber: nextRevisionNumber,
            title: revision.title ?? null,
            format: revision.format,
            body: revision.body,
            changeSummary: `Restored from revision ${revision.revisionNumber}`,
            createdByAgentId: restoreTrust.revisionCreatedByAgentId,
            createdByUserId: restoreTrust.revisionCreatedByUserId,
            createdByRunId: restoreTrust.revisionCreatedByRunId,
            createdAt: now,
          })
          .returning();

        await tx
          .update(documents)
          .set({
            title: revision.title ?? null,
            format: revision.format,
            latestBody: revision.body,
            latestRevisionId: restoredRevision.id,
            latestRevisionNumber: nextRevisionNumber,
            updatedByAgentId: input.createdByAgentId ?? null,
            updatedByUserId: input.createdByUserId ?? null,
            sourceTrust: restoreTrust.sourceTrust,
            updatedAt: now,
          })
          .where(eq(documents.id, existing.id));

        await tx
          .update(issueDocuments)
          .set({ updatedAt: now })
          .where(eq(issueDocuments.documentId, existing.id));

        const { latestBody: _previousBody, ...existingMetadata } = existing;
        return {
          restoredFromRevisionId: revision.id,
          restoredFromRevisionNumber: revision.revisionNumber,
          document: {
            ...existingMetadata,
            title: revision.title ?? null,
            format: revision.format,
            body: revision.body,
            latestRevisionId: restoredRevision.id,
            latestRevisionNumber: nextRevisionNumber,
            updatedByAgentId: input.createdByAgentId ?? null,
            updatedByUserId: input.createdByUserId ?? null,
            sourceTrust: restoreTrust.sourceTrust,
            updatedAt: now,
          },
        };
      });
    },

    lockIssueDocument: async (input: {
      issueId: string;
      key: string;
      lockedByAgentId?: string | null;
      lockedByUserId?: string | null;
    }) => {
      const key = normalizeDocumentKey(input.key);
      return db.transaction(async (tx) => {
        const existing = await tx
          .select(issueDocumentSelect)
          .from(issueDocuments)
          .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
          .where(and(eq(issueDocuments.issueId, input.issueId), eq(issueDocuments.key, key)))
          .then((rows) => rows[0] ?? null);

        if (!existing) throw notFound("Document not found");
        if (existing.lockedAt) {
          return {
            changed: false as const,
            document: mapIssueDocumentRow(existing, true),
          };
        }

        const now = new Date();
        await tx
          .update(documents)
          .set({
            lockedAt: now,
            lockedByAgentId: input.lockedByAgentId ?? null,
            lockedByUserId: input.lockedByUserId ?? null,
            updatedAt: now,
          })
          .where(eq(documents.id, existing.id));

        await tx
          .update(issueDocuments)
          .set({ updatedAt: now })
          .where(eq(issueDocuments.documentId, existing.id));

        return {
          changed: true as const,
          document: {
            ...mapIssueDocumentRow(existing, true),
            lockedAt: now,
            lockedByAgentId: input.lockedByAgentId ?? null,
            lockedByUserId: input.lockedByUserId ?? null,
            updatedAt: now,
          },
        };
      });
    },

    unlockIssueDocument: async (issueId: string, rawKey: string) => {
      const key = normalizeDocumentKey(rawKey);
      return db.transaction(async (tx) => {
        const existing = await tx
          .select(issueDocumentSelect)
          .from(issueDocuments)
          .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
          .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.key, key)))
          .then((rows) => rows[0] ?? null);

        if (!existing) throw notFound("Document not found");
        if (!existing.lockedAt) {
          return {
            changed: false as const,
            document: mapIssueDocumentRow(existing, true),
          };
        }

        const now = new Date();
        await tx
          .update(documents)
          .set({
            lockedAt: null,
            lockedByAgentId: null,
            lockedByUserId: null,
            updatedAt: now,
          })
          .where(eq(documents.id, existing.id));

        await tx
          .update(issueDocuments)
          .set({ updatedAt: now })
          .where(eq(issueDocuments.documentId, existing.id));

        return {
          changed: true as const,
          document: {
            ...mapIssueDocumentRow(existing, true),
            lockedAt: null,
            lockedByAgentId: null,
            lockedByUserId: null,
            updatedAt: now,
          },
        };
      });
    },

    deleteIssueDocument: async (issueId: string, rawKey: string) => {
      const key = normalizeDocumentKey(rawKey);
      return db.transaction(async (tx) => {
        const existing = await tx
          .select(issueDocumentSelect)
          .from(issueDocuments)
          .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
          .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.key, key)))
          .then((rows) => rows[0] ?? null);

        if (!existing) return null;
        if (existing.lockedAt) {
          throw conflict("Document is locked", {
            key: existing.key,
            documentId: existing.id,
            lockedAt: existing.lockedAt,
          });
        }

        await tx.delete(issueDocuments).where(eq(issueDocuments.documentId, existing.id));
        await tx.delete(documents).where(eq(documents.id, existing.id));

        return {
          ...existing,
          body: existing.latestBody,
          latestRevisionId: existing.latestRevisionId ?? null,
        };
      });
    },

    /**
     * The maker named on a document, read without the body. Used by the write
     * route to let that one extra agent update an existing document.
     */
    getIssueDocumentWriteAccess: async (issueId: string, rawKey: string) => {
      const key = normalizeDocumentKey(rawKey);
      return db
        .select({ documentId: issueDocuments.documentId, makerAgentId: issueDocuments.makerAgentId })
        .from(issueDocuments)
        .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.key, key)))
        .then((rows) => rows[0] ?? null);
    },

    setIssueDocumentMaker: async (issueId: string, rawKey: string, makerAgentId: string | null) => {
      const key = normalizeDocumentKey(rawKey);
      const [row] = await db
        .update(issueDocuments)
        .set({ makerAgentId, updatedAt: new Date() })
        .where(and(eq(issueDocuments.issueId, issueId), eq(issueDocuments.key, key)))
        .returning({ documentId: issueDocuments.documentId });
      if (!row) throw notFound("Document not found");
      return row;
    },

    setIssueDocumentApprovedRevision: async (input: {
      issueId: string;
      key: string;
      revisionId: string | null;
      approvedByAgentId?: string | null;
      approvedByUserId?: string | null;
    }) => {
      const key = normalizeDocumentKey(input.key);
      return db.transaction(async (tx) => {
        const existing = await tx
          .select({ documentId: issueDocuments.documentId })
          .from(issueDocuments)
          .where(and(eq(issueDocuments.issueId, input.issueId), eq(issueDocuments.key, key)))
          .then((rows) => rows[0] ?? null);
        if (!existing) throw notFound("Document not found");

        let revisionNumber: number | null = null;
        if (input.revisionId) {
          const revision = await tx
            .select({ revisionNumber: documentRevisions.revisionNumber })
            .from(documentRevisions)
            .where(
              and(
                eq(documentRevisions.id, input.revisionId),
                eq(documentRevisions.documentId, existing.documentId),
              ),
            )
            .then((rows) => rows[0] ?? null);
          if (!revision) throw notFound("Document revision not found");
          revisionNumber = revision.revisionNumber;
        }

        const approved = input.revisionId !== null;
        await tx
          .update(documents)
          .set({
            approvedRevisionId: input.revisionId,
            approvedRevisionNumber: revisionNumber,
            approvedAt: approved ? new Date() : null,
            approvedByAgentId: approved ? input.approvedByAgentId ?? null : null,
            approvedByUserId: approved ? input.approvedByUserId ?? null : null,
          })
          .where(eq(documents.id, existing.documentId));

        const row = await tx
          .select(issueDocumentSelect)
          .from(issueDocuments)
          .innerJoin(documents, eq(issueDocuments.documentId, documents.id))
          .where(eq(issueDocuments.documentId, existing.documentId))
          .then((rows) => rows[0]!);
        return mapIssueDocumentRow(row, false);
      });
    },

    listIssueDocumentLinks: async (issueId: string): Promise<IssueDocumentLink[]> => {
      const rows = await db
        .select({
          id: issueDocumentLinks.id,
          companyId: issueDocumentLinks.companyId,
          issueId: issueDocumentLinks.issueId,
          sourceIssueId: issueDocumentLinks.sourceIssueId,
          sourceIssueIdentifier: issues.identifier,
          sourceIssueTitle: issues.title,
          sourceIssueAssigneeAgentId: issues.assigneeAgentId,
          documentId: issueDocumentLinks.documentId,
          key: issueDocuments.key,
          title: documents.title,
          latestRevisionId: documents.latestRevisionId,
          latestRevisionNumber: documents.latestRevisionNumber,
          makerAgentId: issueDocuments.makerAgentId,
          approvedRevisionId: documents.approvedRevisionId,
          approvedRevisionNumber: documents.approvedRevisionNumber,
          approvedAt: documents.approvedAt,
          documentUpdatedAt: documents.updatedAt,
          createdByAgentId: issueDocumentLinks.createdByAgentId,
          createdByUserId: issueDocumentLinks.createdByUserId,
          createdAt: issueDocumentLinks.createdAt,
        })
        .from(issueDocumentLinks)
        .innerJoin(documents, eq(issueDocumentLinks.documentId, documents.id))
        .innerJoin(
          issueDocuments,
          and(
            eq(issueDocuments.documentId, issueDocumentLinks.documentId),
            eq(issueDocuments.issueId, issueDocumentLinks.sourceIssueId),
          ),
        )
        .innerJoin(issues, eq(issues.id, issueDocumentLinks.sourceIssueId))
        .where(eq(issueDocumentLinks.issueId, issueId))
        .orderBy(asc(issueDocumentLinks.createdAt));
      return rows;
    },

    createIssueDocumentLink: async (input: {
      issue: { id: string; companyId: string };
      sourceIssue: { id: string; companyId: string };
      key: string;
      createdByAgentId?: string | null;
      createdByUserId?: string | null;
    }) => {
      const key = normalizeDocumentKey(input.key);
      if (input.issue.companyId !== input.sourceIssue.companyId) {
        throw notFound("Document not found");
      }
      if (input.issue.id === input.sourceIssue.id) {
        throw unprocessable("A task cannot link to its own document");
      }
      const source = await db
        .select({ documentId: issueDocuments.documentId })
        .from(issueDocuments)
        .where(
          and(
            eq(issueDocuments.issueId, input.sourceIssue.id),
            eq(issueDocuments.companyId, input.sourceIssue.companyId),
            eq(issueDocuments.key, key),
          ),
        )
        .then((rows) => rows[0] ?? null);
      if (!source) throw notFound("Document not found");
      try {
        const [link] = await db
          .insert(issueDocumentLinks)
          .values({
            companyId: input.issue.companyId,
            issueId: input.issue.id,
            sourceIssueId: input.sourceIssue.id,
            documentId: source.documentId,
            createdByAgentId: input.createdByAgentId ?? null,
            createdByUserId: input.createdByUserId ?? null,
          })
          .returning();
        return { link, key };
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw conflict("This document is already linked to the task", { key });
        }
        throw error;
      }
    },

    deleteIssueDocumentLink: async (issueId: string, linkId: string) => {
      const [row] = await db
        .delete(issueDocumentLinks)
        .where(and(eq(issueDocumentLinks.id, linkId), eq(issueDocumentLinks.issueId, issueId)))
        .returning();
      return row ?? null;
    },
  };
}
