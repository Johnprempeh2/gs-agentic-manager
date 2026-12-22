import {
  stageKindSchema,
  jsonObjectSchema,
  stageConfigSchema,
  casePatchSchema,
  ingestCaseSchema,
  createPipelineSchema,
  updatePipelineSchema,
  createStageSchema,
  updateStageSchema,
  updateStageAutomationEnvSchema,
  replaceTransitionsSchema,
  batchIngestSchema,
  breakdownCaseSchema,
  claimCaseSchema,
  releaseCaseSchema,
  transitionCaseSchema,
  suggestTransitionSchema,
  resolveSuggestionSchema,
  acknowledgeDriftSchema,
  retryAutomationQuerySchema,
  reviewEditsSchema,
  reviewCaseSchema,
  blockersSchema,
  issueLinkRoleSchema,
  createIssueLinkSchema,
  createProjectLinkSchema,
  createCaseContactSchema,
  updateCaseContactSchema,
  bulkReviewSchema,
  upsertPipelineDocumentSchema,
  upsertPipelineCaseDocumentSchema,
} from "./pipelines-schemas.js";
import { memoryCallerFromRequest } from "./memory.js";
import { memoryGatewayService } from "../services/memory-gateway/service.js";
import type { MemoryEngine } from "../services/memory-gateway/engine.js";
import { CASE_DOCUMENT_TEXT_LIMIT, isReadableText, rememberCaseDocument } from "../services/memory-gateway/case-documents.js";
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@greatstone/db";
import {
  agents,
  documents,
  documentRevisions,
  goals,
  heartbeatRuns,
  issueDocuments,
  issues as issueRows,
  issueRelations,
  pipelineAutomationExecutions,
  pipelineCaseBlockers,
  pipelineCaseDocuments,
  pipelineCaseEvents,
  pipelineCaseContacts,
  pipelineCaseIssueLinks,
  pipelineCaseProjectLinks,
  pipelineCases,
  pipelineDocuments,
  pipelineStages,
  pipelineTransitions,
  pipelines,
  projectGoals,
  projects,
  routines,
} from "@greatstone/db";
import { validate } from "../middleware/validate.js";
import type { StorageService } from "../storage/types.js";
import {
  contentDispositionHeader,
  formatAttachmentSize,
  isAllowedContentType,
  isInlineAttachmentContentType,
  MAX_ATTACHMENT_BYTES,
  normalizeUploadAttachmentContentType,
  SVG_CONTENT_TYPE,
} from "../attachment-types.js";
import { requireEntitlement } from "../services/entitlements.js";
import { badRequest, conflict, forbidden, HttpError, notFound, unauthorized, unprocessable } from "../errors.js";
import {
  PIPELINE_CASE_EVENTS_DEFAULT_LIMIT,
  PIPELINE_CASE_EVENTS_MAX_LIMIT,
  PIPELINE_CONTEXT_PACK_EVENT_LIMIT,
  ensurePipelineCaseBodyDocumentFromSummary,
  pipelineService,
  resolvePipelineCaseConversationSource,
  type PipelineActor,
  type PipelineStageConfig,
  type PipelineStageKind,
} from "../services/pipelines.js";
import {
  COMPANY_CASE_EVENTS_DEFAULT_LIMIT,
  COMPANY_CASE_EVENTS_MAX_LIMIT,
  COMPANY_CASE_EVENTS_MAX_TYPES,
  getCaseChildrenTree,
  getDirectChildrenSummary,
  loadDescendantActiveWorkCountsForCases,
  listCompanyCaseEvents,
  listPipelineAttention,
  loadActiveWorkForCases,
  loadPipelineDescendantActiveWorkCounts,
  loadPipelineConnections,
  PIPELINE_ATTENTION_DEFAULT_LIMIT,
  PIPELINE_ATTENTION_MAX_LIMIT,
  type AttentionCaller,
} from "../services/pipelines-aggregation.js";
import { accessService } from "../services/access.js";
import { authorizationService } from "../services/authorization.js";
import { issueService } from "../services/issues.js";
import { assertCompanyAccess } from "./authz.js";
import {
  clientFilesQuerySchema,
  clientFilesSearchSchema,
  uploadClientEvidenceFieldsSchema,
  createClientDocumentRequestsSchema,
  addStandardClientDocumentRequestsSchema,
  computePipelineHealth,
  createClientEvidenceSchema,
  createClientJourneyDeliverableSchema,
  resolveSetCaseNda,
  setCaseNdaSchema,
  setCaseEngagementSchema,
  type SetCaseEngagement,
  type CreateClientAcceptanceLinkResponse,
  type SetCaseNda,
  updateClientJourneyDeliverableSchema,
  type CreateClientEvidence,
  type CreateClientJourneyDeliverable,
  type UpdateClientJourneyDeliverable,
  createPipelineFieldSchema,
  deriveCaseType,
  envConfigSchema,
  issueDocumentKeySchema,
  PIPELINE_CASE_BODY_DOCUMENT_KEY,
  pipelineAutomationRetryRequestSchema,
  pipelineAutomationRetryScopeSchema,
  updatePipelineFieldSchema,
  listPipelineFieldsQuerySchema,
  type CreatePipelineField,
  type UpdatePipelineField,
  type PipelineStageAutomation,
  type PipelineCaseLiveness,
  type PipelineHealthFailedAutomationInput,
  type PipelineHealthStageInput,
} from "@greatstone/shared";
import { documentAnnotationService } from "../services/document-annotations.js";
import { logActivity } from "../services/activity-log.js";
import { clientAcceptanceService } from "../services/client-acceptance.js";
import { pipelineAccessRoutes } from "./pipeline-access.js";
import {
  createPipelineFieldDefinition,
  listPipelineFieldDefinitions,
  updatePipelineFieldDefinition,
} from "../services/pipeline-fields.js";
import {
  formatPipelineConversationBodyDocumentContextMarkdown,
  loadPipelineConversationBodyDocumentContext,
} from "../services/pipeline-conversation-context.js";
import { resolveActorSourceTrustForIssue } from "../services/source-trust.js";
import {
  formatPipelineCaseOutputContextMarkdown,
  pipelineCaseOutputsService,
  summarizePipelineCaseOutputsForContext,
} from "../services/pipeline-case-outputs.js";
import { pipelineCaseCrmHistoryService } from "../services/pipeline-case-crm-history.js";
import { pipelineCaseFilesService, type ClientEvidenceSourceIssue } from "../services/pipeline-case-files.js";
import { pipelineCaseJourneyService } from "../services/pipeline-case-journey.js";
import { pipelineCaseDocumentRequestsService } from "../services/pipeline-case-document-requests.js";
import { notTestClient } from "../services/test-client.js";

/** Per-stage instructions document keys look like `stage-instructions:{stageId}`. */
const STAGE_INSTRUCTIONS_PREFIX = "stage-instructions:";
type PipelineRouteDb = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

const intakeFieldTypes = new Set(["select", "text", "multiline"]);

function stageAutomationRoutineId(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  const onEnter = (config as { onEnter?: unknown }).onEnter;
  if (!onEnter || typeof onEnter !== "object" || Array.isArray(onEnter)) return null;
  const record = onEnter as Record<string, unknown>;
  return record.type === "run_routine" && typeof record.routineId === "string" ? record.routineId : null;
}

function readAutomationContextValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stageAutomationContext(config: Record<string, unknown>) {
  const onEnter = config.onEnter;
  const record = onEnter && typeof onEnter === "object" && !Array.isArray(onEnter)
    ? onEnter as Record<string, unknown>
    : {};
  return {
    projectId: readAutomationContextValue(record.projectId),
    projectWorkspaceId: readAutomationContextValue(record.projectWorkspaceId),
    executionWorkspaceId: readAutomationContextValue(record.executionWorkspaceId),
    executionWorkspacePreference: readAutomationContextValue(record.executionWorkspacePreference),
    executionWorkspaceSettings:
      record.executionWorkspaceSettings && typeof record.executionWorkspaceSettings === "object" && !Array.isArray(record.executionWorkspaceSettings)
        ? record.executionWorkspaceSettings
        : null,
  };
}

function withDerivedStageAutomation(
  stage: typeof pipelineStages.$inferSelect,
  routineById: Map<string, {
    assigneeAgentId: string | null;
    title: string;
    description: string | null;
    env: PipelineStageAutomation["env"];
    latestRevisionId: string | null;
    latestRevisionNumber: number;
  }>,
) {
  const config = stage.config && typeof stage.config === "object" && !Array.isArray(stage.config)
    ? { ...(stage.config as Record<string, unknown>) }
    : {};
  const routineId = stageAutomationRoutineId(config);
  const routine = routineId ? routineById.get(routineId) : null;
  if (!routine) return { ...stage, config };
  return {
    ...stage,
    config: {
      ...config,
      automation: {
        routineId,
        assigneeAgentId: routine.assigneeAgentId,
        titleTemplate: routine.title,
        instructionsBody: routine.description ?? "",
        ...stageAutomationContext(config),
        env: routine.env ?? null,
        latestRoutineRevisionId: routine.latestRevisionId,
        latestRoutineRevisionNumber: routine.latestRevisionNumber,
      },
    },
  };
}

function extractIntakeFormFields(stage: typeof pipelineStages.$inferSelect | null) {
  const baseFields = [{ key: "title", label: "Name", type: "text", required: true, options: [] as string[] }];
  const variables = stage?.config && typeof stage.config === "object" && !Array.isArray(stage.config)
    ? (stage.config as { variables?: unknown }).variables
    : null;
  if (!Array.isArray(variables)) return baseFields;

  return [
    ...baseFields,
    ...variables.flatMap((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
      const variable = raw as Record<string, unknown>;
      const routineName = typeof variable.name === "string" && variable.name.trim().length > 0
        ? variable.name.trim()
        : null;
      const legacyKey = typeof variable.key === "string" && variable.key.trim().length > 0
        ? variable.key.trim()
        : null;

      const options = Array.isArray(variable.options)
        ? variable.options.filter((option): option is string => typeof option === "string" && option.trim().length > 0)
        : [];

      // Routine variable shape (body-driven `{{name}}`): every variable on the
      // stage becomes an Add-item field; routine types map onto intake types.
      if (routineName) {
        const rawType = typeof variable.type === "string" ? variable.type : "text";
        const type = rawType === "select"
          ? "select"
          : rawType === "textarea" || rawType === "multiline"
            ? "multiline"
            : "text";
        const label = typeof variable.label === "string" && variable.label.trim().length > 0
          ? variable.label.trim()
          : routineName;
        return [{ key: routineName, label, type, required: variable.required === true, options }];
      }

      // Legacy pipeline variable shape: opt-in via `showInAddForm`, keyed by `key`.
      if (!legacyKey) return [];
      if (variable.showInAddForm !== true) return [];
      if (typeof variable.label !== "string" || variable.label.trim().length === 0) return [];
      const type = typeof variable.type === "string" && intakeFieldTypes.has(variable.type) ? variable.type : "text";
      return [{
        key: legacyKey,
        label: variable.label,
        type,
        required: variable.required === true,
        options,
      }];
    }),
  ];
}

function isPgUniqueViolation(error: unknown) {
  return (error as { code?: unknown })?.code === "23505";
}

function codedConflictForUnique(error: unknown): never {
  if (isPgUniqueViolation(error)) {
    throw conflict("Duplicate pipeline resource key", { code: "duplicate_key" });
  }
  throw error;
}

function assertPipelineCompanyAccess(req: Request, companyId: string) {
  try {
    assertCompanyAccess(req, companyId);
  } catch (error) {
    if (
      error instanceof HttpError &&
      error.status === 403 &&
      (error.message.includes("another company") || error.message.includes("does not have access"))
    ) {
      throw notFound("Pipeline resource not found");
    }
    throw error;
  }
}

function actorForMutation(req: Request): PipelineActor {
  if (req.actor.type === "agent") {
    if (!req.actor.agentId) throw unauthorized();
    if (!req.actor.runId) throw unprocessable("Agent pipeline mutations require a run id", { code: "run_id_required" });
    return { type: "agent", agentId: req.actor.agentId, runId: req.actor.runId };
  }
  if (req.actor.type === "board") {
    return { type: "user", userId: req.actor.userId ?? "board" };
  }
  throw unauthorized();
}

function attentionCallerFor(req: Request): AttentionCaller {
  if (req.actor.type === "agent") {
    if (!req.actor.agentId) throw unauthorized();
    return { type: "agent", agentId: req.actor.agentId };
  }
  if (req.actor.type === "board") {
    return { type: "user", userId: req.actor.userId ?? "board" };
  }
  throw unauthorized();
}

function parseEventTypesQuery(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const raw = Array.isArray(value) ? value : [value];
  const types = raw
    .flatMap((item) => String(item).split(","))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (types.length === 0) return undefined;
  if (types.length > COMPANY_CASE_EVENTS_MAX_TYPES) {
    throw badRequest(`types accepts at most ${COMPANY_CASE_EVENTS_MAX_TYPES} values`);
  }
  for (const type of types) {
    if (!/^[a-z_]{1,64}$/.test(type)) throw badRequest(`Invalid event type: ${type}`);
  }
  return [...new Set(types)];
}

function parseOptionalNonNegativeInteger(value: unknown, name: string) {
  if (value === undefined) return null;
  if (Array.isArray(value)) throw badRequest(`${name} must be a single integer`);
  const raw = typeof value === "string" ? value.trim() : String(value);
  if (!/^\d+$/.test(raw)) throw badRequest(`${name} must be a non-negative integer`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) throw badRequest(`${name} is too large`);
  return parsed;
}

function parseCaseEventsQuery(query: Request["query"]) {
  const requestedLimit = parseOptionalNonNegativeInteger(query.limit, "limit");
  const offset = parseOptionalNonNegativeInteger(query.offset, "offset") ?? 0;
  if (requestedLimit === 0) throw badRequest("limit must be a positive integer");
  return {
    limit: Math.min(requestedLimit ?? PIPELINE_CASE_EVENTS_DEFAULT_LIMIT, PIPELINE_CASE_EVENTS_MAX_LIMIT),
    offset,
  };
}

async function resolvePipelineCompanyId(db: Db, pipelineId: string) {
  const row = await db
    .select({ companyId: pipelines.companyId })
    .from(pipelines)
    .where(eq(pipelines.id, pipelineId))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!row) throw notFound("Pipeline not found");
  return row.companyId;
}

async function resolveCaseCompanyId(db: Db, caseId: string) {
  const row = await db
    .select({ companyId: pipelineCases.companyId })
    .from(pipelineCases)
    .where(eq(pipelineCases.id, caseId))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!row) throw notFound("Pipeline case not found");
  return row.companyId;
}

async function assertPipelineAccess(db: Db, req: Request, pipelineId: string) {
  const companyId = await resolvePipelineCompanyId(db, pipelineId);
  assertPipelineCompanyAccess(req, companyId);
  return companyId;
}

async function assertPipelineWriteAccess(
  req: Request,
  input: {
    access: ReturnType<typeof accessService>;
    companyId: string;
    pipelineId: string;
  },
) {
  assertPipelineCompanyAccess(req, input.companyId);
  const decision = await input.access.decide({
    actor: req.actor,
    action: "pipelines:write",
    resource: { type: "company", companyId: input.companyId },
    scope: { pipelineId: input.pipelineId },
  });
  if (!decision.allowed) {
    throw new HttpError(403, decision.explanation, {
      code: decision.code ?? "pipeline_write_forbidden",
      reason: decision.reason,
      pipelineId: input.pipelineId,
    });
  }
}

// Work cases level (GRE-1072): pipelines:cases, or pipelines:write which
// covers it, scoped to the case's pipeline.
async function assertPipelineCaseWorkAccess(
  req: Request,
  input: {
    access: ReturnType<typeof accessService>;
    companyId: string;
    pipelineId: string;
  },
) {
  assertPipelineCompanyAccess(req, input.companyId);
  const decision = await input.access.decide({
    actor: req.actor,
    action: "pipelines:cases",
    resource: { type: "company", companyId: input.companyId },
    scope: { pipelineId: input.pipelineId },
  });
  if (!decision.allowed) {
    throw new HttpError(403, decision.explanation, {
      code: decision.code ?? "pipeline_cases_forbidden",
      reason: decision.reason,
      pipelineId: input.pipelineId,
    });
  }
}

function mapPipelineDocumentRevision(row: {
  id: string;
  companyId: string;
  documentId: string;
  pipelineId: string;
  key: string;
  revisionNumber: number;
  title: string | null;
  format: string;
  body: string;
  changeSummary: string | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
}) {
  return row;
}

async function getPipelineDocumentRow(db: Db, input: { companyId: string; pipelineId: string; key: string }) {
  return db
    .select({ link: pipelineDocuments, document: documents, revision: documentRevisions })
    .from(pipelineDocuments)
    .innerJoin(documents, eq(pipelineDocuments.documentId, documents.id))
    .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
    .where(and(
      eq(pipelineDocuments.companyId, input.companyId),
      eq(pipelineDocuments.pipelineId, input.pipelineId),
      eq(pipelineDocuments.key, input.key),
    ))
    .limit(1)
    .then((rows) => rows[0] ?? null);
}

async function listPipelineDocumentRevisions(db: Db, input: { companyId: string; pipelineId: string; key: string }) {
  return db
    .select({
      id: documentRevisions.id,
      companyId: documentRevisions.companyId,
      documentId: documentRevisions.documentId,
      pipelineId: pipelineDocuments.pipelineId,
      key: pipelineDocuments.key,
      revisionNumber: documentRevisions.revisionNumber,
      title: documentRevisions.title,
      format: documentRevisions.format,
      body: documentRevisions.body,
      changeSummary: documentRevisions.changeSummary,
      createdByAgentId: documentRevisions.createdByAgentId,
      createdByUserId: documentRevisions.createdByUserId,
      createdAt: documentRevisions.createdAt,
    })
    .from(pipelineDocuments)
    .innerJoin(documents, eq(pipelineDocuments.documentId, documents.id))
    .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
    .where(and(
      eq(pipelineDocuments.companyId, input.companyId),
      eq(pipelineDocuments.pipelineId, input.pipelineId),
      eq(pipelineDocuments.key, input.key),
    ))
    .orderBy(desc(documentRevisions.revisionNumber))
    .then((rows) => rows.map(mapPipelineDocumentRevision));
}

