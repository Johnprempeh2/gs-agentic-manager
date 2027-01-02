import { buffer } from "node:stream/consumers";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import {
  agents,
  assets,
  companies,
  deliverableComments,
  heartbeatRuns,
  issueAttachments,
  issues,
  issueWorkProducts,
  pipelineCaseIssueLinks,
  pipelineCaseProjectLinks,
  pipelineCases,
  projects,
} from "@greatstone/db";
import {
  DEFAULT_DELIVERABLE_BRAND,
  DEFAULT_DELIVERABLE_CONFIDENTIALITY,
  DELIVERABLE_AUDIENCE_CONFIDENTIALITY,
  deliverableKeyFromTitle,
  deliverablesQuerySchema,
  type CreateDeliverable,
  type Deliverable,
  type DeliverableClientCaseSummary,
  type DeliverableConfidentiality,
  type DeliverableDetail,
  type DeliverableFacets,
  type DeliverableKind,
  type DeliverableLinkCheck,
  type DeliverableStage,
  type DeliverablesQuery,
  type DeliverablesResponse,
  type DeliverableStatus,
  type UpdateDeliverable,
} from "@greatstone/shared";
import { isUniqueViolation } from "../db-errors.js";
import { notFound, unprocessable } from "../errors.js";
import type { StorageService } from "../storage/types.js";
import { checkLinkStatus, classifyLinkStatus } from "./deliverable-links.js";
import { linkService } from "./links.js";
import { projectVisibleTo, type ProjectViewerInput } from "./project-access.js";

// Deliverables (GRE-388): finished documents John asked for. Each version is
// an issue_work_products row of type "deliverable"; the key is external_id and
// the version number, kind, brand, status and search text live in metadata.

const DELIVERABLE_TYPE = "deliverable";
const VERSION_UNIQUE_INDEX = "issue_work_products_deliverable_version_uq";
const SEARCH_TEXT_SOURCE_MAX_BYTES = 5 * 1024 * 1024;
const SEARCH_TEXT_MAX_LENGTH = 20_000;
const FACET_SCAN_LIMIT = 2_000;
/** How far up the parent chain a deliverable looks for a project. */
const MAX_ANCESTOR_DEPTH = 50;
const TITLE_MAX_LENGTH = 200;
const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);

const DELIVERABLE_KINDS = new Set<DeliverableKind>(["report", "brief", "plan", "deck", "proposal", "email", "mockup", "prototype", "other"]);
const CONFIDENTIALITY = new Set<DeliverableConfidentiality>(["internal", "client", "public"]);
/** Link deliverables carry this content type: a URL, not a stored file. */
const LINK_CONTENT_TYPE = "text/uri-list";
const LINK_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

type DeliverableRow = typeof issueWorkProducts.$inferSelect;

/** Limit a deliverables list to these tasks, or tasks in these projects. */
export type DeliverableIssueScope = { issueIds: string[]; projectIds: string[] };

export type DeliverableAttachment = {
  id: string;
  companyId: string;
  issueId: string;
  objectKey: string;
  contentType: string;
  byteSize: number;
  originalFilename: string | null;
  createdByAgentId: string | null;
};

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

/** Visible text of an HTML document, for search. Scripts, styles and tags go. */
export function extractHtmlSearchText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      if (entity[0] === "#") {
        const code = entity[1]?.toLowerCase() === "x"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
      }
      return HTML_ENTITIES[entity.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
  return text.length > SEARCH_TEXT_MAX_LENGTH ? text.slice(0, SEARCH_TEXT_MAX_LENGTH) : text;
}

/** The document's own <title>, as plain text, or null when it has none. */
export function extractHtmlTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title = match ? extractHtmlSearchText(match[1]!) : "";
  return title ? title.slice(0, TITLE_MAX_LENGTH).trim() : null;
}

