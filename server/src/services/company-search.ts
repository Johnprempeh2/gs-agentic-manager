import { externalConversationStateSql } from "./slack-conversation-state.js";
import { and, desc, eq, gte, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import {
  agents,
  assets,
  companies,
  documents,
  issueAttachments,
  issueComments,
  issueDocuments,
  issueWorkProducts,
  issues,
  projects,
} from "@greatstone/db";
import {
  COMPANY_SEARCH_MAX_LIMIT,
  COMPANY_SEARCH_MAX_OFFSET,
  COMPANY_SEARCH_UPDATED_WITHIN_OPTIONS,
  COMPANY_ARTIFACTS_MAX_LIMIT,
  COMPANY_ARTIFACTS_MAX_QUERY_LENGTH,
  ISSUE_PRIORITIES,
  ISSUE_STATUSES,
  SYSTEM_ISSUE_DOCUMENT_KEYS,
  type CompanyArtifact,
  type CompanySearchArtifactSummary,
  type CompanySearchFileSummary,
  type CompanySearchRecordKind,
  type CompanySearchCountType,
  type CompanySearchFilterOptionCounts,
  type CompanySearchIssueFilterKey,
  type CompanySearchIssueSummary,
  type CompanySearchQuery,
  type CompanySearchResponse,
  type CompanySearchResult,
  type CompanySearchScope,
  type CompanySearchSnippet,
  type CompanySearchSort,
  type CompanySearchUpdatedWithinOption,
} from "@greatstone/shared";
import { companyArtifactsService } from "./company-artifacts.js";
import { companySearchExtractService } from "./company-search-extract.js";
import { agentChatVisibleTo, visibleIssueCondition, visibleIssueSql } from "./issue-visibility.js";
import { projectVisibleTo, type ProjectViewerInput } from "./project-access.js";
import { parseTaskSearch, taskSearchCtes, taskSearchScore, taskSearchFieldMatch, taskSearchTermMatch } from "./task-search.js";

const SNIPPET_MAX_CHARS = 240;
export const COMPANY_SEARCH_BRANCH_FETCH_LIMIT = COMPANY_SEARCH_MAX_OFFSET + COMPANY_SEARCH_MAX_LIMIT + 1;

type IssueSearchRow = {
  id: string;
  identifier: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  projectId: string | null;
  createdAt: Date;
  updatedAt: Date;
  score: number | string;
  matchedFields: string[] | null;
  commentSnippet: string | null;
  commentId: string | null;
  documentSnippet: string | null;
  documentTitle: string | null;
  documentKey: string | null;
};

type SimpleSearchRow = {
  id: string;
  title: string;
  description: string | null;
  role?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type SearchResultWithSort = CompanySearchResult & {
  sortCreatedAt: string | null;
  sortPriorityRank: number;
};

type SearchAggregateRow = {
  kind: string;
  value: string | null;
  count: number | string;
};

function sqlTextArray(values: string[]) {
  if (values.length === 0) return sql`ARRAY[]::text[]`;
  return sql`ARRAY[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::text[]`;
}

function sqlUuidArray(values: string[]) {
  if (values.length === 0) return sql`ARRAY[]::uuid[]`;
  return sql`ARRAY[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::uuid[]`;
}

function noMatchSql() {
  return sql<boolean>`false`;
}

function plainText(value: string | null | undefined) {
  return (value ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(^|\s)[#>*_~|]+|[#>*_~|]+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MARKDOWN_IMAGE_PATTERN = /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/;

function extractFirstImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = MARKDOWN_IMAGE_PATTERN.exec(value);
  return match ? match[1] : null;
}

function findFirstMatchIndex(value: string, terms: string[]) {
  const lower = value.toLowerCase();
  let best = -1;
  for (const term of terms) {
    if (term.length === 0) continue;
    const index = lower.indexOf(term.toLowerCase());
    if (index >= 0 && (best < 0 || index < best)) best = index;
  }
  return best;
}

function highlightRanges(value: string, terms: string[]) {
  const lower = value.toLowerCase();
  const ranges: Array<{ start: number; end: number }> = [];
  for (const term of terms) {
    const normalized = term.toLowerCase();
    if (normalized.length === 0) continue;
    let index = lower.indexOf(normalized);
    while (index >= 0) {
      const next = { start: index, end: index + normalized.length };
      const overlaps = ranges.some((range) => next.start < range.end && next.end > range.start);
      if (!overlaps) ranges.push(next);
      index = lower.indexOf(normalized, index + normalized.length);
    }
  }
  return ranges.sort((left, right) => left.start - right.start);
}

function createSnippet(field: string, label: string, source: string | null | undefined, terms: string[]): CompanySearchSnippet | null {
  const text = plainText(source);
  if (!text) return null;
  const firstMatch = findFirstMatchIndex(text, terms);
  const windowStart = firstMatch < 0 ? 0 : Math.max(0, firstMatch - 80);
  const windowEnd = Math.min(text.length, windowStart + SNIPPET_MAX_CHARS);
  const prefix = windowStart > 0 ? "..." : "";
  const suffix = windowEnd < text.length ? "..." : "";
  const slice = text.slice(windowStart, windowEnd).trim();
  const snippetText = `${prefix}${slice}${suffix}`;
  const offset = prefix.length - windowStart;
  return {
    field,
    label,
    text: snippetText,
    highlights: highlightRanges(text, terms)
      .filter((range) => range.end > windowStart && range.start < windowEnd)
      .map((range) => ({
        start: Math.max(0, range.start + offset),
        end: Math.min(snippetText.length, range.end + offset),
      })),
  };
}

function iso(value: Date | string | null | undefined) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function routePrefix(issuePrefix: string | null | undefined) {
  return issuePrefix?.trim() || "company";
}

function issueHref(prefix: string, issue: { id: string; identifier: string | null }, suffix = "") {
  return `/${prefix}/issues/${encodeURIComponent(issue.identifier ?? issue.id)}${suffix}`;
}

function matchTerms(normalizedQuery: string, tokens: string[]) {
  return [normalizedQuery, ...tokens].filter((term, index, terms) => term.length > 0 && terms.indexOf(term) === index);
}

function emptySearchCounts(): Record<CompanySearchCountType, number> {
  return { issue: 0, comment: 0, document: 0, artifact: 0, file: 0, record: 0, agent: 0, project: 0 };
}

function emptyFilterOptionCounts(): CompanySearchFilterOptionCounts {
  return {
    status: {},
    priority: {},
    assigneeAgentId: {},
    assigneeUserId: {},
    projectId: {},
    labelId: {},
    updatedWithin: {},
  };
}

function priorityRank(priority: string | null | undefined) {
  const index = (ISSUE_PRIORITIES as readonly string[]).indexOf(priority ?? "");
  return index >= 0 ? index : ISSUE_PRIORITIES.length;
}

function updatedWithinStart(value: string | undefined, now = new Date()): Date | null {
  if (!value) return null;
  const match = /^(\d+)(h|d|w|m)$/.exec(value);
  if (!match) return null;
  const amount = Number.parseInt(match[1]!, 10);
  const unit = match[2];
  const hours = unit === "h" ? amount : unit === "d" ? amount * 24 : unit === "w" ? amount * 24 * 7 : amount * 24 * 30;
  return new Date(now.getTime() - hours * 60 * 60 * 1000);
}

function issueOnlyFiltersActive(query: CompanySearchQuery) {
  return query.status.length > 0
    || query.priority.length > 0
    || query.assigneeAgentId !== undefined
    || Boolean(query.assigneeUserId)
    || Boolean(query.projectId)
    || Boolean(query.labelId)
    || Boolean(query.updatedWithin)
    || Boolean(query.updatedAfter);
}

function activeIssueFilters(query: CompanySearchQuery): Array<{ key: CompanySearchIssueFilterKey; values: string[] }> {
  const filters: Array<{ key: CompanySearchIssueFilterKey; values: string[] }> = [];
  if (query.status.length > 0) filters.push({ key: "status", values: query.status });
  if (query.assigneeAgentId !== undefined) filters.push({ key: "assigneeAgentId", values: [query.assigneeAgentId ?? "null"] });
  if (query.assigneeUserId) filters.push({ key: "assigneeUserId", values: [query.assigneeUserId] });
  if (query.projectId) filters.push({ key: "projectId", values: [query.projectId] });
  if (query.labelId) filters.push({ key: "labelId", values: [query.labelId] });
  if (query.priority.length > 0) filters.push({ key: "priority", values: query.priority });
  if (query.updatedWithin) filters.push({ key: "updatedWithin", values: [query.updatedWithin] });
  if (query.updatedAfter) filters.push({ key: "updatedAfter", values: [query.updatedAfter] });
  return filters;
}

function queryWithoutFilter(query: CompanySearchQuery, key: CompanySearchIssueFilterKey): CompanySearchQuery {
  return {
    ...query,
    status: key === "status" ? [] : query.status,
    priority: key === "priority" ? [] : query.priority,
    assigneeAgentId: key === "assigneeAgentId" ? undefined : query.assigneeAgentId,
    assigneeUserId: key === "assigneeUserId" ? undefined : query.assigneeUserId,
    projectId: key === "projectId" ? undefined : query.projectId,
    labelId: key === "labelId" ? undefined : query.labelId,
    updatedWithin: key === "updatedWithin" ? undefined : query.updatedWithin,
    updatedAfter: key === "updatedAfter" ? undefined : query.updatedAfter,
  };
}

function queryWithoutIssueFilters(query: CompanySearchQuery): CompanySearchQuery {
  return {
    ...query,
    status: [],
    priority: [],
    assigneeAgentId: undefined,
    assigneeUserId: undefined,
    projectId: undefined,
    labelId: undefined,
    updatedWithin: undefined,
    updatedAfter: undefined,
  };
}

function issueFilterConditions(companyId: string, query: CompanySearchQuery, omit?: CompanySearchIssueFilterKey): SQL[] {
  const conditions: SQL[] = [];
  if (omit !== "status" && query.status.length > 0) {
    conditions.push(query.status.length === 1 ? eq(issues.status, query.status[0]!) : inArray(issues.status, query.status));
  }
  if (omit !== "priority" && query.priority.length > 0) {
    conditions.push(query.priority.length === 1 ? eq(issues.priority, query.priority[0]!) : inArray(issues.priority, query.priority));
  }
  if (omit !== "assigneeAgentId" && query.assigneeAgentId !== undefined) {
    conditions.push(query.assigneeAgentId === null ? isNull(issues.assigneeAgentId) : eq(issues.assigneeAgentId, query.assigneeAgentId));
  }
  if (omit !== "assigneeUserId" && query.assigneeUserId) {
    conditions.push(eq(issues.assigneeUserId, query.assigneeUserId));
  }
  if (omit !== "projectId" && query.projectId) conditions.push(eq(issues.projectId, query.projectId));
  if (omit !== "labelId" && query.labelId) {
    conditions.push(sql<boolean>`
      EXISTS (
        SELECT 1
        FROM issue_labels search_filter_labels
        WHERE search_filter_labels.company_id = ${companyId}
          AND search_filter_labels.issue_id = ${issues.id}
          AND search_filter_labels.label_id = ${query.labelId}
      )
    `);
  }
  if (omit !== "updatedWithin") {
    const updatedWithin = updatedWithinStart(query.updatedWithin);
    if (updatedWithin) conditions.push(gte(issues.updatedAt, updatedWithin));
  }
  if (omit !== "updatedAfter" && query.updatedAfter) {
    conditions.push(gte(issues.updatedAt, new Date(query.updatedAfter)));
  }
  return conditions;
}

// Facet conditions expressed against the `m` alias of the aggregate
// matched-issues CTE (plain columns, no drizzle table references).
function matchedFacetConditions(companyId: string, query: CompanySearchQuery, omit?: CompanySearchIssueFilterKey): SQL[] {
  const conditions: SQL[] = [];
  if (omit !== "status" && query.status.length > 0) {
    conditions.push(sql`m.status = ANY(${sqlTextArray(query.status)})`);
  }
  if (omit !== "priority" && query.priority.length > 0) {
    conditions.push(sql`m.priority = ANY(${sqlTextArray(query.priority)})`);
  }
  if (omit !== "assigneeAgentId" && query.assigneeAgentId !== undefined) {
    conditions.push(query.assigneeAgentId === null
      ? sql`m.assignee_agent_id IS NULL`
      : sql`m.assignee_agent_id = ${query.assigneeAgentId}`);
  }
  if (omit !== "assigneeUserId" && query.assigneeUserId) {
    conditions.push(sql`m.assignee_user_id = ${query.assigneeUserId}`);
  }
  if (omit !== "projectId" && query.projectId) {
    conditions.push(sql`m.project_id = ${query.projectId}`);
  }
  if (omit !== "labelId" && query.labelId) {
    conditions.push(sql`
      EXISTS (
        SELECT 1
        FROM issue_labels facet_filter_labels
        WHERE facet_filter_labels.company_id = ${companyId}
          AND facet_filter_labels.issue_id = m.id
          AND facet_filter_labels.label_id = ${query.labelId}
      )
    `);
  }
  if (omit !== "updatedWithin") {
    const updatedWithin = updatedWithinStart(query.updatedWithin);
    // ISO strings: raw sql params bypass drizzle's column-level Date mapping.
    if (updatedWithin) conditions.push(sql`m.updated_at >= ${updatedWithin.toISOString()}::timestamptz`);
  }
  if (omit !== "updatedAfter" && query.updatedAfter) {
    conditions.push(sql`m.updated_at >= ${new Date(query.updatedAfter).toISOString()}::timestamptz`);
  }
  return conditions;
}

function stripInternalSortFields(result: SearchResultWithSort): CompanySearchResult {
  const { sortCreatedAt: _sortCreatedAt, sortPriorityRank: _sortPriorityRank, ...publicResult } = result;
  return publicResult;
}

function compareSearchResults(sort: CompanySearchSort) {
  return (left: SearchResultWithSort, right: SearchResultWithSort) => {
    if (sort === "updated") {
      const updated = (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
      if (updated !== 0) return updated;
      if (right.score !== left.score) return right.score - left.score;
    } else if (sort === "created") {
      const created = (right.sortCreatedAt ?? "").localeCompare(left.sortCreatedAt ?? "");
      if (created !== 0) return created;
      const updated = (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
      if (updated !== 0) return updated;
    } else if (sort === "priority") {
      const priority = left.sortPriorityRank - right.sortPriorityRank;
      if (priority !== 0) return priority;
      const updated = (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
      if (updated !== 0) return updated;
      if (right.score !== left.score) return right.score - left.score;
    } else {
      if (right.score !== left.score) return right.score - left.score;
      const updated = (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
      if (updated !== 0) return updated;
    }
    return right.id.localeCompare(left.id);
  };
}

function scopeIncludesIssues(scope: CompanySearchScope) {
  return scope === "all" || scope === "issues" || scope === "comments" || scope === "documents";
}

function scopeIncludesAgents(scope: CompanySearchScope) {
  return scope === "all" || scope === "agents";
}

function scopeIncludesFiles(scope: CompanySearchScope) {
  return scope === "all" || scope === "files";
}

type FileSearchRow = {
  assetId: string;
  filename: string | null;
  contentType: string;
  createdAt: Date;
  /** Text around the first match, enough to find the matching line. */
  excerpt: string | null;
  attachmentId: string | null;
  issueId: string | null;
  issueIdentifier: string | null;
  issueTitle: string | null;
  caseId: string | null;
  casePipelineId: string | null;
  caseTitle: string | null;
  organisationId?: string | null;
  organisationName?: string | null;
  altText?: string | null;
};

/** The line of a file that best matches: the one holding the most search words. */
export function matchingFileLine(excerpt: string | null, terms: string[]): string | null {
  if (!excerpt) return null;
  const lines = excerpt.split("\n").map((line) => line.trim()).filter(Boolean);
  let best: string | null = null;
  let bestHits = 0;
  for (const line of lines) {
    const lower = line.toLowerCase();
    const hits = terms.filter((term) => lower.includes(term.toLowerCase())).length;
    if (hits > bestHits) {
      best = line;
      bestHits = hits;
    }
  }
  return best;
}

function fileResult(row: FileSearchRow, prefix: string, normalizedQuery: string, tokens: string[]): CompanySearchResult | null {
  const owner: CompanySearchFileSummary["owner"] | null = row.caseId && row.casePipelineId
    ? { kind: "client", label: row.caseTitle ?? "Client", href: `/${prefix}/pipelines/${encodeURIComponent(row.casePipelineId)}/items/${encodeURIComponent(row.caseId)}` }
    : row.issueId
      ? { kind: "task", label: [row.issueIdentifier, row.issueTitle].filter(Boolean).join(" "), href: issueHref(prefix, { id: row.issueId, identifier: row.issueIdentifier }) }
      : row.organisationId
        ? { kind: "organisation", label: row.organisationName ?? "Organisation", href: `/${prefix}/organisations/${encodeURIComponent(row.organisationId)}` }
        : null;
  if (!owner) return null;
  const terms = matchTerms(normalizedQuery, tokens);
  const title = row.filename?.trim() || "File";
  const matchedAltText = Boolean(row.altText);
  const line = matchedAltText ? row.altText! : matchingFileLine(row.excerpt, terms);
  const snippet = createSnippet("file", matchedAltText ? "Image description" : title, line, terms);
  const mediaKind = row.contentType.startsWith("image/") ? "image" : "document";
  const contentPath = row.attachmentId ? `/api/attachments/${row.attachmentId}/content` : null;
  return {
    id: `file:${row.assetId}`,
    type: "file",
    score: scoreSimpleRow({ id: row.assetId, title, description: line, createdAt: row.createdAt, updatedAt: row.createdAt }, normalizedQuery, tokens),
    title,
    href: owner.href,
    matchedFields: ["file"],
    sourceLabel: snippet?.label ?? title,
    snippet: snippet?.text ?? null,
    snippets: snippet ? [snippet] : [],
    file: {
      assetId: row.assetId,
      filename: row.filename,
      contentType: row.contentType,
      mediaKind,
      owner,
      contentPath,
      matchedAltText,
    },
    updatedAt: iso(row.createdAt),
    previewImageUrl: mediaKind === "image" ? contentPath : null,
  };
}

const ATTACHMENT_IMAGE_PATTERN = /!\[([^\]]+)\]\(\s*\/api\/attachments\/([0-9a-f-]{36})\/content/gi;

/** Images written into a comment or description whose alt text holds every search word. */
export function imagesMatchingAltText(body: string, tokens: string[]): Array<{ attachmentId: string; altText: string }> {
  const found: Array<{ attachmentId: string; altText: string }> = [];
  for (const match of body.matchAll(ATTACHMENT_IMAGE_PATTERN)) {
    const altText = match[1]!.trim();
    const lower = altText.toLowerCase();
    if (altText && tokens.every((token) => lower.includes(token.toLowerCase()))) {
      found.push({ attachmentId: match[2]!.toLowerCase(), altText });
    }
  }
  return found;
}

function scopeIncludesRecords(scope: CompanySearchScope) {
  return scope === "all" || scope === "records";
}

type RecordSearchRow = {
  kind: CompanySearchRecordKind;
  id: string;
  title: string;
  subtitle: string | null;
  body: string | null;
  /** Path under the company prefix, such as "organisations/<id>". */
  path: string;
  previewImageUrl: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

const RECORD_LABELS: Record<CompanySearchRecordKind, string> = {
  organisation: "Organisation",
  person: "Person",
  client: "Client",
  product: "Product",
  image: "Image",
  activity: "Note or activity",
};

function recordResult(row: RecordSearchRow, prefix: string, normalizedQuery: string, tokens: string[]): CompanySearchResult {
  const terms = matchTerms(normalizedQuery, tokens);
  const label = RECORD_LABELS[row.kind];
  const snippet = createSnippet("record", label, [row.subtitle, row.body].filter(Boolean).join(". ") || row.title, terms);
  const updatedAt = new Date(row.updatedAt);
  return {
    id: `${row.kind}:${row.id}`,
    type: "record",
    score: scoreSimpleRow({ id: row.id, title: row.title, description: [row.subtitle, row.body].filter(Boolean).join(" "), createdAt: new Date(row.createdAt), updatedAt }, normalizedQuery, tokens),
    title: row.title,
    href: `/${prefix}/${row.path}`,
    matchedFields: ["record"],
    sourceLabel: label,
    snippet: snippet?.text ?? row.subtitle,
    snippets: snippet ? [snippet] : [],
    record: { kind: row.kind, subtitle: row.subtitle },
    updatedAt: iso(updatedAt),
    previewImageUrl: row.previewImageUrl,
  };
}

function scopeIncludesArtifacts(scope: CompanySearchScope) {
  return scope === "all" || scope === "artifacts";
}

function scopeIncludesProjects(scope: CompanySearchScope) {
  return scope === "all" || scope === "projects";
}

function selectPrimarySnippets(row: IssueSearchRow, normalizedQuery: string, tokens: string[]) {
  const terms = matchTerms(normalizedQuery, tokens);
  const identifierQuery = parseTaskSearch(normalizedQuery).identifierQuery;
  if (!terms.includes(identifierQuery)) terms.push(identifierQuery);
  const matchedFields = new Set(row.matchedFields ?? []);
  const candidates: Array<CompanySearchSnippet | null> = [];
  if (matchedFields.has("identifier")) {
    candidates.push(createSnippet("identifier", "Identifier", row.identifier, terms));
  }
  if (matchedFields.has("title")) {
    candidates.push(createSnippet("title", "Title", row.title, terms));
  }
  const description = matchedFields.has("description")
    ? createSnippet("description", "Description", row.description, terms) : null;
  const directMatch = Number(row.score) >= 3000 || Number(row.score) < 2000;
  if (directMatch) candidates.push(description);
  const context = [
    { field: "comment", label: "Comment", text: row.commentSnippet },
    { field: "document", label: row.documentTitle || "Document", text: [row.documentTitle, row.documentSnippet].filter(Boolean).join(" ") },
  ].filter((source) => matchedFields.has(source.field));
  const coverage = (text: string | null) => tokens.filter((term) => (text ?? "").toLowerCase().includes(term)).length;
  context.sort((left, right) => coverage(right.text) - coverage(left.text));
  const contextSnippets = context.map((source) => createSnippet(source.field, source.label, source.text, terms));
  // The title and identifier are already visible in the row. For thread-only
  // coverage, preserve the evidence before applying the two-snippet limit.
  if (directMatch) candidates.push(...contextSnippets);
  else candidates.unshift(...contextSnippets);
  if (!directMatch) candidates.push(description);
  return candidates.filter((snippet): snippet is CompanySearchSnippet => Boolean(snippet)).slice(0, 2);
}

function issueResult(row: IssueSearchRow, prefix: string, normalizedQuery: string, tokens: string[]): CompanySearchResult {
  const snippets = selectPrimarySnippets(row, normalizedQuery, tokens);
  const sourceLabel = snippets[0]?.label ?? null;
  const documentSuffix = row.documentKey ? `#document-${encodeURIComponent(row.documentKey)}` : "";
  const commentSuffix = row.commentId ? `#comment-${encodeURIComponent(row.commentId)}` : "";
  // Direct task matches open the task; context matches open the evidence shown.
  const directMatch = Number(row.score) >= 3000 || Number(row.score) < 2000;
  const evidence = snippets.find((snippet) => snippet.field === "comment" || snippet.field === "document");
  const suffix = directMatch ? "" : evidence?.field === "comment" ? commentSuffix
    : evidence?.field === "document" ? documentSuffix : "";
  const issue: CompanySearchIssueSummary = {
    id: row.id,
    identifier: row.identifier,
    title: row.title,
    status: row.status as CompanySearchIssueSummary["status"],
    priority: row.priority as CompanySearchIssueSummary["priority"],
    assigneeAgentId: row.assigneeAgentId,
    assigneeUserId: row.assigneeUserId,
    projectId: row.projectId,
    updatedAt: iso(row.updatedAt)!,
  };
  const previewImageUrl =
    extractFirstImageUrl(row.description) ??
    extractFirstImageUrl(row.commentSnippet) ??
    extractFirstImageUrl(row.documentSnippet);
  return {
    id: row.id,
    type: "issue",
    score: Number(row.score),
    title: row.identifier ? `${row.identifier} ${row.title}` : row.title,
    href: issueHref(prefix, row, suffix),
    matchedFields: row.matchedFields ?? [],
    sourceLabel,
    snippet: snippets[0]?.text ?? null,
    snippets,
    issue,
    updatedAt: issue.updatedAt,
    previewImageUrl,
  };
}

function scoreSimpleRow(row: SimpleSearchRow, normalizedQuery: string, tokens: string[]) {
  const haystack = [row.title, row.description, row.role].filter(Boolean).join(" ").toLowerCase();
  let score = haystack.includes(normalizedQuery) ? 90 : 0;
  for (const token of tokens) {
    if (haystack.includes(token)) score += 20;
  }
  if (row.title.toLowerCase().startsWith(normalizedQuery)) score += 80;
  // Keep other entity types on the same scale as the task relevance bands:
  // an exact agent/project name must still outrank a speculative task typo.
  return score * 10;
}

function artifactResult(artifact: CompanyArtifact, normalizedQuery: string, tokens: string[]): CompanySearchResult {
  const terms = matchTerms(normalizedQuery, tokens);
  const snippet = createSnippet(
    "artifact",
    "Artifact",
    artifact.previewText ?? artifact.title,
    terms,
  );
  const summary: CompanySearchArtifactSummary = {
    id: artifact.id,
    source: artifact.source,
    mediaKind: artifact.mediaKind,
    issueId: artifact.issue.id,
    issueIdentifier: artifact.issue.identifier,
    issueTitle: artifact.issue.title,
    projectId: artifact.project?.id ?? null,
    projectName: artifact.project?.name ?? null,
    updatedAt: artifact.updatedAt,
  };
  const score = scoreSimpleRow({
    id: artifact.id,
    title: artifact.title,
    description: [artifact.previewText, artifact.issue.identifier, artifact.issue.title, artifact.project?.name]
      .filter(Boolean)
      .join(" "),
    createdAt: new Date(artifact.updatedAt),
    updatedAt: new Date(artifact.updatedAt),
  }, normalizedQuery, tokens);
  return {
    id: artifact.id,
    type: "artifact",
    score,
    title: artifact.title,
    href: artifact.href,
    matchedFields: ["artifact"],
    sourceLabel: snippet?.label ?? "Artifact",
    snippet: snippet?.text ?? artifact.previewText,
    snippets: snippet ? [snippet] : [],
    artifact: summary,
    updatedAt: artifact.updatedAt,
    previewImageUrl: artifact.mediaKind === "image" ? artifact.contentPath : null,
  };
}

function simpleTextCondition(fields: SQL[], containsPattern: string, tokenPatternArray: SQL) {
  const phraseConditions = fields.map((field) => sql<boolean>`coalesce(${field}, '') ILIKE ${containsPattern}`);
  const tokenConditions = fields.map((field) => sql<boolean>`coalesce(${field}, '') ILIKE ANY(${tokenPatternArray})`);
  return sql<boolean>`(${sql.join([...phraseConditions, ...tokenConditions], sql` OR `)})`;
}

export function companySearchBranchFetchLimit(limit: number, offset = 0) {
  const normalizedLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : COMPANY_SEARCH_MAX_LIMIT;
  const normalizedOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  return Math.min(COMPANY_SEARCH_BRANCH_FETCH_LIMIT, normalizedOffset + normalizedLimit + 1);
}

export function companySearchService(db: Db) {
  const extractService = companySearchExtractService(db);
  return {
    extract: extractService.extract,
    search: async (
      companyId: string,
      query: CompanySearchQuery,
      opts: { chatViewerUserId?: string | null; projectViewer?: ProjectViewerInput } = {},
    ): Promise<CompanySearchResponse> => {
      // Someone else's agent chat never shows up in this viewer's search, and
      // nor does anything in a restricted project they are not on.
      const chatVisible = and(
        agentChatVisibleTo(opts.chatViewerUserId),
        projectVisibleTo(issues.projectId, opts.projectViewer),
      );
      const projectRowVisible = projectVisibleTo(projects.id, opts.projectViewer);
      const taskSearch = parseTaskSearch(query.q);
      const normalizedQuery = taskSearch.normalizedQuery;
      const hasSearchText = normalizedQuery.length > 0;
      const tokens = taskSearch.tokens;
      const scope = query.scope;
      const sort = query.sort;
      const limit = query.limit;
      const offset = query.offset;
      if (!hasSearchText && !issueOnlyFiltersActive(query)) {
        return {
          query: query.q,
          normalizedQuery,
          scope,
          sort,
          limit,
          offset,
          results: [],
          countsByType: emptySearchCounts(),
          filterOptionCounts: emptyFilterOptionCounts(),
          zeroResults: null,
          hasMore: false,
        };
      }

      const fetchLimit = companySearchBranchFetchLimit(limit, offset);
      const tokenPatternArray = sqlTextArray(taskSearch.patterns);
      const containsPattern = hasSearchText && tokens.length > 0 ? taskSearch.containsPattern : "__paperclip_no_match__";
      const tokenCount = tokens.length;

      const issueFilters = issueFilterConditions(companyId, query);
      if (chatVisible) issueFilters.push(chatVisible);
      const hasIssueOnlyFilters = issueOnlyFiltersActive(query);

      // Scope conditions over precomputed flag columns (alias-qualified).
      function flagTextMatch(alias: string) {
        return sql<boolean>`(${sql.raw(alias)}.issue_coverage = ${tokenCount}
          OR ${sql.raw(alias)}.ident_exact OR ${sql.raw(alias)}.ident_starts)`;
      }
      function flagFuzzyMatch(alias: string) {
        return sql<boolean>`${sql.raw(alias)}.fuzzy_title`;
      }
      function flagScopeCondition(alias: string, forScope: CompanySearchScope): SQL<boolean> {
        if (!hasSearchText) {
          return forScope === "comments" || forScope === "documents" ? noMatchSql() : sql<boolean>`true`;
        }
        if (forScope === "comments") return sql<boolean>`${sql.raw(alias)}.comment_match`;
        if (forScope === "documents") return sql<boolean>`${sql.raw(alias)}.document_match`;
        if (forScope === "issues") return sql<boolean>`(${flagTextMatch(alias)} OR ${flagFuzzyMatch(alias)})`;
        return sql<boolean>`true`;
      }

      // --- combined issue results + aggregates statement ---------------------
      // One statement computes everything issue-side: the comment/document
      // match sets and the matched-issues CTE (flags + per-token coverage) are
      // materialized once, then a UNION ALL fans out into the ranked result
      // page and every count (type counts, facet option counts, updated-within
      // buckets, and totals for zero-result recovery) as cheap aggregations.
      type IssueAggregates = {
        typeCounts: { issue: number; comment: number; document: number };
        filterOptionCounts: CompanySearchFilterOptionCounts;
        totals: { current: number; unfiltered: number; omit: Partial<Record<CompanySearchIssueFilterKey, number>> };
      };
      type IssueSearchData = { rows: IssueSearchRow[]; aggregates: IssueAggregates };

      async function fetchIssueSearchData(): Promise<IssueSearchData> {
        const filtersActive = activeIssueFilters(query);
        const scopeCond = flagScopeCondition("m", scope);
        const optionCond = scopeIncludesIssues(scope) ? scopeCond : flagScopeCondition("m", "all");
        const titleCond: SQL<boolean> = hasSearchText ? sql<boolean>`(${flagTextMatch("m")} OR ${flagFuzzyMatch("m")})` : sql<boolean>`true`;
        const facetsAll = matchedFacetConditions(companyId, query);
        const branchWhere = (conditions: SQL[]) =>
          conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
        // Count branches must match the result branch's column list; the
        // trailing NULLs pad the issue data columns.
        const countTail = sql`, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::uuid, NULL::text, NULL::uuid, NULL::timestamptz, NULL::timestamptz, NULL::double precision, NULL::text[]`;
        const branches: SQL[] = [];

        const wantResultRows = scopeIncludesIssues(scope)
          && !(!hasSearchText && (scope === "comments" || scope === "documents"));
        if (wantResultRows) {
          const scoreSql = taskSearchScore(taskSearch);
          const priorityOrderSql = sql`CASE m.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END`;
          const orderBySql = sort === "updated"
            ? sql`m.updated_at DESC, score DESC, m.id DESC`
            : sort === "created"
              ? sql`m.created_at DESC, m.updated_at DESC, m.id DESC`
              : sort === "priority"
                ? sql`${priorityOrderSql} ASC, m.updated_at DESC, score DESC, m.id DESC`
                : sql`score DESC, m.updated_at DESC, m.id DESC`;
          branches.push(sql`(
            SELECT
              'result'::text AS kind,
              NULL::text AS value,
              0 AS count,
              m.id,
              m.identifier,
              m.title,
              (SELECT issue_text.description FROM issues issue_text
                WHERE issue_text.id = m.id AND issue_text.company_id = ${companyId}) AS description,
              m.status,
              m.priority,
              m.assignee_agent_id AS "assigneeAgentId",
              m.assignee_user_id AS "assigneeUserId",
              m.project_id AS "projectId",
              m.created_at AS "createdAt",
              m.updated_at AS "updatedAt",
              ${scoreSql} AS score,
              array_remove(ARRAY[
                CASE WHEN m.ident_exact OR m.ident_starts OR m.ident_phrase OR m.ident_token THEN 'identifier' END,
                CASE WHEN m.title_token OR m.fuzzy_title THEN 'title' END,
                CASE WHEN m.desc_token THEN 'description' END,
                CASE WHEN m.comment_match THEN 'comment' END,
                CASE WHEN m.document_match THEN 'document' END
              ], NULL)::text[] AS "matchedFields"
            FROM matched m
            ${branchWhere([...facetsAll, scopeCond])}
            ORDER BY ${orderBySql}
            LIMIT ${fetchLimit}
          )`);
        }

        if (scope === "all" || scope === "issues") {
          branches.push(sql`SELECT 'type:issue' AS kind, NULL::text AS value, count(*)::int AS count ${countTail} FROM matched m ${branchWhere([...facetsAll, titleCond])}`);
        }
        if (hasSearchText && (scope === "all" || scope === "comments")) {
          branches.push(sql`SELECT 'type:comment' AS kind, NULL::text AS value, count(*)::int AS count ${countTail} FROM matched m ${branchWhere([...facetsAll, flagScopeCondition("m", "comments")])}`);
        }
        if (hasSearchText && (scope === "all" || scope === "documents")) {
          branches.push(sql`SELECT 'type:document' AS kind, NULL::text AS value, count(*)::int AS count ${countTail} FROM matched m ${branchWhere([...facetsAll, flagScopeCondition("m", "documents")])}`);
        }

        const facetBranch = (kind: string, valueSql: SQL, omit: CompanySearchIssueFilterKey, extra: SQL[] = []) => sql`
          SELECT ${kind}::text AS kind, ${valueSql}::text AS value, count(*)::int AS count ${countTail}
          FROM matched m
          ${branchWhere([optionCond, ...matchedFacetConditions(companyId, query, omit), ...extra])}
          GROUP BY 2
        `;
        branches.push(facetBranch("facet:status", sql`m.status`, "status"));
        branches.push(facetBranch("facet:priority", sql`m.priority`, "priority"));
        branches.push(facetBranch("facet:assigneeAgentId", sql`m.assignee_agent_id`, "assigneeAgentId", [sql`m.assignee_agent_id IS NOT NULL`]));
        branches.push(facetBranch("facet:assigneeUserId", sql`m.assignee_user_id`, "assigneeUserId", [sql`m.assignee_user_id IS NOT NULL`]));
        branches.push(facetBranch("facet:projectId", sql`m.project_id`, "projectId", [sql`m.project_id IS NOT NULL`]));
        branches.push(sql`
          SELECT 'facet:labelId' AS kind, matched_labels.label_id::text AS value, count(DISTINCT m.id)::int AS count ${countTail}
          FROM matched m
          INNER JOIN issue_labels matched_labels
            ON matched_labels.issue_id = m.id
            AND matched_labels.company_id = ${companyId}
          ${branchWhere([optionCond, ...matchedFacetConditions(companyId, query, "labelId")])}
          GROUP BY 2
        `);

        const updatedBaseQuery = { ...query, updatedWithin: undefined, updatedAfter: undefined };
        const updatedBaseFacets = matchedFacetConditions(companyId, updatedBaseQuery);
        for (const option of COMPANY_SEARCH_UPDATED_WITHIN_OPTIONS) {
          const start = updatedWithinStart(option);
          if (!start) continue;
          branches.push(sql`
            SELECT 'facet:updatedWithin'::text AS kind, ${option}::text AS value, count(*)::int AS count ${countTail}
            FROM matched m
            ${branchWhere([optionCond, ...updatedBaseFacets, sql`m.updated_at >= ${start.toISOString()}::timestamptz`])}
          `);
        }

        if (scopeIncludesIssues(scope)) {
          branches.push(sql`SELECT 'total:current' AS kind, NULL::text AS value, count(*)::int AS count ${countTail} FROM matched m ${branchWhere([scopeCond, ...facetsAll])}`);
          if (filtersActive.length > 0) {
            branches.push(sql`SELECT 'total:unfiltered' AS kind, NULL::text AS value, count(*)::int AS count ${countTail} FROM matched m ${branchWhere([scopeCond])}`);
            for (const filter of filtersActive) {
              branches.push(sql`
                SELECT ${`total:omit:${filter.key}`}::text AS kind, NULL::text AS value, count(*)::int AS count ${countTail}
                FROM matched m
                ${branchWhere([scopeCond, ...matchedFacetConditions(companyId, query, filter.key)])}
              `);
            }
          }
        }

        const resultRows = await db.execute(sql`
          ${taskSearchCtes(companyId, taskSearch, scope !== "issues", and(...issueFilters), chatVisible)}
          ${sql.join(branches, sql` UNION ALL `)}
        `) as unknown as Array<SearchAggregateRow & Omit<IssueSearchRow, "commentSnippet" | "commentId" | "documentSnippet" | "documentTitle" | "documentKey">>;

        const aggregates: IssueAggregates = {
          typeCounts: { issue: 0, comment: 0, document: 0 },
          filterOptionCounts: emptyFilterOptionCounts(),
          totals: { current: 0, unfiltered: 0, omit: {} },
        };
        const issueRowsRaw: IssueSearchRow[] = [];
        for (const row of resultRows) {
          if (row.kind === "result") {
            issueRowsRaw.push({
              id: row.id,
              identifier: row.identifier,
              title: row.title,
              description: row.description,
              status: row.status,
              priority: row.priority,
              assigneeAgentId: row.assigneeAgentId,
              assigneeUserId: row.assigneeUserId,
              projectId: row.projectId,
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
              score: row.score,
              matchedFields: row.matchedFields,
              commentSnippet: null,
              commentId: null,
              documentSnippet: null,
              documentTitle: null,
              documentKey: null,
            });
            continue;
          }
          const count = Number(row.count ?? 0);
          if (row.kind === "type:issue") aggregates.typeCounts.issue = count;
          else if (row.kind === "type:comment") aggregates.typeCounts.comment = count;
          else if (row.kind === "type:document") aggregates.typeCounts.document = count;
          else if (row.kind === "facet:status" && row.value && (ISSUE_STATUSES as readonly string[]).includes(row.value)) {
            aggregates.filterOptionCounts.status[row.value as keyof CompanySearchFilterOptionCounts["status"]] = count;
          } else if (row.kind === "facet:priority" && row.value && (ISSUE_PRIORITIES as readonly string[]).includes(row.value)) {
            aggregates.filterOptionCounts.priority[row.value as keyof CompanySearchFilterOptionCounts["priority"]] = count;
          } else if (row.kind === "facet:assigneeAgentId" && row.value) aggregates.filterOptionCounts.assigneeAgentId[row.value] = count;
          else if (row.kind === "facet:assigneeUserId" && row.value) aggregates.filterOptionCounts.assigneeUserId[row.value] = count;
          else if (row.kind === "facet:projectId" && row.value) aggregates.filterOptionCounts.projectId[row.value] = count;
          else if (row.kind === "facet:labelId" && row.value) aggregates.filterOptionCounts.labelId[row.value] = count;
          else if (row.kind === "facet:updatedWithin" && row.value) {
            aggregates.filterOptionCounts.updatedWithin[row.value as CompanySearchUpdatedWithinOption] = count;
          } else if (row.kind === "total:current") aggregates.totals.current = count;
          else if (row.kind === "total:unfiltered") aggregates.totals.unfiltered = count;
          else if (row.kind.startsWith("total:omit:")) {
            aggregates.totals.omit[row.kind.slice("total:omit:".length) as CompanySearchIssueFilterKey] = count;
          }
        }
        return { rows: await enrichIssueSnippets(issueRowsRaw), aggregates };
      }

      // Fetch best-matching comment/document snippets only for the fetched
      // page window (<= fetchLimit rows) instead of for every matching row.
      async function enrichIssueSnippets(rows: IssueSearchRow[]): Promise<IssueSearchRow[]> {
        if (!hasSearchText || rows.length === 0) return rows;
        const snippetIds = rows
          .filter((row) => {
            const fields = row.matchedFields ?? [];
            return fields.includes("comment") || fields.includes("document");
          })
          .map((row) => row.id);
        if (snippetIds.length === 0) return rows;
        const snippetRows = await db.execute(sql`
          SELECT
            target.id AS "issueId",
            best_comment.id AS "commentId",
            best_comment.body AS "commentSnippet",
            best_document.latest_body AS "documentSnippet",
            best_document.title AS "documentTitle",
            best_document.key AS "documentKey"
          FROM unnest(${sqlUuidArray(snippetIds)}) AS target(id)
          LEFT JOIN LATERAL (
            SELECT search_comments.id, search_comments.body
            FROM issue_comments search_comments
            WHERE search_comments.company_id = ${companyId}
              AND search_comments.issue_id = target.id
              AND search_comments.deleted_at IS NULL
              AND (
                ${taskSearchFieldMatch(sql`search_comments.body`, taskSearch)}
              )
            ORDER BY
              CASE WHEN search_comments.body ILIKE ${containsPattern} THEN 0 ELSE 1 END,
              ${sql.join(tokens.map((_, index) => sql`CASE WHEN ${taskSearchTermMatch(sql`search_comments.body`, taskSearch, index)} THEN 1 ELSE 0 END`), sql` + `)} DESC,
              search_comments.updated_at DESC,
              search_comments.id DESC
            LIMIT 1
          ) best_comment ON true
          LEFT JOIN LATERAL (
            SELECT search_issue_documents.key, search_documents.latest_body, search_documents.title
            FROM issue_documents search_issue_documents
            INNER JOIN documents search_documents
              ON search_documents.id = search_issue_documents.document_id
              AND search_documents.company_id = search_issue_documents.company_id
            WHERE search_issue_documents.company_id = ${companyId}
              AND search_issue_documents.issue_id = target.id
              AND (
                ${taskSearchFieldMatch(sql`search_documents.title`, taskSearch)}
                OR ${taskSearchFieldMatch(sql`search_documents.latest_body`, taskSearch)}
              )
            ORDER BY
              CASE
                WHEN coalesce(search_documents.title, '') ILIKE ${containsPattern} THEN 0
                WHEN search_documents.latest_body ILIKE ${containsPattern} THEN 1
                ELSE 2
              END,
              ${sql.join(tokens.map((_, index) => sql`CASE WHEN ${taskSearchTermMatch(sql`search_documents.title`, taskSearch, index)} OR ${taskSearchTermMatch(sql`search_documents.latest_body`, taskSearch, index)} THEN 1 ELSE 0 END`), sql` + `)} DESC,
              search_documents.updated_at DESC,
              search_documents.id DESC
            LIMIT 1
          ) best_document ON true
        `) as unknown as Array<{
          issueId: string;
          commentId: string | null;
          commentSnippet: string | null;
          documentSnippet: string | null;
          documentTitle: string | null;
          documentKey: string | null;
        }>;
        const byIssueId = new Map(snippetRows.map((row) => [row.issueId, row]));
        return rows.map((row) => {
          const snippet = byIssueId.get(row.id);
          if (!snippet) return row;
          return {
            ...row,
            commentSnippet: snippet.commentSnippet,
            commentId: snippet.commentId,
            documentSnippet: snippet.documentSnippet,
            documentTitle: snippet.documentTitle,
            documentKey: snippet.documentKey,
          };
        });
      }

      // --- agents / projects / artifacts ------------------------------------
      const simpleCondition = simpleTextCondition([
        sql`${agents.name}`,
        sql`${agents.role}`,
        sql`${agents.title}`,
        sql`${agents.capabilities}`,
      ], containsPattern, tokenPatternArray);
      const projectCondition = simpleTextCondition([
        sql`${projects.name}`,
        sql`${projects.description}`,
      ], containsPattern, tokenPatternArray);

      async function fetchAgentRows() {
        if (!hasSearchText || !scopeIncludesAgents(scope) || hasIssueOnlyFilters) return [];
        return db
          .select({
            id: agents.id,
            title: agents.name,
            description: agents.capabilities,
            role: agents.role,
            createdAt: agents.createdAt,
            updatedAt: agents.updatedAt,
          })
          .from(agents)
          .where(and(eq(agents.companyId, companyId), simpleCondition))
          .orderBy(desc(agents.updatedAt), desc(agents.id))
          .limit(fetchLimit);
      }

      async function fetchProjectRows() {
        if (!hasSearchText || !scopeIncludesProjects(scope) || hasIssueOnlyFilters) return [];
        return db
          .select({
            id: projects.id,
            title: projects.name,
            description: projects.description,
            createdAt: projects.createdAt,
            updatedAt: projects.updatedAt,
          })
          .from(projects)
          .where(and(eq(projects.companyId, companyId), isNull(projects.archivedAt), projectCondition, projectRowVisible))
          .orderBy(desc(projects.updatedAt), desc(projects.id))
          .limit(fetchLimit);
      }

      async function countArtifacts(filters: CompanySearchQuery = query) {
        if (!hasSearchText) return 0;
        const artifactIssueFilters = issueFilterConditions(companyId, filters);
        if (chatVisible) artifactIssueFilters.push(chatVisible);
        const artifactIssueConditions = [
          eq(issues.companyId, companyId),
          visibleIssueCondition(),
          ...artifactIssueFilters,
        ];
        const documentArtifactConditions = [
          eq(issueDocuments.companyId, companyId),
          eq(documents.companyId, companyId),
          or(isNotNull(documents.createdByAgentId), isNotNull(documents.updatedByAgentId))!,
          notInArray(issueDocuments.key, [...SYSTEM_ISSUE_DOCUMENT_KEYS]),
          sql<boolean>`(
            coalesce(${documents.title}, '') ILIKE ${containsPattern} ESCAPE '\\'
            OR ${documents.latestBody} ILIKE ${containsPattern} ESCAPE '\\'
            OR coalesce(${issues.identifier}, '') ILIKE ${containsPattern} ESCAPE '\\'
            OR ${issues.title} ILIKE ${containsPattern} ESCAPE '\\'
          )`,
          ...artifactIssueConditions,
        ];
        const workProductConditions = [
          eq(issueWorkProducts.companyId, companyId),
          eq(issueWorkProducts.type, "artifact"),
          eq(issueWorkProducts.provider, "paperclip"),
          sql<boolean>`(
            ${issueWorkProducts.title} ILIKE ${containsPattern} ESCAPE '\\'
            OR coalesce(${issueWorkProducts.summary}, '') ILIKE ${containsPattern} ESCAPE '\\'
            OR coalesce(${issues.identifier}, '') ILIKE ${containsPattern} ESCAPE '\\'
            OR ${issues.title} ILIKE ${containsPattern} ESCAPE '\\'
          )`,
          ...artifactIssueConditions,
        ];
        const attachmentConditions = [
          eq(issueAttachments.companyId, companyId),
          isNull(issueAttachments.issueCommentId),
          isNotNull(assets.createdByAgentId),
          sql<boolean>`(
            coalesce(${assets.originalFilename}, '') ILIKE ${containsPattern} ESCAPE '\\'
            OR coalesce(${issues.identifier}, '') ILIKE ${containsPattern} ESCAPE '\\'
            OR ${issues.title} ILIKE ${containsPattern} ESCAPE '\\'
          )`,
          ...artifactIssueConditions,
        ];
        const [documentRows, workProductRows, attachmentRows] = await Promise.all([
          db
            .select({ count: sql<number>`count(*)::int` })
            .from(issueDocuments)
            .innerJoin(documents, and(eq(issueDocuments.documentId, documents.id), eq(documents.companyId, issueDocuments.companyId)))
            .innerJoin(issues, and(eq(issueDocuments.issueId, issues.id), eq(issues.companyId, issueDocuments.companyId)))
            .where(and(...documentArtifactConditions)),
          db
            .select({ count: sql<number>`count(*)::int` })
            .from(issueWorkProducts)
            .innerJoin(issues, and(eq(issueWorkProducts.issueId, issues.id), eq(issues.companyId, issueWorkProducts.companyId)))
            .where(and(...workProductConditions)),
          db
            .select({ count: sql<number>`count(*)::int` })
            .from(issueAttachments)
            .innerJoin(assets, and(eq(issueAttachments.assetId, assets.id), eq(assets.companyId, issueAttachments.companyId)))
            .innerJoin(issues, and(eq(issueAttachments.issueId, issues.id), eq(issues.companyId, issueAttachments.companyId)))
            .where(and(...attachmentConditions)),
        ]);
        return Number(documentRows[0]?.count ?? 0)
          + Number(workProductRows[0]?.count ?? 0)
          + Number(attachmentRows[0]?.count ?? 0);
      }

      async function countAgents(filters: CompanySearchQuery = query) {
        if (!hasSearchText || issueOnlyFiltersActive(filters)) return 0;
        const rows = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(agents)
          .where(and(eq(agents.companyId, companyId), simpleCondition));
        return Number(rows[0]?.count ?? 0);
      }

      async function countProjects(filters: CompanySearchQuery = query) {
        if (!hasSearchText || issueOnlyFiltersActive(filters)) return 0;
        const rows = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(projects)
          .where(and(eq(projects.companyId, companyId), isNull(projects.archivedAt), projectCondition, projectRowVisible));
        return Number(rows[0]?.count ?? 0);
      }

      async function fetchArtifactRows() {
        if (!hasSearchText || !scopeIncludesArtifacts(scope)) return [];
        const result = await companyArtifactsService(db).list(companyId, {
          q: normalizedQuery.slice(0, COMPANY_ARTIFACTS_MAX_QUERY_LENGTH),
          limit: Math.min(fetchLimit, COMPANY_ARTIFACTS_MAX_LIMIT),
        }, { issueConditions: issueFilters });
        return result.artifacts;
      }

      // --- files: words inside uploaded documents, and images by alt text ---
      const fileTextMatch = sql<boolean>`t.text ILIKE ALL(${tokenPatternArray})`;
      const fileFrom = sql`
        FROM asset_texts t
        JOIN assets a ON a.id = t.asset_id AND a.company_id = t.company_id
        LEFT JOIN issue_attachments ia ON ia.asset_id = a.id AND ia.company_id = a.company_id
        LEFT JOIN issues i ON i.id = ia.issue_id AND i.company_id = a.company_id AND ${sql.raw(visibleIssueSql("i"))}
        LEFT JOIN pipeline_case_evidence e ON e.company_id = a.company_id
          AND (e.asset_id = a.id OR (ia.id IS NOT NULL AND e.attachment_id = ia.id))
        LEFT JOIN crm_files cf ON cf.asset_id = a.id AND cf.company_id = a.company_id
        LEFT JOIN pipeline_cases pc ON pc.id = coalesce(e.case_id, cf.case_id) AND pc.retired_at IS NULL
        LEFT JOIN organisations org ON org.id = cf.organisation_id AND org.archived_at IS NULL
        WHERE t.company_id = ${companyId} AND t.status = 'indexed' AND ${fileTextMatch}
          AND (i.id IS NOT NULL OR pc.id IS NOT NULL OR org.id IS NOT NULL)`;

      async function fetchFileTextRows(): Promise<FileSearchRow[]> {
        const firstToken = (tokens[0] ?? normalizedQuery).toLowerCase();
        const result = await db.execute(sql`
          SELECT * FROM (
            SELECT DISTINCT ON (a.id)
              a.id AS "assetId", coalesce(a.original_filename, cf.name) AS "filename", a.content_type AS "contentType",
              a.created_at AS "createdAt",
              substring(t.text FROM greatest(1, strpos(lower(t.text), ${firstToken}) - 300) FOR 700) AS "excerpt",
              ia.id AS "attachmentId", i.id AS "issueId", i.identifier AS "issueIdentifier", i.title AS "issueTitle",
              pc.id AS "caseId", pc.pipeline_id AS "casePipelineId", pc.title AS "caseTitle",
              org.id AS "organisationId", org.name AS "organisationName"
            ${fileFrom}
            ORDER BY a.id, (pc.id IS NULL), (i.id IS NULL), (org.id IS NULL)
          ) files
          ORDER BY "createdAt" DESC
          LIMIT ${fetchLimit}`) as unknown as FileSearchRow[];
        return result;
      }

      async function fetchAltTextRows(): Promise<FileSearchRow[]> {
        const altCondition = (field: SQL) => sql<boolean>`${field} ILIKE ALL(${tokenPatternArray}) AND ${field} LIKE '%](/api/attachments/%'`;
        const [commentBodies, descriptionBodies] = await Promise.all([
          db
            .select({ body: issueComments.body })
            .from(issueComments)
            .innerJoin(issues, and(eq(issues.id, issueComments.issueId), eq(issues.companyId, issueComments.companyId)))
            .where(and(eq(issueComments.companyId, companyId), visibleIssueCondition(), chatVisible, altCondition(sql`${issueComments.body}`)))
            .orderBy(desc(issueComments.createdAt))
            .limit(50),
          db
            .select({ body: issues.description })
            .from(issues)
            .where(and(eq(issues.companyId, companyId), visibleIssueCondition(), chatVisible, altCondition(sql`coalesce(${issues.description}, '')`)))
            .orderBy(desc(issues.updatedAt))
            .limit(50),
        ]);
        const altById = new Map<string, string>();
        for (const row of [...commentBodies, ...descriptionBodies]) {
          for (const image of imagesMatchingAltText(row.body ?? "", tokens)) {
            if (!altById.has(image.attachmentId)) altById.set(image.attachmentId, image.altText);
          }
        }
        if (altById.size === 0) return [];
        const rows = await db
          .select({
            assetId: assets.id,
            filename: assets.originalFilename,
            contentType: assets.contentType,
            createdAt: assets.createdAt,
            attachmentId: issueAttachments.id,
            issueId: issues.id,
            issueIdentifier: issues.identifier,
            issueTitle: issues.title,
          })
          .from(issueAttachments)
          .innerJoin(assets, and(eq(assets.id, issueAttachments.assetId), eq(assets.companyId, issueAttachments.companyId)))
          .innerJoin(issues, and(eq(issues.id, issueAttachments.issueId), eq(issues.companyId, issueAttachments.companyId)))
          .where(and(eq(issueAttachments.companyId, companyId), inArray(issueAttachments.id, [...altById.keys()]), visibleIssueCondition()));
        return rows.map((row) => ({
          ...row,
          excerpt: null,
          caseId: null,
          casePipelineId: null,
          caseTitle: null,
          altText: altById.get(row.attachmentId) ?? null,
        }));
      }

      async function fetchFileRows(filters: CompanySearchQuery = query): Promise<FileSearchRow[]> {
        if (!hasSearchText || tokens.length === 0 || !scopeIncludesFiles(scope) || issueOnlyFiltersActive(filters)) return [];
        const [textRows, altRows] = await Promise.all([fetchFileTextRows(), fetchAltTextRows()]);
        const seen = new Set(textRows.map((row) => row.assetId));
        return [...textRows, ...altRows.filter((row) => !seen.has(row.assetId) && seen.add(row.assetId))];
      }

      async function countFiles(filters: CompanySearchQuery = query, fetched?: FileSearchRow[]) {
        if (!hasSearchText || tokens.length === 0 || !scopeIncludesFiles(scope) || issueOnlyFiltersActive(filters)) return 0;
        const rows = await db.execute(sql`SELECT count(DISTINCT a.id)::int AS count ${fileFrom}`) as unknown as Array<{ count: number }>;
        const textCount = Number(rows[0]?.count ?? 0);
        const altCount = fetched ? fetched.filter((row) => row.altText).length : 0;
        return textCount + altCount;
      }

      // --- records: organisations, people, clients (deals and leads), products, images,
      // and imported CRM notes, calls, meetings and emails ---
      // Imported CRM fields (Pipedrive custom fields such as sector or source) as plain text; numbers and yes/no values are left out.
      function crmFieldText(column: string) {
        return `(SELECT string_agg(f->>'value', ' ') FROM jsonb_array_elements(coalesce(${column}, '[]'::jsonb)) f WHERE jsonb_typeof(f->'value') IN ('string', 'array'))`;
      }
      function recordMatch(fields: string) {
        return sql`concat_ws(' ', ${sql.raw(fields)}) ILIKE ALL(${tokenPatternArray})`;
      }
      function recordBranches(perBranchLimit: number | null, kinds: readonly CompanySearchRecordKind[] = query.recordKind) {
        const cap = perBranchLimit === null ? sql`` : sql`LIMIT ${perBranchLimit}`;
        const branches: Array<[CompanySearchRecordKind, ReturnType<typeof sql>]> = [
          ["organisation", sql`(SELECT 'organisation' AS kind, o.id, o.name AS title,
              nullif(concat_ws(', ', o.industry, o.country), '') AS subtitle, o.notes AS body,
              'organisations/' || o.id AS path, NULL::text AS "previewImageUrl",
              o.created_at AS "createdAt", o.updated_at AS "updatedAt"
            FROM organisations o
            WHERE o.company_id = ${companyId} AND o.archived_at IS NULL
              AND ${recordMatch(`o.name, o.industry, o.country, o.website, o.notes, ${crmFieldText("o.crm_fields")}`)}
            ORDER BY o.updated_at DESC ${cap})`],
          ["person", sql`(SELECT 'person' AS kind, c.id, c.name AS title,
              nullif(concat_ws(' at ', c.role, org.name), '') AS subtitle,
              nullif(concat_ws(', ', c.email, c.phone), '') AS body,
              CASE WHEN org.id IS NULL THEN 'organisations' ELSE 'organisations/' || org.id END AS path,
              NULL::text AS "previewImageUrl", c.created_at AS "createdAt", c.updated_at AS "updatedAt"
            FROM organisation_contacts c
            LEFT JOIN organisations org ON org.id = c.organisation_id AND org.archived_at IS NULL
            WHERE c.company_id = ${companyId} AND c.archived_at IS NULL
              AND ${recordMatch(`c.name, c.email, c.role, c.phone, org.name, ${crmFieldText("c.crm_fields")}`)}
            ORDER BY c.updated_at DESC ${cap})`],
          ["client", sql`(SELECT 'client' AS kind, pc.id, pc.title,
              concat_ws(' in ', st.name, p.name) AS subtitle, pc.summary AS body,
              'pipelines/' || pc.pipeline_id || '/items/' || pc.id AS path,
              NULL::text AS "previewImageUrl", pc.created_at AS "createdAt", pc.updated_at AS "updatedAt"
            FROM pipeline_cases pc
            JOIN pipelines p ON p.id = pc.pipeline_id AND p.archived_at IS NULL
            LEFT JOIN pipeline_stages st ON st.id = pc.stage_id
            WHERE pc.company_id = ${companyId} AND pc.retired_at IS NULL AND pc.hidden_from_board_at IS NULL
              AND ${recordMatch("pc.title, pc.summary, pc.case_key")}
            ORDER BY pc.updated_at DESC ${cap})`],
          ["product", sql`(SELECT 'product' AS kind, pr.id, pr.name AS title,
              nullif(concat_ws(', ', pr.code, CASE WHEN deal.case_id IS NULL THEN NULL ELSE 'on ' || deal.title END), '') AS subtitle,
              pr.description AS body,
              CASE WHEN deal.case_id IS NULL THEN 'pipelines' ELSE 'pipelines/' || deal.pipeline_id || '/items/' || deal.case_id END AS path,
              NULL::text AS "previewImageUrl", pr.created_at AS "createdAt", pr.updated_at AS "updatedAt"
            FROM crm_products pr
            LEFT JOIN LATERAL (
              SELECT dp.case_id, dc.pipeline_id, dc.title
              FROM crm_deal_products dp
              JOIN pipeline_cases dc ON dc.id = dp.case_id AND dc.retired_at IS NULL
              WHERE dp.company_id = pr.company_id AND dp.product_id = pr.id
              ORDER BY dc.updated_at DESC
              LIMIT 1
            ) deal ON true
            WHERE pr.company_id = ${companyId} AND pr.active
              AND ${recordMatch("pr.name, pr.code, pr.description")}
            ORDER BY pr.updated_at DESC ${cap})`],
          ["image", sql`(SELECT 'image' AS kind, gi.id,
              CASE WHEN length(gi.prompt) > 80 THEN left(gi.prompt, 79) || '…' ELSE gi.prompt END AS title,
              gi.style AS subtitle, gi.prompt AS body, 'images' AS path,
              '/api/assets/' || gi.asset_id || '/content' AS "previewImageUrl",
              gi.created_at AS "createdAt", gi.updated_at AS "updatedAt"
            FROM generated_images gi
            WHERE gi.company_id = ${companyId} AND gi.status = 'completed' AND gi.asset_id IS NOT NULL
              AND ${recordMatch("gi.prompt, gi.style")}
            ORDER BY gi.created_at DESC ${cap})`],
          ["activity", sql`(SELECT 'activity' AS kind, te.id,
              coalesce(nullif(te.subject, ''), CASE WHEN length(te.body) > 80 THEN left(te.body, 79) || '…' ELSE te.body END, initcap(te.kind)) AS title,
              nullif(concat_ws(', ', initcap(replace(coalesce(te.activity_type, te.kind), '_', ' ')), coalesce(tc.title, torg.name), to_char(te.occurred_at, 'FMDD Mon YYYY')), '') AS subtitle,
              te.body AS body,
              CASE WHEN tc.id IS NOT NULL THEN 'pipelines/' || tc.pipeline_id || '/items/' || tc.id
                WHEN torg.id IS NOT NULL THEN 'organisations/' || torg.id
                ELSE 'organisations' END AS path,
              NULL::text AS "previewImageUrl", te.created_at AS "createdAt", coalesce(te.occurred_at, te.updated_at) AS "updatedAt"
            FROM crm_timeline_entries te
            LEFT JOIN pipeline_cases tc ON tc.id = te.case_id AND tc.retired_at IS NULL
            LEFT JOIN organisations torg ON torg.id = te.organisation_id AND torg.archived_at IS NULL
            WHERE te.company_id = ${companyId} AND te.kind <> 'stage_change'
              AND ${recordMatch("te.subject, te.body, te.activity_type, te.owner_name, tc.title, torg.name")}
            ORDER BY coalesce(te.occurred_at, te.updated_at) DESC ${cap})`],
        ];
        return branches.filter(([kind]) => kinds.length === 0 || kinds.includes(kind)).map(([, branch]) => branch);
      }

      async function fetchRecordRows(): Promise<RecordSearchRow[]> {
        if (!hasSearchText || tokens.length === 0 || !scopeIncludesRecords(scope) || issueOnlyFiltersActive(query)) return [];
        return await db.execute(sql.join(recordBranches(fetchLimit), sql` UNION ALL `)) as unknown as RecordSearchRow[];
      }

      async function countRecords(filters: CompanySearchQuery = query) {
        if (!hasSearchText || tokens.length === 0 || !scopeIncludesRecords(scope) || issueOnlyFiltersActive(filters)) return 0;
        const rows = await db.execute(sql`SELECT count(*)::int AS count FROM (${sql.join(recordBranches(null), sql` UNION ALL `)}) records`) as unknown as Array<{ count: number }>;
        return Number(rows[0]?.count ?? 0);
      }

      const [company, issueSearchData, artifactRows, agentRows, projectRows, artifactCount, agentCount, projectCount] = await Promise.all([
        db
          .select({ issuePrefix: companies.issuePrefix })
          .from(companies)
          .where(eq(companies.id, companyId))
          .then((rows) => rows[0] ?? null),
        fetchIssueSearchData(),
        fetchArtifactRows(),
        fetchAgentRows(),
        fetchProjectRows(),
        scopeIncludesArtifacts(scope) ? countArtifacts(query) : Promise.resolve(0),
        scopeIncludesAgents(scope) ? countAgents(query) : Promise.resolve(0),
        scopeIncludesProjects(scope) ? countProjects(query) : Promise.resolve(0),
      ]);
      const fileRows = await fetchFileRows();
      const fileCount = fileRows.length > 0 ? await countFiles(query, fileRows) : 0;
      const recordRows = await fetchRecordRows();
      const recordCount = recordRows.length > 0 ? await countRecords(query) : 0;
      const prefix = routePrefix(company?.issuePrefix);
      const { rows: issueRows, aggregates } = issueSearchData;

      const countsByType = emptySearchCounts();
      countsByType.issue = aggregates.typeCounts.issue;
      countsByType.comment = aggregates.typeCounts.comment;
      countsByType.document = aggregates.typeCounts.document;
      countsByType.artifact = artifactCount;
      countsByType.agent = agentCount;
      countsByType.project = projectCount;
      countsByType.file = fileCount;
      countsByType.record = recordCount;

      const currentTotalCount = (scopeIncludesIssues(scope) ? aggregates.totals.current : 0)
        + artifactCount
        + agentCount
        + projectCount
        + fileCount
        + recordCount;

      const results: SearchResultWithSort[] = [
        ...issueRows.map((row) => {
          const result = issueResult(row, prefix, normalizedQuery, tokens);
          return {
            ...result,
            sortCreatedAt: iso(row.createdAt),
            sortPriorityRank: priorityRank(row.priority),
          };
        }),
        ...artifactRows.map((artifact) => ({
          ...artifactResult(artifact, normalizedQuery, tokens),
          sortCreatedAt: artifact.updatedAt,
          sortPriorityRank: ISSUE_PRIORITIES.length,
        })),
        ...fileRows.flatMap((row) => {
          const result = fileResult(row, prefix, normalizedQuery, tokens);
          return result
            ? [{ ...result, sortCreatedAt: iso(row.createdAt), sortPriorityRank: ISSUE_PRIORITIES.length }]
            : [];
        }),
        ...recordRows.map((row) => ({
          ...recordResult(row, prefix, normalizedQuery, tokens),
          sortCreatedAt: iso(new Date(row.createdAt)),
          sortPriorityRank: ISSUE_PRIORITIES.length,
        })),
        ...(agentRows as SimpleSearchRow[]).map((row) => {
          const terms = matchTerms(normalizedQuery, tokens);
          const snippet = createSnippet("capabilities", "Agent", row.description ?? row.role ?? row.title, terms);
          return {
            id: row.id,
            type: "agent" as const,
            score: scoreSimpleRow(row, normalizedQuery, tokens),
            title: row.title,
            href: `/${prefix}/agents/${encodeURIComponent(row.id)}`,
            matchedFields: ["agent"],
            sourceLabel: snippet?.label ?? null,
            snippet: snippet?.text ?? null,
            snippets: snippet ? [snippet] : [],
            updatedAt: iso(row.updatedAt),
            previewImageUrl: null,
            sortCreatedAt: iso(row.createdAt),
            sortPriorityRank: ISSUE_PRIORITIES.length,
          };
        }),
        ...(projectRows as SimpleSearchRow[]).map((row) => {
          const terms = matchTerms(normalizedQuery, tokens);
          const snippet = createSnippet("description", "Project", row.description ?? row.title, terms);
          return {
            id: row.id,
            type: "project" as const,
            score: scoreSimpleRow(row, normalizedQuery, tokens),
            title: row.title,
            href: `/${prefix}/projects/${encodeURIComponent(row.id)}`,
            matchedFields: ["project"],
            sourceLabel: snippet?.label ?? null,
            snippet: snippet?.text ?? null,
            snippets: snippet ? [snippet] : [],
            updatedAt: iso(row.updatedAt),
            previewImageUrl: null,
            sortCreatedAt: iso(row.createdAt),
            sortPriorityRank: ISSUE_PRIORITIES.length,
          };
        }),
      ].sort(compareSearchResults(sort));

      async function countTotalNonIssue(filters: CompanySearchQuery) {
        const [artifactTotal, agentTotal, projectTotal, fileTotal, recordTotal] = await Promise.all([
          scopeIncludesArtifacts(scope) ? countArtifacts(filters) : Promise.resolve(0),
          scopeIncludesAgents(scope) ? countAgents(filters) : Promise.resolve(0),
          scopeIncludesProjects(scope) ? countProjects(filters) : Promise.resolve(0),
          countFiles(filters),
          countRecords(filters),
        ]);
        return artifactTotal + agentTotal + projectTotal + fileTotal + recordTotal;
      }

      const filtersActive = activeIssueFilters(query);
      const zeroResults = currentTotalCount === 0 && filtersActive.length > 0
        ? {
          unfilteredTotal: (scopeIncludesIssues(scope) ? aggregates.totals.unfiltered : 0)
            + await countTotalNonIssue(queryWithoutIssueFilters(query)),
          loosenSuggestions: (await Promise.all(filtersActive.map(async (filter) => {
            const resultCount = (scopeIncludesIssues(scope) ? aggregates.totals.omit[filter.key] ?? 0 : 0)
              + await countTotalNonIssue(queryWithoutFilter(query, filter.key));
            return {
              filter: filter.key,
              values: filter.values,
              resultCount,
              additionalCount: Math.max(0, resultCount - currentTotalCount),
            };
          }))).sort((left, right) => right.additionalCount - left.additionalCount),
        }
        : null;

      const paged = results.slice(offset, offset + limit).map(stripInternalSortFields);
      const issueIds = paged.flatMap((result) => result.issue ? [result.issue.id] : []);
      if (issueIds.length > 0) {
        const states = await db.select({ id: issues.id, state: externalConversationStateSql() }).from(issues)
          .where(and(eq(issues.companyId, companyId), inArray(issues.id, issueIds)));
        const byId = new Map(states.map((row) => [row.id, row.state]));
        for (const result of paged) {
          if (result.issue) result.issue.externalConversationState = byId.get(result.issue.id) ?? null;
        }
      }
      return {
        query: query.q,
        normalizedQuery,
        scope,
        sort,
        limit,
        offset,
        results: paged,
        countsByType,
        filterOptionCounts: aggregates.filterOptionCounts,
        zeroResults,
        hasMore: results.length > offset + limit,
      };
    },
  };
}