function parseDocumentKey(rawKey: unknown) {
  const parsed = issueDocumentKeySchema.safeParse(String(rawKey ?? "").trim().toLowerCase());
  if (!parsed.success) {
    throw badRequest("Invalid document key", parsed.error.issues);
  }
  return parsed.data;
}

function mapPipelineCaseDocumentRevision(row: {
  id: string;
  companyId: string;
  documentId: string;
  caseId: string;
  key: string;
  revisionNumber: number;
  title: string | null;
  format: string;
  body: string;
  changeSummary: string | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
}) {
  return row;
}

async function getPipelineCaseDocumentRow(db: PipelineRouteDb, input: { companyId: string; caseId: string; key: string }) {
  return db
    .select({ link: pipelineCaseDocuments, document: documents, revision: documentRevisions })
    .from(pipelineCaseDocuments)
    .innerJoin(documents, eq(pipelineCaseDocuments.documentId, documents.id))
    .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
    .where(and(
      eq(pipelineCaseDocuments.companyId, input.companyId),
      eq(pipelineCaseDocuments.caseId, input.caseId),
      eq(pipelineCaseDocuments.key, input.key),
    ))
    .limit(1)
    .then((rows: Array<{ link: typeof pipelineCaseDocuments.$inferSelect; document: typeof documents.$inferSelect; revision: typeof documentRevisions.$inferSelect | null }>) => rows[0] ?? null);
}

async function listPipelineCaseDocumentRevisions(db: Db, input: { companyId: string; caseId: string; key: string }) {
  return db
    .select({
      id: documentRevisions.id,
      companyId: documentRevisions.companyId,
      documentId: documentRevisions.documentId,
      caseId: pipelineCaseDocuments.caseId,
      key: pipelineCaseDocuments.key,
      revisionNumber: documentRevisions.revisionNumber,
      title: documentRevisions.title,
      format: documentRevisions.format,
      body: documentRevisions.body,
      changeSummary: documentRevisions.changeSummary,
      createdByAgentId: documentRevisions.createdByAgentId,
      createdByUserId: documentRevisions.createdByUserId,
      createdAt: documentRevisions.createdAt,
    })
    .from(pipelineCaseDocuments)
    .innerJoin(documents, eq(pipelineCaseDocuments.documentId, documents.id))
    .innerJoin(documentRevisions, eq(documentRevisions.documentId, documents.id))
    .where(and(
      eq(pipelineCaseDocuments.companyId, input.companyId),
      eq(pipelineCaseDocuments.caseId, input.caseId),
      eq(pipelineCaseDocuments.key, input.key),
    ))
    .orderBy(desc(documentRevisions.revisionNumber))
    .then((rows) => rows.map(mapPipelineCaseDocumentRevision));
}

async function resolveCasePipelineId(db: Db, input: { companyId: string; caseId: string }) {
  const row = await db
    .select({ pipelineId: pipelineCases.pipelineId })
    .from(pipelineCases)
    .where(and(eq(pipelineCases.companyId, input.companyId), eq(pipelineCases.id, input.caseId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!row) throw notFound("Pipeline case not found");
  return row.pipelineId;
}

function activityActorForPipelineRoute(actor: PipelineActor) {
  if (actor.type === "agent") {
    return { actorType: "agent" as const, actorId: actor.agentId, agentId: actor.agentId, runId: actor.runId };
  }
  if (actor.type === "user") {
    return { actorType: "user" as const, actorId: actor.userId, agentId: null, runId: null };
  }
  return { actorType: "system" as const, actorId: "pipeline", agentId: null, runId: null };
}

// Audit for pipeline structure changes (GRE-1072): who, run, before, after.
type PipelineAuditRow = {
  key: string;
  name: string;
  description?: string | null;
  projectId?: string | null;
  enforceTransitions?: boolean;
  requiresOrganisation?: boolean;
  archivedAt?: Date | null;
};
type StageAuditRow = { id: string; key: string; name: string; kind: string; position: number; config?: unknown };

function pipelineAuditSnapshot(row: PipelineAuditRow | null | undefined) {
  if (!row) return null;
  return {
    key: row.key,
    name: row.name,
    description: row.description ?? null,
    projectId: row.projectId ?? null,
    enforceTransitions: row.enforceTransitions ?? null,
    requiresOrganisation: row.requiresOrganisation ?? null,
    archived: Boolean(row.archivedAt),
  };
}

function stageAuditSnapshot(row: StageAuditRow | null | undefined) {
  if (!row) return null;
  return { id: row.id, key: row.key, name: row.name, kind: row.kind, position: row.position, config: row.config ?? null };
}

async function logPipelineStructureChange(
  db: Db,
  input: {
    companyId: string;
    pipelineId: string;
    actor: PipelineActor;
    action: string;
    before: unknown;
    after: unknown;
    details?: Record<string, unknown>;
  },
) {
  await logActivity(db, {
    companyId: input.companyId,
    ...activityActorForPipelineRoute(input.actor),
    action: input.action,
    entityType: "pipeline",
    entityId: input.pipelineId,
    details: { ...input.details, before: input.before, after: input.after },
  });
}

async function loadStageForAudit(db: Db, pipelineId: string, stageId: string) {
  return db
    .select()
    .from(pipelineStages)
    .where(and(eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.id, stageId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
}

async function loadTransitionsForAudit(db: Db, pipelineId: string) {
  const [stageRows, edgeRows, pipelineRow] = await Promise.all([
    db.select({ id: pipelineStages.id, key: pipelineStages.key }).from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)),
    db.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId)),
    db.select({ enforceTransitions: pipelines.enforceTransitions }).from(pipelines).where(eq(pipelines.id, pipelineId)).limit(1),
  ]);
  const keyById = new Map(stageRows.map((stage) => [stage.id, stage.key]));
  return {
    enforceTransitions: pipelineRow[0]?.enforceTransitions ?? null,
    transitions: edgeRows
      .map((edge) => ({
        fromStageKey: keyById.get(edge.fromStageId) ?? edge.fromStageId,
        toStageKey: keyById.get(edge.toStageId) ?? edge.toStageId,
        label: edge.label ?? null,
      }))
      .sort((a, b) => `${a.fromStageKey}>${a.toStageKey}`.localeCompare(`${b.fromStageKey}>${b.toStageKey}`)),
  };
}

function issueIdFromPipelineRouteRunContext(contextSnapshot: unknown) {
  if (!contextSnapshot || typeof contextSnapshot !== "object" || Array.isArray(contextSnapshot)) return null;
  const context = contextSnapshot as Record<string, unknown>;
  const issueId = context.issueId ?? context.taskId;
  return typeof issueId === "string" && issueId.trim().length > 0 ? issueId.trim() : null;
}

async function sourceTrustForPipelineCaseDocumentWrite(
  dbOrTx: Db | any,
  input: {
    companyId: string;
    caseId: string;
    actor: PipelineActor;
  },
) {
  if (input.actor.type !== "agent") return null;

  const conversationSource = await resolvePipelineCaseConversationSource(dbOrTx, input.companyId, input.caseId);
  let issue = conversationSource?.isActive ? conversationSource.issue : null;

  if (!issue) {
    const runIssueId = await dbOrTx
      .select({ contextSnapshot: heartbeatRuns.contextSnapshot })
      .from(heartbeatRuns)
      .where(and(
        eq(heartbeatRuns.companyId, input.companyId),
        eq(heartbeatRuns.id, input.actor.runId),
        eq(heartbeatRuns.agentId, input.actor.agentId),
      ))
      .limit(1)
      .then((rows: Array<{ contextSnapshot: unknown }>) =>
        issueIdFromPipelineRouteRunContext(rows[0]?.contextSnapshot),
      );

    issue = runIssueId
      ? await dbOrTx
          .select()
          .from(issueRows)
          .where(and(eq(issueRows.companyId, input.companyId), eq(issueRows.id, runIssueId)))
          .limit(1)
          .then((rows: Array<typeof issueRows.$inferSelect>) => rows[0] ?? null)
      : null;
  }

  if (!issue) return null;

  return resolveActorSourceTrustForIssue({
    db: dbOrTx as Db,
    issue: {
      id: issue.id,
      companyId: issue.companyId,
      projectId: issue.projectId,
      executionPolicy: issue.executionPolicy,
    },
    actor: {
      actorType: "agent",
      actorId: input.actor.agentId,
      agentId: input.actor.agentId,
      runId: input.actor.runId,
    },
  });
}

async function assertCaseAccess(db: Db, req: Request, caseId: string) {
  const companyId = await resolveCaseCompanyId(db, caseId);
  assertPipelineCompanyAccess(req, companyId);
  return companyId;
}

async function assertCaseWorkAccess(
  db: Db,
  req: Request,
  access: ReturnType<typeof accessService>,
  caseId: string,
) {
  const companyId = await assertCaseAccess(db, req, caseId);
  const pipelineId = await resolveCasePipelineId(db, { companyId, caseId });
  await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId });
  return companyId;
}

async function getStagesByKey(db: Db, pipelineId: string) {
  const rows = await db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId));
  return new Map(rows.map((stage) => [stage.key, stage]));
}

function requestActorOf(actor: PipelineActor) {
  return actor.type === "agent"
    ? { type: "agent" as const, agentId: actor.agentId }
    : { type: "user" as const, userId: actor.type === "user" ? actor.userId : "board" };
}

async function writeRouteEvent(
  db: Pick<Db, "insert">,
  input: {
    companyId: string;
    caseId: string;
    type: string;
    actor: PipelineActor;
    payload?: Record<string, unknown>;
  },
) {
  const actorPatch = input.actor.type === "agent"
    ? { actorType: "agent", actorAgentId: input.actor.agentId, runId: input.actor.runId }
    : input.actor.type === "user"
      ? { actorType: "user", actorUserId: input.actor.userId }
      : { actorType: "system" };
  const [event] = await db.insert(pipelineCaseEvents).values({
    companyId: input.companyId,
    caseId: input.caseId,
    type: input.type,
    ...actorPatch,
    payload: input.payload ?? {},
  }).returning();
  return event!;
}