function normalizeContentType(contentType: string) {
  return contentType.toLowerCase().split(";")[0]!.trim();
}

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function attachmentContentPath(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

function metadataString(metadata: Record<string, unknown> | null, key: string): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function metadataNumber(metadata: Record<string, unknown> | null, key: string): number | null {
  const value = metadata?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readKind(metadata: Record<string, unknown> | null): DeliverableKind {
  const kind = metadataString(metadata, "kind");
  return kind && DELIVERABLE_KINDS.has(kind as DeliverableKind) ? kind as DeliverableKind : "other";
}

function readStatus(metadata: Record<string, unknown> | null): DeliverableStatus {
  return metadataString(metadata, "deliverableStatus") === "draft" ? "draft" : "final";
}

/** Unlabelled deliverables (everything made before labels) are internal. */
export function readConfidentiality(metadata: Record<string, unknown> | null): DeliverableConfidentiality {
  const value = metadataString(metadata, "confidentiality");
  return value && CONFIDENTIALITY.has(value as DeliverableConfidentiality)
    ? value as DeliverableConfidentiality
    : DEFAULT_DELIVERABLE_CONFIDENTIALITY;
}

function readLinkCheck(metadata: Record<string, unknown> | null): DeliverableLinkCheck | null {
  const raw = metadata?.linkCheck as Record<string, unknown> | undefined;
  if (!raw || typeof raw.lastCheckedAt !== "string") return null;
  return {
    lastCheckedAt: raw.lastCheckedAt,
    httpStatus: typeof raw.httpStatus === "number" ? raw.httpStatus : null,
    ok: raw.ok === true,
  };
}

function isExternal(metadata: Record<string, unknown> | null) {
  return metadata?.external === true;
}

/** Where a version opens: the site for a link, else the stored file. */
function versionContentPath(row: DeliverableRow, metadata: Record<string, unknown> | null) {
  return isExternal(metadata) ? row.url ?? "" : attachmentContentPath(metadataString(metadata, "attachmentId") ?? "");
}

function versionDownloadPath(row: DeliverableRow, metadata: Record<string, unknown> | null) {
  const contentPath = versionContentPath(row, metadata);
  return isExternal(metadata) ? contentPath : `${contentPath}?download=1`;
}

const confidentialityExpression = sql<string>`coalesce(${issueWorkProducts.metadata}->>'confidentiality', ${DEFAULT_DELIVERABLE_CONFIDENTIALITY})`;

const versionExpression = sql<number>`((${issueWorkProducts.metadata}->>'version')::integer)`;

/** Same issue, same key, a newer version exists: this row is not the latest. */
const latestVersionOnly = sql`NOT EXISTS (
  SELECT 1 FROM "issue_work_products" AS newer_deliverable
  WHERE newer_deliverable.company_id = ${issueWorkProducts.companyId}
    AND newer_deliverable.issue_id = ${issueWorkProducts.issueId}
    AND newer_deliverable.type = 'deliverable'
    AND newer_deliverable.external_id = ${issueWorkProducts.externalId}
    AND (newer_deliverable.metadata->>'version')::integer > ${versionExpression}
)`;

const versionCountExpression = sql<number>`(
  SELECT count(*)::integer FROM "issue_work_products" AS deliverable_version
  WHERE deliverable_version.company_id = ${issueWorkProducts.companyId}
    AND deliverable_version.issue_id = ${issueWorkProducts.issueId}
    AND deliverable_version.type = 'deliverable'
    AND deliverable_version.external_id = ${issueWorkProducts.externalId}
)`;

/**
 * The deliverable's project: the one a person moved it to (Ben, 10 Nov), else
 * its task's. Moving sets project_id on every version and marks
 * metadata.projectMoved, so a later move of the task does not drag it along.
 */
const projectIdExpression = sql<string | null>`CASE WHEN ${issueWorkProducts.metadata}->'projectMoved' IS NOT NULL
  THEN ${issueWorkProducts.projectId} ELSE ${issues.projectId} END`;

const projectJoinCondition = and(
  sql`${projects.id} = ${projectIdExpression}`,
  eq(projects.companyId, issueWorkProducts.companyId),
);

/** The live client publication of this deliverable, if any (newest wins). */
const publicationStatusExpression = sql<string | null>`(
  SELECT publication.status FROM "client_deliverable_publications" AS publication
  WHERE publication.company_id = ${issueWorkProducts.companyId}
    AND publication.deliverable_issue_id = ${issueWorkProducts.issueId}
    AND publication.deliverable_key = ${issueWorkProducts.externalId}
    AND publication.status <> 'withdrawn'
  ORDER BY publication.updated_at DESC
  LIMIT 1
)`;

/**
 * Draft, In review, Approved or Delivered, from what already exists. A client
 * publication speaks first (published or accepted is delivered, approved is
 * approved, pending approval is in review). Without one: a draft is a draft,
 * a finished task delivered it, and anything else waits on review.
 */
export function deliverableStage(input: {
  status: DeliverableStatus;
  issueStatus: string | null;
  publicationStatus: string | null;
}): DeliverableStage {
  switch (input.publicationStatus) {
    case "published":
    case "accepted":
      return "delivered";
    case "approved":
      return "approved";
    case "pending_approval":
      return "in_review";
    default:
      break;
  }
  if (input.status === "draft") return "draft";
  return input.issueStatus === "done" ? "delivered" : "in_review";
}

const agentJoinCondition = and(
  sql`${agents.id}::text = ${issueWorkProducts.metadata}->>'createdByAgentId'`,
  eq(agents.companyId, issueWorkProducts.companyId),
);

type ListRow = {
  row: DeliverableRow;
  issueIdentifier: string | null;
  issueTitle: string;
  issueStatus: string | null;
  publicationStatus: string | null;
  projectId: string | null;
  projectName: string | null;
  agentId: string | null;
  agentName: string | null;
  versionCount: number;
};

/**
 * The client (pipeline) case each task is linked to, in one query for the
 * whole list (GRE-1488). Retired links and retired cases do not count. When a
 * task links more than one case, the earliest link wins (then the lowest case
 * id), so the answer does not change as later links are added.
 */
async function clientCasesByIssue(
  db: Db,
  companyId: string,
  issueIds: string[],
): Promise<Map<string, DeliverableClientCaseSummary>> {
  const result = new Map<string, DeliverableClientCaseSummary>();
  if (issueIds.length === 0) return result;
  const rows = await db
    .selectDistinctOn([pipelineCaseIssueLinks.issueId], {
      issueId: pipelineCaseIssueLinks.issueId,
      caseId: pipelineCases.id,
      caseTitle: pipelineCases.title,
    })
    .from(pipelineCaseIssueLinks)
    .innerJoin(pipelineCases, and(
      eq(pipelineCaseIssueLinks.caseId, pipelineCases.id),
      eq(pipelineCases.companyId, pipelineCaseIssueLinks.companyId),
    ))
    .where(and(
      eq(pipelineCaseIssueLinks.companyId, companyId),
      inArray(pipelineCaseIssueLinks.issueId, [...new Set(issueIds)]),
      isNull(pipelineCaseIssueLinks.retiredAt),
      isNull(pipelineCases.retiredAt),
    ))
    .orderBy(pipelineCaseIssueLinks.issueId, asc(pipelineCaseIssueLinks.createdAt), asc(pipelineCases.id));
  for (const row of rows) result.set(row.issueId, { id: row.caseId, name: row.caseTitle });
  return result;
}

/** The client case linked to each project (earliest link wins), for deliverables whose task has none or that were moved. */
async function clientCasesByProject(
  db: Db,
  companyId: string,
  projectIds: string[],
): Promise<Map<string, DeliverableClientCaseSummary>> {
  const result = new Map<string, DeliverableClientCaseSummary>();
  if (projectIds.length === 0) return result;
  const rows = await db
    .selectDistinctOn([pipelineCaseProjectLinks.projectId], {
      projectId: pipelineCaseProjectLinks.projectId,
      caseId: pipelineCases.id,
      caseTitle: pipelineCases.title,
    })
    .from(pipelineCaseProjectLinks)
    .innerJoin(pipelineCases, and(
      eq(pipelineCaseProjectLinks.caseId, pipelineCases.id),
      eq(pipelineCases.companyId, pipelineCaseProjectLinks.companyId),
    ))
    .where(and(
      eq(pipelineCaseProjectLinks.companyId, companyId),
      inArray(pipelineCaseProjectLinks.projectId, [...new Set(projectIds)]),
      isNull(pipelineCases.retiredAt),
    ))
    .orderBy(pipelineCaseProjectLinks.projectId, asc(pipelineCaseProjectLinks.createdAt), asc(pipelineCases.id));
  for (const row of rows) result.set(row.projectId, { id: row.caseId, name: row.caseTitle });
  return result;
}

/**
 * The client a deliverable belongs to. A moved deliverable follows its new
 * project's client; otherwise the task's client, else its project's.
 */
async function clientCasesFor(db: Db, companyId: string, rows: ListRow[]) {
  const byIssue = await clientCasesByIssue(db, companyId, rows.map((row) => row.row.issueId));
  // Only rows the task's client does not settle need their project's client.
  const byProject = await clientCasesByProject(
    db,
    companyId,
    rows
      .filter((row) => isProjectMoved(row.row.metadata as Record<string, unknown> | null) || !byIssue.has(row.row.issueId))
      .map((row) => row.projectId)
      .filter((id): id is string => !!id),
  );
  return (row: ListRow): DeliverableClientCaseSummary | null => {
    const task = byIssue.get(row.row.issueId) ?? null;
    const project = row.projectId ? byProject.get(row.projectId) ?? null : null;
    return isProjectMoved(row.row.metadata as Record<string, unknown> | null) ? project ?? task : task ?? project;
  };
}

function isProjectMoved(metadata: Record<string, unknown> | null) {
  return !!metadata && typeof metadata.projectMoved === "object" && metadata.projectMoved !== null;
}

function toDeliverable(
  input: ListRow,
  issuePrefix: string,
  clientCase: DeliverableClientCaseSummary | null,
): Deliverable {
  const { row } = input;
  const metadata = (row.metadata as Record<string, unknown> | null) ?? null;
  const external = isExternal(metadata);
  const contentPath = versionContentPath(row, metadata);
  const identifier = input.issueIdentifier ?? row.issueId;
  const linkCheck = readLinkCheck(metadata);
  const screenshot = metadata?.screenshot as { attachmentId?: unknown; capturedAt?: unknown } | undefined;
  const screenshotAttachmentId = typeof screenshot?.attachmentId === "string" ? screenshot.attachmentId : null;
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.externalId ?? "",
    version: metadataNumber(metadata, "version") ?? 1,
    versionCount: Number(input.versionCount) || 1,
    title: row.title,
    summary: row.summary ?? null,
    kind: readKind(metadata),
    brand: metadataString(metadata, "brand") ?? DEFAULT_DELIVERABLE_BRAND,
    status: readStatus(metadata),
    stage: deliverableStage({
      status: readStatus(metadata),
      issueStatus: input.issueStatus,
      publicationStatus: input.publicationStatus,
    }),
    confidentiality: readConfidentiality(metadata),
    attachmentId: external ? null : metadataString(metadata, "attachmentId") ?? "",
    external,
    url: external ? row.url ?? null : null,
    screenshotPath: screenshotAttachmentId ? attachmentContentPath(screenshotAttachmentId) : null,
    screenshotCapturedAt: typeof screenshot?.capturedAt === "string" ? screenshot.capturedAt : null,
    linkCheck,
    restricted: metadata?.restricted === true || (linkCheck !== null && classifyLinkStatus(linkCheck.httpStatus).restricted),
    contentType: metadataString(metadata, "contentType") ?? "application/octet-stream",
    byteSize: metadataNumber(metadata, "byteSize") ?? 0,
    originalFilename: metadataString(metadata, "originalFilename"),
    contentPath,
    openPath: contentPath,
    downloadPath: versionDownloadPath(row, metadata),
    issue: { id: row.issueId, identifier, title: input.issueTitle },
    project: input.projectId && input.projectName ? { id: input.projectId, name: input.projectName } : null,
    projectMoved: isProjectMoved(metadata),
    clientCase,
    createdByAgent: input.agentId && input.agentName ? { id: input.agentId, name: input.agentName } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lastOpenedAt: metadataString(metadata, "lastOpenedAt"),
    href: `/${encodeURIComponent(issuePrefix)}/issues/${encodeURIComponent(identifier)}#work-product-${row.id}`,
    appPath: `/${encodeURIComponent(issuePrefix)}/deliverables?open=${row.id}`,
  };
}

/**
 * For each attachment that is any version of a deliverable, the id of that
 * deliverable's latest version. Lets the Artifacts page link to it.
 */
export async function latestDeliverableIdsByAttachment(
  db: Db,
  companyId: string,
  attachmentIds: string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (attachmentIds.length === 0) return result;
  const attachmentIdExpression = sql<string>`${issueWorkProducts.metadata}->>'attachmentId'`;
  const matches = await db
    .select({ attachmentId: attachmentIdExpression, issueId: issueWorkProducts.issueId, key: issueWorkProducts.externalId })
    .from(issueWorkProducts)
    .where(and(
      eq(issueWorkProducts.companyId, companyId),
      eq(issueWorkProducts.type, DELIVERABLE_TYPE),
      inArray(attachmentIdExpression, [...new Set(attachmentIds)]),
    ));
  if (matches.length === 0) return result;
  const latest = await db
    .select({ id: issueWorkProducts.id, issueId: issueWorkProducts.issueId, key: issueWorkProducts.externalId })
    .from(issueWorkProducts)
    .where(and(
      eq(issueWorkProducts.companyId, companyId),
      eq(issueWorkProducts.type, DELIVERABLE_TYPE),
      inArray(issueWorkProducts.issueId, [...new Set(matches.map((row) => row.issueId))]),
      inArray(issueWorkProducts.externalId, [...new Set(matches.map((row) => row.key ?? ""))]),
      latestVersionOnly,
    ));
  const latestByKey = new Map(latest.map((row) => [`${row.issueId}:${row.key}`, row.id]));
  for (const match of matches) {
    const id = latestByKey.get(`${match.issueId}:${match.key}`);
    if (id && !result.has(match.attachmentId)) result.set(match.attachmentId, id);
  }
  return result;
}

export function deliverableService(db: Db, storage?: StorageService) {
  async function companyPrefix(companyId: string) {
    const company = await db
      .select({ issuePrefix: companies.issuePrefix })
      .from(companies)
      .where(eq(companies.id, companyId))
      .then((rows) => rows[0] ?? null);
    if (!company) throw notFound("Company not found");
    return company.issuePrefix;
  }

  function selectListRows() {
    return db
      .select({
        row: issueWorkProducts,
        issueIdentifier: issues.identifier,
        issueTitle: issues.title,
        issueStatus: issues.status,
        publicationStatus: publicationStatusExpression,
        projectId: projects.id,
        projectName: projects.name,
        agentId: agents.id,
        agentName: agents.name,
        versionCount: versionCountExpression,
      })
      .from(issueWorkProducts)
      .innerJoin(issues, and(eq(issueWorkProducts.issueId, issues.id), eq(issues.companyId, issueWorkProducts.companyId)))
      .leftJoin(projects, projectJoinCondition)
      .leftJoin(agents, agentJoinCondition);
  }

  async function readHtml(attachment: DeliverableAttachment): Promise<string | null> {
    if (!storage) return null;
    if (!HTML_TYPES.has(normalizeContentType(attachment.contentType))) return null;
    if (attachment.byteSize <= 0 || attachment.byteSize > SEARCH_TEXT_SOURCE_MAX_BYTES) return null;
    try {
      const object = await storage.getObject(attachment.companyId, attachment.objectKey);
      return (await buffer(object.stream)).toString("utf8");
    } catch {
      return null;
    }
  }

  async function readSearchText(attachment: DeliverableAttachment): Promise<string | null> {
    const html = await readHtml(attachment);
    return html ? extractHtmlSearchText(html) || null : null;
  }

  async function getAttachment(companyId: string, attachmentId: string): Promise<DeliverableAttachment | null> {
    return db
      .select({
        id: issueAttachments.id,
        companyId: issueAttachments.companyId,
        issueId: issueAttachments.issueId,
        objectKey: assets.objectKey,
        contentType: assets.contentType,
        byteSize: assets.byteSize,
        originalFilename: assets.originalFilename,
        createdByAgentId: assets.createdByAgentId,
      })
      .from(issueAttachments)
      .innerJoin(assets, and(eq(issueAttachments.assetId, assets.id), eq(assets.companyId, issueAttachments.companyId)))
      .where(and(eq(issueAttachments.id, attachmentId), eq(issueAttachments.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  async function getListRow(companyId: string, id: string): Promise<ListRow | null> {
    return selectListRows()
      .where(and(
        eq(issueWorkProducts.id, id),
        eq(issueWorkProducts.companyId, companyId),
        eq(issueWorkProducts.type, DELIVERABLE_TYPE),
      ))
      .then((rows) => rows[0] ?? null);
  }

  async function getDetail(companyId: string, id: string): Promise<DeliverableDetail | null> {
    const listRow = await getListRow(companyId, id);
    if (!listRow) return null;
    const prefix = await companyPrefix(companyId);
    const clientCaseOf = await clientCasesFor(db, companyId, [listRow]);
    const versionRows = await db
      .select()
      .from(issueWorkProducts)
      .where(and(
        eq(issueWorkProducts.companyId, companyId),
        eq(issueWorkProducts.issueId, listRow.row.issueId),
        eq(issueWorkProducts.type, DELIVERABLE_TYPE),
        eq(issueWorkProducts.externalId, listRow.row.externalId ?? ""),
      ))
      .orderBy(desc(versionExpression));
    const versionMeta = versionRows.map((row) => (row.metadata as Record<string, unknown> | null) ?? null);
    const agentIds = [...new Set(versionMeta.map((metadata) => metadataString(metadata, "createdByAgentId")).filter((id): id is string => !!id))];
    const agentNames = new Map(
      agentIds.length === 0
        ? []
        : (await db
          .select({ id: agents.id, name: agents.name })
          .from(agents)
          .where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds))))
          .map((agent) => [agent.id, agent.name] as const),
    );
    // The newest sent review note on each version (rows come newest first).
    const reviewNotes = new Map<string, string>();
    if (versionRows.length > 0) {
      const notes = await db
        .select({ workProductId: deliverableComments.workProductId, body: deliverableComments.body })
        .from(deliverableComments)
        .where(and(
          eq(deliverableComments.companyId, companyId),
          inArray(deliverableComments.workProductId, versionRows.map((row) => row.id)),
          eq(deliverableComments.status, "sent"),
        ))
        .orderBy(desc(deliverableComments.sentAt));
      for (const note of notes) if (!reviewNotes.has(note.workProductId)) reviewNotes.set(note.workProductId, note.body);
    }
    return {
      ...toDeliverable(listRow, prefix, clientCaseOf(listRow)),
      versions: versionRows.map((row, index) => {
        const metadata = versionMeta[index]!;
        const agentId = metadataString(metadata, "createdByAgentId");
        const agentName = agentId ? agentNames.get(agentId) : undefined;
        return {
          id: row.id,
          version: metadataNumber(metadata, "version") ?? 1,
          attachmentId: isExternal(metadata) ? null : metadataString(metadata, "attachmentId") ?? null,
          title: row.title,
          status: readStatus(metadata),
          contentPath: versionContentPath(row, metadata),
          downloadPath: versionDownloadPath(row, metadata),
          createdAt: row.createdAt.toISOString(),
          createdByAgent: agentId && agentName ? { id: agentId, name: agentName } : null,
          summary: row.summary ?? null,
          reviewNote: reviewNotes.get(row.id) ?? null,
        };
      }),
    };
  }

  return {
    getAttachment,
    getDetail,

    /** The HTML of an HTML deliverable version, or null for other files or when it cannot be read. */
    readDeliverableHtml: async (companyId: string, attachmentId: string): Promise<string | null> => {
      const attachment = await getAttachment(companyId, attachmentId);
      return attachment ? readHtml(attachment) : null;
    },

    /** The <title> of an HTML attachment, or null for other files or no title. */
    readHtmlTitle: async (attachment: DeliverableAttachment): Promise<string | null> => {
      const html = await readHtml(attachment);
      return html ? extractHtmlTitle(html) : null;
    },

    /** The deliverable whose latest version is this attachment, if any. */
    findLatestByAttachment: async (companyId: string, attachmentId: string): Promise<DeliverableDetail | null> => {
      const row = await db
        .select({ id: issueWorkProducts.id })
        .from(issueWorkProducts)
        .where(and(
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
          sql`${issueWorkProducts.metadata}->>'attachmentId' = ${attachmentId}`,
          latestVersionOnly,
        ))
        .orderBy(desc(issueWorkProducts.createdAt))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      return row ? getDetail(companyId, row.id) : null;
    },

    /**
     * The project of the nearest ancestor that has one, starting at `parentId`.
     * Stays in the company, stops at a cycle, and gives up after a bounded depth.
     */
    ancestorProjectId: async (companyId: string, parentId: string | null): Promise<string | null> => {
      const seen = new Set<string>();
      let currentId = parentId;
      while (currentId && !seen.has(currentId) && seen.size < MAX_ANCESTOR_DEPTH) {
        seen.add(currentId);
        const row = await db
          .select({ projectId: issues.projectId, parentId: issues.parentId })
          .from(issues)
          .where(and(eq(issues.id, currentId), eq(issues.companyId, companyId)))
          .then((rows) => rows[0] ?? null);
        if (!row) return null;
        if (row.projectId) return row.projectId;
        currentId = row.parentId;
      }
      return null;
    },

    /**
     * Register a deliverable on an issue. The same key on the same issue makes
     * the next version; fields the caller leaves out carry over from the
     * previous version.
     */
    register: async (input: {
      issue: { id: string; companyId: string; projectId: string | null };
      /** The stored file, or `url`: a live https site for a link deliverable. Exactly one. */
      attachment?: DeliverableAttachment | null;
      url?: string | null;
      fields: Omit<CreateDeliverable, "attachmentId" | "url">;
      createdByAgentId: string | null;
      createdByRunId: string | null;
      /** False when a person made this version (a live design restore): no fallback to the file's creator. */
      attributeToAttachment?: boolean;
    }): Promise<DeliverableDetail> => {
      const { issue, fields } = input;
      const attachment = input.attachment ?? null;
      const url = input.url ?? null;
      if (!attachment === !url) throw unprocessable("Send exactly one of attachmentId or url");
      if (attachment && (attachment.companyId !== issue.companyId || attachment.issueId !== issue.id)) {
        throw unprocessable("attachmentId must be an attachment on this issue");
      }
      const key = fields.key ?? deliverableKeyFromTitle(fields.title);
      const searchText = attachment ? await readSearchText(attachment) : null;
      const createdByAgentId = input.createdByAgentId ?? (input.attributeToAttachment === false ? null : attachment?.createdByAgentId ?? null);
      const createdByRunId = input.createdByRunId
        ? await db
          .select({ id: heartbeatRuns.id })
          .from(heartbeatRuns)
          .where(and(eq(heartbeatRuns.id, input.createdByRunId), eq(heartbeatRuns.companyId, issue.companyId)))
          .then((rows) => rows[0]?.id ?? null)
        : null;

      for (let attempt = 0; ; attempt += 1) {
        try {
          const id = await db.transaction(async (tx) => {
            const previous = await tx
              .select()
              .from(issueWorkProducts)
              .where(and(
                eq(issueWorkProducts.companyId, issue.companyId),
                eq(issueWorkProducts.issueId, issue.id),
                eq(issueWorkProducts.type, DELIVERABLE_TYPE),
                eq(issueWorkProducts.externalId, key),
              ))
              .orderBy(desc(versionExpression))
              .limit(1)
              .then((rows) => rows[0] ?? null);
            const previousMetadata = (previous?.metadata as Record<string, unknown> | null) ?? null;
            const version = (metadataNumber(previousMetadata, "version") ?? 0) + 1;
            const sourceMetadata: Record<string, unknown> = attachment
              ? {
                attachmentId: attachment.id,
                contentType: attachment.contentType,
                byteSize: attachment.byteSize,
                contentPath: attachmentContentPath(attachment.id),
                openPath: attachmentContentPath(attachment.id),
                downloadPath: `${attachmentContentPath(attachment.id)}?download=1`,
                originalFilename: attachment.originalFilename,
              }
              : { external: true, contentType: LINK_CONTENT_TYPE };
            const restricted = fields.restricted ?? previousMetadata?.restricted === true;
            const [row] = await tx
              .insert(issueWorkProducts)
              .values({
                companyId: issue.companyId,
                issueId: issue.id,
                // A deliverable a person moved stays where they put it.
                projectId: isProjectMoved(previousMetadata) ? previous!.projectId : issue.projectId,
                type: DELIVERABLE_TYPE,
                provider: "paperclip",
                externalId: key,
                title: fields.title,
                url,
                summary: fields.summary === undefined ? previous?.summary ?? null : fields.summary,
                status: "active",
                createdByRunId,
                metadata: {
                  ...sourceMetadata,
                  version,
                  kind: fields.kind ?? (previous ? readKind(previousMetadata) : "report"),
                  brand: fields.brand ?? metadataString(previousMetadata, "brand") ?? DEFAULT_DELIVERABLE_BRAND,
                  deliverableStatus: fields.status ?? (previous ? readStatus(previousMetadata) : "final"),
                  confidentiality: fields.confidentiality ?? readConfidentiality(previousMetadata),
                  ...(restricted ? { restricted: true } : {}),
                  // A prototype's status (draft, in review, retired) belongs to the prototype, not one version.
                  ...(metadataString(previousMetadata, "prototypeStatus")
                    ? { prototypeStatus: metadataString(previousMetadata, "prototypeStatus") }
                    : {}),
                  ...(isProjectMoved(previousMetadata) ? { projectMoved: previousMetadata!.projectMoved } : {}),
                  createdByAgentId,
                  searchText: searchText ?? (url ? url : null),
                },
              })
              .returning({ id: issueWorkProducts.id });
            return row!.id;
          });
          const detail = await getDetail(issue.companyId, id);
          if (!detail) throw notFound("Deliverable not found");
          // The links register (GRE-4252): a link deliverable is filed there
          // too, with its client, project and source task.
          const register = linkService(db);
          await register.capture({
            companyId: issue.companyId,
            issueId: issue.id,
            url,
            title: detail.title,
            source: "deliverable",
            type: register.linkTypeForDeliverableKind(detail.kind),
            agentId: createdByAgentId,
          });
          return detail;
        } catch (error) {
          // Two writers took the same version number; the loser re-reads and
          // takes the next one.
          if (attempt < 3 && isUniqueViolation(error, VERSION_UNIQUE_INDEX)) continue;
          throw error;
        }
      }
    },

    list: async (
      companyId: string,
      rawQuery: Partial<DeliverablesQuery> = {},
      options: { scope?: DeliverableIssueScope; projectViewer?: ProjectViewerInput } = {},
    ): Promise<DeliverablesResponse> => {
      const query = deliverablesQuerySchema.parse(rawQuery);
      const prefix = await companyPrefix(companyId);
      const baseConditions: SQL[] = [
        eq(issueWorkProducts.companyId, companyId),
        eq(issueWorkProducts.type, DELIVERABLE_TYPE),
        isNull(issues.hiddenAt),
        isNull(issues.harnessKind),
        latestVersionOnly,
      ];
      // Restricted projects this person is not on (2 Jan 2027).
      const projectVisible = projectVisibleTo(projectIdExpression, options.projectViewer);
      if (projectVisible) baseConditions.push(projectVisible);
      if (options.scope) {
        // A client's deliverables (GRE-1311): only tasks linked to the client
        // or in its projects.
        const { issueIds, projectIds } = options.scope;
        if (issueIds.length === 0 && projectIds.length === 0) {
          return { deliverables: [], total: 0, nextOffset: null, facets: { brands: [], agents: [], projects: [], unfiledCount: 0 } };
        }
        const scopeConditions: SQL[] = [];
        if (issueIds.length > 0) scopeConditions.push(inArray(issues.id, issueIds));
        if (projectIds.length > 0) {
          scopeConditions.push(sql`${projectIdExpression} IN (${sql.join(projectIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
        }
        baseConditions.push(or(...scopeConditions)!);
      }
      // Every filter but the project one: the per-project counts ignore it.
      const conditions: SQL[] = [...baseConditions];
      if (query.kind) conditions.push(sql`${issueWorkProducts.metadata}->>'kind' = ${query.kind}`);
      if (query.brand) conditions.push(sql`lower(coalesce(${issueWorkProducts.metadata}->>'brand', ${DEFAULT_DELIVERABLE_BRAND})) = lower(${query.brand})`);
      if (query.agentId) conditions.push(sql`${issueWorkProducts.metadata}->>'createdByAgentId' = ${query.agentId}`);
      if (query.confidentiality) conditions.push(sql`${confidentialityExpression} = ${query.confidentiality}`);
      if (query.audience) {
        const labels = DELIVERABLE_AUDIENCE_CONFIDENTIALITY[query.audience];
        conditions.push(sql`${confidentialityExpression} IN (${sql.join(labels.map((label) => sql`${label}`), sql`, `)})`);
      }
      if (query.linkHealth === "broken") {
        conditions.push(sql`${issueWorkProducts.metadata}->'linkCheck'->>'ok' = 'false'`);
      }
      if (query.from) conditions.push(gte(issueWorkProducts.createdAt, new Date(query.from)));
      if (query.to) conditions.push(lte(issueWorkProducts.createdAt, new Date(query.to)));
      if (query.q) {
        const q = `%${escapeLikePattern(query.q)}%`;
        conditions.push(sql`(
          ${issueWorkProducts.title} ILIKE ${q} ESCAPE '\\'
          OR coalesce(${issueWorkProducts.summary}, '') ILIKE ${q} ESCAPE '\\'
          OR coalesce(${issues.identifier}, '') ILIKE ${q} ESCAPE '\\'
          OR ${issues.title} ILIKE ${q} ESCAPE '\\'
          OR coalesce(${agents.name}, '') ILIKE ${q} ESCAPE '\\'
          OR coalesce(${issueWorkProducts.metadata}->>'brand', '') ILIKE ${q} ESCAPE '\\'
          OR coalesce(${issueWorkProducts.metadata}->>'searchText', '') ILIKE ${q} ESCAPE '\\'
          OR coalesce(${issueWorkProducts.url}, '') ILIKE ${q} ESCAPE '\\'
          OR coalesce(${projects.name}, '') ILIKE ${q} ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM ${pipelineCaseIssueLinks}
            INNER JOIN ${pipelineCases} ON ${pipelineCases.id} = ${pipelineCaseIssueLinks.caseId}
              AND ${pipelineCases.companyId} = ${pipelineCaseIssueLinks.companyId}
            WHERE ${pipelineCaseIssueLinks.issueId} = ${issues.id}
              AND ${pipelineCaseIssueLinks.companyId} = ${issues.companyId}
              AND ${pipelineCaseIssueLinks.retiredAt} IS NULL
              AND ${pipelineCases.retiredAt} IS NULL
              AND ${pipelineCases.title} ILIKE ${q} ESCAPE '\\'
          )
        )`);
      }

      const listConditions: SQL[] = [...conditions];
      if (query.projectId === "none") listConditions.push(isNull(projects.id));
      else if (query.projectId) listConditions.push(sql`${projectIdExpression} = ${query.projectId}::uuid`);

      const order = query.sort === "title"
        ? [asc(sql`lower(${issueWorkProducts.title})`), desc(issueWorkProducts.createdAt), desc(issueWorkProducts.id)]
        : query.sort === "recently_opened"
          ? [
            sql`(${issueWorkProducts.metadata}->>'lastOpenedAt')::timestamptz DESC NULLS LAST`,
            desc(issueWorkProducts.createdAt),
            desc(issueWorkProducts.id),
          ]
          : [desc(issueWorkProducts.createdAt), desc(issueWorkProducts.id)];

      const [rows, totalRow, facetRows, projectCountRows] = await Promise.all([
        selectListRows()
          .where(and(...listConditions))
          .orderBy(...order)
          .limit(query.limit)
          .offset(query.offset),
        db
          .select({ count: sql<number>`count(*)::integer` })
          .from(issueWorkProducts)
          .innerJoin(issues, and(eq(issueWorkProducts.issueId, issues.id), eq(issues.companyId, issueWorkProducts.companyId)))
          .leftJoin(projects, projectJoinCondition)
          .leftJoin(agents, agentJoinCondition)
          .where(and(...listConditions))
          .then((result) => result[0]),
        db
          .select({
            brand: sql<string | null>`${issueWorkProducts.metadata}->>'brand'`,
            agentId: agents.id,
            agentName: agents.name,
            projectId: projects.id,
            projectName: projects.name,
          })
          .from(issueWorkProducts)
          .innerJoin(issues, and(eq(issueWorkProducts.issueId, issues.id), eq(issues.companyId, issueWorkProducts.companyId)))
          .leftJoin(projects, projectJoinCondition)
          .leftJoin(agents, agentJoinCondition)
          .where(and(...baseConditions))
          .limit(FACET_SCAN_LIMIT),
        // Per-project counts as one aggregate, so they are exact past FACET_SCAN_LIMIT.
        db
          .select({
            projectId: projects.id,
            projectName: projects.name,
            count: sql<number>`count(*)::integer`,
          })
          .from(issueWorkProducts)
          .innerJoin(issues, and(eq(issueWorkProducts.issueId, issues.id), eq(issues.companyId, issueWorkProducts.companyId)))
          .leftJoin(projects, projectJoinCondition)
          .leftJoin(agents, agentJoinCondition)
          .where(and(...conditions))
          .groupBy(projects.id, projects.name),
      ]);

      const total = Number(totalRow?.count ?? 0);
      const brands = new Map<string, string>();
      const facetAgents = new Map<string, string>();
      const facetProjects = new Map<string, string>();
      for (const row of facetRows) {
        const brand = row.brand ?? DEFAULT_DELIVERABLE_BRAND;
        if (!brands.has(brand.toLowerCase())) brands.set(brand.toLowerCase(), brand);
        if (row.agentId && row.agentName) facetAgents.set(row.agentId, row.agentName);
        if (row.projectId && row.projectName) facetProjects.set(row.projectId, row.projectName);
      }
      const projectCounts = new Map<string, number>();
      let unfiledCount = 0;
      for (const row of projectCountRows) {
        const count = Number(row.count);
        if (!row.projectId) {
          unfiledCount += count;
          continue;
        }
        projectCounts.set(row.projectId, count);
        if (row.projectName) facetProjects.set(row.projectId, row.projectName);
      }
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      const facets: DeliverableFacets = {
        brands: [...brands.values()].sort((a, b) => a.localeCompare(b)),
        agents: [...facetAgents].map(([id, name]) => ({ id, name })).sort(byName),
        projects: [...facetProjects]
          .map(([id, name]) => ({ id, name, count: projectCounts.get(id) ?? 0 }))
          .sort(byName),
        unfiledCount,
      };

      const clientCaseOf = await clientCasesFor(db, companyId, rows);
      const nextOffset = query.offset + rows.length < total ? query.offset + rows.length : null;
      return {
        deliverables: rows.map((row) => toDeliverable(row, prefix, clientCaseOf(row))),
        total,
        nextOffset,
        facets,
      };
    },

    /** Record that someone opened the deliverable, for the "Recently opened" sort. */
    markOpened: async (companyId: string, id: string): Promise<boolean> => {
      const target = await db
        .select({ issueId: issueWorkProducts.issueId, key: issueWorkProducts.externalId })
        .from(issueWorkProducts)
        .where(and(
          eq(issueWorkProducts.id, id),
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
        ))
        .then((rows) => rows[0] ?? null);
      if (!target) return false;
      const openedAt = new Date().toISOString();
      await db
        .update(issueWorkProducts)
        .set({
          metadata: sql`jsonb_set(coalesce(${issueWorkProducts.metadata}, '{}'::jsonb), '{lastOpenedAt}', to_jsonb(${openedAt}::text))`,
        })
        .where(and(
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.issueId, target.issueId),
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
          eq(issueWorkProducts.externalId, target.key ?? ""),
        ));
      return true;
    },

    /** Relabel every version of a deliverable: confidentiality and the restricted mark. */
    update: async (companyId: string, id: string, patch: UpdateDeliverable): Promise<DeliverableDetail | null> => {
      const target = await db
        .select({ issueId: issueWorkProducts.issueId, key: issueWorkProducts.externalId })
        .from(issueWorkProducts)
        .where(and(
          eq(issueWorkProducts.id, id),
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
        ))
        .then((rows) => rows[0] ?? null);
      if (!target) return null;
      const changes: Record<string, unknown> = {};
      if (patch.confidentiality) changes.confidentiality = patch.confidentiality;
      if (patch.restricted !== undefined) changes.restricted = patch.restricted;
      await db
        .update(issueWorkProducts)
        .set({
          metadata: sql`coalesce(${issueWorkProducts.metadata}, '{}'::jsonb) || ${JSON.stringify(changes)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.issueId, target.issueId),
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
          eq(issueWorkProducts.externalId, target.key ?? ""),
        ));
      return getDetail(companyId, id);
    },

    /**
     * Move every version of a deliverable to another project of the company
     * (Ben, 10 Nov). Returns the project it left, or null when nothing moved.
     */
    moveToProject: async (
      companyId: string,
      id: string,
      input: { projectId: string; userId: string },
    ): Promise<{ from: { id: string; name: string } | null; to: { id: string; name: string } } | null> => {
      const current = await getListRow(companyId, id);
      if (!current) throw notFound("Deliverable not found");
      const target = await db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!target) throw unprocessable("That project is not in this company");
      if (current.projectId === target.id) return null;
      const projectMoved = {
        at: new Date().toISOString(),
        byUserId: input.userId,
        fromProjectId: current.projectId,
      };
      await db
        .update(issueWorkProducts)
        .set({
          projectId: target.id,
          metadata: sql`coalesce(${issueWorkProducts.metadata}, '{}'::jsonb) || ${JSON.stringify({ projectMoved })}::jsonb`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.issueId, current.row.issueId),
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
          eq(issueWorkProducts.externalId, current.row.externalId ?? ""),
        ));
      return {
        from: current.projectId && current.projectName ? { id: current.projectId, name: current.projectName } : null,
        to: target,
      };
    },

    /**
     * Store a screenshot of a link deliverable's site as an image attachment
     * on its task and point the card at it. Older screenshots stay on the task.
     */
    saveScreenshot: async (companyId: string, id: string, image: Buffer): Promise<void> => {
      if (!storage) throw unprocessable("This server has no file storage for screenshots");
      const row = await db
        .select({ issueId: issueWorkProducts.issueId, key: issueWorkProducts.externalId })
        .from(issueWorkProducts)
        .where(and(eq(issueWorkProducts.id, id), eq(issueWorkProducts.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw notFound("Deliverable not found");
      const stored = await storage.putFile({
        companyId,
        namespace: `issues/${row.issueId}`,
        originalFilename: `${row.key ?? "site"}-screenshot.jpg`,
        contentType: "image/jpeg",
        body: image,
      });
      const attachmentId = await db.transaction(async (tx) => {
        const [asset] = await tx
          .insert(assets)
          .values({
            companyId,
            provider: stored.provider,
            objectKey: stored.objectKey,
            contentType: stored.contentType,
            byteSize: stored.byteSize,
            sha256: stored.sha256,
            originalFilename: stored.originalFilename,
          })
          .returning({ id: assets.id });
        const [attachment] = await tx
          .insert(issueAttachments)
          .values({ companyId, issueId: row.issueId, assetId: asset!.id })
          .returning({ id: issueAttachments.id });
        return attachment!.id;
      });
      const screenshot = { attachmentId, capturedAt: new Date().toISOString() };
      await db
        .update(issueWorkProducts)
        .set({ metadata: sql`coalesce(${issueWorkProducts.metadata}, '{}'::jsonb) || ${JSON.stringify({ screenshot })}::jsonb` })
        .where(and(eq(issueWorkProducts.id, id), eq(issueWorkProducts.companyId, companyId)));
    },

    /**
     * The daily link check: the latest version of each link deliverable whose
     * last check is more than a day old (never-checked first), up to `limit`
     * per call, so each scheduler tick does a little.
     */
    checkDueLinks: async (input: {
      now?: Date;
      limit?: number;
      check?: (url: string) => Promise<number | null>;
    } = {}): Promise<{ checked: number; broken: number }> => {
      const now = input.now ?? new Date();
      const check = input.check ?? checkLinkStatus;
      const cutoff = new Date(now.getTime() - LINK_CHECK_INTERVAL_MS).toISOString();
      const lastChecked = sql`(${issueWorkProducts.metadata}->'linkCheck'->>'lastCheckedAt')::timestamptz`;
      const due = await db
        .select({ id: issueWorkProducts.id, companyId: issueWorkProducts.companyId, url: issueWorkProducts.url })
        .from(issueWorkProducts)
        .where(and(
          eq(issueWorkProducts.type, DELIVERABLE_TYPE),
          sql`${issueWorkProducts.metadata}->>'external' = 'true'`,
          isNotNull(issueWorkProducts.url),
          latestVersionOnly,
          sql`(${lastChecked} IS NULL OR ${lastChecked} < ${cutoff}::timestamptz)`,
        ))
        .orderBy(sql`${lastChecked} ASC NULLS FIRST`)
        .limit(input.limit ?? 5);
      const register = linkService(db);
      let broken = 0;
      for (const item of due) {
        const httpStatus = await check(item.url!);
        const { ok } = classifyLinkStatus(httpStatus);
        if (!ok) broken += 1;
        const linkCheck: DeliverableLinkCheck = { lastCheckedAt: now.toISOString(), httpStatus, ok };
        await db
          .update(issueWorkProducts)
          .set({ metadata: sql`coalesce(${issueWorkProducts.metadata}, '{}'::jsonb) || ${JSON.stringify({ linkCheck })}::jsonb` })
          .where(eq(issueWorkProducts.id, item.id));
        // The links register shows the same result (GRE-7199).
        await register.recordLinkHealth(item.companyId, item.url!, ok);
      }
      return { checked: due.length, broken };
    },
  };
}