async function getIssueMutationTarget(db: Db, input: { companyId: string; issueId: string }) {
  return db
    .select({
      id: issueRows.id,
      companyId: issueRows.companyId,
      projectId: issueRows.projectId,
      parentId: issueRows.parentId,
      assigneeAgentId: issueRows.assigneeAgentId,
      assigneeUserId: issueRows.assigneeUserId,
      status: issueRows.status,
    })
    .from(issueRows)
    .where(and(eq(issueRows.id, input.issueId), eq(issueRows.companyId, input.companyId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
}

async function assertIssueLinkMutationAllowed(
  req: Request,
  input: {
    access: ReturnType<typeof accessService>;
    issuesSvc: ReturnType<typeof issueService>;
    issue: NonNullable<Awaited<ReturnType<typeof getIssueMutationTarget>>>;
  },
) {
  const decision = await input.access.decide({
    actor: req.actor,
    action: "issue:mutate",
    resource: {
      type: "issue",
      companyId: input.issue.companyId,
      issueId: input.issue.id,
      projectId: input.issue.projectId,
      parentIssueId: input.issue.parentId,
      assigneeAgentId: input.issue.assigneeAgentId,
      assigneeUserId: input.issue.assigneeUserId,
      status: input.issue.status,
    },
    scope: {
      issueId: input.issue.id,
      projectId: input.issue.projectId,
      parentIssueId: input.issue.parentId,
      assigneeAgentId: input.issue.assigneeAgentId,
      assigneeUserId: input.issue.assigneeUserId,
    },
  });
  if (!decision.allowed) {
    throw forbidden("Issue is outside this actor's authorization boundary");
  }
  if (req.actor.type !== "agent") return;
  const actorAgentId = req.actor.agentId;
  if (!actorAgentId) throw forbidden("Agent authentication required");
  if (input.issue.assigneeAgentId === null) return;
  if (input.issue.assigneeAgentId !== actorAgentId) {
    if (input.issue.status === "in_progress") {
      throw conflict("Issue is checked out by another agent", {
        issueId: input.issue.id,
        assigneeAgentId: input.issue.assigneeAgentId,
        actorAgentId,
      });
    }
    throw forbidden("Agent cannot mutate another agent's issue");
  }
  if (input.issue.status !== "in_progress") return;
  const runId = req.actor.runId?.trim();
  if (!runId) throw unauthorized("Agent run id required");
  await input.issuesSvc.assertCheckoutOwner(input.issue.id, actorAgentId, runId);
}

async function assertIssueReadable(
  req: Request,
  access: ReturnType<typeof accessService>,
  issue: ClientEvidenceSourceIssue,
) {
  const decision = await access.decide({
    actor: req.actor,
    action: "issue:read",
    resource: {
      type: "issue",
      companyId: issue.companyId,
      issueId: issue.id,
      projectId: issue.projectId,
      parentIssueId: issue.parentId,
      assigneeAgentId: issue.assigneeAgentId,
      assigneeUserId: issue.assigneeUserId,
      status: issue.status,
    },
    scope: {
      issueId: issue.id,
      projectId: issue.projectId,
      parentIssueId: issue.parentId,
      assigneeAgentId: issue.assigneeAgentId,
      assigneeUserId: issue.assigneeUserId,
    },
  });
  if (!decision.allowed) throw forbidden("Issue is outside this actor's authorization boundary");
}

async function assertProjectReadable(
  req: Request,
  access: ReturnType<typeof accessService>,
  project: { id: string; companyId: string },
) {
  const decision = await access.decide({
    actor: req.actor,
    action: "project:read",
    resource: { type: "project", companyId: project.companyId, projectId: project.id },
  });
  if (!decision.allowed) throw forbidden("Project is outside this actor's authorization boundary");
}

// When each case entered its current stage: the latest event that moved it
// there, or the case's creation time when no move is recorded (GRE-1048).
async function loadStageEnteredAtForCases(
  db: Db,
  companyId: string,
  cases: Array<{ id: string; stageId: string; createdAt: Date }>,
) {
  const result = new Map<string, Date>();
  if (cases.length === 0) return result;
  const rows = await db
    .select({
      caseId: pipelineCaseEvents.caseId,
      toStageId: pipelineCaseEvents.toStageId,
      enteredAt: sql<Date>`max(${pipelineCaseEvents.createdAt})`.mapWith((value) => new Date(value)),
    })
    .from(pipelineCaseEvents)
    .where(and(
      eq(pipelineCaseEvents.companyId, companyId),
      inArray(pipelineCaseEvents.caseId, cases.map((row) => row.id)),
      isNotNull(pipelineCaseEvents.toStageId),
    ))
    .groupBy(pipelineCaseEvents.caseId, pipelineCaseEvents.toStageId);
  for (const row of cases) {
    const entered = rows.find((event) => event.caseId === row.id && event.toStageId === row.stageId);
    result.set(row.id, entered?.enteredAt ?? row.createdAt);
  }
  return result;
}

/** Path prefixes owned by the pipelines router; all gated by enablePipelines. */
export const PIPELINE_ROUTE_PREFIXES = [
  "/companies/:companyId/pipelines",
  "/companies/:companyId/pipelines-attention",
  "/companies/:companyId/case-events",
  "/companies/:companyId/review-cases",
  "/pipelines",
  "/cases",
  "/projects/:id/pipeline-cases",
  "/companies/:companyId/client-files",
];

function singleEvidenceUpload(req: Request, res: Response) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 },
  }).single("file");
  return new Promise<void>((resolve, reject) => {
    upload(req, res, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export function pipelineRoutes(
  db: Db,
  options: Parameters<typeof pipelineService>[1] & {
    storage?: StorageService;
    memoryEngine?: MemoryEngine;
    /** The server's public address, for the client acceptance link. */
    publicBaseUrl?: string;
  } = {},
) {
  const router = Router();
  const { storage, memoryEngine, publicBaseUrl, ...serviceOptions } = options;
  const svc = pipelineService(db, serviceOptions);
  const memorySvc = memoryGatewayService(db, { engine: memoryEngine });
  const outputsSvc = pipelineCaseOutputsService(db);
  const crmHistorySvc = pipelineCaseCrmHistoryService(db);
  const filesSvc = pipelineCaseFilesService(db);
  const journeySvc = pipelineCaseJourneyService(db);
  const acceptanceSvc = clientAcceptanceService(db);
  const requestsSvc = pipelineCaseDocumentRequestsService(db);
  const access = accessService(db);
  const issuesSvc = issueService(db);
  const documentAnnotationsSvc = documentAnnotationService(db);

  // GRE-1077: every pipeline path is refused while enablePipelines is off. The
  // Cases router runs first and falls through on /cases/* only for ids that
  // are not new-Cases rows, so this gate never blocks the Cases feature.
  router.use(PIPELINE_ROUTE_PREFIXES, requireEntitlement(db, "enablePipelines"));
  router.use(pipelineAccessRoutes(db));

  router.get("/companies/:companyId/pipelines", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const rows = await db
      .select({
        pipeline: pipelines,
        stageCount: sql<number>`count(distinct ${pipelineStages.id})::int`,
        openCaseCount: sql<number>`count(distinct ${pipelineCases.id}) filter (where ${pipelineCases.terminalKind} is null)::int`,
        attentionCount: sql<number>`count(distinct ${pipelineCases.id}) filter (where ${pipelineCases.terminalKind} is null and (${pipelineCases.pendingSuggestion} is not null or (${pipelineCases.stageId} = ${pipelineStages.id} and ${pipelineStages.kind} = 'review')))::int`,
        inMotionCount: sql<number>`count(distinct ${pipelineCases.id}) filter (where ${pipelineCases.terminalKind} is null and ${pipelineCases.stageId} = ${pipelineStages.id} and ${pipelineStages.kind} = 'working')::int`,
        // A raw aggregate skips Drizzle's timestamp mapping; without mapWith the
        // driver's Postgres text ("2026-12-15 14:29:47.19+00") reaches the
        // client, which the iPhone app cannot decode (GRE-9585).
        lastActivityAt: sql<Date | null>`max(${pipelineCases.updatedAt})`.mapWith(pipelineCases.updatedAt),
      })
      .from(pipelines)
      .leftJoin(pipelineStages, eq(pipelineStages.pipelineId, pipelines.id))
      // Totals leave out the Greatstone Test Client (GRE-2646); its cards still show on the board.
      .leftJoin(pipelineCases, and(eq(pipelineCases.pipelineId, pipelines.id), notTestClient(pipelineCases.organisationId)))
      .where(eq(pipelines.companyId, companyId))
      .groupBy(pipelines.id)
      .orderBy(asc(pipelines.createdAt));
    const pipelineIds = rows.map((row) => row.pipeline.id);
    const [connections, descendantActiveWorkCounts, stageRows, stageCountRows] = await Promise.all([
      loadPipelineConnections(db, companyId),
      loadPipelineDescendantActiveWorkCounts(db, companyId, pipelineIds),
      pipelineIds.length > 0
        ? db
        .select()
        .from(pipelineStages)
        .where(inArray(pipelineStages.pipelineId, pipelineIds))
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.createdAt))
        : Promise.resolve([]),
      // Open items per stage, so the list can show where work sits without one request per pipeline.
      pipelineIds.length > 0
        ? db
        .select({ stageId: pipelineCases.stageId, count: sql<number>`count(*)::int` })
        .from(pipelineCases)
        .where(and(
          inArray(pipelineCases.pipelineId, pipelineIds),
          isNull(pipelineCases.terminalKind),
          notTestClient(pipelineCases.organisationId),
        ))
        .groupBy(pipelineCases.stageId)
        : Promise.resolve([]),
    ]);
    const openCountByStageId = new Map(stageCountRows.map((row) => [row.stageId, row.count]));
    const stagesByPipelineId = new Map<string, Array<(typeof stageRows)[number] & { openCaseCount: number }>>();
    for (const stage of stageRows) {
      const stages = stagesByPipelineId.get(stage.pipelineId) ?? [];
      stages.push({ ...stage, openCaseCount: openCountByStageId.get(stage.id) ?? 0 });
      stagesByPipelineId.set(stage.pipelineId, stages);
    }
    res.json(rows.map((row) => ({
      ...row.pipeline,
      stageCount: row.stageCount,
      stages: stagesByPipelineId.get(row.pipeline.id) ?? [],
      openCaseCount: row.openCaseCount,
      attentionCount: row.attentionCount,
      inMotionCount: row.inMotionCount,
      descendantActiveWorkCount: descendantActiveWorkCounts.get(row.pipeline.id) ?? 0,
      lastActivityAt: row.lastActivityAt,
      connections: connections.get(row.pipeline.id) ?? { upstreamPipelineIds: [], downstreamPipelineIds: [] },
    })));
  });

  router.get("/companies/:companyId/pipelines-attention", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const caller = attentionCallerFor(req);
    const requestedLimit = parseOptionalNonNegativeInteger(req.query.limit, "limit");
    if (requestedLimit === 0) throw badRequest("limit must be a positive integer");
    const limit = Math.min(requestedLimit ?? PIPELINE_ATTENTION_DEFAULT_LIMIT, PIPELINE_ATTENTION_MAX_LIMIT);
    res.json(await listPipelineAttention(db, { companyId, caller, limit }));
  });

  router.get("/companies/:companyId/case-events", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const types = parseEventTypesQuery(req.query.types);
    const requestedLimit = parseOptionalNonNegativeInteger(req.query.limit, "limit");
    if (requestedLimit === 0) throw badRequest("limit must be a positive integer");
    const limit = Math.min(requestedLimit ?? COMPANY_CASE_EVENTS_DEFAULT_LIMIT, COMPANY_CASE_EVENTS_MAX_LIMIT);
    const offset = parseOptionalNonNegativeInteger(req.query.offset, "offset") ?? 0;
    res.json(await listCompanyCaseEvents(db, { companyId, types, limit, offset }));
  });

  router.post("/companies/:companyId/pipelines", validate(createPipelineSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const actor = actorForMutation(req);
    const decision = await access.decide({
      actor: req.actor,
      action: "pipelines:write",
      resource: { type: "company", companyId },
      scope: null,
    });
    if (!decision.allowed) {
      throw new HttpError(403, decision.explanation, {
        code: decision.code ?? "pipeline_write_forbidden",
        reason: decision.reason,
      });
    }
    try {
      const created = await svc.createPipeline({
        companyId,
        key: req.body.key,
        name: req.body.name,
        description: req.body.description,
        projectId: req.body.projectId,
        enforceTransitions: req.body.enforceTransitions,
        stages: req.body.stages?.map((stage: {
          key: string;
          name: string;
          kind: PipelineStageKind;
          position?: number;
          config?: Record<string, unknown>;
        }) => ({
          ...stage,
          kind: stage.kind as PipelineStageKind,
          config: stage.config as PipelineStageConfig | undefined,
        })),
        actor,
      });
      await logPipelineStructureChange(db, {
        companyId,
        pipelineId: created.id,
        actor,
        action: "pipeline.created",
        before: null,
        after: {
          ...pipelineAuditSnapshot(created),
          stages: (created.stages ?? []).map((stage: StageAuditRow) => stageAuditSnapshot(stage)),
        },
      });
      res.status(201).json(created);
    } catch (error) {
      codedConflictForUnique(error);
    }
  });

  router.get("/companies/:companyId/review-cases", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const pipelineId = typeof req.query.pipelineId === "string" ? req.query.pipelineId : undefined;
    const parentCaseId = typeof req.query.parentCaseId === "string" ? req.query.parentCaseId : undefined;
    res.json(await svc.listReviewCases({ companyId, pipelineId, parentCaseId }));
  });

  router.post("/companies/:companyId/review-cases/bulk", validate(bulkReviewSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const actor = actorForMutation(req);
    const results = [];
    for (const item of req.body.items) {
      try {
        const caseCompanyId = await assertCaseWorkAccess(db, req, access, item.caseId);
        if (caseCompanyId !== companyId) throw notFound("Pipeline case not found");
        results.push({ caseId: item.caseId, ok: true, result: await svc.reviewCase({ companyId, ...item, actor }) });
      } catch (error) {
        const httpError = error as { status?: number; message?: string; details?: unknown };
        const details = httpError.details && typeof httpError.details === "object" && !Array.isArray(httpError.details)
          ? httpError.details as Record<string, unknown>
          : null;
        results.push({
          caseId: item.caseId,
          ok: false,
          error: {
            status: httpError.status ?? 500,
            message: httpError.message ?? "Unknown error",
            code: typeof details?.code === "string" ? details.code : undefined,
            details: httpError.details,
          },
        });
      }
    }
    res.json({ results });
  });

  router.get("/pipelines/:pipelineId", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    const [pipeline, stages, transitions, documentKeys, fieldDefinitions] = await Promise.all([
      db.select().from(pipelines).where(and(eq(pipelines.id, pipelineId), eq(pipelines.companyId, companyId))).then((rows) => rows[0] ?? null),
      db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)).orderBy(asc(pipelineStages.position)),
      db.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId)),
      db.select({ key: pipelineDocuments.key, documentId: pipelineDocuments.documentId })
        .from(pipelineDocuments)
        .where(and(eq(pipelineDocuments.companyId, companyId), eq(pipelineDocuments.pipelineId, pipelineId))),
      listPipelineFieldDefinitions(db, { companyId, pipelineId }),
    ]);
    if (!pipeline) throw notFound("Pipeline not found");
    const automationRoutineIds = stages.flatMap((stage) => {
      const routineId = stageAutomationRoutineId(stage.config);
      return routineId ? [routineId] : [];
    });
    const routineRows = automationRoutineIds.length > 0
      ? await db
          .select({
            id: routines.id,
            assigneeAgentId: routines.assigneeAgentId,
            title: routines.title,
            description: routines.description,
            env: routines.env,
            latestRevisionId: routines.latestRevisionId,
            latestRevisionNumber: routines.latestRevisionNumber,
          })
          .from(routines)
          .where(and(eq(routines.companyId, companyId), inArray(routines.id, automationRoutineIds)))
      : [];
    const routineById = new Map(routineRows.map((row) => [
      row.id,
      {
        assigneeAgentId: row.assigneeAgentId,
        title: row.title,
        description: row.description,
        env: row.env,
        latestRevisionId: row.latestRevisionId,
        latestRevisionNumber: row.latestRevisionNumber,
      },
    ]));
    res.json({
      ...pipeline,
      stages: stages.map((stage) => withDerivedStageAutomation(stage, routineById)),
      transitions,
      documentKeys,
      fieldDefinitions,
    });
  });

  // Setup-health warnings: surface any configuration that won't actually run
  // (paused teammate, missing instructions, no approver, broken hand-off links,
  // unset required details) in plain prosumer language. Assembles the cross-
  // entity inputs the pure `computePipelineHealth` needs.
  router.get("/pipelines/:pipelineId/health", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    const [pipeline, stages, instructionDocs, companyAgents, companyPipelines, companyStages, failedAutomationRows] = await Promise.all([
      db.select().from(pipelines)
        .where(and(eq(pipelines.id, pipelineId), eq(pipelines.companyId, companyId)))
        .then((rows) => rows[0] ?? null),
      db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)).orderBy(asc(pipelineStages.position)),
      db.select({ key: pipelineDocuments.key, body: documentRevisions.body })
        .from(pipelineDocuments)
        .innerJoin(documents, eq(pipelineDocuments.documentId, documents.id))
        .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
        .where(and(
          eq(pipelineDocuments.companyId, companyId),
          eq(pipelineDocuments.pipelineId, pipelineId),
          ilike(pipelineDocuments.key, `${STAGE_INSTRUCTIONS_PREFIX}%`),
        )),
      db.select({ id: agents.id, name: agents.name, status: agents.status })
        .from(agents)
        .where(eq(agents.companyId, companyId)),
      db.select({ id: pipelines.id, name: pipelines.name })
        .from(pipelines)
        .where(eq(pipelines.companyId, companyId)),
      db.select({
        pipelineId: pipelineStages.pipelineId,
        key: pipelineStages.key,
        name: pipelineStages.name,
        kind: pipelineStages.kind,
        config: pipelineStages.config,
      })
        .from(pipelineStages)
        .innerJoin(pipelines, eq(pipelineStages.pipelineId, pipelines.id))
        .where(eq(pipelines.companyId, companyId))
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.createdAt)),
      db.select({
        caseId: pipelineCases.id,
        caseTitle: pipelineCases.title,
        stageId: pipelineStages.id,
        stageKey: pipelineStages.key,
        stageName: pipelineStages.name,
        error: pipelineAutomationExecutions.error,
      })
        .from(pipelineAutomationExecutions)
        .innerJoin(pipelineCases, eq(pipelineAutomationExecutions.caseId, pipelineCases.id))
        .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
        .where(and(
          eq(pipelineAutomationExecutions.companyId, companyId),
          eq(pipelineCases.pipelineId, pipelineId),
          eq(pipelineAutomationExecutions.status, "failed"),
          isNull(pipelineCases.terminalKind),
        ))
        .orderBy(desc(pipelineAutomationExecutions.updatedAt))
        .limit(50),
    ]);
    if (!pipeline) throw notFound("Pipeline not found");

    const automationRoutineIds = stages.flatMap((stage) => {
      const routineId = stageAutomationRoutineId(stage.config);
      return routineId ? [routineId] : [];
    });
    const routineRows = automationRoutineIds.length > 0
      ? await db
          .select({
            id: routines.id,
            assigneeAgentId: routines.assigneeAgentId,
            title: routines.title,
            description: routines.description,
            env: routines.env,
            latestRevisionId: routines.latestRevisionId,
            latestRevisionNumber: routines.latestRevisionNumber,
          })
          .from(routines)
          .where(and(eq(routines.companyId, companyId), inArray(routines.id, automationRoutineIds)))
      : [];
    const routineById = new Map(routineRows.map((row) => [
      row.id,
      {
        assigneeAgentId: row.assigneeAgentId,
        title: row.title,
        description: row.description,
        env: row.env,
        latestRevisionId: row.latestRevisionId,
        latestRevisionNumber: row.latestRevisionNumber,
      },
    ]));

    const bodyByStageId = new Map<string, string>();
    for (const doc of instructionDocs) {
      if (!doc.key.startsWith(STAGE_INSTRUCTIONS_PREFIX)) continue;
      bodyByStageId.set(doc.key.slice(STAGE_INSTRUCTIONS_PREFIX.length), doc.body ?? "");
    }

    const agentsById: Record<string, { id: string; name: string | null; status: string }> = {};
    for (const agent of companyAgents) agentsById[agent.id] = agent;

    const stagesByPipelineId = new Map<string, Array<{ key: string; name: string; kind: string; config: Record<string, unknown> | null }>>();
    for (const stage of companyStages) {
      const list = stagesByPipelineId.get(stage.pipelineId) ?? [];
      list.push({
        key: stage.key,
        name: stage.name,
        kind: stage.kind,
        config: (stage.config ?? null) as Record<string, unknown> | null,
      });
      stagesByPipelineId.set(stage.pipelineId, list);
    }
    const pipelinesById: Record<string, { id: string; name: string; stages: Array<{ key: string; name: string; kind: string; config: Record<string, unknown> | null }> }> = {};
    for (const p of companyPipelines) {
      pipelinesById[p.id] = { id: p.id, name: p.name, stages: stagesByPipelineId.get(p.id) ?? [] };
    }

    const healthStages: PipelineHealthStageInput[] = stages.map((stage) => {
      const stageWithAutomation = withDerivedStageAutomation(stage, routineById);
      const automation = (stageWithAutomation.config as { automation?: { instructionsBody?: string | null } }).automation;
      return {
        id: stage.id,
        key: stage.key,
        name: stage.name,
        kind: stage.kind,
        config: (stageWithAutomation.config ?? null) as Record<string, unknown> | null,
        instructionsBody: automation?.instructionsBody ?? bodyByStageId.get(stage.id) ?? "",
      };
    });
    const failedAutomations: PipelineHealthFailedAutomationInput[] = failedAutomationRows.map((row) => ({
      stageId: row.stageId,
      stageKey: row.stageKey,
      stageName: row.stageName,
      caseId: row.caseId,
      caseTitle: row.caseTitle,
      error: row.error,
    }));

    res.json(computePipelineHealth({ pipelineId, stages: healthStages, agentsById, pipelinesById, failedAutomations }));
  });

  router.get("/pipelines/:pipelineId/intake-form", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    await assertPipelineAccess(db, req, pipelineId);
    const firstStage = await db
      .select()
      .from(pipelineStages)
      .where(eq(pipelineStages.pipelineId, pipelineId))
      .orderBy(asc(pipelineStages.position), asc(pipelineStages.createdAt))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    res.json({
      pipelineId,
      stageId: firstStage?.id ?? null,
      stageName: firstStage?.name ?? null,
      fields: extractIntakeFormFields(firstStage),
    });
  });

  router.patch("/pipelines/:pipelineId", validate(updatePipelineSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const before = await db
      .select()
      .from(pipelines)
      .where(and(eq(pipelines.id, pipelineId), eq(pipelines.companyId, companyId)))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    const patch: Partial<typeof pipelines.$inferInsert> = { updatedAt: new Date() };
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.description !== undefined) patch.description = req.body.description;
    if (req.body.enforceTransitions !== undefined) patch.enforceTransitions = req.body.enforceTransitions;
    if (req.body.archived !== undefined) patch.archivedAt = req.body.archived ? new Date() : null;
    const [updated] = await db
      .update(pipelines)
      .set(patch)
      .where(and(eq(pipelines.id, pipelineId), eq(pipelines.companyId, companyId)))
      .returning();
    await logPipelineStructureChange(db, {
      companyId,
      pipelineId,
      actor,
      action: "pipeline.updated",
      before: pipelineAuditSnapshot(before),
      after: pipelineAuditSnapshot(updated),
    });
    res.json(updated);
  });

  // Typed fields (GRE-1075). Anyone with pipeline access reads; pipeline
  // writers create and edit. Fields are archived, never deleted.
  router.get("/pipelines/:pipelineId/fields", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    const parsed = listPipelineFieldsQuerySchema.safeParse(req.query);
    if (!parsed.success) throw badRequest("Invalid query", parsed.error.flatten());
    res.json(await listPipelineFieldDefinitions(db, {
      companyId,
      pipelineId,
      includeArchived: parsed.data.includeArchived,
    }));
  });

  router.post("/pipelines/:pipelineId/fields", validate(createPipelineFieldSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const field = await createPipelineFieldDefinition(db, {
      companyId,
      pipelineId,
      field: req.body as CreatePipelineField,
      actor,
    });
    await logActivity(db, {
      companyId,
      ...activityActorForPipelineRoute(actor),
      action: "pipeline.field_created",
      entityType: "pipeline",
      entityId: pipelineId,
      details: { fieldId: field.id, key: field.key, type: field.type },
    });
    res.status(201).json(field);
  });

  router.patch("/pipelines/:pipelineId/fields/:fieldId", validate(updatePipelineFieldSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const fieldId = z.string().guid().safeParse(req.params.fieldId);
    if (!fieldId.success) throw notFound("Field not found");
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const patch = req.body as UpdatePipelineField;
    const { before, after } = await updatePipelineFieldDefinition(db, {
      companyId,
      pipelineId,
      fieldId: fieldId.data,
      patch,
    });
    await logActivity(db, {
      companyId,
      ...activityActorForPipelineRoute(actor),
      action: patch.archived === true && !before.archivedAt
        ? "pipeline.field_archived"
        : patch.archived === false && before.archivedAt
          ? "pipeline.field_restored"
          : "pipeline.field_updated",
      entityType: "pipeline",
      entityId: pipelineId,
      details: { fieldId: after.id, key: after.key, changed: Object.keys(patch) },
    });
    res.json(after);
  });

  router.post("/pipelines/:pipelineId/stages", validate(createStageSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    try {
      const stage = await svc.createStage({
        companyId,
        pipelineId,
        key: req.body.key,
        name: req.body.name,
        kind: req.body.kind,
        position: req.body.position,
        config: req.body.config,
        actor,
      });
      await logPipelineStructureChange(db, {
        companyId,
        pipelineId,
        actor,
        action: "pipeline.stage_created",
        before: null,
        after: stageAuditSnapshot(stage),
        details: { stageId: stage.id },
      });
      res.status(201).json(stage);
    } catch (error) {
      codedConflictForUnique(error);
    }
  });

  router.patch("/pipelines/:pipelineId/stages/:stageId", validate(updateStageSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const stageId = req.params.stageId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const before = await loadStageForAudit(db, pipelineId, stageId);
    try {
      const updated = await svc.updateStage({ companyId, pipelineId, stageId, patch: req.body, actor });
      await logPipelineStructureChange(db, {
        companyId,
        pipelineId,
        actor,
        action: "pipeline.stage_updated",
        before: stageAuditSnapshot(before),
        after: stageAuditSnapshot(updated),
        details: { stageId },
      });
      res.json(updated);
    } catch (error) {
      codedConflictForUnique(error);
    }
  });

  router.patch("/pipelines/:pipelineId/stages/:stageId/automation-env", validate(updateStageAutomationEnvSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const stageId = req.params.stageId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    res.json(await svc.updateStageAutomationEnv({
      companyId,
      pipelineId,
      stageId,
      env: req.body.env,
      baseRoutineRevisionId: req.body.baseRoutineRevisionId ?? null,
      actor,
    }));
  });

  router.delete("/pipelines/:pipelineId/stages/:stageId", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const stageId = req.params.stageId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const before = await loadStageForAudit(db, pipelineId, stageId);
    const result = await svc.deleteStage({
      companyId,
      pipelineId,
      stageId,
      moveCasesToStageId: typeof req.query.moveCasesToStageId === "string" ? req.query.moveCasesToStageId : null,
      actor,
    });
    await logPipelineStructureChange(db, {
      companyId,
      pipelineId,
      actor,
      action: "pipeline.stage_deleted",
      before: stageAuditSnapshot(before),
      after: null,
      details: {
        stageId,
        moveCasesToStageId: typeof req.query.moveCasesToStageId === "string" ? req.query.moveCasesToStageId : null,
      },
    });
    res.json(result);
  });

  router.put("/pipelines/:pipelineId/transitions", validate(replaceTransitionsSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const byKey = await getStagesByKey(db, pipelineId);
    const transitions = req.body.transitions.map((edge: z.infer<typeof replaceTransitionsSchema>["transitions"][number]) => {
      const from = byKey.get(edge.fromStageKey);
      const to = byKey.get(edge.toStageKey);
      if (!from || !to) throw unprocessable("Transition references unknown stage", { code: "validation" });
      return { pipelineId, fromStageId: from.id, toStageId: to.id, label: edge.label ?? null };
    });
    const transitionsBefore = await loadTransitionsForAudit(db, pipelineId);
    const result = await db.transaction(async (tx) => {
      await tx.delete(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId));
      if (req.body.enforceTransitions !== undefined) {
        await tx.update(pipelines).set({ enforceTransitions: req.body.enforceTransitions, updatedAt: new Date() })
          .where(and(eq(pipelines.id, pipelineId), eq(pipelines.companyId, companyId)));
      }
      return transitions.length ? tx.insert(pipelineTransitions).values(transitions).returning() : [];
    });
    await logPipelineStructureChange(db, {
      companyId,
      pipelineId,
      actor,
      action: "pipeline.transitions_replaced",
      before: transitionsBefore,
      after: await loadTransitionsForAudit(db, pipelineId),
    });
    res.json({ transitions: result });
  });

  router.get("/pipelines/:pipelineId/documents/:key", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const key = req.params.key as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    const row = await getPipelineDocumentRow(db, { companyId, pipelineId, key });
    if (!row) throw notFound("Pipeline document not found");
    res.json(row);
  });

  router.put("/pipelines/:pipelineId/documents/:key", validate(upsertPipelineDocumentSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const key = req.params.key as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ link: pipelineDocuments, document: documents, revision: documentRevisions })
        .from(pipelineDocuments)
        .innerJoin(documents, eq(pipelineDocuments.documentId, documents.id))
        .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
        .where(and(eq(pipelineDocuments.companyId, companyId), eq(pipelineDocuments.pipelineId, pipelineId), eq(pipelineDocuments.key, key)))
        .limit(1)
        .then((rows) => rows[0] ?? null);

      if (existing && req.body.baseRevisionId && req.body.baseRevisionId !== existing.document.latestRevisionId) {
        throw conflict("Pipeline document was updated by someone else", {
          code: "stale_base_revision",
          latestRevision: existing.revision
            ? {
                id: existing.revision.id,
                revisionNumber: existing.revision.revisionNumber,
                title: existing.revision.title,
                createdAt: existing.revision.createdAt,
                createdByAgentId: existing.revision.createdByAgentId,
                createdByUserId: existing.revision.createdByUserId,
              }
            : null,
          latestRevisionId: existing.document.latestRevisionId,
          latestRevisionNumber: existing.document.latestRevisionNumber,
        });
      }

      if (!existing && req.body.baseRevisionId) {
        throw conflict("Pipeline document does not exist yet", {
          code: "stale_base_revision",
          latestRevision: null,
          latestRevisionId: null,
          latestRevisionNumber: null,
        });
      }

      const now = new Date();
      const [document] = existing
        ? await tx.update(documents).set({
          title: req.body.title ?? key,
          updatedAt: now,
          updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
          updatedByUserId: actor.type === "user" ? actor.userId : null,
        }).where(eq(documents.id, existing.document.id)).returning()
        : await tx.insert(documents).values({
          companyId,
          title: req.body.title ?? key,
          latestBody: req.body.body,
          latestRevisionNumber: 1,
          createdByAgentId: actor.type === "agent" ? actor.agentId : null,
          createdByUserId: actor.type === "user" ? actor.userId : null,
          updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
          updatedByUserId: actor.type === "user" ? actor.userId : null,
        }).returning();
      const [revision] = await tx.insert(documentRevisions).values({
        companyId,
        documentId: document!.id,
        revisionNumber: existing ? existing.document.latestRevisionNumber + 1 : 1,
        title: req.body.title ?? document!.title,
        body: req.body.body,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
        createdByUserId: actor.type === "user" ? actor.userId : null,
        createdByRunId: actor.type === "agent" ? actor.runId : null,
        createdAt: now,
      }).returning();
      await tx.update(documents).set({
        latestBody: req.body.body,
        latestRevisionId: revision!.id,
        latestRevisionNumber: revision!.revisionNumber,
        updatedAt: now,
        updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
        updatedByUserId: actor.type === "user" ? actor.userId : null,
      }).where(eq(documents.id, document!.id));
      if (!existing) {
        await tx.insert(pipelineDocuments).values({ companyId, pipelineId, documentId: document!.id, key, createdAt: now, updatedAt: now });
      } else {
        await tx.update(pipelineDocuments).set({ updatedAt: now }).where(eq(pipelineDocuments.documentId, document!.id));
      }
      return {
        document: {
          ...document!,
          latestBody: req.body.body,
          latestRevisionId: revision!.id,
          latestRevisionNumber: revision!.revisionNumber,
          updatedAt: now,
          updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
          updatedByUserId: actor.type === "user" ? actor.userId : null,
        },
        revision,
      };
    });
    res.json(result);
  });

  router.get("/pipelines/:pipelineId/documents/:key/revisions", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const key = req.params.key as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    const revisions = await listPipelineDocumentRevisions(db, { companyId, pipelineId, key });
    res.json(revisions);
  });

  router.post("/pipelines/:pipelineId/documents/:key/revisions/:revisionId/restore", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const key = req.params.key as string;
    const revisionId = req.params.revisionId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineWriteAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ link: pipelineDocuments, document: documents, revision: documentRevisions })
        .from(pipelineDocuments)
        .innerJoin(documents, eq(pipelineDocuments.documentId, documents.id))
        .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
        .where(and(eq(pipelineDocuments.companyId, companyId), eq(pipelineDocuments.pipelineId, pipelineId), eq(pipelineDocuments.key, key)))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      if (!existing) throw notFound("Pipeline document not found");

      const sourceRevision = await tx
        .select()
        .from(documentRevisions)
        .where(and(eq(documentRevisions.id, revisionId), eq(documentRevisions.documentId, existing.document.id)))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      if (!sourceRevision) throw notFound("Pipeline document revision not found");

      if (existing.document.latestRevisionId === sourceRevision.id) {
        throw conflict("Selected revision is already the latest revision", {
          currentRevisionId: existing.document.latestRevisionId,
        });
      }

      const now = new Date();
      const nextRevisionNumber = existing.document.latestRevisionNumber + 1;
      const [restoredRevision] = await tx.insert(documentRevisions).values({
        companyId,
        documentId: existing.document.id,
        revisionNumber: nextRevisionNumber,
        title: sourceRevision.title ?? null,
        format: sourceRevision.format,
        body: sourceRevision.body,
        changeSummary: `Restored from revision ${sourceRevision.revisionNumber}`,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
        createdByUserId: actor.type === "user" ? actor.userId : null,
        createdByRunId: actor.type === "agent" ? actor.runId : null,
        createdAt: now,
      }).returning();

      const [document] = await tx.update(documents).set({
        title: sourceRevision.title ?? null,
        format: sourceRevision.format,
        latestBody: sourceRevision.body,
        latestRevisionId: restoredRevision!.id,
        latestRevisionNumber: nextRevisionNumber,
        updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
        updatedByUserId: actor.type === "user" ? actor.userId : null,
        updatedAt: now,
      }).where(eq(documents.id, existing.document.id)).returning();

      await tx.update(pipelineDocuments).set({ updatedAt: now }).where(eq(pipelineDocuments.documentId, existing.document.id));

      return {
        document: { ...document!, latestRevisionId: restoredRevision!.id },
        revision: restoredRevision!,
        restoredFromRevisionId: sourceRevision.id,
        restoredFromRevisionNumber: sourceRevision.revisionNumber,
      };
    });

    res.json(result);
  });

  router.post("/pipelines/:pipelineId/cases", validate(ingestCaseSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const result = await svc.ingestCase({ companyId, pipelineId, ...req.body, actor });
    res.status(result.created ? 201 : 200).json(result);
  });

  router.post("/pipelines/:pipelineId/cases/batch", validate(batchIngestSchema), async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    res.json(await svc.ingestCases({ companyId, pipelineId, items: req.body.items, actor }));
  });

  router.post("/cases/:caseId/breakdown", validate(breakdownCaseSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const target = await svc.resolveBreakdownTarget({ companyId, caseId });
    await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId: target.targetPipeline.id });
    const actor = actorForMutation(req);
    res.json(await svc.breakdownCase({ companyId, caseId, items: req.body.items, actor }));
  });

  router.get("/pipelines/:pipelineId/cases", async (req, res) => {
    const pipelineId = req.params.pipelineId as string;
    const companyId = await assertPipelineAccess(db, req, pipelineId);
    const stageKey = typeof req.query.stageKey === "string" ? req.query.stageKey : undefined;
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const terminal = req.query.terminal === "true" ? true : req.query.terminal === "false" ? false : undefined;
    const includeRetired = req.query.includeRetired === "true";
    const parentCaseId = typeof req.query.parentCaseId === "string" ? req.query.parentCaseId : undefined;
    const parentCase = alias(pipelineCases, "parent_case");
    const parentPipeline = alias(pipelines, "parent_pipeline");
    const rows = await db
      .select({
        case: pipelineCases,
        stage: pipelineStages,
        parentCase: {
          id: parentCase.id,
          caseKey: parentCase.caseKey,
          title: parentCase.title,
          pipelineId: parentCase.pipelineId,
        },
        parentPipeline: {
          id: parentPipeline.id,
          key: parentPipeline.key,
          name: parentPipeline.name,
        },
        // Same fail-closed rule as the server totals (GRE-7004): the card stays, the UI totals skip it.
        isTestClient: sql<boolean>`not (${notTestClient(pipelineCases.organisationId)})`,
      })
      .from(pipelineCases)
      .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
      .leftJoin(parentCase, and(
        eq(parentCase.companyId, companyId),
        eq(parentCase.id, pipelineCases.parentCaseId),
      ))
      .leftJoin(parentPipeline, and(
        eq(parentPipeline.companyId, companyId),
        eq(parentPipeline.id, parentCase.pipelineId),
      ))
      .where(and(
        eq(pipelineCases.companyId, companyId),
        eq(pipelineCases.pipelineId, pipelineId),
        stageKey ? eq(pipelineStages.key, stageKey) : undefined,
        parentCaseId ? eq(pipelineCases.parentCaseId, parentCaseId) : undefined,
        includeRetired ? undefined : isNull(pipelineCases.hiddenFromBoardAt),
        terminal === true ? isNotNull(pipelineCases.terminalKind) : terminal === false ? isNull(pipelineCases.terminalKind) : undefined,
        q ? or(ilike(pipelineCases.title, `%${q}%`), ilike(pipelineCases.summary, `%${q}%`)) : undefined,
      ))
      .orderBy(asc(pipelineCases.createdAt));
    const caseIds = rows.map((row) => row.case.id);
    const [activeWork, descendantActiveWorkCounts, stageEnteredAt] = await Promise.all([
      loadActiveWorkForCases(db, companyId, caseIds),
      loadDescendantActiveWorkCountsForCases(db, companyId, caseIds),
      loadStageEnteredAtForCases(db, companyId, rows.map((row) => row.case)),
    ]);
    res.json(rows.map((row) => ({
      case: row.case,
      stage: row.stage,
      stageEnteredAt: stageEnteredAt.get(row.case.id) ?? null,
      parentCase: row.parentCase?.id && row.parentPipeline?.id
        ? {
            case: row.parentCase,
            pipeline: row.parentPipeline,
          }
        : null,
      activeWork: activeWork.get(row.case.id) ?? null,
      descendantActiveWorkCount: descendantActiveWorkCounts.get(row.case.id) ?? 0,
      isTestClient: row.isTestClient === true,
    })));
  });

  router.get("/cases/:caseId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const detail = await getCaseDetail(db, companyId, caseId);
    const stageEnteredAt = await loadStageEnteredAtForCases(db, companyId, [detail.case]);
    res.json({ ...detail, stageEnteredAt: stageEnteredAt.get(caseId) ?? null });
  });

  router.get("/cases/:caseId/documents/:key", async (req, res) => {
    const caseId = req.params.caseId as string;
    const key = parseDocumentKey(req.params.key);
    const companyId = await assertCaseAccess(db, req, caseId);
    const row = await db.transaction(async (tx) => {
      const existing = await getPipelineCaseDocumentRow(tx, { companyId, caseId, key });
      if (existing || key !== "body") return existing;
      const caseRow = await tx
        .select({ summary: pipelineCases.summary })
        .from(pipelineCases)
        .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.id, caseId)))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      if (!caseRow?.summary?.trim()) return null;
      await ensurePipelineCaseBodyDocumentFromSummary(tx, {
        companyId,
        caseId,
        summary: caseRow.summary,
        actor: { type: "system" },
      });
      return getPipelineCaseDocumentRow(tx, { companyId, caseId, key });
    });
    if (!row) throw notFound("Pipeline case document not found");
    res.json(row);
  });

  router.put("/cases/:caseId/documents/:key", validate(upsertPipelineCaseDocumentSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const key = parseDocumentKey(req.params.key);
    const companyId = await assertCaseAccess(db, req, caseId);
    const pipelineId = await resolveCasePipelineId(db, { companyId, caseId });
    await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);
    const sourceTrust = await sourceTrustForPipelineCaseDocumentWrite(db, { companyId, caseId, actor });

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ link: pipelineCaseDocuments, document: documents, revision: documentRevisions })
        .from(pipelineCaseDocuments)
        .innerJoin(documents, eq(pipelineCaseDocuments.documentId, documents.id))
        .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
        .where(and(
          eq(pipelineCaseDocuments.companyId, companyId),
          eq(pipelineCaseDocuments.caseId, caseId),
          eq(pipelineCaseDocuments.key, key),
        ))
        .limit(1)
        .then((rows) => rows[0] ?? null);

      if (existing && !req.body.baseRevisionId) {
        throw conflict("Pipeline case document update requires baseRevisionId", {
          code: "stale_base_revision",
          latestRevisionId: existing.document.latestRevisionId,
          latestRevisionNumber: existing.document.latestRevisionNumber,
        });
      }
      if (existing && req.body.baseRevisionId !== existing.document.latestRevisionId) {
        throw conflict("Pipeline case document was updated by someone else", {
          code: "stale_base_revision",
          latestRevision: existing.revision
            ? {
              id: existing.revision.id,
              revisionNumber: existing.revision.revisionNumber,
              title: existing.revision.title,
              createdAt: existing.revision.createdAt,
              createdByAgentId: existing.revision.createdByAgentId,
              createdByUserId: existing.revision.createdByUserId,
            }
            : null,
          latestRevisionId: existing.document.latestRevisionId,
          latestRevisionNumber: existing.document.latestRevisionNumber,
        });
      }
      if (!existing && req.body.baseRevisionId) {
        throw conflict("Pipeline case document does not exist yet", {
          code: "stale_base_revision",
          latestRevision: null,
          latestRevisionId: null,
          latestRevisionNumber: null,
        });
      }

      const now = new Date();
      const [document] = existing
        ? await tx.update(documents).set({
          title: req.body.title ?? existing.document.title,
          format: req.body.format,
          updatedAt: now,
          updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
          updatedByUserId: actor.type === "user" ? actor.userId : null,
          sourceTrust,
        }).where(eq(documents.id, existing.document.id)).returning()
        : await tx.insert(documents).values({
          companyId,
          title: req.body.title ?? key,
          format: req.body.format,
          latestBody: req.body.body,
          latestRevisionNumber: 1,
          createdByAgentId: actor.type === "agent" ? actor.agentId : null,
          createdByUserId: actor.type === "user" ? actor.userId : null,
          updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
          updatedByUserId: actor.type === "user" ? actor.userId : null,
          sourceTrust,
          createdAt: now,
          updatedAt: now,
        }).returning();
      const nextRevisionNumber = existing ? existing.document.latestRevisionNumber + 1 : 1;
      const [revision] = await tx.insert(documentRevisions).values({
        companyId,
        documentId: document!.id,
        revisionNumber: nextRevisionNumber,
        title: req.body.title ?? document!.title,
        format: req.body.format,
        body: req.body.body,
        changeSummary: req.body.changeSummary ?? null,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
        createdByUserId: actor.type === "user" ? actor.userId : null,
        createdByRunId: actor.type === "agent" ? actor.runId : null,
        createdAt: now,
      }).returning();
      await tx.update(documents).set({
        title: req.body.title ?? document!.title,
        format: req.body.format,
        latestBody: req.body.body,
        latestRevisionId: revision!.id,
        latestRevisionNumber: revision!.revisionNumber,
        updatedAt: now,
        updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
        updatedByUserId: actor.type === "user" ? actor.userId : null,
        sourceTrust,
      }).where(eq(documents.id, document!.id));
      if (!existing) {
        await tx.insert(pipelineCaseDocuments).values({ companyId, caseId, documentId: document!.id, key, createdAt: now, updatedAt: now });
      } else {
        await tx.update(pipelineCaseDocuments).set({ updatedAt: now }).where(eq(pipelineCaseDocuments.documentId, document!.id));
      }

      if (key === "body") {
        const conversationSource = await resolvePipelineCaseConversationSource(tx, companyId, caseId);
        if (conversationSource?.isActive) {
          await tx.insert(issueDocuments).values({
            companyId,
            issueId: conversationSource.issue.id,
            documentId: document!.id,
            key: PIPELINE_CASE_BODY_DOCUMENT_KEY,
            createdAt: now,
            updatedAt: now,
          }).onConflictDoUpdate({
            target: [issueDocuments.companyId, issueDocuments.issueId, issueDocuments.key],
            set: { documentId: document!.id, updatedAt: now },
          });
        }
      }

      const linkedIssueDocuments = await tx
        .select({ issueId: issueDocuments.issueId, key: issueDocuments.key })
        .from(issueDocuments)
        .where(and(eq(issueDocuments.companyId, companyId), eq(issueDocuments.documentId, document!.id)));

      return {
        created: !existing,
        document: {
          ...document!,
          title: req.body.title ?? document!.title,
          format: req.body.format,
          latestBody: req.body.body,
          latestRevisionId: revision!.id,
          latestRevisionNumber: revision!.revisionNumber,
          updatedAt: now,
          updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
          updatedByUserId: actor.type === "user" ? actor.userId : null,
          sourceTrust,
        },
        revision,
        linkedIssueDocuments,
      };
    });

    if (!result.created) {
      await Promise.all(result.linkedIssueDocuments.map((link) =>
        documentAnnotationsSvc.remapOpenThreadsForDocument({
          issueId: link.issueId,
          key: link.key,
          documentId: result.document.id,
          nextRevisionId: result.document.latestRevisionId,
          nextRevisionNumber: result.document.latestRevisionNumber,
          nextBody: result.document.latestBody,
        })
      ));
    }
    await logActivity(db, {
      companyId,
      ...activityActorForPipelineRoute(actor),
      action: result.created ? "pipeline.case_document_created" : "pipeline.case_document_updated",
      entityType: "pipeline_case",
      entityId: caseId,
      details: {
        key,
        documentId: result.document.id,
        revisionId: result.revision!.id,
        revisionNumber: result.revision!.revisionNumber,
        linkedIssueIds: result.linkedIssueDocuments.map((link) => link.issueId),
      },
    });
    res.json({ document: result.document, revision: result.revision });
  });

  router.get("/cases/:caseId/documents/:key/revisions", async (req, res) => {
    const caseId = req.params.caseId as string;
    const key = parseDocumentKey(req.params.key);
    const companyId = await assertCaseAccess(db, req, caseId);
    const revisions = await listPipelineCaseDocumentRevisions(db, { companyId, caseId, key });
    res.json(revisions);
  });

  router.post("/cases/:caseId/documents/:key/revisions/:revisionId/restore", async (req, res) => {
    const caseId = req.params.caseId as string;
    const key = parseDocumentKey(req.params.key);
    const revisionId = req.params.revisionId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const pipelineId = await resolveCasePipelineId(db, { companyId, caseId });
    await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId });
    const actor = actorForMutation(req);

    const result = await db.transaction(async (tx) => {
      const existing = await tx
        .select({ link: pipelineCaseDocuments, document: documents, revision: documentRevisions })
        .from(pipelineCaseDocuments)
        .innerJoin(documents, eq(pipelineCaseDocuments.documentId, documents.id))
        .leftJoin(documentRevisions, eq(documents.latestRevisionId, documentRevisions.id))
        .where(and(
          eq(pipelineCaseDocuments.companyId, companyId),
          eq(pipelineCaseDocuments.caseId, caseId),
          eq(pipelineCaseDocuments.key, key),
        ))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      if (!existing) throw notFound("Pipeline case document not found");

      const sourceRevision = await tx
        .select()
        .from(documentRevisions)
        .where(and(eq(documentRevisions.id, revisionId), eq(documentRevisions.documentId, existing.document.id)))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      if (!sourceRevision) throw notFound("Pipeline case document revision not found");
      if (existing.document.latestRevisionId === sourceRevision.id) {
        throw conflict("Selected revision is already the latest revision", {
          currentRevisionId: existing.document.latestRevisionId,
        });
      }

      const now = new Date();
      const nextRevisionNumber = existing.document.latestRevisionNumber + 1;
      const [restoredRevision] = await tx.insert(documentRevisions).values({
        companyId,
        documentId: existing.document.id,
        revisionNumber: nextRevisionNumber,
        title: sourceRevision.title ?? null,
        format: sourceRevision.format,
        body: sourceRevision.body,
        changeSummary: `Restored from revision ${sourceRevision.revisionNumber}`,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
        createdByUserId: actor.type === "user" ? actor.userId : null,
        createdByRunId: actor.type === "agent" ? actor.runId : null,
        createdAt: now,
      }).returning();
      const [document] = await tx.update(documents).set({
        title: sourceRevision.title ?? null,
        format: sourceRevision.format,
        latestBody: sourceRevision.body,
        latestRevisionId: restoredRevision!.id,
        latestRevisionNumber: nextRevisionNumber,
        updatedByAgentId: actor.type === "agent" ? actor.agentId : null,
        updatedByUserId: actor.type === "user" ? actor.userId : null,
        updatedAt: now,
      }).where(eq(documents.id, existing.document.id)).returning();
      await tx.update(pipelineCaseDocuments).set({ updatedAt: now }).where(eq(pipelineCaseDocuments.documentId, existing.document.id));

      const linkedIssueDocuments = await tx
        .select({ issueId: issueDocuments.issueId, key: issueDocuments.key })
        .from(issueDocuments)
        .where(and(eq(issueDocuments.companyId, companyId), eq(issueDocuments.documentId, existing.document.id)));

      return {
        document: document!,
        revision: restoredRevision!,
        restoredFromRevisionId: sourceRevision.id,
        restoredFromRevisionNumber: sourceRevision.revisionNumber,
        linkedIssueDocuments,
      };
    });

    await Promise.all(result.linkedIssueDocuments.map((link) =>
      documentAnnotationsSvc.remapOpenThreadsForDocument({
        issueId: link.issueId,
        key: link.key,
        documentId: result.document.id,
        nextRevisionId: result.document.latestRevisionId,
        nextRevisionNumber: result.document.latestRevisionNumber,
        nextBody: result.document.latestBody,
      })
    ));
    await logActivity(db, {
      companyId,
      ...activityActorForPipelineRoute(actor),
      action: "pipeline.case_document_restored",
      entityType: "pipeline_case",
      entityId: caseId,
      details: {
        key,
        documentId: result.document.id,
        revisionId: result.revision.id,
        revisionNumber: result.revision.revisionNumber,
        restoredFromRevisionId: result.restoredFromRevisionId,
        restoredFromRevisionNumber: result.restoredFromRevisionNumber,
        linkedIssueIds: result.linkedIssueDocuments.map((link) => link.issueId),
      },
    });
    res.json(result);
  });

  // Direct children of a case, scoped by parent rather than pipeline. Children can be
  // parented across pipelines (release -> feature -> content trees), so this must not
  // filter by a single pipelineId the way GET /pipelines/:pipelineId/cases does — that
  // filter hides cross-pipeline children even though childCount counts them.
  router.get("/cases/:caseId/children", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const rows = await db
      .select({ case: pipelineCases, stage: pipelineStages })
      .from(pipelineCases)
      .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
      .where(and(
        eq(pipelineCases.companyId, companyId),
        eq(pipelineCases.parentCaseId, caseId),
        isNull(pipelineCases.hiddenFromBoardAt),
      ))
      .orderBy(asc(pipelineCases.createdAt));
    const caseIds = rows.map((row) => row.case.id);
    const [activeWork, descendantActiveWorkCounts] = await Promise.all([
      loadActiveWorkForCases(db, companyId, caseIds),
      loadDescendantActiveWorkCountsForCases(db, companyId, caseIds),
    ]);
    res.json(rows.map((row) => ({
      ...row,
      activeWork: activeWork.get(row.case.id) ?? null,
      descendantActiveWorkCount: descendantActiveWorkCounts.get(row.case.id) ?? 0,
    })));
  });

  router.patch("/cases/:caseId", validate(casePatchSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    const updated = await svc.patchCaseContent({ companyId, caseId, ...req.body, actor });
    res.json(updated);
  });

  router.post("/cases/:caseId/claim", validate(claimCaseSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    if (actor.type === "system") throw forbidden();
    const claimed = await svc.claimCase({ companyId, caseId, actor, leaseMs: req.body.leaseSeconds ? req.body.leaseSeconds * 1000 : undefined });
    res.json({ case: claimed, leaseToken: claimed.leaseToken, leaseExpiresAt: claimed.leaseExpiresAt });
  });

  router.post("/cases/:caseId/release", validate(releaseCaseSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    if (req.body.force && actor.type === "agent") throw new HttpError(403, "Agents cannot force-release pipeline leases", { code: "forbidden" });
    res.json(await svc.releaseCase({ companyId, caseId, actor, leaseToken: req.body.leaseToken, force: req.body.force }));
  });

  router.post("/cases/:caseId/transition", validate(transitionCaseSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    res.json(await svc.transitionCase({
      companyId,
      caseId,
      toStageKey: req.body.toStageKey,
      expectedVersion: req.body.expectedVersion,
      leaseToken: req.body.leaseToken,
      reason: req.body.reason,
      force: req.body.force,
      suggestionId: req.body.acceptSuggestionId,
      actor,
    }));
  });

  router.post("/cases/:caseId/suggest-transition", validate(suggestTransitionSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    res.json(await svc.suggestTransition({ companyId, caseId, ...req.body, actor }));
  });

  router.post("/cases/:caseId/resolve-suggestion", validate(resolveSuggestionSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    res.json(await svc.resolveSuggestion({
      companyId,
      caseId,
      suggestionId: req.body.suggestionId,
      decision: req.body.resolution,
      expectedVersion: req.body.expectedVersion,
      reason: req.body.reason,
      leaseToken: req.body.leaseToken,
      actor,
    }));
  });

  router.post("/cases/:caseId/acknowledge-drift", validate(acknowledgeDriftSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    res.json(await svc.acknowledgeDrift({
      companyId,
      caseId,
      expectedVersion: req.body.expectedVersion,
      actor,
    }));
  });

  router.post("/cases/:caseId/review", validate(reviewCaseSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    res.json(await svc.reviewCase({ companyId, caseId, ...req.body, actor }));
  });

  router.put("/cases/:caseId/blockers", validate(blockersSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    res.json(await svc.replaceBlockers({ companyId, caseId, blockedByCaseIds: req.body.blockedByCaseIds, actor }));
  });

  router.post("/cases/:caseId/open-conversation", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    const conversationSource = await resolvePipelineCaseConversationSource(db, companyId, caseId);
    if (conversationSource?.isActive) {
      res.json({ issue: conversationSource.issue, created: false });
      return;
    }
    const detail = await getCaseDetail(db, companyId, caseId);
    const [bodyDocumentContext, outputSummaries] = await Promise.all([
      loadPipelineConversationBodyDocumentContext(db, { companyId, caseId }),
      outputsSvc.listCaseOutputs(companyId, caseId).then((outputs) => summarizePipelineCaseOutputsForContext(outputs)),
    ]);
    const result = await db.transaction(async (tx) => {
      const existingConversationSource = await resolvePipelineCaseConversationSource(tx, companyId, caseId);
      if (existingConversationSource?.isActive) {
        return { issue: existingConversationSource.issue, created: false };
      }
      const [issue] = await tx.insert(issueRows).values({
        companyId,
        title: `Discuss: ${detail.case.title}`,
        description: buildCaseContextMarkdown(detail, bodyDocumentContext, outputSummaries),
        status: "todo",
        priority: "medium",
        parentId: existingConversationSource?.issue?.id ?? conversationSource?.issue?.id ?? null,
        originKind: "pipeline_case_conversation",
        originId: detail.case.id,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
        createdByUserId: actor.type === "user" ? actor.userId : null,
      }).returning();
      await tx.insert(pipelineCaseIssueLinks).values({
        companyId,
        caseId,
        issueId: issue!.id,
        role: "conversation",
        createdByRunId: actor.type === "agent" ? actor.runId : null,
      });
      if (bodyDocumentContext.bodyDocument) {
        await tx.insert(issueDocuments).values({
          companyId,
          issueId: issue!.id,
          documentId: bodyDocumentContext.bodyDocument.id,
          key: PIPELINE_CASE_BODY_DOCUMENT_KEY,
          createdAt: new Date(),
          updatedAt: new Date(),
        }).onConflictDoNothing();
      }
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "conversation_opened",
        actor,
        payload: { issueId: issue!.id },
      });
      return { issue: issue!, created: true };
    });
    res.status(result.created ? 201 : 200).json(result);
  });

  router.get("/cases/:caseId/issue-links", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const links = await db
      .select({ link: pipelineCaseIssueLinks, issue: issueRows })
      .from(pipelineCaseIssueLinks)
      .innerJoin(issueRows, eq(pipelineCaseIssueLinks.issueId, issueRows.id))
      .where(and(
        eq(pipelineCaseIssueLinks.companyId, companyId),
        eq(pipelineCaseIssueLinks.caseId, caseId),
        eq(issueRows.companyId, companyId),
      ))
      .orderBy(asc(pipelineCaseIssueLinks.createdAt));
    res.json(links);
  });

  router.get("/cases/:caseId/crm-history", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const title = await db
      .select({ title: pipelineCases.title })
      .from(pipelineCases)
      .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.id, caseId)))
      .then((rows) => rows[0]?.title ?? "");
    res.json(await crmHistorySvc.get(companyId, caseId, title));
  });

  router.get("/cases/:caseId/outputs", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    res.json(await outputsSvc.listCaseOutputs(companyId, caseId));
  });

  router.post("/cases/:caseId/issue-links", validate(createIssueLinkSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    const targetIssue = await getIssueMutationTarget(db, { companyId, issueId: req.body.issueId });
    if (!targetIssue) throw notFound("Issue not found");
    await assertIssueLinkMutationAllowed(req, { access, issuesSvc, issue: targetIssue });
    try {
      const link = await db.transaction(async (tx) => {
        const [created] = await tx.insert(pipelineCaseIssueLinks).values({
          companyId,
          caseId,
          issueId: req.body.issueId,
          role: req.body.role,
          createdByRunId: actor.type === "agent" ? actor.runId : null,
        }).returning();
        await writeRouteEvent(tx, {
          companyId,
          caseId,
          type: "issue_linked",
          actor,
          payload: { issueId: req.body.issueId, role: req.body.role },
        });
        return created!;
      });
      res.status(201).json(link);
    } catch (error) {
      codedConflictForUnique(error);
    }
  });

  router.delete("/cases/:caseId/issue-links/:linkId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const linkId = req.params.linkId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    const existingLink = await db
      .select({ issueId: pipelineCaseIssueLinks.issueId })
      .from(pipelineCaseIssueLinks)
      .where(and(
        eq(pipelineCaseIssueLinks.id, linkId),
        eq(pipelineCaseIssueLinks.companyId, companyId),
        eq(pipelineCaseIssueLinks.caseId, caseId),
      ))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    if (!existingLink) throw notFound("Pipeline case issue link not found");
    const targetIssue = await getIssueMutationTarget(db, { companyId, issueId: existingLink.issueId });
    if (!targetIssue) throw notFound("Issue not found");
    await assertIssueLinkMutationAllowed(req, { access, issuesSvc, issue: targetIssue });
    const deleted = await db.transaction(async (tx) => {
      const [removed] = await tx
        .delete(pipelineCaseIssueLinks)
        .where(and(
          eq(pipelineCaseIssueLinks.id, linkId),
          eq(pipelineCaseIssueLinks.companyId, companyId),
          eq(pipelineCaseIssueLinks.caseId, caseId),
        ))
        .returning();
      if (!removed) return null;
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "issue_unlinked",
        actor,
        payload: { issueId: removed.issueId, role: removed.role, linkId: removed.id },
        });
      return removed;
    });
    res.json({ deleted: true });
  });

  router.get("/cases/:caseId/project-links", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const rows = await db
      .select({
        link: pipelineCaseProjectLinks,
        project: {
          id: projects.id,
          companyId: projects.companyId,
          name: projects.name,
          status: projects.status,
          color: projects.color,
        },
      })
      .from(pipelineCaseProjectLinks)
      .innerJoin(projects, eq(pipelineCaseProjectLinks.projectId, projects.id))
      .where(and(
        eq(pipelineCaseProjectLinks.companyId, companyId),
        eq(pipelineCaseProjectLinks.caseId, caseId),
        eq(projects.companyId, companyId),
      ))
      .orderBy(asc(pipelineCaseProjectLinks.createdAt));
    const decisions = await Promise.all(rows.map((row) =>
      access.decide({
        actor: req.actor,
        action: "project:read",
        resource: { type: "project", companyId, projectId: row.project.id },
      })
    ));
    const visible = rows.filter((_, index) => decisions[index]?.allowed);
    const goalRows = visible.length === 0
      ? []
      : await db
          .select({ projectId: projectGoals.projectId, id: goals.id, title: goals.title, status: goals.status })
          .from(projectGoals)
          .innerJoin(goals, eq(projectGoals.goalId, goals.id))
          .where(and(
            eq(projectGoals.companyId, companyId),
            eq(goals.companyId, companyId),
            inArray(projectGoals.projectId, visible.map((row) => row.project.id)),
          ))
          .orderBy(asc(goals.title));
    res.json(visible.map((row) => ({
      ...row,
      goals: goalRows
        .filter((goal) => goal.projectId === row.project.id)
        .map(({ id, title, status }) => ({ id, title, status })),
    })));
  });

  router.post("/cases/:caseId/project-links", validate(createProjectLinkSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    const projectId = req.body.projectId as string;
    // Company separation: only a project in the case's own company can be linked.
    const project = await db
      .select({ id: projects.id, companyId: projects.companyId })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.companyId, companyId)))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    if (!project) throw notFound("Project not found");
    await assertProjectReadable(req, access, project);
    const link = await db.transaction(async (tx) => {
      const [created] = await tx.insert(pipelineCaseProjectLinks).values({
        companyId,
        caseId,
        projectId,
        createdByUserId: actor.type === "user" ? actor.userId : null,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
      }).onConflictDoNothing().returning();
      if (!created) return null;
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "project_linked",
        actor,
        payload: { projectId },
      });
      return created;
    });
    if (!link) throw conflict("Project is already linked to this case", { code: "duplicate_key" });
    res.status(201).json(link);
  });

  router.delete("/cases/:caseId/project-links/:projectId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const projectId = req.params.projectId as string;
    const companyId = await assertCaseWorkAccess(db, req, access, caseId);
    const actor = actorForMutation(req);
    const removed = await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(pipelineCaseProjectLinks)
        .where(and(
          eq(pipelineCaseProjectLinks.companyId, companyId),
          eq(pipelineCaseProjectLinks.caseId, caseId),
          eq(pipelineCaseProjectLinks.projectId, projectId),
        ))
        .returning();
      if (!row) return null;
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "project_unlinked",
        actor,
        payload: { projectId, linkId: row.id },
      });
      return row;
    });
    if (!removed) throw notFound("Pipeline case project link not found");
    res.json({ deleted: true });
  });

  router.get("/projects/:id/pipeline-cases", async (req, res) => {
    const projectId = req.params.id as string;
    const project = await db
      .select({ id: projects.id, companyId: projects.companyId })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    if (!project) throw notFound("Project not found");
    assertPipelineCompanyAccess(req, project.companyId);
    await assertProjectReadable(req, access, project);
    const rows = await db
      .select({
        case: {
          id: pipelineCases.id,
          pipelineId: pipelineCases.pipelineId,
          caseKey: pipelineCases.caseKey,
          title: pipelineCases.title,
        },
        pipeline: { id: pipelines.id, name: pipelines.name },
        stage: { id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, kind: pipelineStages.kind },
      })
      .from(pipelineCaseProjectLinks)
      .innerJoin(pipelineCases, eq(pipelineCaseProjectLinks.caseId, pipelineCases.id))
      .innerJoin(pipelines, eq(pipelineCases.pipelineId, pipelines.id))
      .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
      .where(and(
        eq(pipelineCaseProjectLinks.companyId, project.companyId),
        eq(pipelineCaseProjectLinks.projectId, projectId),
        eq(pipelineCases.companyId, project.companyId),
        isNull(pipelineCases.retiredAt),
      ))
      .orderBy(asc(pipelineCases.title));
    res.json(rows);
  });

  // Contacts on a case (GRE-1048): reads need case access; changes also need
  // Work cases (pipelines:cases or pipelines:write, GRE-1072). Every query is scoped to the case's own company.
  async function assertCaseContactWriteAccess(req: Request, caseId: string) {
    const companyId = await assertCaseAccess(db, req, caseId);
    const pipelineId = await resolveCasePipelineId(db, { companyId, caseId });
    await assertPipelineCaseWorkAccess(req, { access, companyId, pipelineId });
    return { companyId, actor: actorForMutation(req) };
  }

  function parseContactId(value: unknown) {
    const parsed = z.string().guid().safeParse(value);
    if (!parsed.success) throw notFound("Contact not found");
    return parsed.data;
  }

  router.get("/cases/:caseId/contacts", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const rows = await db
      .select()
      .from(pipelineCaseContacts)
      .where(and(eq(pipelineCaseContacts.companyId, companyId), eq(pipelineCaseContacts.caseId, caseId)))
      .orderBy(asc(pipelineCaseContacts.position), asc(pipelineCaseContacts.createdAt));
    res.json(rows);
  });

  router.post("/cases/:caseId/contacts", validate(createCaseContactSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const body = req.body as z.infer<typeof createCaseContactSchema>;
    const contact = await db.transaction(async (tx) => {
      const position = body.position ?? await tx
        .select({ next: sql<number>`coalesce(max(${pipelineCaseContacts.position}) + 1, 0)::int` })
        .from(pipelineCaseContacts)
        .where(and(eq(pipelineCaseContacts.companyId, companyId), eq(pipelineCaseContacts.caseId, caseId)))
        .then((rows) => rows[0]?.next ?? 0);
      const [created] = await tx.insert(pipelineCaseContacts).values({
        companyId,
        caseId,
        name: body.name,
        role: body.role ?? null,
        phone: body.phone ?? null,
        email: body.email ?? null,
        position,
        createdByUserId: actor.type === "user" ? actor.userId : null,
        createdByAgentId: actor.type === "agent" ? actor.agentId : null,
      }).returning();
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "updated",
        actor,
        payload: { action: "contact_added", contactId: created!.id },
      });
      return created!;
    });
    res.status(201).json(contact);
  });

  router.patch("/cases/:caseId/contacts/:contactId", validate(updateCaseContactSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const contactId = parseContactId(req.params.contactId);
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const body = req.body as z.infer<typeof updateCaseContactSchema>;
    const contact = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(pipelineCaseContacts)
        .set({ ...body, updatedAt: new Date() })
        .where(and(
          eq(pipelineCaseContacts.companyId, companyId),
          eq(pipelineCaseContacts.caseId, caseId),
          eq(pipelineCaseContacts.id, contactId),
        ))
        .returning();
      if (!updated) return null;
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "updated",
        actor,
        payload: { action: "contact_updated", contactId },
      });
      return updated;
    });
    if (!contact) throw notFound("Contact not found");
    res.json(contact);
  });

  router.delete("/cases/:caseId/contacts/:contactId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const contactId = parseContactId(req.params.contactId);
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const removed = await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(pipelineCaseContacts)
        .where(and(
          eq(pipelineCaseContacts.companyId, companyId),
          eq(pipelineCaseContacts.caseId, caseId),
          eq(pipelineCaseContacts.id, contactId),
        ))
        .returning();
      if (!row) return null;
      await writeRouteEvent(tx, {
        companyId,
        caseId,
        type: "updated",
        actor,
        payload: { action: "contact_removed", contactId },
      });
      return row;
    });
    if (!removed) throw notFound("Contact not found");
    res.json({ deleted: true });
  });

  // Client files (GRE-1311): Evidence (the client's own material) and
  // Deliverables (what we made for them). Reads need case access; adding or
  // removing evidence also needs Work cases, like contacts. Every query is
  // scoped to the case's own company, and file content is only served by the
  // existing access-checked attachment and document routes.
  function parseSearch(query: unknown) {
    const parsed = clientFilesSearchSchema.safeParse(query);
    if (!parsed.success) throw badRequest("Invalid search", parsed.error.flatten());
    return parsed.data.q || undefined;
  }

  async function caseSummary(companyId: string, caseId: string) {
    const clients = await filesSvc.listClients(companyId, { caseId });
    if (clients.length === 0) throw notFound("Pipeline case not found");
    return clients;
  }

  router.get("/cases/:caseId/files", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const q = parseSearch(req.query);
    res.json(await filesSvc.listFiles(companyId, await caseSummary(companyId, caseId), q));
  });

  router.get("/cases/:caseId/evidence", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const q = parseSearch(req.query);
    res.json({ evidence: await filesSvc.listEvidence(companyId, [caseId], q) });
  });

  router.get("/cases/:caseId/evidence/candidates", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const q = parseSearch(req.query);
    res.json({ candidates: await filesSvc.listCandidates(companyId, caseId, q) });
  });

  router.post("/cases/:caseId/evidence", validate(createClientEvidenceSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const body = req.body as CreateClientEvidence;
    if (body.stageId) await filesSvc.assertStageOnCase(companyId, caseId, body.stageId);
    const source = await filesSvc.resolveSource(companyId, body);
    // Only someone who can read the source task may file its content here.
    if (source.sourceIssue) await assertIssueReadable(req, access, source.sourceIssue);
    const item = await filesSvc.addEvidence(
      companyId,
      caseId,
      source,
      body.note,
      actor.type === "agent"
        ? { type: "agent", agentId: actor.agentId }
        : { type: "user", userId: actor.type === "user" ? actor.userId : "board" },
    );
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "evidence_added", evidenceId: item.id, kind: item.kind },
    });
    res.status(201).json(item);
  });

  // Upload a file straight onto the client (Ben, 12 and 13 Oct): one
  // multipart `file`, with optional title, note and stageId fields. The file
  // is stored under the case and only served back through the case's own
  // access-checked content route below.
  /**
   * Read one multipart `file` (with optional title, note and stageId fields),
   * check it, and put it in storage under the case. Callers record it.
   */
  async function receiveCaseUpload(req: Request, res: Response, companyId: string, caseId: string) {
    if (!storage) throw new HttpError(503, "File storage is not available");
    try {
      await singleEvidenceUpload(req, res);
    } catch (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          throw unprocessable(`File is larger than the ${formatAttachmentSize(MAX_ATTACHMENT_BYTES)} limit`);
        }
        throw badRequest(err.message);
      }
      throw err;
    }
    const file = (req as Request & { file?: { mimetype: string; buffer: Buffer; originalname: string } }).file;
    if (!file) throw badRequest("Missing file field 'file'");
    if (file.buffer.length <= 0) throw unprocessable("The file is empty");
    const fields = uploadClientEvidenceFieldsSchema.safeParse(req.body ?? {});
    if (!fields.success) throw badRequest("Invalid upload fields", fields.error.flatten());
    const contentType = normalizeUploadAttachmentContentType({
      contentType: file.mimetype,
      originalFilename: file.originalname,
      isAllowedContentType,
    });
    if (!isAllowedContentType(contentType)) {
      throw unprocessable(`Files of type ${contentType} cannot be uploaded here`);
    }
    if (fields.data.requestId) {
      const request = await requestsSvc.get(companyId, caseId, fields.data.requestId);
      if (!request) throw notFound("Document request not found");
      fields.data.stageId = fields.data.stageId ?? request.stageId;
    }
    if (fields.data.stageId) await filesSvc.assertStageOnCase(companyId, caseId, fields.data.stageId);
    const stored = await storage.putFile({
      companyId,
      namespace: `pipeline-cases/${caseId}`,
      originalFilename: file.originalname || null,
      contentType,
      body: file.buffer,
    });
    const text = isReadableText(contentType) ? file.buffer.subarray(0, CASE_DOCUMENT_TEXT_LIMIT * 4).toString("utf8") : null;
    return { stored, fields: fields.data, text };
  }

  /** A file added to a client also goes into memory, waiting for review. Never fails the upload. */
  async function rememberUpload(
    req: Request,
    companyId: string,
    caseId: string,
    item: { id: string; title: string; note?: string | null },
    stored: { originalFilename: string | null },
    text: string | null,
  ) {
    const caseRow = await db
      .select({ title: pipelineCases.title })
      .from(pipelineCases)
      .where(and(eq(pipelineCases.id, caseId), eq(pipelineCases.companyId, companyId)))
      .then((rows) => rows[0]);
    if (!caseRow?.title) return;
    await rememberCaseDocument(memorySvc, memoryCallerFromRequest(req, companyId), {
      caseId,
      evidenceId: item.id,
      clientName: caseRow.title,
      title: item.title,
      originalFilename: stored.originalFilename,
      note: item.note ?? null,
      text,
    });
  }

  // Upload a file straight onto the client (Ben, 12 and 13 Oct): one
  // multipart `file`, with optional title, note and stageId fields. The file
  // is stored under the case and only served back through the case's own
  // access-checked content route below.
  router.post("/cases/:caseId/evidence/upload", async (req, res) => {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const { stored, fields, text } = await receiveCaseUpload(req, res, companyId, caseId);
    const item = await filesSvc.addUpload(
      companyId,
      caseId,
      stored,
      fields,
      requestActorOf(actor),
    );
    if (fields.requestId) await requestsSvc.markReceived(companyId, caseId, fields.requestId, item.id);
    await rememberUpload(req, companyId, caseId, item, stored, text);
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: {
        action: "evidence_added",
        evidenceId: item.id,
        kind: item.kind,
        ...(item.stageId ? { stageId: item.stageId } : {}),
        ...(fields.requestId ? { requestId: fields.requestId } : {}),
      },
    });
    res.status(201).json(item);
  });

  router.get("/cases/:caseId/evidence/:evidenceId/content", async (req, res, next) => {
    const caseId = req.params.caseId as string;
    const parsedId = z.string().guid().safeParse(req.params.evidenceId);
    if (!parsedId.success) throw notFound("File not found");
    const companyId = await assertCaseAccess(db, req, caseId);
    if (!storage) throw new HttpError(503, "File storage is not available");
    const upload = await filesSvc.getUpload(companyId, caseId, parsedId.data);
    if (!upload) throw notFound("File not found");

    const object = await storage.getObject(upload.companyId, upload.objectKey);
    const contentType = upload.contentType || object.contentType || "application/octet-stream";
    const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const inlineSafe = mediaType !== SVG_CONTENT_TYPE && isInlineAttachmentContentType(mediaType);
    const wantsDownload = req.query.download === "1";
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", String(upload.byteSize || object.contentLength || 0));
    res.setHeader("Cache-Control", "private, max-age=60");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!inlineSafe) res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    res.setHeader(
      "Content-Disposition",
      contentDispositionHeader(inlineSafe && !wantsDownload ? "inline" : "attachment", upload.originalFilename ?? "file"),
    );
    object.stream.on("error", (err) => next(err));
    object.stream.pipe(res);
  });

  router.delete("/cases/:caseId/evidence/:evidenceId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const parsedId = z.string().guid().safeParse(req.params.evidenceId);
    if (!parsedId.success) throw notFound("Evidence not found");
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const removed = await filesSvc.removeEvidence(companyId, caseId, parsedId.data);
    if (!removed) throw notFound("Evidence not found");
    if (removed.removedObjectKey && storage) {
      // The row is gone either way; a stored object left behind is harmless.
      await storage.deleteObject(companyId, removed.removedObjectKey).catch(() => undefined);
    }
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "evidence_removed", evidenceId: removed.id },
    });
    res.json({ deleted: true });
  });

  // Documents to collect from the client at a stage (Ben, 12 Oct). Each
  // request is met by an upload sent with its requestId; the journey lists
  // them per stage with what has arrived.
  router.post("/cases/:caseId/document-requests", validate(createClientDocumentRequestsSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const body = req.body as z.infer<typeof createClientDocumentRequestsSchema>;
    const created = await requestsSvc.create(
      companyId,
      caseId,
      { stageId: body.stageId, items: body.titles.map((title) => ({ title, note: body.note ?? null })) },
      requestActorOf(actor),
    );
    if (created.length > 0) {
      await writeRouteEvent(db, {
        companyId,
        caseId,
        type: "updated",
        actor,
        payload: { action: "documents_requested", stageId: body.stageId, titles: created.map((row) => row.title) },
      });
    }
    res.status(201).json({ created: created.length });
  });

  router.post(
    "/cases/:caseId/document-requests/standard",
    validate(addStandardClientDocumentRequestsSchema),
    async (req, res) => {
      const caseId = req.params.caseId as string;
      const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
      const { stageId } = req.body as z.infer<typeof addStandardClientDocumentRequestsSchema>;
      const created = await requestsSvc.addStandard(companyId, caseId, stageId, requestActorOf(actor));
      if (created.length > 0) {
        await writeRouteEvent(db, {
          companyId,
          caseId,
          type: "updated",
          actor,
          payload: { action: "documents_requested", stageId, titles: created.map((row) => row.title) },
        });
      }
      res.status(201).json({ created: created.length });
    },
  );

  router.delete("/cases/:caseId/document-requests/:requestId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const parsedId = z.string().guid().safeParse(req.params.requestId);
    if (!parsedId.success) throw notFound("Document request not found");
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const removed = await requestsSvc.remove(companyId, caseId, parsedId.data);
    if (!removed) throw notFound("Document request not found");
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "document_request_removed", requestId: removed.id, title: removed.title },
    });
    res.json({ deleted: true });
  });

  // Client journey by stage (GRE-1473): each stage lists its templates and the
  // deliverables filed under it. Reads need case access; filing, moving,
  // flagging or removing a deliverable also needs Work cases, like evidence.
  // The portal view returns only what the client may see: client-facing,
  // final deliverables of completed stages, with outcome fields only.
  function parseJourneyLinkId(value: unknown) {
    const parsed = z.string().guid().safeParse(value);
    if (!parsed.success) throw notFound("Stage deliverable not found");
    return parsed.data;
  }

  router.get("/cases/:caseId/journey", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    res.json(await journeySvc.journey(companyId, caseId));
  });

  router.get("/cases/:caseId/portal", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    res.json(await journeySvc.portal(companyId, caseId));
  });

  // The client's NDA (board only): required, accepted or suspended with a
  // reason. Client-labelled deliverables reach the portal once it is accepted
  // or suspended; public ones do not need it. The older { accepted } body
  // still works.
  router.put("/cases/:caseId/nda", validate(setCaseNdaSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    if (req.actor.type !== "board") throw forbidden("Only board users can change a client's NDA");
    const input = resolveSetCaseNda(req.body as SetCaseNda);
    const result = await journeySvc.setNda(companyId, caseId, input, req.actor.userId ?? null);
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor: actorForMutation(req),
      payload: {
        action: input.status === "accepted" ? "nda_accepted" : input.status === "suspended" ? "nda_suspended" : "nda_cleared",
        ...(input.reason ? { reason: input.reason } : {}),
      },
    });
    res.json(result);
  });

  // The signed NDA (Ben, 8 Oct): the client signs the PDF and sends it back.
  // Uploading it files it in the client's evidence and marks the NDA
  // accepted in one step. Board only, like the status itself.
  router.post("/cases/:caseId/nda/signed", async (req, res) => {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    if (req.actor.type !== "board") throw forbidden("Only board users can change a client's NDA");
    const { stored, fields, text } = await receiveCaseUpload(req, res, companyId, caseId);
    const item = await filesSvc.addUpload(
      companyId,
      caseId,
      stored,
      { ...fields, title: fields.title ?? `Signed NDA (${stored.originalFilename ?? "file"})` },
      { type: "user", userId: req.actor.userId ?? "board" },
    );
    await rememberUpload(req, companyId, caseId, item, stored, text);
    const result = await journeySvc.setNda(
      companyId,
      caseId,
      { status: "accepted", reason: null, signedEvidenceId: item.id },
      req.actor.userId ?? null,
    );
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "nda_accepted", evidenceId: item.id, signedDocument: true },
    });
    res.status(201).json({ ...result, evidence: item });
  });

  // The engagement pack (Ben, 8 and 12 Oct): it goes out after the NDA is
  // accepted or suspended, and the client accepts it. Board only, like the
  // NDA. Uploading the pack marks it sent; uploading the client's signed
  // acceptance marks it accepted.
  router.put("/cases/:caseId/engagement", validate(setCaseEngagementSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    if (req.actor.type !== "board") throw forbidden("Only board users can change a client's engagement pack");
    const { status } = req.body as SetCaseEngagement;
    const result = await journeySvc.setEngagement(companyId, caseId, { status }, req.actor.userId ?? null);
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor: actorForMutation(req),
      payload: { action: `engagement_${status}` },
    });
    res.json(result);
  });

  async function receiveEngagementFile(req: Request, res: Response, step: "pack" | "acceptance") {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    if (req.actor.type !== "board") throw forbidden("Only board users can change a client's engagement pack");
    // Refuse before the file is stored, so a blocked upload leaves nothing behind.
    await journeySvc.assertNdaCleared(companyId, caseId);
    const { stored, fields, text } = await receiveCaseUpload(req, res, companyId, caseId);
    const label = step === "pack" ? "Engagement pack" : "Signed engagement acceptance";
    const item = await filesSvc.addUpload(
      companyId,
      caseId,
      stored,
      { ...fields, title: fields.title ?? `${label} (${stored.originalFilename ?? "file"})` },
      { type: "user", userId: req.actor.userId ?? "board" },
    );
    await rememberUpload(req, companyId, caseId, item, stored, text);
    const result = await journeySvc.setEngagement(
      companyId,
      caseId,
      step === "pack"
        ? { status: "sent", packEvidenceId: item.id }
        : { status: "accepted", acceptanceEvidenceId: item.id },
      req.actor.userId ?? null,
    );
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: step === "pack" ? "engagement_sent" : "engagement_accepted", evidenceId: item.id },
    });
    res.status(201).json({ ...result, evidence: item });
  }

  router.post("/cases/:caseId/engagement/pack", (req, res) => receiveEngagementFile(req, res, "pack"));
  router.post("/cases/:caseId/engagement/acceptance", (req, res) => receiveEngagementFile(req, res, "acceptance"));

  // The online acceptance link (John's yes, 16 Oct): a page the client opens
  // without signing in to read the pack and accept it. Board only. The link is
  // returned once; a new one revokes the old.
  router.post("/cases/:caseId/engagement/online-link", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    if (req.actor.type !== "board") throw forbidden("Only board users can share a client's engagement pack");
    const created = await acceptanceSvc.create(companyId, caseId, req.actor.userId ?? null);
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor: actorForMutation(req),
      payload: { action: "engagement_online_link_created", linkId: created.link.id },
    });
    const base = (publicBaseUrl?.trim() || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
    const body: CreateClientAcceptanceLinkResponse = { url: `${base}${created.path}`, path: created.path, link: created.link };
    res.status(201).json(body);
  });

  router.delete("/cases/:caseId/engagement/online-link", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    if (req.actor.type !== "board") throw forbidden("Only board users can share a client's engagement pack");
    const revoked = await acceptanceSvc.revoke(companyId, caseId);
    if (!revoked) throw notFound("No open link for this client");
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor: actorForMutation(req),
      payload: { action: "engagement_online_link_revoked" },
    });
    res.status(204).end();
  });

  router.post("/cases/:caseId/journey/deliverables", validate(createClientJourneyDeliverableSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const body = req.body as CreateClientJourneyDeliverable;
    const link = await journeySvc.fileDeliverable(
      companyId,
      caseId,
      body,
      actor.type === "agent"
        ? { type: "agent", agentId: actor.agentId }
        : { type: "user", userId: actor.type === "user" ? actor.userId : "board" },
    );
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "stage_deliverable_filed", linkId: link.id, stageId: link.stageId, clientFacing: link.clientFacing },
    });
    res.status(201).json(link);
  });

  router.patch("/cases/:caseId/journey/deliverables/:linkId", validate(updateClientJourneyDeliverableSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const linkId = parseJourneyLinkId(req.params.linkId);
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const body = req.body as UpdateClientJourneyDeliverable;
    const link = await journeySvc.updateLink(companyId, caseId, linkId, body);
    if (!link) throw notFound("Stage deliverable not found");
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "stage_deliverable_updated", linkId, stageId: link.stageId, clientFacing: link.clientFacing },
    });
    res.json(link);
  });

  router.delete("/cases/:caseId/journey/deliverables/:linkId", async (req, res) => {
    const caseId = req.params.caseId as string;
    const linkId = parseJourneyLinkId(req.params.linkId);
    const { companyId, actor } = await assertCaseContactWriteAccess(req, caseId);
    const removed = await journeySvc.removeLink(companyId, caseId, linkId);
    if (!removed) throw notFound("Stage deliverable not found");
    await writeRouteEvent(db, {
      companyId,
      caseId,
      type: "updated",
      actor,
      payload: { action: "stage_deliverable_removed", linkId },
    });
    res.json({ deleted: true });
  });

  // Agents look up client files by client or by project, with a name search.
  router.get("/companies/:companyId/client-files", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertPipelineCompanyAccess(req, companyId);
    const parsed = clientFilesQuerySchema.safeParse(req.query);
    if (!parsed.success) throw badRequest("Give caseId or projectId", parsed.error.flatten());
    const { caseId, projectId, q } = parsed.data;
    if (projectId) {
      const project = await db
        .select({ id: projects.id, companyId: projects.companyId })
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.companyId, companyId)))
        .limit(1)
        .then((rows) => rows[0] ?? null);
      if (!project) throw notFound("Project not found");
      await assertProjectReadable(req, access, project);
    }
    const clients = await filesSvc.listClients(companyId, { caseId, projectId });
    if (caseId && clients.length === 0) throw notFound("Pipeline case not found");
    res.json(await filesSvc.listFiles(companyId, clients, q || undefined));
  });

  router.get("/cases/:caseId/events", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const pagination = parseCaseEventsQuery(req.query);
    res.json(await svc.listCaseEventsPage(companyId, caseId, pagination));
  });

  router.get("/cases/:caseId/children/tree", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    res.json(await getCaseChildrenTree(db, companyId, caseId));
  });

  router.get("/cases/:caseId/rollup", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    res.json(await svc.getCaseRollup(companyId, caseId));
  });

  router.get("/cases/:caseId/context-pack", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const detail = await getCaseDetail(db, companyId, caseId);
    const [events, outputs, childOutcomes] = await Promise.all([
      svc.listCaseEventsPage(companyId, caseId, {
        limit: PIPELINE_CONTEXT_PACK_EVENT_LIMIT,
        order: "desc",
      }),
      outputsSvc.listCaseOutputs(companyId, caseId),
      getChildOutcomeSummaries(db, companyId, caseId),
    ]);
    const outputSummaries = summarizePipelineCaseOutputsForContext(outputs);
    res.json({
      case: {
        id: detail.case.id,
        caseKey: detail.case.caseKey,
        title: detail.case.title,
        version: detail.case.version,
        untrustedContent: {
          summary: detail.case.summary,
          fields: detail.case.fields,
        },
      },
      stage: detail.stage,
      allowedTransitions: detail.allowedNextStages,
      linkedIssues: detail.links,
      blockers: detail.blockers,
      childOutcomes,
      outputSummaries,
      events: [...events.items].reverse(),
    });
  });

  router.get("/cases/:caseId/automation/retry-plan", async (req, res) => {
    const caseId = req.params.caseId as string;
    const query = retryAutomationQuerySchema.parse(req.query);
    const companyId = await assertCaseAccess(db, req, caseId);
    const plan = await svc.getAutomationRetryPlan({
      companyId,
      caseId,
      scope: query.scope,
      targetStageId: query.targetStageId,
    });
    if (plan.targetStage) {
      await assertStageAutomationTargetWriteAccess(db, req, { access, companyId, stage: plan.targetStage });
    }
    res.json(plan);
  });

  router.post("/cases/:caseId/automation/retry", validate(pipelineAutomationRetryRequestSchema), async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    const actor = actorForMutation(req);
    const plan = await svc.getAutomationRetryPlan({
      companyId,
      caseId,
      scope: req.body.scope,
      targetStageId: req.body.targetStageId,
    });
    if (plan.targetStage) {
      await assertStageAutomationTargetWriteAccess(db, req, { access, companyId, stage: plan.targetStage });
    }
    res.json(await svc.retryStageAutomation({
      companyId,
      caseId,
      scope: req.body.scope,
      targetStageId: req.body.targetStageId,
      expectedVersion: req.body.expectedVersion,
      cleanup: req.body.cleanup,
      actor,
    }));
  });

  router.post("/cases/:caseId/automations/:automationId/retry", async (req, res) => {
    const caseId = req.params.caseId as string;
    const automationId = req.params.automationId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    await assertCurrentStageAutomationTargetWriteAccess(db, req, { access, companyId, caseId, automationId });
    const actor = actorForMutation(req);
    res.json(await svc.retryAutomation({ companyId, caseId, automationId, actor }));
  });

  router.post("/cases/:caseId/automation/current-stage/rerun", async (req, res) => {
    const caseId = req.params.caseId as string;
    const companyId = await assertCaseAccess(db, req, caseId);
    await assertCurrentStageAutomationTargetWriteAccess(db, req, { access, companyId, caseId });
    const actor = actorForMutation(req);
    res.json(await svc.rerunCurrentStageAutomation({ companyId, caseId, actor }));
  });

  return router;
}

async function getCaseDetail(db: Db, companyId: string, caseId: string) {
  const row = await db
    .select({ case: pipelineCases, stage: pipelineStages, pipeline: pipelines })
    .from(pipelineCases)
    .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
    .innerJoin(pipelines, eq(pipelineCases.pipelineId, pipelines.id))
    .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.id, caseId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!row) throw notFound("Pipeline case not found");
  const parentCasePromise = row.case.parentCaseId
    ? db
      .select({ case: pipelineCases, stage: pipelineStages, pipeline: pipelines })
      .from(pipelineCases)
      .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
      .innerJoin(pipelines, eq(pipelineCases.pipelineId, pipelines.id))
      .where(and(
        eq(pipelineCases.companyId, companyId),
        eq(pipelineCases.id, row.case.parentCaseId),
        eq(pipelines.companyId, companyId),
      ))
      .limit(1)
      .then((rows) => rows[0] ?? null)
    : Promise.resolve(null);
  const [
    allowedNextStages,
    links,
    blockers,
    blocks,
    childrenCounts,
    activeWorkByCase,
    descendantActiveWorkCounts,
    parentCase,
    conversationSource,
    liveness,
    builtFromAutomation,
  ] = await Promise.all([
    db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, row.case.pipelineId)).orderBy(asc(pipelineStages.position)),
    db.select().from(pipelineCaseIssueLinks).where(and(eq(pipelineCaseIssueLinks.companyId, companyId), eq(pipelineCaseIssueLinks.caseId, caseId))),
    db.select().from(pipelineCaseBlockers).where(and(eq(pipelineCaseBlockers.companyId, companyId), eq(pipelineCaseBlockers.caseId, caseId))),
    db.select().from(pipelineCaseBlockers).where(and(eq(pipelineCaseBlockers.companyId, companyId), eq(pipelineCaseBlockers.blockedByCaseId, caseId))),
    getDirectChildrenSummary(db, companyId, caseId),
    loadActiveWorkForCases(db, companyId, [caseId]),
    loadDescendantActiveWorkCountsForCases(db, companyId, [caseId]),
    parentCasePromise,
    resolvePipelineCaseConversationSource(db, companyId, caseId),
    derivePipelineCaseLiveness(db, companyId, row),
    loadBuiltFromAutomation(db, companyId, row.case),
  ]);
  return {
    ...row,
    // Derived, invisible: a case's "type" is simply which pipeline it lives in.
    // Used internally for display and ingest sanity-checks; not a user field.
    caseType: deriveCaseType(row.pipeline),
    allowedNextStages,
    links,
    blockers,
    blocks,
    childrenSummary: {
      childCount: childrenCounts.total,
      terminalChildCount: childrenCounts.done + childrenCounts.dropped,
      loadedChildren: childrenCounts.total,
      descendantActiveWorkCount: descendantActiveWorkCounts.get(caseId) ?? 0,
      ...childrenCounts,
    },
    activeWork: activeWorkByCase.get(caseId) ?? null,
    liveness,
    conversationSource,
    builtFromAutomation,
    parentCase,
    pendingSuggestion: row.case.pendingSuggestion,
  };
}

function stageAutomationId(stage: typeof pipelineStages.$inferSelect) {
  const config = stage.config && typeof stage.config === "object" && !Array.isArray(stage.config)
    ? stage.config as PipelineStageConfig
    : null;
  const onEnter = config?.onEnter;
  if (!onEnter || onEnter.type !== "run_routine" || !onEnter.routineId) return null;
  return typeof onEnter.id === "string" ? onEnter.id : `${stage.id}:on_enter`;
}

async function loadBuiltFromAutomation(
  db: Db,
  companyId: string,
  caseRow: typeof pipelineCases.$inferSelect,
) {
  if (!caseRow.automationAttemptId) return null;
  const row = await db
    .select({
      execution: pipelineAutomationExecutions,
      sourceCase: pipelineCases,
      sourcePipeline: pipelines,
      routine: routines,
    })
    .from(pipelineAutomationExecutions)
    .innerJoin(pipelineCases, and(
      eq(pipelineCases.companyId, companyId),
      eq(pipelineCases.id, pipelineAutomationExecutions.caseId),
    ))
    .innerJoin(pipelines, and(
      eq(pipelines.companyId, companyId),
      eq(pipelines.id, pipelineCases.pipelineId),
    ))
    .innerJoin(routines, and(
      eq(routines.companyId, companyId),
      eq(routines.id, pipelineAutomationExecutions.routineId),
    ))
    .where(and(
      eq(pipelineAutomationExecutions.companyId, companyId),
      eq(pipelineAutomationExecutions.id, caseRow.automationAttemptId),
    ))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!row) return null;

  const stages = await db
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.pipelineId, row.sourcePipeline.id));
  const stage = stages.find((candidate) => stageAutomationId(candidate) === row.execution.automationId) ?? null;

  return {
    execution: {
      id: row.execution.id,
      automationId: row.execution.automationId,
      status: row.execution.status,
    },
    routine: {
      id: row.routine.id,
      title: row.routine.title,
    },
    pipeline: {
      id: row.sourcePipeline.id,
      key: row.sourcePipeline.key,
      name: row.sourcePipeline.name,
    },
    stage: stage
      ? {
        id: stage.id,
        key: stage.key,
        name: stage.name,
        kind: stage.kind,
      }
      : null,
    case: {
      id: row.sourceCase.id,
      caseKey: row.sourceCase.caseKey,
      title: row.sourceCase.title,
      pipelineId: row.sourceCase.pipelineId,
    },
  };
}

function isLiveIssueStatus(status: string) {
  return status === "todo" || status === "in_progress" || status === "in_review";
}

function isWaitingIssueStatus(status: string) {
  return status === "backlog" || status === "todo" || status === "in_review";
}

function summarizeLinkedIssue(issue: typeof issueRows.$inferSelect) {
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    status: issue.status,
  };
}

function readBreakdownRequestKeys(payload: unknown): string[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const keys = (payload as Record<string, unknown>).requestKeys;
  if (!Array.isArray(keys)) return [];
  return [...new Set(keys.filter((key): key is string => typeof key === "string" && key.trim().length > 0))];
}

function readStageBreakdownConfig(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  const raw = (config as Record<string, unknown>).breakdown;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function stageHasChildrenTerminalGate(config: unknown) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return false;
  const record = config as Record<string, unknown>;
  return record.requireChildrenTerminal === true ||
    (typeof record.autoAdvanceOnChildrenTerminal === "string" && record.autoAdvanceOnChildrenTerminal.trim().length > 0);
}

function readStageAutomationId(stage: typeof pipelineStages.$inferSelect) {
  if (!stage.config || typeof stage.config !== "object" || Array.isArray(stage.config)) return null;
  const onEnterValue = (stage.config as Record<string, unknown>).onEnter;
  if (!onEnterValue || typeof onEnterValue !== "object" || Array.isArray(onEnterValue)) return null;
  const onEnter = onEnterValue as Record<string, unknown>;
  const rawId = typeof onEnter.id === "string" ? onEnter.id.trim() : "";
  const routineId = typeof onEnter.routineId === "string" ? onEnter.routineId.trim() : "";
  if (onEnter.type !== "run_routine" || routineId.length === 0) return null;
  return rawId.length > 0 ? rawId : `${stage.id}:on_enter`;
}

function readStageAutomationTargetPipelineId(stage: typeof pipelineStages.$inferSelect) {
  if (!readStageAutomationId(stage)) return null;
  const breakdown = readStageBreakdownConfig(stage.config);
  const targetPipelineId = typeof breakdown?.targetPipelineId === "string" ? breakdown.targetPipelineId.trim() : "";
  return targetPipelineId.length > 0 ? targetPipelineId : null;
}

async function assertStageAutomationTargetWriteAccess(
  db: Db,
  req: Request,
  input: {
    access: ReturnType<typeof accessService>;
    companyId: string;
    stage: { id: string };
  },
) {
  const stage = await db
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.id, input.stage.id))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!stage) throw notFound("Pipeline stage not found");
  const targetPipelineId = readStageAutomationTargetPipelineId(stage);
  if (!targetPipelineId) return;
  await assertPipelineWriteAccess(req, {
    access: input.access,
    companyId: input.companyId,
    pipelineId: targetPipelineId,
  });
}

async function assertCurrentStageAutomationTargetWriteAccess(
  db: Db,
  req: Request,
  input: {
    access: ReturnType<typeof accessService>;
    companyId: string;
    caseId: string;
    automationId?: string;
  },
) {
  const row = await db
    .select({ stage: pipelineStages })
    .from(pipelineCases)
    .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
    .where(and(eq(pipelineCases.companyId, input.companyId), eq(pipelineCases.id, input.caseId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (!row) throw notFound("Pipeline case not found");

  const currentAutomationId = readStageAutomationId(row.stage);
  if (input.automationId && currentAutomationId !== input.automationId) return;

  const targetPipelineId = readStageAutomationTargetPipelineId(row.stage);
  if (!targetPipelineId) return;

  await assertPipelineWriteAccess(req, {
    access: input.access,
    companyId: input.companyId,
    pipelineId: targetPipelineId,
  });
}

function parsePermissionPreflightFingerprint(fingerprint: string | null) {
  if (!fingerprint) return null;
  const parts = fingerprint.split(":");
  if (parts.length < 7) return null;
  const caseId = parts[0];
  const stageId = parts[1];
  const targetPipelineId = parts[parts.length - 4];
  const principalId = parts[parts.length - 3];
  const permissionKey = parts.slice(parts.length - 2).join(":");
  const automationId = parts.slice(2, parts.length - 4).join(":");
  if (!caseId || !stageId || !automationId || !targetPipelineId || !principalId || !permissionKey) return null;
  return { caseId, stageId, automationId, targetPipelineId, principalId, permissionKey };
}

async function latestBreakdownCreatedEvent(db: Db, companyId: string, caseId: string) {
  return db
    .select()
    .from(pipelineCaseEvents)
    .where(and(
      eq(pipelineCaseEvents.companyId, companyId),
      eq(pipelineCaseEvents.caseId, caseId),
      eq(pipelineCaseEvents.type, "updated"),
      sql`${pipelineCaseEvents.payload}->>'kind' = 'breakdown_created'`,
    ))
    .orderBy(desc(pipelineCaseEvents.createdAt), desc(pipelineCaseEvents.id))
    .limit(1)
    .then((rows) => rows[0] ?? null);
}

async function derivePipelineCaseLiveness(
  db: Db,
  companyId: string,
  row: { case: typeof pipelineCases.$inferSelect; stage: typeof pipelineStages.$inferSelect },
): Promise<PipelineCaseLiveness> {
  if (row.case.terminalKind) {
    return {
      state: "terminal",
      reason: "terminal",
      message: `Pipeline item is terminal (${row.case.terminalKind}).`,
    };
  }

  if (row.case.leaseToken && row.case.leaseExpiresAt && row.case.leaseExpiresAt.getTime() > Date.now()) {
    return {
      state: "live",
      reason: "lease_active",
      message: "Pipeline item has an active lease.",
    };
  }

  const blockerCase = await db
    .select({
      id: pipelineCases.id,
      title: pipelineCases.title,
      terminalKind: pipelineCases.terminalKind,
    })
    .from(pipelineCaseBlockers)
    .innerJoin(pipelineCases, eq(pipelineCaseBlockers.blockedByCaseId, pipelineCases.id))
    .where(and(
      eq(pipelineCaseBlockers.companyId, companyId),
      eq(pipelineCaseBlockers.caseId, row.case.id),
      or(isNull(pipelineCases.terminalKind), ne(pipelineCases.terminalKind, "done")),
    ))
    .orderBy(asc(pipelineCases.createdAt))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (blockerCase) {
    return {
      state: "blocked",
      reason: "case_blocked",
      message: `Pipeline item is blocked by "${blockerCase.title}".`,
      blocker: {
        caseId: blockerCase.id,
        title: blockerCase.title,
        terminalKind: blockerCase.terminalKind,
      },
    };
  }

  const linkedIssues = await db
    .select({ link: pipelineCaseIssueLinks, issue: issueRows })
    .from(pipelineCaseIssueLinks)
    .innerJoin(issueRows, eq(pipelineCaseIssueLinks.issueId, issueRows.id))
    .where(and(
      eq(pipelineCaseIssueLinks.companyId, companyId),
      eq(pipelineCaseIssueLinks.caseId, row.case.id),
      inArray(pipelineCaseIssueLinks.role, ["automation", "work"]),
      eq(issueRows.companyId, companyId),
      isNull(issueRows.hiddenAt),
    ))
    .orderBy(desc(issueRows.updatedAt), desc(pipelineCaseIssueLinks.createdAt));
  const blockedIssue = linkedIssues.find(({ issue }) => issue.status === "blocked");
  if (blockedIssue) {
    const blocker = await db
      .select({
        id: issueRows.id,
        identifier: issueRows.identifier,
        title: issueRows.title,
        status: issueRows.status,
      })
      .from(issueRelations)
      .innerJoin(issueRows, eq(issueRelations.issueId, issueRows.id))
      .where(and(
        eq(issueRelations.companyId, companyId),
        eq(issueRelations.type, "blocks"),
        eq(issueRelations.relatedIssueId, blockedIssue.issue.id),
      ))
      .orderBy(asc(issueRows.title))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    return {
      state: "blocked",
      reason: "linked_issue_blocked",
      message: `Linked ${blockedIssue.link.role} task is blocked.`,
      issue: summarizeLinkedIssue(blockedIssue.issue),
      blocker: blocker
        ? { issueId: blocker.id, title: blocker.title, status: blocker.status }
        : null,
    };
  }
  const activeIssue = linkedIssues.find(({ issue }) => issue.status === "in_progress");
  if (activeIssue) {
    return {
      state: "live",
      reason: "linked_issue_active",
      message: `Linked ${activeIssue.link.role} task is in progress.`,
      issue: summarizeLinkedIssue(activeIssue.issue),
    };
  }
  const waitingIssue = linkedIssues.find(({ issue }) => isWaitingIssueStatus(issue.status));
  if (waitingIssue) {
    return {
      state: isLiveIssueStatus(waitingIssue.issue.status) ? "waiting" : "attention",
      reason: "linked_issue_waiting",
      message: `Linked ${waitingIssue.link.role} task is ${waitingIssue.issue.status}.`,
      issue: summarizeLinkedIssue(waitingIssue.issue),
    };
  }

  const latestAutomation = await db
    .select()
    .from(pipelineAutomationExecutions)
    .where(and(
      eq(pipelineAutomationExecutions.companyId, companyId),
      eq(pipelineAutomationExecutions.caseId, row.case.id),
    ))
    .orderBy(desc(pipelineAutomationExecutions.updatedAt), desc(pipelineAutomationExecutions.createdAt))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (latestAutomation?.status === "failed") {
    const fingerprint = latestAutomation.error?.startsWith("permission_preflight_failed:")
      ? latestAutomation.error.slice("permission_preflight_failed:".length)
      : null;
    const parsedFingerprint = parsePermissionPreflightFingerprint(fingerprint);
    if (parsedFingerprint?.permissionKey === "pipelines:write") {
      const decision = await authorizationService(db).decide({
        actor: {
          type: "agent",
          agentId: parsedFingerprint.principalId,
          companyId,
          source: "agent_key",
        },
        action: "pipelines:write",
        resource: { type: "company", companyId },
        scope: { pipelineId: parsedFingerprint.targetPipelineId },
      });
      if (decision.allowed) {
        return {
          state: "attention",
          reason: "automation_failed",
          message: "Pipeline automation permission has been restored; retry the failed automation ledger.",
          automation: {
            automationId: latestAutomation.automationId,
            routineId: latestAutomation.routineId,
            executionId: latestAutomation.id,
            error: latestAutomation.error,
            fingerprint,
          },
        };
      }
    }
    return {
      state: fingerprint ? "blocked" : "attention",
      reason: fingerprint ? "permission_preflight_failed" : "automation_failed",
      message: fingerprint
        ? "Pipeline automation is blocked until the configured assignee can write to the target pipeline."
        : "Pipeline automation failed and needs retry or recovery.",
      automation: {
        automationId: latestAutomation.automationId,
        routineId: latestAutomation.routineId,
        executionId: latestAutomation.id,
        error: latestAutomation.error,
        fingerprint,
      },
    };
  }

  const breakdownConfig = readStageBreakdownConfig(row.stage.config);
  if (breakdownConfig) {
    const breakdownEvent = await latestBreakdownCreatedEvent(db, companyId, row.case.id);
    if (!breakdownEvent) {
      return {
        state: "attention",
        reason: "breakdown_pending",
        message: "Breakdown stage has not recorded breakdown_created evidence yet.",
      };
    }
    const expectedRequestKeys = readBreakdownRequestKeys(breakdownEvent.payload);
    const createdRows = expectedRequestKeys.length > 0
      ? await db
        .select({ requestKey: pipelineCases.requestKey })
        .from(pipelineCases)
        .where(and(
          eq(pipelineCases.companyId, companyId),
          eq(pipelineCases.parentCaseId, row.case.id),
          inArray(pipelineCases.requestKey, expectedRequestKeys),
          isNull(pipelineCases.hiddenFromBoardAt),
        ))
      : [];
    const createdRequestKeys = [...new Set(createdRows
      .map((child) => child.requestKey)
      .filter((key): key is string => typeof key === "string"))];
    const missingRequestKeys = expectedRequestKeys.filter((key) => !createdRequestKeys.includes(key));
    if (missingRequestKeys.length > 0) {
      return {
        state: "blocked",
        reason: "breakdown_incomplete",
        message: "Breakdown evidence does not match created child cases.",
        breakdown: { expectedRequestKeys, createdRequestKeys, missingRequestKeys },
      };
    }
    const waitForPieces = breakdownConfig.waitForPieces === true;
    if (waitForPieces && row.case.childCount !== row.case.terminalChildCount) {
      return {
        state: "waiting",
        reason: "children_waiting",
        message: "Pipeline item is waiting for child items to finish.",
        breakdown: { expectedRequestKeys, createdRequestKeys, missingRequestKeys: [] },
      };
    }
  }

  if (stageHasChildrenTerminalGate(row.stage.config) && row.case.childCount !== row.case.terminalChildCount) {
    return {
      state: "waiting",
      reason: "children_waiting",
      message: "Pipeline item is waiting for child items to finish.",
    };
  }

  if (row.stage.kind === "review") {
    return {
      state: "waiting",
      reason: "review_waiting",
      message: "Pipeline item is waiting for stage review.",
    };
  }

  return {
    state: "attention",
    reason: "no_action_path",
    message: "No lease, linked work, blocker, automation retry, review, or breakdown action path is visible.",
  };
}

function buildCaseContextMarkdown(
  detail: Awaited<ReturnType<typeof getCaseDetail>>,
  bodyDocumentContext?: Awaited<ReturnType<typeof loadPipelineConversationBodyDocumentContext>> | null,
  outputSummaries?: ReturnType<typeof summarizePipelineCaseOutputsForContext> | null,
) {
  const bodyDocumentMarkdown = formatPipelineConversationBodyDocumentContextMarkdown(bodyDocumentContext ?? null);
  const outputMarkdown = formatPipelineCaseOutputContextMarkdown(outputSummaries ?? null);
  return [
    "## Pipeline Case Context",
    "",
    "## Conversation Instructions",
    "",
    "This task is the conversation thread for the linked pipeline item.",
    "Treat user comments in this thread as feedback on that pipeline item unless the user explicitly says otherwise.",
    "Iterate the pipeline item body document unless the user explicitly asks for item metadata, stage changes, or follow-up work.",
    "Inspect connected documents and outputs when present; if feedback affects a connected document, revise it too so the item and supporting documents stay in sync.",
    "Editing this discussion task itself is not the primary deliverable unless the user specifically requests it.",
    "",
    bodyDocumentMarkdown,
    bodyDocumentMarkdown ? "" : null,
    outputMarkdown,
    outputMarkdown ? "" : null,
    "## Pipeline Item Context",
    "",
    `Item: ${detail.case.title}`,
    `Pipeline: ${detail.pipeline.name} (${detail.pipeline.key})`,
    `Stage: ${detail.stage.name} (${detail.stage.key}, ${detail.stage.kind})`,
    `Item link: /PAP/pipelines/${detail.pipeline.id}/items/${detail.case.id}`,
    "",
    "```json",
    JSON.stringify({
      pipeline: {
        id: detail.pipeline.id,
        key: detail.pipeline.key,
        name: detail.pipeline.name,
      },
      case: {
        id: detail.case.id,
        caseKey: detail.case.caseKey,
        title: detail.case.title,
        version: detail.case.version,
        untrustedContent: {
          summary: detail.case.summary,
          fields: detail.case.fields,
        },
      },
      stage: {
        id: detail.stage.id,
        key: detail.stage.key,
        name: detail.stage.name,
        kind: detail.stage.kind,
      },
    }, null, 2),
    "```",
  ].filter((line) => line !== null).join("\n");
}

async function getChildOutcomeSummaries(db: Db, companyId: string, caseId: string) {
  const children = await db
    .select({ case: pipelineCases, stage: pipelineStages, pipeline: pipelines })
    .from(pipelineCases)
    .innerJoin(pipelineStages, eq(pipelineCases.stageId, pipelineStages.id))
    .innerJoin(pipelines, eq(pipelineCases.pipelineId, pipelines.id))
    .where(and(eq(pipelineCases.companyId, companyId), eq(pipelineCases.parentCaseId, caseId)))
    .orderBy(asc(pipelineCases.createdAt));
  if (children.length === 0) return [];

  const childIds = children.map((row) => row.case.id);
  const reviewEvents = await db
    .select()
    .from(pipelineCaseEvents)
    .where(and(
      eq(pipelineCaseEvents.companyId, companyId),
      inArray(pipelineCaseEvents.caseId, childIds),
      eq(pipelineCaseEvents.type, "review_decided"),
    ))
    .orderBy(desc(pipelineCaseEvents.createdAt), desc(pipelineCaseEvents.id));
  const latestReviewByCaseId = new Map<string, typeof pipelineCaseEvents.$inferSelect>();
  for (const event of reviewEvents) {
    if (!latestReviewByCaseId.has(event.caseId)) latestReviewByCaseId.set(event.caseId, event);
  }

  return children.map((row) => {
    const review = latestReviewByCaseId.get(row.case.id);
    const reviewPayload = review?.payload && typeof review.payload === "object" && !Array.isArray(review.payload)
      ? review.payload as Record<string, unknown>
      : {};
    const decision = typeof reviewPayload.decision === "string" ? reviewPayload.decision : null;
    const reason = typeof reviewPayload.reason === "string" ? reviewPayload.reason : null;
    return {
      id: row.case.id,
      caseKey: row.case.caseKey,
      title: row.case.title,
      href: `/pipelines/${row.pipeline.id}/items/${row.case.id}`,
      pipeline: { id: row.pipeline.id, key: row.pipeline.key, name: row.pipeline.name },
      stage: { id: row.stage.id, key: row.stage.key, name: row.stage.name, kind: row.stage.kind },
      status: row.case.terminalKind ? "terminal" : "open",
      terminalKind: row.case.terminalKind,
      approved: decision === "approve" ? true : row.case.terminalKind === "done" ? true : null,
      rejected: decision === "reject" ? true : row.case.terminalKind === "cancelled" ? true : null,
      reason,
    };
  });
}
