import { experimentalApiMetadata } from "./experimental-api-metadata.js";
import {
  experimentalApiPaths,
  experimentalApiQueries,
} from "./experimental-api-paths.js";
import { Router } from "express";
import type { DeploymentMode } from "@greatstone/shared";
import { unauthorized } from "../errors.js";
import { markTourSeenSchema } from "./tour-dismissals.js";
import { issueReviewOverrideFieldsSchema } from "../services/review-override.js";
import { z } from "zod";
import {
  createAiConnectionSchema,
  createMemberTeamSchema,
  updateMemberTeamSchema,
  aiConnectionLoginIntentSchema,
  localAiConnectionSchema,
  localAiLoginStartSchema,
  emailEndpointSetupSchema,
  emailConnectionSchema,
  emailSendSchema,
  slackToolCallSchema,
  slackSearchConfigSchema,
  // Agent
  AGENT_PALETTE_IDS,
  AGENT_AVATAR_SIZES,
  CHARACTER_STATES,
  agentAppearanceSchema,
  createAgentSchema,
  createAgentHireSchema,
  updateAgentSchema,
  updateAgentPermissionsSchema,
  addAgentProjectAccessSchema,
  updateAgentInstructionsPathSchema,
  updateAgentInstructionsBundleSchema,
  upsertAgentInstructionsFileSchema,
  createAgentKeySchema,
  builtInAgentEmptyMutationSchema,
  builtInAgentProvisionSchema,
  generateSummarySlotSchema,
  writeSummarySlotSchema,
  createStatusCardSchema,
  patchStatusCardSchema,
  refreshStatusCardSchema,
  writeStatusCardQuerySchema,
  writeStatusCardSummarySchema,
  wakeAgentSchema,
  resetAgentSessionSchema,
  agentSkillSyncSchema,
  testAdapterEnvironmentSchema,
  // Issue
  createIssueSchema,
  updateIssueSchema,
  stalledReviewDecisionSchema,
  createIssueLabelSchema,
  addIssueCommentSchema,
  checkoutIssueSchema,
  listIssueRelatedWorkQuerySchema,
  linkIssueApprovalSchema,
  setIssueTypingSchema,
  createIssueWorkProductSchema,
  updateIssueWorkProductSchema,
  createDeliverableSchema,
  markDeliverableSchema,
  moveDeliverableSchema,
  buildsQuerySchema,
  prototypesQuerySchema,
  setIssueBuildSchema,
  setPrototypeStatusSchema,
  setPrototypeVisibilitySchema,
  createGeneratedImageSchema,
  createGeneratedImageVariationsSchema,
  updateGeneratedImageCoverSchema,
  updateGeneratedImageFavouriteSchema,
  updateGeneratedVideoFavouriteSchema,
  updateHiggsfieldPlanSettingsSchema,
  generatedImagesQuerySchema,
  generatedVideosQuerySchema,
  createMotionStudySchema,
  importMotionStudiesSchema,
  motionStudiesQuerySchema,
  resolveMotionStudyProposalSchema,
  updateMotionStudySchema,
  createGeneratedVideoSchema,
  createStudioLookSchema,
  updateStudioLookSchema,
  updateDeliverableSchema,
  setCaseNdaSchema,
  setCaseEngagementSchema,
  acceptClientEngagementSchema,
  createClientPublicationSchema,
  registerClientApproverSchema,
  rejectClientPublicationSchema,
  submitClientPublicationSchema,
  withdrawClientPublicationSchema,
  deliverablesQuerySchema,
  importLinksSchema,
  updateLinkSchema,
  createDeliverableCommentSchema,
  updateDeliverableCommentSchema,
  upsertIssueDocumentSchema,
  restoreIssueDocumentRevisionSchema,
  upsertIssueFeedbackVoteSchema,
  upsertIssueWatchdogSchema,
  runnerGoalActionRequestSchema,
  // Project
  createProjectSchema,
  updateProjectAccessSchema,
  updateProjectSchema,
  createProjectWorkspaceSchema,
  setProjectWorkspacePreviewAutoUpdateSchema,
  updateProjectWorkspaceSchema,
  // Company
  createCompanySchema,
  updateCompanySchema,
  updateCompanyBrandingSchema,
  companyArtifactsQuerySchema,
  companyArtifactsResponseSchema,
  // Decisions
  addDecisionQueueItemSchema,
  createDecisionQueueSchema,
  createDecisionArchiveProposalSchema,
  decisionAttentionSourceKindSchema,
  decisionInputsSchema,
  decisionOptionsSchema,
  removeDecisionQueueItemSchema,
  updateDecisionQueueSchema,
  updateDecisionTriageSchema,
  updateDecisionRetentionSchema,
  // Routine
  createRoutineSchema,
  updateRoutineSchema,
  createRoutineTriggerSchema,
  updateRoutineTriggerSchema,
  rotateRoutineTriggerSecretSchema,
  runRoutineSchema,
  // Folders
  createFolderSchema,
  ensureMySkillFolderSchema,
  folderKindSchema,
  moveFolderItemSchema,
  moveFolderSchema,
  updateFolderSchema,
  // Agent teams
  addAgentTeamMemberSchema,
  createAgentTeamSchema,
  // Organization memory
  confirmMemoryLinkLeadSchema,
  contributeMemorySchema,
  importMemorySchema,
  checkMemoryImportSchema,
  syncMemorySchema,
  readHandoffSchema,
  updateHandoffSchema,
  reconcileHandoffFileSchema,
  createMemoryConnectionSchema,
  createMemoryRelationshipSchema,
  deleteMemoryRecordSchema,
  dismissMemoryLinkLeadSchema,
  resolveMemoryConflictSchema,
  reviewMemoryRecordSchema,
  reviseMemoryRecordSchema,
  retireMemoryRecordSchema,
  runMemoryRetentionSchema,
  supersedeMemoryRecordSchema,
  createMemoryScopeSchema,
  recallMemorySchema,
  setMemoryGrantsSchema,
  changeMemoryGrantSchema,
  updateMemorySettingsSchema,
  updateAgentTeamSchema,
  // Goal
  createGoalSchema,
  createGoalCheckInSchema,
  createGoalKpiReadingSchema,
  createKpiDraftsFromPackSchema,
  createGoalWhyRequestSchema,
  answerGoalWhyRequestSchema,
  createStrategyBoardPackSchema,
  setStrategyBoardMembersSchema,
  setStrategyBoardMemberAgentsSchema,
  updateStrategyBoardSettingsSchema,
  updateGoalSchema,
  // Secret
  createSecretSchema,
  updateSecretSchema,
  rotateSecretSchema,
  rotateUserSecretValueSchema,
  createUserSecretDefinitionSchema,
  updateUserSecretDefinitionSchema,
  createUserSecretValueSchema,
  updateUserSecretValueSchema,
  // Approval
  createApprovalSchema,
  resolveApprovalSchema,
  requestApprovalRevisionSchema,
  resubmitApprovalSchema,
  escalateToOwnerSchema,
  addApprovalCommentSchema,
  // Cost / budget
  createCostEventSchema,
  createFinanceEventSchema,
  updateBudgetSchema,
  upsertBudgetPolicySchema,
  updateBudgetAuthoritySchema,
  attachBudgetTopUpInvoiceSchema,
  recordBudgetPreAuthorisationSchema,
  requestBudgetTopUpSchema,
  requestAiRouteChangeSchema,
  createCompanySubscriptionSchema,
  updateCompanySubscriptionSchema,
  resolveBudgetIncidentSchema,
  // Sidebar
  upsertSidebarOrderPreferenceSchema,
  upsertSidebarSectionOrderSchema,
  upsertSidebarLayoutSchema,
  setChatPinSchema,
  // Announcements
  announcementIdSchema,
  announcementSchema,
  dismissAnnouncementSchema,
  // Execution workspaces
  reconcileExecutionWorkspaceBranchSchema,
  updateExecutionWorkspaceSchema,
  workspaceOverviewQuerySchema,
  workspaceRuntimeControlTargetSchema,
  // Environments
  createEnvironmentSchema,
  cancelEnvironmentCustomImageSetupSessionSchema,
  createEnvironmentCustomImageTerminalSessionTokenSchema,
  environmentCustomImageSetupSessionSchema,
  environmentCustomImageTerminalSessionTokenSchema,
  environmentCustomImageTemplateSchema,
  finishEnvironmentCustomImageSetupSessionSchema,
  relinkEnvironmentCustomImageTemplateSchema,
  updateEnvironmentSchema,
  probeEnvironmentConfigSchema,
  startEnvironmentCustomImageSetupSessionSchema,
  // Company skills
  companySkillCreateSchema,
  companySkillFileDeleteSchema,
  companySkillFileUpdateSchema,
  companySkillImportSchema,
  companySkillProjectBrowseRequestSchema,
  companySkillProjectBrowseResultSchema,
  companySkillProjectScanRequestSchema,
  companySkillProjectScanResultSchema,
  companySkillRenameResultSchema,
  companySkillRenameSchema,
  companySkillTestInputCreateSchema,
  companySkillTestInputUpdateSchema,
  companySkillTestRunCreateSchema,
  companySkillTestRunListQuerySchema,
  companySkillTestRunTemplateCreateSchema,
  companySkillTestRunTemplateUpdateSchema,
  evaluateSkillPolicySchema,
  replaceSkillPolicySchema,
  updateInboxAgentPolicySchema,
  // Issue tree
  createIssueTreeHoldSchema,
  tableIssueSchema,
  parkBehindBlockerSchema,
  previewIssueTreeControlSchema,
  releaseIssueTreeHoldSchema,
  // Issue interactions
  createIssueThreadInteractionSchema,
  createChildIssueSchema,
  acceptIssueThreadInteractionSchema,
  rejectIssueThreadInteractionSchema,
  respondIssueThreadInteractionSchema,
  skipIssueThreadInteractionSchema,
  submitIssueThreadInteractionVerdictsSchema,
  withdrawIssueThreadInteractionSchema,
  stepsProgressSchema,
  // Auth / profile
  updateCurrentUserProfileSchema,
  updateCurrentUserPreferencesSchema,
  // Company portability (legacy routes)
  companyPortabilityExportSchema,
  companyPortabilityPreviewSchema,
  companyPortabilityImportSchema,
  // Access / membership
  acceptInviteSchema,
  createCompanyInviteSchema,
  createOpenClawInvitePromptSchema,
  claimJoinRequestApiKeySchema,
  createCliAuthChallengeSchema,
  resolveCliAuthChallengeSchema,
  createBoardApiKeySchema,
  updateCompanyMemberSchema,
  updateCompanyMemberWithPermissionsSchema,
  archiveCompanyMemberSchema,
  updateMemberPermissionsSchema,
  updateUserCompanyAccessSchema,
  // Instance settings
  patchInstanceGeneralSettingsSchema,
  patchInstanceExperimentalSettingsSchema,
  patchInstanceSettingsSchema,
  startTaskDrainRequestSchema,
  // Resource memberships
  updateDocumentResourceMembershipSchema,
  updateResourceMembershipSchema,
  // Document annotations
  createDocumentAnnotationCommentSchema,
  createDocumentAnnotationThreadSchema,
  createIssueDocumentLinkSchema,
  setIssueDocumentMakerSchema,
  setIssueDocumentApprovedRevisionSchema,
  updateDocumentAnnotationThreadSchema,
  // Document evidence trail
  upsertDocumentEvidenceSchema,
  // Issue recovery and decomposition
  createAcceptedPlanDecompositionSchema,
  resolveIssueRecoveryActionSchema,
  cancelIssueThreadInteractionSchema,
  createAgentQuestionSchema,
  answerAgentQuestionSchema,
  // Secret provider configs and remote import
  createSecretProviderConfigSchema,
  updateSecretProviderConfigSchema,
  secretProviderConfigDiscoveryPreviewSchema,
  remoteSecretImportPreviewSchema,
  remoteSecretImportSchema,
  workspaceFileAvailabilityRequestSchema,
  workspaceFileAvailabilityResponseSchema,
  workspaceFileListQuerySchema,
  workspaceFileResourceQuerySchema,
  // Tool access
  connectToolAppSchema,
  delegatedToolConnectionCreateSchema,
  delegatedToolConnectionConfigureSchema,
  configureRailwaySshSchema,
  createToolApplicationSchema,
  updateToolApplicationSchema,
  createToolConnectionSchema,
  createConnectionGrantDelegationSchema,
  connectionTokenRequestSchema,
  startConnectionAuthorizationSchema,
  createToolStdioCommandTemplateSchema,
  disableToolStdioCommandTemplateSchema,
  finalizeOAuthAccessSchema,
  finishToolAppSchema,
  reconnectToolAppSchema,
  startToolOAuthSchema,
  updateToolConnectionSchema,
  putToolConnectionInstallsSchema,
  toolConnectionTestCallSchema,
  createToolPolicySchema,
  duplicateToolPolicySchema,
  createToolProfileBindingForProfileSchema,
  createToolProfileEntryForProfileSchema,
  createToolProfileWithEntriesSchema,
  deleteToolProfileSchema,
  duplicateToolProfileSchema,
  reorderToolPoliciesSchema,
  reviewToolProfileNewToolsSchema,
  updateToolPolicySchema,
  updateToolProfileEntrySchema,
  updateToolProfileWithEntriesSchema,
  createToolTrustRuleFromActionRequestSchema,
  revokeToolTrustRuleSchema,
  unbindToolProfileBindingSchema,
  importMcpJsonSchema,
  toolPolicyTestRequestSchema,
  createToolMcpGatewaySchema,
  completeConnectionIntentSchema,
  connectionRequestInputSchema,
  connectionsSearchInputSchema,
  declineConnectionIntentSchema,
  startClaudeSetupTokenSessionRequestSchema,
  submitBrowserCodeRequestSchema,
  claudeSetupTokenSessionResponseSchema,
  claudeSetupTokenSessionPromptSchema,
  claudeSetupTokenSessionOwnerResponseSchema,
  claudeSetupTokenCompletionResponseSchema,
  claudeOAuthTokenStatusResponseSchema,
  startAdapterAuthSessionRequestSchema,
  // Chat channels
  githubChatConfigurationSchema,
  githubReviewAssessmentSchema,
  updateGitHubChatConfigurationSchema,
  chatDeliveryStateSchema,
  chatEndpointStatusSchema,
  chatIdentityLinkStatusSchema,
  chatProviderSchema,
  CHAT_FILE_TRANSFER_PHASES,
  chatPublicationStateSchema,
  chatResourceAvailabilitySchema,
  configureChatEndpointSchema,
  confirmChatIdentityLinkSchema,
  createChatEndpointSchema,
  createChatIdentityLinkIntentSchema,
  inspectPhotonProjectSchema,
  photonProjectIdSchema,
  photonLineIdSchema,
  publishChatPublicationSchema,
  resolveChatActionSchema,
  resolveChatPublicationSchema,
  replaceChatEndpointResourcesSchema,
  updateChatEndpointSchema,
  updateNotificationPreferencesSchema,
  decideDeepDiveFindingSchema,
  listDeepDiveFindingsQuerySchema,
  logDeepDiveInterviewSchema,
  proposeDeepDiveRecordSchema,
  decideDeepDiveDraftSchema,
  proposeDeepDiveFindingSchema,
  setDeepDiveFindingVisibilitySchema,
  addDeepDiveSessionQuestionSchema,
  answerToDeepDiveFindingSchema,
  planDeepDiveSessionSchema,
  createDeepDiveInterviewRoundSchema,
  updateDeepDiveInterviewRoundSchema,
  draftDeepDiveInterviewSetSchema,
  updateDeepDiveInterviewSetSchema,
  openDeepDiveInterviewRoundSchema,
  inviteDeepDiveInterviewPeopleSchema,
  sendDeepDiveInterviewInvitesSchema,
  submitDeepDiveSynthesisSchema,
  decideDeepDiveInterviewProposalSchema,
  releaseDeepDiveInterviewSynthesisSchema,
  updateDeepDiveSessionQuestionSchema,
  updateDeepDiveSessionSchema,
  createDeepDiveOfferingSchema,
  createDeepDivePersonSchema,
  createDeepDiveProcessSchema,
  createDeepDiveTaskSchema,
  createDeepDiveUnitSchema,
  recordDeepDiveHandoffSchema,
  saveDeepDiveProcessLayoutSchema,
  updateDeepDiveHandoffSchema,
  updateDeepDiveOfferingSchema,
  updateDeepDivePersonSchema,
  updateDeepDiveProcessSchema,
  updateDeepDiveTaskSchema,
  updateDeepDiveUnitSchema,
  createDeepDiveBuildSchema,
  createDeepDiveKpiSchema,
  createDeepDiveOpportunitySchema,
  updateDeepDiveBuildSchema,
  updateDeepDiveKpiSchema,
  updateDeepDiveOpportunitySchema,
  createDeepDiveCommercialSchema,
  createDeepDiveRoadmapItemSchema,
  updateDeepDiveCommercialSchema,
  updateDeepDiveRoadmapItemSchema,
  linkDeepDiveFileSchema,
  patchDeepDiveFileSchema,
  sendAgentMessageSchema,
  createAgentWatchSchema,
  logAgentDecisionSchema,
  connectPersonCalendarSchema,
  reviewAgentDecisionSchema,
  agentChartSchema,
  proposeMissionSchema,
  startMissionFromReplySchema,
  updateMissionSchema,
  createStandingOrderSchema,
} from "@greatstone/shared";
import {
  COMPANY_IMPORT_TRANSFERS_API_PATH,
  companyImportTransferDeclarationSchema,
} from "@greatstone/shared/company-import-transfer";
import {
  cancelBillingAccountSchema,
  recordBillingInvoiceSchema,
  resumeBillingRenewalSchema,
  upsertBillingAccountSchema,
} from "@greatstone/shared/billing-account";
import {
  acceptCrmSyncConflictProposalSchema,
  clientFilesQuerySchema,
  clientFilesSearchSchema,
  createClientEvidenceSchema,
  createClientDocumentRequestsSchema,
  addStandardClientDocumentRequestsSchema,
  createClientJourneyDeliverableSchema,
  createCrmSyncBindingSchema,
  createCrmSyncSuggestionSchema,
  createIntelligenceRecommendationSchema,
  createIntelligenceRecommendationTaskSchema,
  createOrganisationContactSchema,
  createOrganisationTimelineEntrySchema,
  createOrganisationSchema,
  createPipelineFieldSchema,
  createWebsitePropertySchema,
  createWebsiteSiteSchema,
  updateWebsiteSiteSchema,
  websiteReleaseActionSchema,
  createWebsitePageSchema,
  updateWebsitePageSchema,
  restoreWebsiteRevisionSchema,
  createWebsiteChangeRequestSchema,
  saveWebsiteContentSchema,
  createWebsiteEntrySchema,
  updateWebsiteEntrySchema,
  websiteRedirectInputSchema,
  saveWebsiteRedirectSchema,
  renameWebsiteMediaSchema,
  sendBackWebsiteContentSchema,
  approveWebsiteReviewSchema,
  createWebsiteSitemapOptionSchema,
  importWebsiteSitemapOptionSchema,
  updateWebsiteSitemapOptionSchema,
  createWebsiteFeatureSchema,
  createWebsiteDataBridgeKeySchema,
  websiteCommerceRefundRequestSchema,
  websiteCommercePublishRequestSchema,
  websiteCommerceChangeRequestSchema,
  websiteAccessChangeRequestSchema,
  websiteClientMemberAddSchema,
  websiteClientMemberRoleSchema,
  websitePortalApproverSchema,
  websiteStaffRoleSchema,
  websiteVendorActivationStepsSchema,
  websitePortalDocumentApproveSchema,
  websitePortalDocumentCreateSchema,
  websitePortalDocumentEditSchema,
  websitePortalDocumentStepSchema,
  setWebsiteBridgeSiteKeySchema,
  websiteDocumentRequestAnswerSchema,
  updateWebsiteFeatureSchema,
  createWorkflowTemplateSchema,
  dismissCrmSyncConflictSchema,
  importOrganisationsFromPipedriveSchema,
  createInboundTaskHookSchema,
  createOutboundWebhookSchema,
  updateOutboundWebhookSchema,
  createAlertRuleSchema,
  updateAlertRuleSchema,
  inboundTaskSchema,
  updateInboundTaskHookSchema,
  importHubspotExportSchema,
  importNotionSchema,
  importPipedriveExportSchema,
  listCrmSyncConflictsQuerySchema,
  listCrmSyncEventsQuerySchema,
  listOrganisationsQuerySchema,
  organisationCountsQuerySchema,
  listPipelineFieldsQuerySchema,
  mailboxAgentsSchema,
  mailboxConnectSchema,
  mailboxOAuthAppSchema,
  mailboxOAuthStartSchema,
  mailboxReadSchema,
  mailboxDraftSchema,
  mailboxDraftsSettingSchema,
  mailboxSaveSchema,
  mailboxSearchSchema,
  memoryReviewQueueQuerySchema,
  memoryStewardActionSchema,
  pauseCompanySchema,
  proposeCrmSyncConflictResolutionSchema,
  replaceCrmSyncFieldMapSchema,
  resolveCrmSyncConflictSchema,
  resumeCompanySchema,
  runCrmSyncBindingSchema,
  setAgentPipelineLevelSchema,
  setMemoryScopeStewardSchema,
  setOrganisationWebsiteLinkSchema,
  startWebsiteGoogleConnectSchema,
  startWorkflowTemplateSchema,
  updateClientJourneyDeliverableSchema,
  updateCrmSyncBindingSchema,
  updateIntelligenceRecommendationSchema,
  updateOrganisationContactSchema,
  updateOrganisationSchema,
  updatePipelineFieldSchema,
  updateWebsitePropertySchema,
  updateWorkflowTemplateSchema,
  upsertBoardSnapshotSchema,
  upsertIntelligenceReportSchema,
  updateIntelligenceSettingsSchema,
  addTeamChatMembersSchema,
  createDirectMessageSchema,
  createTeamChatSchema,
  updateChatSchema,
  setTeamChatListeningSchema,
  toggleTeamChatReactionSchema,
  setTeamChatPinSchema,
  createAgentTeamChatSchema,
  createTeamChatPollSchema,
  voteTeamChatPollSchema,
  setTeamChatMuteSchema,
} from "@greatstone/shared";
import {
  clientSupportInboxSchema,
  fleetSupportAttachmentRequestSchema,
} from "@greatstone/shared/fleet-support";
import {
  fleetActivateRequestSchema,
  fleetBillingLinkSchema,
  fleetEntitlementInputSchema,
  fleetLicenceCreateSchema,
  fleetOrderCreateSchema,
} from "@greatstone/shared/fleet";
import {
  createCaseContactSchema,
  createProjectLinkSchema,
  updateCaseContactSchema,
} from "./pipelines-schemas.js";
import { wakeClaudeChatSchema } from "./claude-wake.js";

type JsonSchema = Record<string, unknown>;
type OpenApiResponse = Record<string, unknown>;
type OpenApiPathRegistration = {
  method: string;
  path: string;
  request?: {
    params?: z.ZodTypeAny;
    query?: z.ZodTypeAny;
    body?: {
      content: Record<string, { schema: unknown }>;
      required?: boolean;
    };
  };
  responses?: Record<string, OpenApiResponse>;
  [key: string]: unknown;
};

// Zod 4 stores each schema definition on `_def` with a lowercase `type`
// discriminator and moves the wrapped members onto that def. This loose view
// lets the converter read those members, because Zod 4 does not export a
// public type for every internal def shape.
type ZodDefAny = Record<string, unknown> & { type: string };

const zodDef = (schema: z.ZodTypeAny): ZodDefAny =>
  schema._def as unknown as ZodDefAny;
const zodTypeName = (schema: z.ZodTypeAny): string => zodDef(schema).type;

function unwrapSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  const def = zodDef(schema);
  if (
    def.type === "optional" ||
    def.type === "default" ||
    def.type === "catch"
  ) {
    return unwrapSchema(def.innerType as z.ZodTypeAny);
  }
  // A `.transform()` or `.pipe()` becomes a pipe. Read the input schema so the
  // published contract describes the value a client sends.
  if (def.type === "pipe") {
    return unwrapSchema(def.in as z.ZodTypeAny);
  }
  return schema;
}

function isOptionalSchema(schema: z.ZodTypeAny): boolean {
  const def = zodDef(schema);
  if (
    def.type === "optional" ||
    def.type === "default" ||
    def.type === "catch"
  ) {
    return true;
  }
  if (def.type === "pipe") {
    return isOptionalSchema(def.in as z.ZodTypeAny);
  }
  if (def.type === "nullable") {
    return isOptionalSchema(def.innerType as z.ZodTypeAny);
  }
  return false;
}

// Zod 4 stores each check as an object with a `_zod.def` that carries a `check`
// name and the check members. Read that def to describe the constraint.
function checkDef(check: unknown): Record<string, unknown> | undefined {
  return (check as { _zod?: { def?: Record<string, unknown> } })._zod?.def;
}

function applyStringChecks(
  jsonSchema: JsonSchema,
  checks: ReadonlyArray<unknown>,
) {
  for (const check of checks) {
    const def = checkDef(check);
    if (!def) continue;
    if (def.check === "min_length") jsonSchema.minLength = def.minimum;
    else if (def.check === "max_length") jsonSchema.maxLength = def.maximum;
    else if (def.check === "string_format") {
      if (def.format === "email") jsonSchema.format = "email";
      else if (def.format === "url") jsonSchema.format = "uri";
      // Zod 3 `.uuid()` maps to `.guid()` in zod 4 to keep the loose UUID
      // format. Publish both as the OpenAPI `uuid` format so the spec does not
      // change.
      else if (def.format === "uuid" || def.format === "guid")
        jsonSchema.format = "uuid";
      else if (def.format === "datetime") jsonSchema.format = "date-time";
      // Zod 4 stores a `.regex()` pattern as a `RegExp`; publish its source.
      else if (def.format === "regex") {
        if (def.pattern instanceof RegExp)
          jsonSchema.pattern = def.pattern.source;
        else if (typeof def.pattern === "string")
          jsonSchema.pattern = def.pattern;
      }
    }
  }
}

function applyNumberChecks(
  jsonSchema: JsonSchema,
  checks: ReadonlyArray<unknown>,
) {
  for (const check of checks) {
    const def = checkDef(check);
    if (!def) continue;
    // `.int()` records a number-format check such as `safeint`.
    if (def.check === "number_format") {
      if (typeof def.format === "string" && def.format.includes("int")) {
        jsonSchema.type = "integer";
      }
    } else if (def.check === "greater_than") {
      jsonSchema.minimum = def.value;
      if (!def.inclusive) jsonSchema.exclusiveMinimum = true;
    } else if (def.check === "less_than") {
      jsonSchema.maximum = def.value;
      if (!def.inclusive) jsonSchema.exclusiveMaximum = true;
    }
  }
}

function zodToOpenApiSchema(schema: z.ZodTypeAny): JsonSchema {
  const unwrapped = unwrapSchema(schema);
  const def = zodDef(unwrapped);
  const typeName = def.type;

  if (typeName === "string") {
    const jsonSchema: JsonSchema = { type: "string" };
    applyStringChecks(jsonSchema, (def.checks as unknown[]) ?? []);
    return jsonSchema;
  }

  if (typeName === "number") {
    const jsonSchema: JsonSchema = { type: "number" };
    applyNumberChecks(jsonSchema, (def.checks as unknown[]) ?? []);
    return jsonSchema;
  }

  if (typeName === "boolean") return { type: "boolean" };
  if (typeName === "date") return { type: "string", format: "date-time" };
  if (typeName === "any" || typeName === "unknown") return {};

  if (typeName === "literal") {
    const values = def.values as unknown[];
    return { type: typeof values[0], enum: values };
  }

  // Zod 4 merges string enums and native enums into one `enum` type and stores
  // the members on `entries`. A pure string enum keeps `type: "string"`; a
  // native enum can hold numbers, so it publishes the values without a type.
  if (typeName === "enum") {
    const values = Array.from(
      new Set(
        Object.values(def.entries as Record<string, unknown>).filter(
          (value) => typeof value === "string" || typeof value === "number",
        ),
      ),
    );
    if (values.every((value) => typeof value === "string")) {
      return { type: "string", enum: values };
    }
    return { enum: values };
  }

  if (typeName === "array") {
    return {
      type: "array",
      items: zodToOpenApiSchema(def.element as z.ZodTypeAny),
    };
  }

  if (typeName === "record") {
    return {
      type: "object",
      additionalProperties: zodToOpenApiSchema(def.valueType as z.ZodTypeAny),
    };
  }

  if (typeName === "nullable") {
    return {
      ...zodToOpenApiSchema(def.innerType as z.ZodTypeAny),
      nullable: true,
    };
  }

  // Zod 4 represents a plain union and a discriminated union as one `union`
  // type with the members on `options`.
  if (typeName === "union") {
    return {
      oneOf: (def.options as z.ZodTypeAny[]).map((option) =>
        zodToOpenApiSchema(option),
      ),
    };
  }

  if (typeName === "intersection") {
    return {
      allOf: [
        zodToOpenApiSchema(def.left as z.ZodTypeAny),
        zodToOpenApiSchema(def.right as z.ZodTypeAny),
      ],
    };
  }

  if (typeName === "object") {
    const shape = def.shape as Record<string, z.ZodTypeAny>;
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(shape)) {
      properties[key] = zodToOpenApiSchema(value);
      if (!isOptionalSchema(value)) required.push(key);
    }
    const jsonSchema: JsonSchema = { type: "object", properties };
    if (required.length > 0) jsonSchema.required = required;
    // A `.strict()` Zod object forbids an unknown key. Zod 4 records that as a
    // `never` catchall. Publish the constraint as `additionalProperties: false`,
    // so a client, a gateway, or a handler that treats the contract as
    // authoritative rejects an extra property too.
    const catchall = def.catchall as z.ZodTypeAny | undefined;
    if (catchall && zodDef(catchall).type === "never") {
      jsonSchema.additionalProperties = false;
    }
    return jsonSchema;
  }

  return {};
}

function normalizeContent(content: Record<string, { schema: unknown }>) {
  return Object.fromEntries(
    Object.entries(content).map(([contentType, media]) => [
      contentType,
      {
        ...media,
        schema: isZodSchema(media.schema)
          ? zodToOpenApiSchema(media.schema)
          : media.schema,
      },
    ]),
  );
}

function isZodSchema(value: unknown): value is z.ZodTypeAny {
  return Boolean(
    value &&
    typeof value === "object" &&
    "_def" in value &&
    typeof (value as z.ZodTypeAny).safeParse === "function",
  );
}

function normalizeResponses(responses: Record<string, OpenApiResponse> = {}) {
  return Object.fromEntries(
    Object.entries(responses).map(([status, response]) => {
      const content = response.content as
        Record<string, { schema: unknown }> | undefined;
      return [
        status,
        content
          ? {
              ...response,
              content: normalizeContent(content),
            }
          : response,
      ];
    }),
  );
}

function parametersFromSchema(
  schema: z.ZodTypeAny,
  location: "path" | "query",
) {
  const objectSchema = unwrapSchema(schema);
  if (zodTypeName(objectSchema) !== "object") return [];
  const shape = zodDef(objectSchema).shape as Record<string, z.ZodTypeAny>;
  return Object.entries(shape).map(([name, value]) => ({
    name,
    in: location,
    required: location === "path" ? true : !isOptionalSchema(value),
    schema: zodToOpenApiSchema(value),
  }));
}

class OpenAPIRegistry {
  private readonly schemas: Record<string, JsonSchema> = {};
  private readonly paths: Array<OpenApiPathRegistration> = [];

  register(name: string, schema: z.ZodTypeAny) {
    this.schemas[name] = zodToOpenApiSchema(schema);
    return { $ref: `#/components/schemas/${name}` };
  }

  registerPath(pathRegistration: OpenApiPathRegistration) {
    this.paths.push(pathRegistration);
  }

  buildPaths() {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const { method, path, request, responses, ...operation } of this
      .paths) {
      const normalizedOperation: Record<string, unknown> = {
        ...operation,
        responses: normalizeResponses(responses),
      };
      if (request?.params) {
        normalizedOperation.parameters = parametersFromSchema(
          request.params,
          "path",
        );
      }
      if (request?.query) {
        normalizedOperation.parameters = [
          ...((normalizedOperation.parameters as unknown[]) ?? []),
          ...parametersFromSchema(request.query, "query"),
        ];
      }
      if (request?.body) {
        normalizedOperation.requestBody = {
          ...request.body,
          content: normalizeContent(request.body.content),
        };
      }
      paths[path] ??= {};
      paths[path][method] = normalizedOperation;
    }
    return paths;
  }

  buildComponents() {
    return { schemas: this.schemas };
  }
}

const registry = new OpenAPIRegistry();

// ─── Common schemas ──────────────────────────────────────────────────────────

// Match the route's isUuidLike check without its whitespace trimming. Spell
// out both cases because OpenAPI patterns do not carry RegExp flags.
const heartbeatRunIdParamSchema = z.string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/)
  .describe("Heartbeat run UUID; malformed values return 400");

const cliAuthChallengeIdParamSchema = z.string().trim()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/)
  .describe("CLI auth challenge UUID; malformed values return 400");

const ErrorSchema = registry.register("Error", z.object({ error: z.string() }));

const responses = {
  ok: (schema: z.ZodTypeAny = z.record(z.string(), z.unknown())) => ({
    description: "Success",
    content: { "application/json": { schema } },
  }),
  noContent: { description: "No content" },
  badRequest: {
    description: "Bad request",
    content: { "application/json": { schema: ErrorSchema } },
  },
  unauthorized: {
    description: "Unauthorized",
    content: { "application/json": { schema: ErrorSchema } },
  },
  forbidden: {
    description: "Forbidden",
    content: { "application/json": { schema: ErrorSchema } },
  },
  notFound: {
    description: "Not found",
    content: { "application/json": { schema: ErrorSchema } },
  },
  conflict: {
    description: "Conflict",
    content: { "application/json": { schema: ErrorSchema } },
  },
  payloadTooLarge: {
    description: "Payload too large",
    content: { "application/json": { schema: ErrorSchema } },
  },
  unsupportedMediaType: {
    description: "Unsupported media type",
    content: { "application/json": { schema: ErrorSchema } },
  },
  unprocessable: {
    description: "Unprocessable entity",
    content: { "application/json": { schema: ErrorSchema } },
  },
  serverError: {
    description: "Internal server error",
    content: { "application/json": { schema: ErrorSchema } },
  },
  tooManyRequests: {
    description: "Too many requests",
    content: { "application/json": { schema: ErrorSchema } },
  },
  // MCP Streamable HTTP: GET opens an optional SSE stream. Endpoints that
  // offer none answer 405 with `Allow: POST` and a JSON-RPC error body.
  mcpNoSseStream: {
    description: "Method not allowed: the MCP endpoint offers no SSE stream; send JSON-RPC messages with POST",
    headers: { Allow: { description: "POST", schema: { type: "string" } } },
    content: { "application/json": { schema: z.record(z.string(), z.unknown()) } },
  },
};

const jsonBody = (schema: z.ZodTypeAny) => ({
  content: { "application/json": { schema } },
  required: true as const,
});

// The company import + preview routes accept the inline JSON body or the raw
// company package as a compressed zip upload. Document both content types: the
// JSON variant keeps its zod schema; the multipart variant carries the zip in a
// `package` file field plus the other import fields as a JSON `meta` field.
const importRequestBody = (schema: z.ZodTypeAny) => ({
  content: {
    "application/json": { schema },
    "multipart/form-data": {
      schema: {
        type: "object",
        properties: {
          package: {
            type: "string",
            format: "binary",
            description: "The company package as a compressed .zip.",
          },
          meta: {
            type: "string",
            description:
              "JSON-encoded import fields (include, target, collisionStrategy, and, for " +
              "the apply route, nameOverrides / selectedFiles / adapterOverrides / " +
              "pauseAutomations). A `source` here is ignored: the source is the zip.",
          },
        },
        required: ["package"],
      },
    },
    "application/zip": {
      schema: { type: "string", format: "binary" },
    },
  },
  required: true as const,
});

const r = responses;

const externalObjectSummariesBodySchema = z
  .object({
    issueIds: z.array(z.string().guid()).max(1000),
  })
  .strict();

const refreshExternalObjectsBodySchema = z
  .object({
    objectIds: z.array(z.string().guid()).max(50).optional(),
  })
  .strict();

// Chat-channel response contracts live here until the shared package exposes
// response validators. Request bodies and enum vocabularies deliberately reuse
// the shared validators used by the handlers, so the public API cannot drift
// from provider, lifecycle, or mutation inputs.
const chatAdapterCapabilitiesResponseSchema = z
  .object({
    threads: z.boolean(),
    directMessages: z.boolean(),
    nativeStreaming: z.boolean(),
    messageEdits: z.boolean(),
    messageDeletes: z.boolean(),
    reactions: z.boolean(),
    files: z.boolean(),
    cards: z.boolean(),
    actions: z.boolean(),
    modals: z.boolean(),
    slashCommands: z.boolean(),
    ephemeralMessages: z.boolean(),
    proactiveDirectMessages: z.boolean(),
  })
  .strict();

const chatEndpointSetupResponseSchema = z
  .object({
    step: z.enum(["choose_agent", "provider_setup", "test", "complete"]),
    testStartedAt: z.string().datetime().nullable().optional(),
    authorizationUrl: z.string().nullable().optional(),
    providerUrl: z.string().nullable().optional(),
    command: z.string().nullable().optional(),
    webhookUrl: z.string().nullable().optional(),
    messagingEndpoint: z.string().nullable().optional(),
    webhookVerifiedAt: z.string().datetime().nullable().optional(),
    webhookSecretConfigured: z.boolean().optional(),
    callbackSurfaces: z
      .object({
        events: z.object({
          status: z.enum(["current", "stale", "unverified"]),
          observedAt: z.string().datetime().nullable().optional(),
        }),
        interactivity: z.object({
          status: z.enum(["current", "stale", "unverified"]),
          observedAt: z.string().datetime().nullable().optional(),
        }),
        slashCommands: z.object({
          status: z.enum(["current", "stale", "unverified"]),
          observedAt: z.string().datetime().nullable().optional(),
        }),
      })
      .strict()
      .optional(),
    callbacksNeedUpdate: z.boolean().optional(),
  })
  .strict();

const chatEndpointSetupSecretResponseSchema = z
  .object({ webhookSecret: z.string().length(64) })
  .strict();

const chatEndpointResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    connectionId: z.string().uuid(),
    publicationMode: z.enum(["automatic", "explicit"]),
    externalExecutionPolicy: z.enum(["restricted", "agent"]),
    provider: chatProviderSchema,
    publicId: z.string(),
    status: chatEndpointStatusSchema,
    deploymentMode: z.enum(["direct", "relay"]),
    assignedAgentId: z.string().uuid(),
    assignedAgentName: z.string().nullable(),
    sponsorUserId: z.string().nullable(),
    providerAccountId: z.string().nullable(),
    providerAccountLabel: z.string().nullable(),
    botExternalId: z.string().nullable(),
    photonAllocation: z.enum(["dedicated", "shared"]).optional(),
    botUsername: z.string().nullable(),
    botLabel: z.string().nullable(),
    botAvatarUrl: z.string().nullable(),
    allowDirectMessages: z.boolean(),
    allowGroupChats: z.boolean(),
    allowUnlinkedPeople: z.boolean(),
    replyMode: z.literal("subscribed"),
    capabilities: chatAdapterCapabilitiesResponseSchema,
    setup: chatEndpointSetupResponseSchema,
    healthMessage: z.string().nullable(),
    lastError: z.string().nullable(),
    lastActivityAt: z.string().datetime().nullable(),
    lastPublicationAt: z.string().datetime().nullable(),
    activatedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const chatEndpointResourceResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    endpointId: z.string().uuid(),
    type: z.string(),
    providerResourceId: z.string(),
    parentProviderResourceId: z.string().nullable(),
    label: z.string(),
    detail: z.string().nullable(),
    providerUrl: z.string().nullable(),
    availability: chatResourceAvailabilitySchema,
    enabled: z.boolean(),
    metadata: z.record(z.string(), z.unknown()),
    participants: z.array(z.string()).optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const chatPrincipalLinkResponseSchema = z
  .object({
    id: z.string().uuid(),
    principalId: z.string().uuid(),
    externalLabel: z.string(),
    externalDetail: z.string(),
    paperclipUserId: z.string().nullable(),
    paperclipUserLabel: z.string().nullable(),
    status: chatIdentityLinkStatusSchema,
  })
  .strict();

const chatIdentityLinkIntentResponseSchema = z
  .object({
    confirmationUrl: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

const chatIdentityLinkPreviewResponseSchema = z
  .object({
    selfService: z.boolean().optional(),
    canConfirm: z.boolean().optional(),
    endpointId: z.string().uuid(),
    companyId: z.string().uuid(),
    companyName: z.string(),
    companyPrefix: z.string(),
    provider: chatProviderSchema,
    providerAccountLabel: z.string().nullable(),
    botLabel: z.string().nullable(),
    externalLabel: z.string(),
    externalDetail: z.string(),
    expiresAt: z.string().datetime(),
  })
  .strict();

const chatIdentityLinkConfirmationResponseSchema = z
  .object({
    ok: z.literal(true),
    endpointId: z.string().uuid(),
  })
  .strict();

const chatConversationResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    endpointId: z.string().uuid(),
    resourceId: z.string().uuid().nullable(),
    issueId: z.string().uuid(),
    issueIdentifier: z.string().nullable(),
    issueTitle: z.string().nullable(),
    externalConversationId: z.string(),
    externalThreadId: z.string(),
    sessionGeneration: z.number().int().positive(),
    externalLabel: z.string(),
    externalUrl: z.string().nullable(),
    isDirectMessage: z.boolean(),
    state: z.enum([
      "active",
      "waiting",
      "completed",
      "unavailable",
      "endpoint_removed",
    ]),
    lastPublicationStatus: chatPublicationStateSchema.nullable(),
    lastActivityAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const chatFileTransferResponseSchema = z
  .object({
    provider: z.literal("microsoft-teams"),
    phase: z.enum(CHAT_FILE_TRANSFER_PHASES),
    filename: z.string().min(1).max(255),
    expiresAt: z.string().datetime().nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

const chatActivityResponseSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(["delivery", "publication", "action", "health", "repair"]),
    actionType: z
      .enum([
        "slash_task_start",
        "provider_effect",
        "github_webhook_ingress",
        "slack_session_sync",
        "slack_session_stop",
      ])
      .optional(),
    status: z.union([
      chatDeliveryStateSchema,
      chatPublicationStateSchema,
      z.string(),
    ]),
    summary: z.string(),
    detail: z.string().nullable(),
    createdAt: z.string().datetime(),
    replayable: z.boolean(),
    resolutionActions: z.array(
      z.enum(["mark_delivered", "retry_anyway", "cancel"]),
    ),
    fileTransfer: chatFileTransferResponseSchema.optional(),
  })
  .strict();

const safeExternalChatCardResponseSchema = z
  .object({
    schema: z.literal("paperclip.chat.card.v1"),
    kind: z.enum(["status", "question", "confirmation"]),
    title: z.string(),
    body: z.string().optional(),
    actions: z
      .array(
        z.union([
          z
            .object({
              type: z.literal("callback"),
              actionId: z.string(),
              label: z.string(),
              style: z.enum(["default", "primary", "danger"]).optional(),
            })
            .strict(),
          z
            .object({
              type: z.literal("link"),
              label: z.string(),
              url: z.string().url(),
            })
            .strict(),
        ]),
      )
      .optional(),
  })
  .strict();

const safeChatPublicationPayloadResponseSchema = z
  .object({
    text: z.string(),
    attachmentIds: z.array(z.string().uuid()).optional(),
    interactionId: z.string().uuid().optional(),
    card: safeExternalChatCardResponseSchema.optional(),
    progressState: z
      .enum([
        "queued",
        "working",
        "waiting_for_input",
        "approval_needed",
        "completed",
        "failed",
      ])
      .optional(),
  })
  .strict();

const chatPublicationResponseSchema = z
  .object({
    id: z.string().uuid(),
    companyId: z.string().uuid(),
    endpointId: z.string().uuid(),
    conversationId: z.string().uuid(),
    issueId: z.string().uuid(),
    commentId: z.string().uuid().nullable(),
    idempotencyKey: z.string(),
    payload: safeChatPublicationPayloadResponseSchema,
    state: chatPublicationStateSchema,
    fileTransfer: chatFileTransferResponseSchema.optional(),
    providerMessageId: z.string().nullable(),
    providerUrl: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
    redactedError: z.string().nullable(),
    nextAttemptAt: z.string().datetime().nullable(),
    publishedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const externalChannelBindingResponseSchema = z
  .object({
    endpointId: z.string().uuid(),
    provider: chatProviderSchema,
    botLabel: z.string().nullable(),
    externalLabel: z.string(),
    externalUrl: z.string().nullable(),
    conversationId: z.string().uuid(),
    publicationState: chatPublicationStateSchema.nullable(),
    assignedAgentLocked: z.literal(true),
  })
  .strict();

// The route enforces the shared strict request schema. The route spine
// injects the adapter type from the path, so the client body never carries
// it; derive the documented body from the shared schema and omit that field,
// so the documented body cannot drift from the route again.
const startAdapterLoginSessionSchema =
  startAdapterAuthSessionRequestSchema.omit({
    adapterType: true,
  });

const environmentCustomImageCompanyQuerySchema = z
  .object({
    companyId: z.string().optional(),
  })
  .strict();

const disableEnvironmentCustomImageTemplateQuerySchema =
  environmentCustomImageCompanyQuerySchema.extend({
    deleteProviderTemplate: z.enum(["true", "false"]).optional(),
  });

const environmentCustomImageOverviewSchema = z
  .object({
    activeTemplate: environmentCustomImageTemplateSchema.nullable(),
    activeSession: environmentCustomImageSetupSessionSchema.nullable(),
    latestSession: environmentCustomImageSetupSessionSchema.nullable(),
  })
  .strict();

const environmentCustomImageSetupSessionResultSchema = z
  .object({
    session: environmentCustomImageSetupSessionSchema,
    connectionPayload: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

const environmentCustomImageSetupSessionFinishResultSchema =
  environmentCustomImageSetupSessionResultSchema.extend({
    template: environmentCustomImageTemplateSchema,
  });

const environmentCustomImageTemplateRollbackResultSchema = z
  .object({
    activeTemplate: environmentCustomImageTemplateSchema,
    supersededTemplate: environmentCustomImageTemplateSchema,
  })
  .strict();

const environmentCustomImageTemplateRelinkResultSchema = z
  .object({
    template: environmentCustomImageTemplateSchema,
    classification: z.enum(["knob_only", "boot_source_drift", "unclassified"]),
  })
  .strict();

const workTimelineQuerySchema = z
  .object({
    from: z.string().optional(),
    to: z.string().optional(),
    userId: z.string().optional(),
    goalId: z.string().guid().optional(),
    projectId: z.string().guid().optional(),
    issueId: z.string().guid().optional(),
    limit: z.string().optional(),
    offset: z.string().optional(),
  })
  .strict();

const workTimelineResponseSchema = z
  .object({
    actors: z.array(
      z
        .object({
          id: z.string(),
          type: z.enum(["agent", "user", "system", "plugin"]),
          name: z.string(),
          avatar: z.string().nullable().optional(),
        })
        .strict(),
    ),
    spans: z.array(
      z
        .object({
          actorId: z.string(),
          laneHint: z.string().nullable(),
          runId: z.string(),
          issueId: z.string(),
          issueIdentifier: z.string().nullable(),
          start: z.string(),
          end: z.string().nullable(),
          status: z.string(),
          retryOfRunId: z.string().nullable().optional(),
          continuationAttempt: z.number().optional(),
          invocationSource: z.string().nullable().optional(),
        })
        .strict(),
    ),
    events: z.array(
      z
        .object({
          actorId: z.string(),
          kind: z.enum([
            "created",
            "commented",
            "approved",
            "delegated",
            "assigned",
          ]),
          issueId: z.string(),
          at: z.string(),
        })
        .strict(),
    ),
    edges: z.array(
      z
        .object({
          fromActorId: z.string(),
          toActorId: z.string(),
          issueId: z.string(),
          at: z.string(),
          kind: z.enum(["delegation", "assignment", "mention"]),
        })
        .strict(),
    ),
    pagination: z
      .object({
        limit: z.number().int().positive(),
        offset: z.number().int().nonnegative(),
        totalIssues: z.number().int().nonnegative(),
        hasMore: z.boolean(),
      })
      .strict(),
    window: z
      .object({
        from: z.string(),
        to: z.string(),
        capped: z.boolean(),
      })
      .strict(),
  })
  .strict();

function paramsSchemaFromPath(
  routePath: string,
): z.ZodObject<z.ZodRawShape> | undefined {
  const names = [...routePath.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(
    (match) => match[1],
  );
  if (names.length === 0) return undefined;
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const name of names) {
    shape[name] = z.string();
  }
  return z.object(shape);
}

function registerCurrentRoute(input: {
  method: string;
  path: string;
  tags: string[];
  summary: string;
  query?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
  responses?: Record<string, OpenApiResponse>;
}) {
  const params = paramsSchemaFromPath(input.path);
  const request =
    params || input.query || input.body
      ? {
          ...(params ? { params } : {}),
          ...(input.query ? { query: input.query } : {}),
          ...(input.body ? { body: jsonBody(input.body) } : {}),
        }
      : undefined;
  registry.registerPath({
    method: input.method,
    path: input.path,
    tags: input.tags,
    summary: input.summary,
    ...(request ? { request } : {}),
    responses: input.responses ?? {
      200: r.ok(),
      400: r.badRequest,
      401: r.unauthorized,
      404: r.notFound,
    },
  });
}

type OpenApiAuthLevel =
  | "public"
  | "agent_run"
  | "runtime_tools"
  | "authenticated"
  | "board"
  | "instance_admin";

const BOARD_SESSION_AUTH_SCHEME = "BoardSessionAuth";
const BOARD_API_KEY_AUTH_SCHEME = "BoardApiKeyAuth";
const AGENT_BEARER_AUTH_SCHEME = "AgentBearerAuth";
const AGENT_RUN_AUTH_SCHEME = "AgentRunAuth";
const RUNTIME_TOOLS_BEARER_AUTH_SCHEME = "RuntimeToolsBearerAuth";

function securityRequirement(name: string): Record<string, string[]> {
  return { [name]: [] };
}

const BOARD_SECURITY: Array<Record<string, string[]>> = [
  securityRequirement(BOARD_SESSION_AUTH_SCHEME),
  securityRequirement(BOARD_API_KEY_AUTH_SCHEME),
];

const AUTHENTICATED_SECURITY: Array<Record<string, string[]>> = [
  ...BOARD_SECURITY,
  securityRequirement(AGENT_BEARER_AUTH_SCHEME),
];

const RUNTIME_TOOLS_SECURITY: Array<Record<string, string[]>> = [
  securityRequirement(RUNTIME_TOOLS_BEARER_AUTH_SCHEME),
];

const RUNTIME_TOOLS_OPERATIONS = new Set([
  "POST /runtime-tools/github/credentials",
  "GET /mcp/runtime-tools",
  "POST /mcp/runtime-tools",
  "POST /runtime-tools/connections/search",
  "POST /runtime-tools/connections/request",
]);

const PUBLIC_OPERATIONS = new Set([
  // OAuth Client ID Metadata Document: authorization servers fetch it server-to-server.
  "GET /api/tools/oauth/client-metadata",
  "POST /api/fleet/spoke/support-sync",
  "POST /api/fleet/spoke/support-attachment",
  "GET /api/agent-avatars/{version}/{palette}/{file}",
  // Fleet spokes (GRE-1082): no session; the signed message is the authorization.
  "POST /api/fleet/spoke/register",
  "POST /api/fleet/spoke/check-in",
  "POST /api/fleet/spoke/revoke",
  "POST /api/fleet/spoke/delete",
  // GSAM for Mac licence activation: the one-use licence key is the authorization.
  "POST /api/fleet/spoke/activate",
  // GSAM for Mac P3: Stripe events; the HMAC signature (GSAM_BILLING_EVENTS_SECRET) is the authorization.
  "POST /api/fleet/billing/events",
  "GET /api/health",
  "GET /api/board-claim/{token}",
  "POST /api/cli-auth/challenges",
  "GET /api/cli-auth/challenges/{id}",
  "POST /api/cli-auth/challenges/{id}/cancel",
  "GET /api/invites/{token}",
  "GET /api/invites/{token}/logo",
  "GET /api/invites/{token}/onboarding",
  "GET /api/invites/{token}/onboarding.txt",
  "GET /api/invites/{token}/skills/index",
  "GET /api/invites/{token}/skills/{skillName}",
  "GET /api/invites/{token}/test-resolution",
  "POST /api/invites/{token}/accept",
  "POST /api/join-requests/{requestId}/claim-api-key",
  "GET /api/mcp/project-tools",
  "GET /api/mcp/memory-tools",
  "GET /api/voice-calls/{callId}/mcp",
  "GET /mcp/gateways/{gatewayPublicId}",
  "POST /mcp/gateways/{gatewayPublicId}",
  // Memory sign-in for ChatGPT and Claude.ai: the OAuth handshake itself.
  "GET /.well-known/oauth-protected-resource",
  "GET /.well-known/oauth-protected-resource/api/mcp/memory-tools",
  "GET /.well-known/oauth-authorization-server",
  "GET /.well-known/oauth-authorization-server/api/mcp/memory-tools",
  "GET /.well-known/openid-configuration",
  "POST /oauth/memory/register",
  "GET /oauth/memory/authorize",
  "POST /oauth/memory/token",
  "GET /api/tool-gateway/gateways/{gatewayId}/mcp",
  "POST /api/tool-gateway/gateways/{gatewayId}/mcp",
]);

const BOARD_ONLY_PREFIXES = [
  "/api/announcements/",
  "/api/tour-dismissals/",
  "/api/auth/",
  "/api/admin/",
  "/api/plugins",
  "/api/instance/",
];

const AGENT_RUN_OPERATIONS = new Set([
  "POST /api/mcp/project-tools",
  "POST /api/mcp/memory-tools",
  "POST /api/companies/{companyId}/slack/tasks/{issueId}/tools",
  "POST /api/agents/me/tool-connections",
  "GET /api/agents/me/tool-connections/{connectionId}",
  "PATCH /api/agents/me/tool-connections/{connectionId}",
  "POST /api/agents/me/tool-connections/{connectionId}/reconnect",
  "POST /api/agents/me/tool-connections/{connectionId}/installs/{targetAgentId}",
]);

const BOARD_ONLY_OPERATIONS = new Set([
  "POST /api/companies/{companyId}/voice-calls",
  "POST /api/voice-calls/{callId}/turns",
  "POST /api/voice-calls/{callId}/answers/{answerId}/played",
  "DELETE /api/voice-calls/{callId}",
  "POST /api/voice-calls/{callId}/mcp",
  "GET /api/agents/{id}/project-access",
  "GET /api/agents/{id}/runtime-state",
  "POST /api/agents/{id}/runtime-state/reset-session",
  "GET /api/agents/{id}/task-sessions",
  "POST /api/agents/{id}/project-access",
  "DELETE /api/generated-images/{id}",
  "DELETE /api/generated-videos/{id}",
  "DELETE /api/motion-studies/{id}",
  "POST /api/motion-studies/{id}/proposal",
  "PATCH /api/companies/{companyId}/higgsfield-plan",
  "POST /api/companies/{companyId}/pause",
  "POST /api/companies/{companyId}/resume",
  "PUT /api/companies/{companyId}/memory/stewards/{scopeId}",
  "POST /api/tool-connections/{connectionId}/reenable-after-pause",
  "POST /api/companies/{companyId}/client-support/tickets",
  "PATCH /api/companies/{companyId}/client-support/tickets/{ticketId}",
  "POST /api/companies/{companyId}/client-support/tickets/{ticketId}/attachments",
  "POST /api/companies/{companyId}/crm-sync/bindings",
  "PATCH /api/crm-sync/bindings/{bindingId}",
  "DELETE /api/crm-sync/bindings/{bindingId}",
  "PUT /api/crm-sync/bindings/{bindingId}/field-map",
  "POST /api/crm-sync/bindings/{bindingId}/sync",
  "POST /api/crm-sync/conflicts/{conflictId}/resolve",
  "POST /api/crm-sync/conflicts/{conflictId}/accept-proposal",
  "POST /api/crm-sync/conflicts/{conflictId}/dismiss",
  "PATCH /api/intelligence/recommendations/{id}",
  "GET /api/companies/{companyId}/chats",
  "GET /api/companies/{companyId}/team-chats",
  "POST /api/companies/{companyId}/team-chats",
  "POST /api/companies/{companyId}/team-chats/direct",
  "GET /api/team-chats/{id}",
  "POST /api/team-chats/{id}/members",
  "PUT /api/team-chats/{id}/mute",
  "PUT /api/team-chats/{id}/agents/{agentId}/listening",
  "GET /api/agents/me/team-chats",
  "POST /api/agents/me/team-chats",
  "GET /api/team-chats/{id}/polls",
  "GET /api/team-chats/{id}/reactions",
  "PUT /api/team-chats/{id}/messages/{commentId}/reactions",
  "PUT /api/team-chats/{id}/messages/{commentId}/pin",
  "GET /api/team-chats/{id}/open-items",
  "POST /api/team-chats/{id}/polls",
  "PUT /api/team-chats/{id}/polls/{commentId}/vote",
  "DELETE /api/team-chats/{id}/members/{type}/{principalId}",
  "POST /api/intelligence/recommendations/{id}/task",
  "GET /api/companies/{companyId}/mailbox-oauth/apps",
  "PUT /api/companies/{companyId}/mailbox-oauth/apps/{provider}",
  "POST /api/companies/{companyId}/mailbox-oauth/start",
  "GET /api/mailbox-oauth/callback",
  "POST /api/companies/{companyId}/mailboxes",
  "PUT /api/companies/{companyId}/mailboxes/{mailboxId}/agents",
  "PUT /api/companies/{companyId}/mailboxes/{mailboxId}/drafts",
  "DELETE /api/companies/{companyId}/mailboxes/{mailboxId}",
  "POST /api/companies/{companyId}/mailboxes/{mailboxId}/test",
  "POST /api/companies/{companyId}/organisations/import/pipedrive",
  "POST /api/companies/{companyId}/organisations/import/pipedrive-export",
  "POST /api/companies/{companyId}/organisations/import/hubspot-export",
  "POST /api/companies/{companyId}/organisations/import/notion",
  "GET /api/companies/{companyId}/inbound-task-hooks",
  "POST /api/companies/{companyId}/inbound-task-hooks",
  "PATCH /api/companies/{companyId}/inbound-task-hooks/{hookId}",
  "POST /api/companies/{companyId}/inbound-task-hooks/{hookId}/rotate",
  "DELETE /api/companies/{companyId}/inbound-task-hooks/{hookId}",
  "GET /api/companies/{companyId}/calendar-feed",
  "POST /api/companies/{companyId}/calendar-feed",
  "DELETE /api/companies/{companyId}/calendar-feed",
  "GET /api/companies/{companyId}/outbound-webhooks",
  "POST /api/companies/{companyId}/outbound-webhooks",
  "PATCH /api/companies/{companyId}/outbound-webhooks/{webhookId}",
  "POST /api/companies/{companyId}/outbound-webhooks/{webhookId}/test",
  "GET /api/companies/{companyId}/outbound-webhooks/{webhookId}/deliveries",
  "DELETE /api/companies/{companyId}/outbound-webhooks/{webhookId}",
  "GET /api/companies/{companyId}/alert-rules",
  "POST /api/companies/{companyId}/alert-rules",
  "PATCH /api/companies/{companyId}/alert-rules/{ruleId}",
  "DELETE /api/companies/{companyId}/alert-rules/{ruleId}",
  "PUT /api/companies/{companyId}/pipeline-access/agents/{agentId}",
  "POST /api/companies/{companyId}/website/properties",
  "PATCH /api/companies/{companyId}/website/properties/{propertyId}",
  "DELETE /api/companies/{companyId}/website/properties/{propertyId}",
  "POST /api/companies/{companyId}/website/properties/{propertyId}/google/connect",
  "POST /api/companies/{companyId}/website/properties/{propertyId}/google/disconnect",
  "POST /api/companies/{companyId}/website/properties/{propertyId}/pull",
  "GET /api/website/google/callback",
  // Website Publish, Retry and Rollback are a person's click only (GRE-2108).
  "POST /api/companies/{companyId}/website/sites/{siteId}/releases",
  "POST /api/companies/{companyId}/website/sites/{siteId}/releases/{releaseId}/retry",
  "POST /api/companies/{companyId}/website/sites/{siteId}/releases/{releaseId}/rollback",
  // The website data bridge's read key is made by a person (GRE-2323).
  "POST /api/companies/{companyId}/website/sites/{siteId}/data-bridge/key",
  // Sending a client's Deep Dive to the site, and the site's call-back key, are a person's click only (GRE-2439).
  "POST /api/companies/{companyId}/website/sites/{siteId}/deep-dive-sync/{clientCaseId}",
  "POST /api/companies/{companyId}/website/sites/{siteId}/deep-dive-sync/organisations/{websiteOrganisationId}",
  "PUT /api/companies/{companyId}/website/sites/{siteId}/data-bridge/site-key",
  // Approving and publishing, or withdrawing, a client portal document is a person's click only (GRE-4083).
  "POST /api/companies/{companyId}/website/sites/{siteId}/portal-documents/{documentId}/approve-and-publish",
  "POST /api/companies/{companyId}/website/sites/{siteId}/portal-documents/{documentId}/withdraw",
  "POST /api/companies/{companyId}/workflow-templates",
  "PATCH /api/workflow-templates/{id}",
  "GET /api/companies/{companyId}/releases",
  "POST /api/companies/{companyId}/releases/promote",
  "POST /api/companies/{companyId}/releases/release",
  "POST /api/companies/{companyId}/releases/rollback",
  "POST /api/companies/{companyId}/releases/cancel",
  "POST /api/companies/{companyId}/releases/override",
  "POST /api/companies/{companyId}/releases/queue/{itemId}/cancel",
  "GET /api/companies/{companyId}/ai-connections",
  "POST /api/companies/{companyId}/ai-connections",
  "POST /api/companies/{companyId}/ai-connections/local",
  "POST /api/companies/{companyId}/ai-connections/local/attempts",
  "POST /api/companies/{companyId}/ai-connections/local/check",
  "DELETE /api/companies/{companyId}/ai-connections/local/attempts/{sessionId}",
  "PUT /api/companies/{companyId}/ai-connections/default",
  "GET /api/companies/{companyId}/ai-connections/{connectionId}/active-runs",
  "GET /api/companies/{companyId}/ai-connections/login/{sessionId}",
  "GET /api/companies/{companyId}/member-teams",
  "POST /api/companies/{companyId}/member-teams",
  "PATCH /api/companies/{companyId}/member-teams/{teamId}",
  "DELETE /api/companies/{companyId}/member-teams/{teamId}",
  "GET /api/companies/{companyId}/ai-access",

  "GET /api/companies/{companyId}/project-repositories",
  "GET /api/projects/{id}/git-authorization",
  "PUT /api/projects/{id}/git-authorization",
  "GET /api/projects/{id}/access",
  "PUT /api/projects/{id}/access",
  "PUT /api/projects/{id}/repositories",
  "DELETE /api/issues/{id}/documents/{key}",
  "GET /api/companies/{companyId}/decisions",
  "GET /api/cloud/stacks",
  "GET /api/companies",
  "POST /api/companies",
  "GET /api/companies/stats",
  "GET /api/companies/issues",
  "GET /api/companies/import/jobs/{jobId}",
  "POST /api/board-claim/{token}/claim",
  "GET /api/cli-auth/me",
  "POST /api/companies/{companyId}/openclaw/invite-prompt",
  "PATCH /api/companies/{companyId}/members/{memberId}",
  "PATCH /api/companies/{companyId}/members/{memberId}/role-and-grants",
  "POST /api/companies/{companyId}/members/{memberId}/archive",
  "POST /api/companies/{companyId}/members/{memberId}/two-step/reset",
  "POST /api/companies/{companyId}/legacy-board/retire",
  "POST /api/companies/{companyId}/legacy-board/restore",
  "POST /api/companies/{companyId}/members/{memberId}/handover",
  "POST /api/companies/{companyId}/members/{memberId}/restore",
  "PATCH /api/companies/{companyId}/members/{memberId}/permissions",
  "GET /api/companies/{companyId}/user-directory",
  "GET /api/companies/{companyId}/managed-agent-profiles",
  "POST /api/companies/{companyId}/managed-agent-profiles",
  "GET /api/companies/{companyId}/remote-agent-profiles",
  "POST /api/companies/{companyId}/remote-agent-profiles",
  "POST /api/execution-workspaces/{id}/reconcile-branch",
  "POST /api/execution-workspaces/{id}/login-handoff",
  "GET /api/board-api-keys",
  "POST /api/board-api-keys",
  "DELETE /api/board-api-keys/{keyId}",
  "POST /api/bootstrap/claim",
  "GET /api/companies/{companyId}/resource-memberships/me",
  "PUT /api/companies/{companyId}/resource-memberships/me/agents/{agentId}",
  "PUT /api/companies/{companyId}/resource-memberships/me/documents/{documentId}",
  "PUT /api/companies/{companyId}/resource-memberships/me/pipelines/{pipelineId}",
  "PUT /api/companies/{companyId}/resource-memberships/me/projects/{projectId}",
  "GET /api/companies/{companyId}/secret-provider-configs",
  "POST /api/companies/{companyId}/secret-provider-configs",
  "GET /api/companies/{companyId}/secret-providers/health",
  "POST /api/companies/{companyId}/secret-provider-configs/discovery/preview",
  "GET /api/secret-provider-configs/{id}",
  "PATCH /api/secret-provider-configs/{id}",
  "DELETE /api/secret-provider-configs/{id}",
  "POST /api/secret-provider-configs/{id}/default",
  "POST /api/secret-provider-configs/{id}/health",
  "GET /api/companies/{companyId}/user-secret-definitions",
  "POST /api/companies/{companyId}/user-secret-definitions",
  "PATCH /api/companies/{companyId}/user-secret-definitions/{definitionId}",
  "DELETE /api/companies/{companyId}/user-secret-definitions/{definitionId}",
  "GET /api/companies/{companyId}/user-secret-definitions/{definitionId}/coverage",
  "GET /api/companies/{companyId}/me/user-secrets",
  "POST /api/companies/{companyId}/me/user-secrets",
  "PATCH /api/companies/{companyId}/me/user-secrets/{secretId}",
  "POST /api/companies/{companyId}/me/user-secrets/{secretId}/rotate",
  "DELETE /api/companies/{companyId}/me/user-secrets/{secretId}",
  "POST /api/companies/{companyId}/secrets/remote-import",
  "POST /api/companies/{companyId}/secrets/remote-import/preview",
  "GET /api/secrets/{id}/usage",
  "GET /api/secrets/{id}/access-events",
  "POST /api/health/dev-server/restart",
  "POST /api/issues/{issueId}/file-resources/availability",
  "POST /api/issues/{id}/stalled-review-decision",
  "GET /api/issues/{issueId}/file-resources/content",
  "GET /api/issues/{issueId}/file-resources/list",
  "GET /api/issues/{issueId}/file-resources/resolve",
  "POST /api/issues/{id}/interactions/{interactionId}/accept",
  "POST /api/issues/{id}/interactions/{interactionId}/reject",
  "POST /api/issues/{id}/interactions/{interactionId}/steps-progress",
  "POST /api/issues/{id}/interactions/{interactionId}/respond",
  "POST /api/issues/{id}/interactions/{interactionId}/skip",
  "POST /api/issues/{id}/interactions/{interactionId}/withdraw",
  "GET /api/companies/{companyId}/tools/gallery",
  "GET /api/companies/{companyId}/tools/apps/{galleryKey}/preflight",
  "POST /api/companies/{companyId}/tools/apps/connect",
  "POST /api/companies/{companyId}/tools/apps/{connectionId}/finalize-oauth-access",
  "POST /api/companies/{companyId}/tools/apps/{connectionId}/finish",
  "GET /api/companies/{companyId}/tools/apps/attention",
  "GET /api/companies/{companyId}/tools/agent-access",
  "GET /api/companies/{companyId}/tools/action-requests",
  "GET /api/companies/{companyId}/tools/examples",
  "POST /api/companies/{companyId}/tools/examples/{id}/install",
  "POST /api/companies/{companyId}/tools/examples/{id}/smoke",
  "GET /api/companies/{companyId}/tools/applications",
  "POST /api/companies/{companyId}/tools/applications",
  "PATCH /api/tool-applications/{applicationId}",
  "DELETE /api/tool-applications/{applicationId}",
  "GET /api/companies/{companyId}/tools/connections",
  "POST /api/companies/{companyId}/tools/connections",
  "POST /api/companies/{companyId}/tools/connections/{connectionId}/start-authorization",
  "GET /api/tool-connections/{connectionId}",
  "GET /api/tool-connections/{connectionId}/grants",
  "POST /api/tool-connections/{connectionId}/grants/installations",
  "POST /api/tool-connections/{connectionId}/grants/{grantId}/delegations",
  "DELETE /api/tool-connections/{connectionId}/grants/{grantId}/delegations/{delegationId}",
  "DELETE /api/tool-connections/{connectionId}/grants/{grantId}",
  "GET /api/tool-connections/{connectionId}/usage",
  "PATCH /api/tool-connections/{connectionId}",
  "DELETE /api/tool-connections/{connectionId}",
  "POST /api/tool-connections/{connectionId}/health-check",
  "POST /api/tool-connections/{connectionId}/reconnect",
  "POST /api/tool-connections/{connectionId}/railway/ssh",
  "POST /api/tool-connections/{connectionId}/catalog/refresh",
  "GET /api/tool-connections/{connectionId}/catalog",
  "GET /api/tool-connections/{connectionId}/activity",
  "GET /api/tool-connections/{connectionId}/test-agents",
  "GET /api/tool-connections/{connectionId}/test-agents/{agentId}/access",
  "POST /api/tool-connections/{connectionId}/test-agents/{agentId}/check",
  "POST /api/tool-connections/{connectionId}/test-calls",
  "GET /api/tool-connections/{connectionId}/test-calls/{actionRequestId}",
  "POST /api/agents/me/connections/{connectionId}/start-authorization",
  "POST /api/agents/me/connections/{connectionId}/token",
  "POST /api/tools/oauth/{connectionId}/start",
  "GET /api/tools/oauth/callback",
  "GET /api/tools/vercel-connect/callback",
  "GET /api/connection-intents/{interactionId}/setup-options",
  "POST /api/connection-intents/{interactionId}/phase",
  "POST /api/connection-intents/{interactionId}/complete",
  "POST /api/connection-intents/{interactionId}/decline",
  "GET /api/companies/{companyId}/tools/profiles",
  "POST /api/companies/{companyId}/tools/profiles",
  "GET /api/companies/{companyId}/tools/profiles/effective/agents/{agentId}",
  "GET /api/tool-profiles/{profileId}/new-tools",
  "PATCH /api/tool-profiles/{profileId}",
  "POST /api/tool-profiles/{profileId}/duplicate",
  "DELETE /api/tool-profiles/{profileId}",
  "POST /api/tool-profiles/{profileId}/new-tools/review",
  "POST /api/tool-profiles/{profileId}/entries",
  "PATCH /api/tool-profile-entries/{entryId}",
  "DELETE /api/tool-profile-entries/{entryId}",
  "POST /api/companies/{companyId}/tools/profiles/{profileId}/bind",
  "POST /api/companies/{companyId}/tools/profiles/{profileId}/unbind",
  "GET /api/companies/{companyId}/tools/runtime-slots",
  "POST /api/companies/{companyId}/tools/runtime-slots/{id}/stop",
  "POST /api/companies/{companyId}/tools/runtime-slots/{id}/restart",
  "GET /api/companies/{companyId}/tools/runtime-health",
  "GET /api/companies/{companyId}/tools/runs/{runId}/decisions",
  "GET /api/companies/{companyId}/tools/trust-rules",
  "GET /api/companies/{companyId}/tools/policies",
  "POST /api/companies/{companyId}/tools/policies/reorder",
  "POST /api/companies/{companyId}/tools/policies",
  "POST /api/companies/{companyId}/tools/policies/{policyId}/duplicate",
  "PATCH /api/companies/{companyId}/tools/policies/{policyId}",
  "DELETE /api/companies/{companyId}/tools/policies/{policyId}",
  "POST /api/companies/{companyId}/tools/action-requests/{actionRequestId}/trust-rule",
  "POST /api/companies/{companyId}/tools/trust-rules/{policyId}/revoke",
  "GET /api/companies/{companyId}/tools/stdio-templates",
  "POST /api/companies/{companyId}/tools/stdio-templates",
  "POST /api/companies/{companyId}/tools/stdio-templates/{templateId}/disable",
  "POST /api/companies/{companyId}/tools/mcp/import-json",
  "POST /api/companies/{companyId}/tools/policy/test",
  "GET /api/companies/{companyId}/tools/gateways",
  "POST /api/companies/{companyId}/tools/gateways",
  "PATCH /api/tool-gateway/gateways/{gatewayId}",
  "POST /api/tool-gateway/gateways/{gatewayId}/tokens",
  "POST /api/tool-gateway/gateway-tokens/{tokenId}/revoke",
  "POST /api/tool-gateway/action-requests/{id}/approve",
  "POST /api/tool-gateway/action-requests/{id}/decline",
  "POST /api/companies/{companyId}/email/inspect",
  "POST /api/companies/{companyId}/email/inboxes",
  "POST /api/companies/{companyId}/email/connections",
  "POST /api/companies/{companyId}/email/connections/{connectionId}/inspect",
  "POST /api/email/inboxes/{endpointId}/control",
  "POST /api/email/inboxes/{endpointId}/reconnect",
  "POST /api/companies/{companyId}/email/deliveries/{publicationId}/resolve",
  // Chat endpoints expose provider credentials, identity mappings, access
  // policy, and replay controls. Every mounted handler asserts a board actor;
  // keep the generated security contract equally restrictive.
  "GET /api/slack/search/callback",
  "GET /api/companies/{companyId}/slack/endpoints/{endpointId}/capabilities",
  "GET /api/companies/{companyId}/slack/endpoints/{endpointId}/search",
  "PUT /api/companies/{companyId}/slack/endpoints/{endpointId}/search",
  "POST /api/companies/{companyId}/slack/endpoints/{endpointId}/search/connect",
  "DELETE /api/companies/{companyId}/slack/endpoints/{endpointId}/search",
  "GET /api/companies/{companyId}/chat-endpoints",
  "POST /api/companies/{companyId}/chat-endpoints",
  "GET /api/chat-endpoints/{endpointId}",
  "GET /api/chat-endpoints/{endpointId}/github/configuration",
  "PUT /api/chat-endpoints/{endpointId}/github/configuration",
  "POST /api/chat-endpoints/{endpointId}/github/verify",
  "PUT /api/chat-endpoints/{endpointId}/github/progress",
  "GET /api/chat-endpoints/{endpointId}/github/reviews",
  "GET /api/chat-endpoints/{endpointId}/github/personal-connections",
  "POST /api/chat-endpoints/{endpointId}/github/identity",
  "POST /api/chat-endpoints/{endpointId}/github/people/lookup",
  "POST /api/chat-endpoints/{endpointId}/github/registration",
  "POST /api/chat-endpoints/{endpointId}/github/app",
  "POST /api/chat-endpoints/{endpointId}/github/repositories/refresh",
  "PATCH /api/chat-endpoints/{endpointId}",
  "POST /api/chat-endpoints/{endpointId}/setup",
  "POST /api/chat-endpoints/{endpointId}/setup-secret",
  "POST /api/chat-endpoints/{endpointId}/test",
  "POST /api/chat-endpoints/{endpointId}/finish",
  "GET /api/chat-endpoints/{endpointId}/test-status",
  "POST /api/chat-endpoints/{endpointId}/photon/inspect",
  "GET /api/chat-endpoints/{endpointId}/resources",
  "PUT /api/chat-endpoints/{endpointId}/resources",
  "GET /api/chat-endpoints/{endpointId}/principals",
  "POST /api/chat-endpoints/{endpointId}/principals/{principalId}/link-intent",
  "DELETE /api/chat-endpoints/{endpointId}/principals/{principalId}/link",
  "POST /api/chat-identity-links/confirm",
  "GET /api/chat-identity-links/preview",
  "POST /api/chat-identity-links/request-access",
  "GET /api/chat-endpoints/{endpointId}/conversations",
  "GET /api/chat-endpoints/{endpointId}/activity",
  "POST /api/chat-endpoints/{endpointId}/deliveries/{deliveryId}/replay",
  "POST /api/chat-endpoints/{endpointId}/publications/{publicationId}/replay",
  "POST /api/chat-endpoints/{endpointId}/publications/{publicationId}/resolve",
  "POST /api/chat-endpoints/{endpointId}/actions/{actionId}/resolve",
  "GET /api/issues/{id}/tree-control/state",
  "POST /api/issues/{id}/tree-control/preview",
  "GET /api/issues/{id}/tree-holds",
  "POST /api/issues/{id}/tree-holds",
  "GET /api/issues/{id}/tree-holds/{holdId}",
  "POST /api/issues/{id}/tree-holds/{holdId}/release",
  "POST /api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications",
  "GET /api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications/{publicationId}/status",
  "GET /api/issues/{issueId}/chat-binding",
]);

const INSTANCE_ADMIN_OPERATIONS = new Set([
  "PUT /api/fleet/instances/{id}/support-queue",
  "POST /api/instance/entitlements/sync",
  "GET /api/instance/client-support/outbox",
  "GET /api/instance/client-support/attachments/{attachmentId}/content",
  "POST /api/instance/client-support/inbox",
  "GET /api/fleet/instances",
  "POST /api/fleet/instances",
  "POST /api/fleet/instances/{id}/registration-code",
  "POST /api/fleet/instances/{id}/revoke",
  "DELETE /api/fleet/instances/{id}",
  "GET /api/fleet/instances/{id}/check-ins",
  "POST /api/fleet/licences",
  "PUT /api/fleet/instances/{id}/entitlement",
  "GET /api/fleet/instances/{id}/operator-login",
  "POST /api/fleet/instances/{id}/orders",
  "GET /api/fleet/catalogue",
  "POST /api/fleet/catalogue",
  "PUT /api/fleet/catalogue/{id}",
  "DELETE /api/fleet/catalogue/{id}",
  "PUT /api/fleet/instances/{id}/billing",
  "POST /api/companies",
  "POST /api/plugins/install",
  "POST /api/instance/database-backups",
  "POST /api/admin/users/{userId}/promote-instance-admin",
  "POST /api/admin/users/{userId}/demote-instance-admin",
  "PUT /api/admin/users/{userId}/company-access",
]);

const CREATED_OPERATIONS = new Set([
  "POST /api/companies/{companyId}/voice-calls",
  "POST /api/companies/{companyId}/studio-looks",
  "POST /api/fleet/instances",
  "POST /api/fleet/instances/{id}/registration-code",
  "POST /api/fleet/spoke/register",
  "POST /api/fleet/licences",
  "POST /api/fleet/spoke/activate",
  "POST /api/fleet/instances/{id}/orders",
  "POST /api/fleet/catalogue",
  "POST /api/adapters/install",
  "POST /api/chat-endpoints/{endpointId}/setup-secret",
  "POST /api/companies/{companyId}/agent-hires",
  "POST /api/companies/{companyId}/agents",
  "POST /api/agents/{id}/keys",
  "POST /api/companies/{companyId}/approvals",
  "POST /api/approvals/{id}/comments",
  "POST /api/companies/{companyId}/assets/images",
  "POST /api/companies/{companyId}/references",
  "POST /api/companies/{companyId}/logo",
  "POST /api/companies/{companyId}/onboarding-seed",
  "POST /api/cli-auth/challenges",
  "POST /api/board-api-keys",
  "POST /api/companies",
  "POST /api/companies/{companyId}/invites",
  "POST /api/companies/{companyId}/openclaw/invite-prompt",
  "POST /api/companies/{companyId}/cost-events",
  "POST /api/companies/{companyId}/finance-events",
  "POST /api/companies/{companyId}/secret-provider-configs",
  "POST /api/companies/{companyId}/environments",
  "POST /api/environments/{environmentId}/custom-image-setup-sessions",
  "POST /api/companies/{companyId}/goals",
  "POST /api/companies/{companyId}/agent-teams",
  "POST /api/companies/{companyId}/memory/scopes",
  "POST /api/companies/{companyId}/memory/records",
  "POST /api/companies/{companyId}/memory/steward/grants",
  "POST /api/companies/{companyId}/memory/steward/grants/live",
  "POST /api/companies/{companyId}/labels",
  "POST /api/issues/{id}/documents/{key}/annotations",
  "POST /api/issues/{id}/documents/{key}/annotations/{threadId}/comments",
  "POST /api/routines/{id}/description/annotations",
  "POST /api/routines/{id}/description/annotations/{threadId}/comments",
  "POST /api/issues/{id}/work-products",
  "POST /api/issues/{id}/deliverables",
  "POST /api/companies/{companyId}/deliverables/mark",
  "POST /api/companies/{companyId}/deliverables/{id}/comments",
  "POST /api/companies/{companyId}/deliverables/{id}/comments/send",
  "POST /api/issues/{id}/low-trust/promotions",
  "POST /api/issues/{id}/approvals",
  "POST /api/companies/{companyId}/issues",
  "POST /api/issues/{id}/children",
  "POST /api/issues/{id}/interactions",
  "POST /api/issues/{id}/agent-questions",
  "POST /api/issues/{id}/comments",
  "POST /api/companies/{companyId}/issues/{issueId}/attachments",
  "POST /api/companies/{companyId}/projects",
  "POST /api/projects/{id}/workspaces",
  "POST /api/companies/{companyId}/routines",
  "POST /api/companies/{companyId}/folders",
  "POST /api/companies/{companyId}/folders/ensure-my",
  "POST /api/routines/{id}/triggers",
  "POST /api/companies/{companyId}/secrets",
  "POST /api/companies/{companyId}/user-secret-definitions",
  "POST /api/companies/{companyId}/me/user-secrets",
  "POST /api/companies/{companyId}/skills",
  "POST /api/companies/{companyId}/skills/import",
  "POST /api/join-requests/{requestId}/claim-api-key",
  "POST /api/admin/users/{userId}/promote-instance-admin",
  "POST /api/plugins/install",
  "POST /api/instance/database-backups",
  "POST /api/companies/{companyId}/tools/applications",
  "POST /api/companies/{companyId}/tools/connections",
  "POST /api/companies/{companyId}/tools/action-requests/{actionRequestId}/trust-rule",
  "POST /api/companies/{companyId}/tools/gateways",
  "POST /api/tool-gateway/gateways/{gatewayId}/tokens",
  "POST /api/tool-gateway/sessions",
]);

const ACCEPTED_OPERATIONS = new Set([
  "POST /api/companies/{companyId}/generated-images",
  "POST /api/companies/{companyId}/generated-images/variations",
  "POST /api/companies/{companyId}/generated-videos",
  "POST /api/companies/{companyId}/releases/release",
  "POST /api/companies/{companyId}/releases/rollback",
  "POST /api/companies/{companyId}/releases/queue",
  "POST /api/companies/{companyId}/email/send",
  "POST /api/companies/import",
  "POST /api/health/dev-server/restart",
  "POST /api/invites/{token}/accept",
]);

const FORBIDDEN_RESPONSE = {
  description: "Forbidden",
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/Error" },
    },
  },
};

function operationKey(method: string, path: string) {
  return `${method.toUpperCase()} ${path}`;
}

function isBoardOnlyOperation(method: string, path: string) {
  const key = operationKey(method, path);
  if (BOARD_ONLY_OPERATIONS.has(key)) return true;
  return BOARD_ONLY_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function resolveOperationAuthLevel(
  method: string,
  path: string,
): OpenApiAuthLevel {
  const key = operationKey(method, path);
  if (PUBLIC_OPERATIONS.has(key)) return "public";
  if (AGENT_RUN_OPERATIONS.has(key)) return "agent_run";
  if (RUNTIME_TOOLS_OPERATIONS.has(key)) return "runtime_tools";
  if (INSTANCE_ADMIN_OPERATIONS.has(key)) return "instance_admin";
  if (
    isBoardOnlyOperation(method, path) ||
    experimentalApiMetadata[`${method.toUpperCase()} ${path}`]?.boardOnly
  )
    return "board";
  return "authenticated";
}

function applyOperationStatusOverride(
  operation: Record<string, unknown>,
  fromStatus: string,
  toStatus: string,
) {
  const responses = operation.responses as Record<string, unknown> | undefined;
  if (!responses || !responses[fromStatus] || responses[toStatus]) return;
  responses[toStatus] = responses[fromStatus];
  delete responses[fromStatus];
}

function applyDocumentFixups(document: any): any {
  document.components ??= {};
  document.components.securitySchemes = {
    [BOARD_SESSION_AUTH_SCHEME]: {
      type: "apiKey",
      in: "cookie",
      name: "paperclip_session",
      description:
        "Board session cookie in authenticated mode. GS Agentic Manager uses Better Auth; cookie transport may vary by deployment.",
    },
    [BOARD_API_KEY_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Board API Key",
      description:
        "Board API key presented in the Authorization bearer header.",
    },
    [AGENT_BEARER_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Agent API Key or Agent JWT",
      description:
        "Agent API key or GS Agentic Manager-issued local agent JWT presented in the Authorization bearer header.",
    },
    [RUNTIME_TOOLS_BEARER_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Heartbeat-bound runtime tools token",
      description:
        "Scoped token bound to an active heartbeat run and presented in the Authorization bearer header. The GitHub credential endpoint requires the distinct github_credentials scope.",
    },
    [AGENT_RUN_AUTH_SCHEME]: {
      type: "http",
      scheme: "bearer",
      bearerFormat: "Task-bound agent JWT",
      description: "GS Agentic Manager-issued JWT bound to an active task run. Agent API keys, board sessions, and connection-only tokens are rejected.",
    },
  };
  document.security = AUTHENTICATED_SECURITY;

  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const [method, operation] of Object.entries(
      pathItem as Record<string, any>,
    )) {
      const authLevel = resolveOperationAuthLevel(method, path);
      if (authLevel === "public") {
        operation.security = [];
      } else if (authLevel === "agent_run") {
        operation.security = [securityRequirement(AGENT_RUN_AUTH_SCHEME)];
      } else if (authLevel === "runtime_tools") {
        operation.security = RUNTIME_TOOLS_SECURITY;
      } else if (authLevel === "authenticated") {
        operation.security = AUTHENTICATED_SECURITY;
      } else {
        operation.security = BOARD_SECURITY;
      }

      operation["x-paperclip-authorization"] =
        authLevel === "instance_admin"
          ? { actor: "board", instanceAdmin: true }
          : authLevel === "board"
            ? { actor: "board" }
            : authLevel === "agent_run"
              ? { actor: "agent", heartbeatBound: true, taskBound: true }
            : authLevel === "runtime_tools"
              ? { actor: "runtime_tools", heartbeatBound: true }
              : authLevel === "authenticated"
                ? { actor: "board_or_agent" }
                : { actor: "public" };

      const key = operationKey(method, path);
      if (authLevel !== "public") {
        const responses = (operation.responses ??= {}) as Record<
          string,
          unknown
        >;
        if (!responses["403"]) {
          responses["403"] = FORBIDDEN_RESPONSE;
        }
      }
      if (CREATED_OPERATIONS.has(key)) {
        applyOperationStatusOverride(operation, "200", "201");
      }
      if (ACCEPTED_OPERATIONS.has(key)) {
        applyOperationStatusOverride(operation, "200", "202");
      }
    }
  }

  return document;
}

// ─── Health ──────────────────────────────────────────────────────────────────

// Shared by the healthy and database-unreachable responses: full details
// (including serverInfo) ride only on board/agent-actor responses.
const healthServerInfoSchema = z
  .object({
    processStartedAt: z.string().datetime(),
    git: z.union([
      z
        .object({
          available: z.literal(true),
          fullSha: z.string(),
          shortSha: z.string(),
          branchName: z.string().nullable(),
          subject: z.string(),
          committedAt: z.string().datetime().nullable(),
          localChanges: z.union([
            z
              .object({
                available: z.literal(true),
                hasLocalChanges: z.boolean(),
                stagedFileCount: z.number().int().nonnegative(),
                unstagedFileCount: z.number().int().nonnegative(),
                untrackedFileCount: z.number().int().nonnegative(),
              })
              .strict(),
            z
              .object({
                available: z.literal(false),
                unavailableReason: z.enum(["git_status_unavailable"]),
              })
              .strict(),
          ]),
        })
        .strict(),
      z
        .object({
          available: z.literal(false),
          unavailableReason: z.enum([
            "git_unavailable",
            "invalid_git_metadata",
          ]),
        })
        .strict(),
    ]),
  })
  .strict();

registry.registerPath({
  method: "get",
  path: "/api/health",
  tags: ["health"],
  summary: "Health check",
  responses: {
    200: r.ok(
      z.object({
        status: z.enum(["ok", "unhealthy"]),
        version: z.string().optional(),
        // Running build commit (full git SHA), or null when git metadata is
        // unavailable. Present on every response shape, including redacted ones.
        commit: z.string().nullable(),
        deploymentMode: z.string().optional(),
        cloud: z
          .object({
            managed: z.literal(true),
            managedBy: z.literal("paperclip-cloud"),
            stackSlug: z.string().nullable(),
            stackDisplayName: z.string().optional(),
            cloudBaseUrl: z.string().nullable(),
          })
          .strict()
          .optional(),
        bootstrapStatus: z.enum(["ready", "bootstrap_pending"]).optional(),
        bootstrapInviteActive: z.boolean().optional(),
        databaseBackup: z
          .object({
            enabled: z.boolean(),
            status: z.enum(["ok", "warning"]),
            backupDir: z.string().optional(),
            maxAgeHours: z.number().optional(),
            latestBackup: z
              .object({
                name: z.string(),
                path: z.string(),
                mtime: z.string().datetime(),
                ageHours: z.number(),
                sizeBytes: z.number(),
              })
              .nullable()
              .optional(),
            lastFailure: z
              .object({
                path: z.string(),
                mtime: z.string().datetime(),
                message: z.string(),
              })
              .nullable()
              .optional(),
            warnings: z.array(
              z.object({
                code: z.enum([
                  "database_backup_check_failed",
                  "database_backup_last_failure",
                  "database_backup_missing",
                  "database_backup_stale",
                ]),
                message: z.string(),
              }),
            ),
          })
          .optional(),
        warnings: z
          .array(
            z.object({
              code: z.string(),
              message: z.string(),
            }),
          )
          .optional(),
        serverInfo: healthServerInfoSchema.optional(),
      }),
    ),
    // The database-unreachable body still carries version and commit so
    // deployment tooling can verify the running build during an outage;
    // serverInfo rides only on full-details (board/agent) responses.
    503: {
      description: "Service unavailable",
      content: {
        "application/json": {
          schema: z.object({
            status: z.literal("unhealthy"),
            version: z.string(),
            serverVersion: z.string(),
            commit: z.string().nullable(),
            error: z.literal("database_unreachable"),
            reason: z.literal("shared_memory_lost").optional(),
            hint: z.string().optional(),
            serverInfo: healthServerInfoSchema.optional(),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/openapi.json",
  tags: ["health"],
  summary: "Get the generated OpenAPI document",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Companies ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/cloud/stacks",
  tags: ["cloud"],
  summary: "List the current Cloud tenant user's stacks",
  responses: {
    200: r.ok(),
    403: r.forbidden,
    404: r.notFound,
    502: r.serverError,
    503: r.serverError,
    500: r.serverError,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies",
  tags: ["companies"],
  summary: "List companies",
  description:
    "Requires a board user. Instance admins can list the full directory; scope=accessible limits the list to companies the caller can enter.",
  request: {
    query: z.object({ scope: z.enum(["accessible"]).optional() }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies",
  tags: ["companies"],
  summary: "Create a company",
  request: { body: jsonBody(createCompanySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/stats",
  tags: ["companies"],
  summary: "Company stats",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}",
  tags: ["companies"],
  summary: "Get a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/default-chat-agent",
  tags: ["companies"],
  summary: "The agent a new chat opens with: the board's choice when it can chat, else the team's lead",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/artifacts",
  tags: ["companies"],
  summary: "List company artifacts",
  request: {
    params: z.object({ companyId: z.string() }),
    query: companyArtifactsQuerySchema,
  },
  responses: {
    200: {
      description: "Company artifact projection",
      content: {
        "application/json": {
          schema: companyArtifactsResponseSchema,
        },
      },
    },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/timeline",
  tags: ["companies"],
  summary: "Get company work timeline",
  request: {
    params: z.object({ companyId: z.string() }),
    query: workTimelineQuerySchema,
  },
  responses: {
    200: r.ok(workTimelineResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}",
  tags: ["companies"],
  summary: "Update a company",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateCompanySchema.partial()),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/branding",
  tags: ["companies"],
  summary: "Update company branding",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateCompanyBrandingSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/archive",
  tags: ["companies"],
  summary: "Archive a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}",
  tags: ["companies"],
  summary: "Delete a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/pause",
  tags: ["companies"],
  summary: "Pause a company: stops runs, wakes, routines and every connection (owners and admins)",
  body: pauseCompanySchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/resume",
  tags: ["companies"],
  summary: "Resume a paused company with a named operator and reason; turns no connection back on (owners and admins)",
  body: resumeCompanySchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/feedback-traces",
  tags: ["companies"],
  summary: "List company feedback traces",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/exports",
  tags: ["companies"],
  summary: "Export company data",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/exports/preview",
  tags: ["companies"],
  summary: "Preview company export",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/imports/preview",
  tags: ["companies"],
  summary: "Preview company import",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/imports/apply",
  tags: ["companies"],
  summary: "Apply company import",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// Explicit task-bound email. Board setup and agent actions share the same vaulted
// connection, while automatic chat publication never applies to these endpoints.
for (const [method, path, summary, body, success] of [
  ["post", "/api/companies/{companyId}/email/connections", "Save AgentMail credential and access", emailConnectionSchema, 201],
  ["post", "/api/companies/{companyId}/email/connections/{connectionId}/inspect", "Inspect inboxes using a saved AgentMail credential", undefined, 200],
  ["get", "/api/companies/{companyId}/email/inboxes", "List authorized AgentMail inboxes", undefined, 200],
  ["post", "/api/companies/{companyId}/email/inspect", "Inspect AgentMail inboxes and verified domains for setup", z.object({ apiKey: z.string().min(1).max(4096) }).strict(), 200],
  ["post", "/api/companies/{companyId}/email/inboxes", "Create or attach an agent email inbox", emailEndpointSetupSchema, 201],
  ["post", "/api/email/inboxes/{endpointId}/control", "Pause, resume or disconnect an email inbox", z.object({ action: z.enum(["pause", "resume", "remove"]) }).strict(), 200],
  ["post", "/api/email/inboxes/{endpointId}/reconnect", "Reconnect the same email inbox", z.object({ apiKey: z.string().min(1).max(4096), receiveMode: z.enum(["websocket", "webhook"]) }).strict(), 200],
  ["post", "/api/companies/{companyId}/email/send", "Explicitly send email: start a child task or reply to a bound conversation", emailSendSchema, 202],
  ["get", "/api/companies/{companyId}/email/tasks/{issueId}", "Read a task's email thread, full text context, recipients and delivery outcomes", undefined, 200],
  ["get", "/api/companies/{companyId}/email/deliveries/{publicationId}", "Check queued, sent, delivered, failed or uncertain email delivery", undefined, 200],
  ["post", "/api/companies/{companyId}/email/deliveries/{publicationId}/resolve", "Resolve uncertain email after checking the provider", z.object({ outcome: z.enum(["sent", "failed"]), providerMessageId: z.string().min(1).max(998).optional() }).strict(), 200],
] as const) {
  registry.registerPath({ method, path, tags: ["Email"], summary,
    description: "Experimental AgentMail channel. Internal comments never send email. Agent sends require assigned inbox and task ownership, active run authority, and configured action policies. Preserve the same idempotencyKey and payload across retries. New conversations create an email child task; replies require conversationId and replyToMessageId. Reply-all is deliberate and never includes Bcc.",
    request: { params: z.object(Object.fromEntries([...path.matchAll(/\{([^}]+)\}/g)].map(match => [match[1], z.string().uuid()]))), ...(body ? { body: jsonBody(body) } : {}) },
    responses: { [success]: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
  });
}

// Slack bot tools use the verified task/run identity; setup and search grants
// remain board-only and company/endpoint scoped.
for (const [method, path, summary, body] of [
  ["get", "/api/companies/{companyId}/slack/endpoints/{endpointId}/capabilities", "Inspect Slack bot capabilities and missing scopes", undefined],
  ["get", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search", "Read personal Slack search authorization status", undefined],
  ["put", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search", "Configure optional Slack search OAuth credentials", slackSearchConfigSchema],
  ["post", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search/connect", "Begin personal Slack search authorization", undefined],
  ["delete", "/api/companies/{companyId}/slack/endpoints/{endpointId}/search", "Disconnect personal Slack search and invalidate pending authorization", undefined],
  ["post", "/api/companies/{companyId}/slack/tasks/{issueId}/tools", "Execute a task-bound Slack bot tool", slackToolCallSchema],
] as const) {
  registry.registerPath({ method, path, tags: ["chat-channels"], summary,
    description: "Experimental Slack task tools. Current company, endpoint, linked requester, task/run authority and action permissions are revalidated. Bot credentials remain server-side. Search grants never authorize writes or expand bot membership. Native search is unavailable until the runtime qualifies transient result handling.",
    request: { params: z.object(Object.fromEntries([...path.matchAll(/\{([^}]+)\}/g)].map(match => [match[1], z.string().uuid()]))), ...(body ? { body: jsonBody(body) } : {}) },
    responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
  });
}
registry.registerPath({ method: "get", path: "/api/slack/search/callback", tags: ["chat-channels"], summary: "Complete personal Slack search OAuth",
  description: "Requires the same signed-in user, single-use state, linked Slack identity and workspace; redirects to connector Access. Never accepts model-supplied identity.",
  request: { query: z.object({ state: z.string(), code: z.string() }) },
  responses: { 302: { description: "Redirect to connector Access" }, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

// ─── Chat Channels ─────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/chat-endpoints",
  tags: ["chat-channels"],
  summary: "List chat endpoints in a company",
  description:
    "Lists non-archived provider bot endpoints visible to the current board user. Endpoints are company-scoped.",
  request: { params: z.object({ companyId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatEndpointResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/chat-endpoints",
  tags: ["chat-channels"],
  summary: "Create a chat endpoint",
  description:
    "Creates one provider bot endpoint bound permanently to one GS Agentic Manager agent. Provider setup and verification happen in later calls.",
  request: {
    params: z.object({ companyId: z.string().uuid() }),
    body: jsonBody(createChatEndpointSchema),
  },
  responses: {
    201: r.ok(chatEndpointResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}",
  tags: ["chat-channels"],
  summary: "Get a chat endpoint",
  description:
    "Returns a chat endpoint only when it belongs to a company accessible to the current board user; an inaccessible endpoint is reported as not found.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

const githubConfigurationResponseSchema = z.object({
  companyId: z.string().uuid(),
  endpointId: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  configuration: githubChatConfigurationSchema,
  updatedByUserId: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
const githubPersonResponseSchema = z.object({ githubUserId: z.string(), login: z.string() });
const githubBotOperations: Array<{
  method: string;
  suffix: string;
  summary: string;
  description: string;
  body?: z.ZodTypeAny;
  response: z.ZodTypeAny;
}> = [
  {
    method: "get", suffix: "configuration", summary: "Read GitHub bot review configuration",
    description: "Returns saved company-scoped configuration and its revision, or disabled defaults for an existing chat connection. Requires connection-management access.",
    response: githubConfigurationResponseSchema,
  },
  {
    method: "put", suffix: "configuration", summary: "Save GitHub bot review configuration",
    description: "Compares the configuration revision and rechecks members, sponsors, repositories, and agent tool governance. Does not change the bot's assigned agent or enable formal reviews implicitly.",
    body: updateGitHubChatConfigurationSchema, response: githubConfigurationResponseSchema,
  },
  {
    method: "post", suffix: "verify", summary: "Verify GitHub bot and assigned-agent capabilities",
    description: "Separately checks signed delivery, App identity, current repository permissions, effective tool access, and runtime support. Requires connection-management access.",
    response: z.object({ ready: z.boolean(), checks: z.array(z.object({ key: z.string(), label: z.string(), ok: z.boolean(), detail: z.string() })) }),
  },
  {
    method: "put", suffix: "progress", summary: "Save GitHub setup progress",
    description: "Saves the resumable wizard stage without granting access or bypassing verification.",
    body: z.object({ stage: z.enum(["connect", "install", "repositories", "verify", "identity", "behavior", "test"]) }).strict(),
    response: chatEndpointResponseSchema,
  },
  {
    method: "get", suffix: "reviews", summary: "List review evidence attached to GS Agentic Manager tasks",
    description: "Returns up to 100 newest review records for this endpoint. Each review references ordinary GS Agentic Manager tasks and runs; it is not an independent scheduler.",
    response: z.array(z.object({
      id: z.string().uuid(), companyId: z.string().uuid(), endpointId: z.string().uuid(),
      issueId: z.string().uuid(), runId: z.string().uuid().nullable(), repositoryId: z.string(),
      repository: z.string(), pullNumber: z.number().int(), headSha: z.string(),
      configurationRevision: z.number().int(), state: z.enum(["queued", "running", "completed", "incomplete", "error", "superseded", "manual_required"]),
      assessment: githubReviewAssessmentSchema.nullable(),
      conclusion: z.enum(["success", "failure", "neutral", "action_required"]).nullable(),
      checkUrl: z.string().nullable(), summaryUrl: z.string().nullable(),
      createdAt: z.string(), updatedAt: z.string(),
    }).passthrough()),
  },
  {
    method: "get", suffix: "personal-connections", summary: "List the current user's GitHub identity connections",
    description: "Lists only the signed-in user's GitHub grants in this company. Shared and agent credentials cannot prove a person's identity.",
    response: z.array(z.object({ connectionId: z.string().uuid(), name: z.string(), status: z.string(), login: z.string().nullable(), enabled: z.boolean() })),
  },
  {
    method: "post", suffix: "identity", summary: "Verify or confirm your own GitHub identity",
    description: "Resolves the current user's personal connection and verifies GET /user with GitHub. Omitting confirmedGithubUserId previews the identity; supplying its exact ID explicitly confirms ownership after revalidation.",
    body: z.object({ connectionId: z.string().uuid(), confirmedGithubUserId: z.string().regex(/^[1-9][0-9]*$/).optional() }).strict(),
    response: githubPersonResponseSchema.extend({ avatarUrl: z.string().nullable(), connectionId: z.string().uuid(), grantId: z.string().uuid() }),
  },
  {
    method: "post", suffix: "people/lookup", summary: "Resolve a GitHub username to its stable identity",
    description: "Verifies the account with GitHub. Lookup does not grant bot access, link a teammate, or confer the sponsor's credentials.",
    body: z.object({ login: z.string().min(1).max(44) }).strict(), response: githubPersonResponseSchema,
  },
  {
    method: "post", suffix: "registration", summary: "Prepare GitHub App manifest registration",
    description: "Creates expiring single-use state bound to the current user, company, endpoint, and trusted HTTPS origin. Return data contains the manifest and registration URL, never private App credentials. Response is not cached.",
    body: z.object({ name: z.string().trim().min(1).max(34) }).strict(),
    response: z.object({ expiresAt: z.string(), registrationUrl: z.string().url(), manifest: z.record(z.string(), z.unknown()) }),
  },
  {
    method: "post", suffix: "app", summary: "Connect an existing GitHub App",
    description: "Validates App identity with GitHub and vaults write-only credentials server-side. Installation and signed webhook delivery must still be verified.",
    body: z.object({ appId: z.string().regex(/^[1-9][0-9]*$/), privateKey: z.string().min(1).max(32000), webhookSecret: z.string().min(16).max(1024) }).strict(),
    response: chatEndpointResponseSchema,
  },
  {
    method: "post", suffix: "repositories/refresh", summary: "Refresh repositories available to the bot installation",
    description: "Fetches current installation access from GitHub and reconciles resources while preserving GS Agentic Manager repository enablement. Return parameters alone never prove installation access.",
    response: z.array(chatEndpointResourceResponseSchema),
  },
];
for (const operation of githubBotOperations) {
  registry.registerPath({
    method: operation.method,
    path: `/api/chat-endpoints/{endpointId}/github/${operation.suffix}`,
    tags: ["chat-channels"], summary: operation.summary, description: operation.description,
    request: {
      params: z.object({ endpointId: z.string().uuid() }),
      ...(operation.body ? { body: jsonBody(operation.body) } : {}),
    },
    responses: {
      200: r.ok(operation.response), 400: r.badRequest, 401: r.unauthorized,
      403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable,
      502: { description: "GitHub returned an invalid response or unavailable capability" },
      503: { description: "GitHub is temporarily unavailable" },
    },
  });
}

registry.registerPath({
  method: "patch",
  path: "/api/chat-endpoints/{endpointId}",
  tags: ["chat-channels"],
  summary: "Update chat endpoint access behavior",
  description:
    "Updates the small set of user-configurable access toggles. Provider identity, assigned agent, delivery mode, and maximal provider capabilities are not mutable here.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(updateChatEndpointSchema),
  },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/setup",
  tags: ["chat-channels"],
  summary: "Configure or change chat endpoint lifecycle state",
  description:
    "Runs a setup or lifecycle action. `configure` and `reconnect` accept provider credentials (Slack: `botToken`, `signingSecret`; GitHub: `appId`, `privateKey` after GS Agentic Manager generates the webhook secret; Discord: `applicationId`, `guildId`, `botToken`; Microsoft Teams: `clientId`, `tenantId`, `clientSecret`; Telegram: `botToken`; iMessage Photon: `projectSecret`, with nonsecret `photon.projectId` and `photon.lineId` configuration). Credentials are stored as GS Agentic Manager secret references and are never returned. Other actions do not require credentials.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(configureChatEndpointSchema),
  },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
    429: { description: "Provider request limit reached; retry later" },
    502: { description: "Provider returned an invalid response; inspect provider health" },
    503: { description: "Provider temporarily unavailable; retry later" },
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/setup-secret",
  tags: ["chat-channels"],
  summary: "Generate a GitHub webhook secret",
  description:
    "Generates and vaults a new GitHub webhook secret. The plaintext value is returned exactly once for entry in GitHub; normal endpoint reads expose only whether one is configured. Regeneration immediately rotates the server-side value.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    201: r.ok(chatEndpointSetupSecretResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/photon/inspect",
  tags: ["chat-channels"],
  summary: "Inspect Photon shared project or dedicated numbers for channel setup",
  description:
    "Requires a board user with connection-management access. The project secret is write-only input. Returns the project's actual allocation and eligibility for shared DMs or dedicated lines, never project secrets or minted line tokens. Responses are not cached. Inspection alone does not activate the channel.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(inspectPhotonProjectSchema),
  },
  responses: {
    200: r.ok(z.object({
      projectId: photonProjectIdSchema,
      projectName: z.string(),
      allocation: z.enum(["dedicated", "shared"]),
      eligible: z.boolean(),
      lines: z.array(z.object({
        lineId: photonLineIdSchema,
        phoneNumber: z.string(),
        eligible: z.boolean(),
        unavailableReason: z.string().optional(),
      }).strict()),
    }).strict()),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
    429: { description: "Photon request limit reached; retry later" },
    502: { description: "Photon returned an invalid response; inspect provider health" },
    503: { description: "Photon temporarily unavailable; retry later" },
  },
});

registry.registerPath({
  method: "post", path: "/api/chat-endpoints/{endpointId}/finish", tags: ["chat-channels"],
  summary: "Finish Slack or GitHub onboarding with an optional conversation test",
  description: "Requires verified provider delivery and an authorized identity linked to the current user. GitHub also checks the assigned agent’s current bot capabilities. Records that a full conversation test was not required.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: { 200: r.ok(chatEndpointResponseSchema), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});
registry.registerPath({
  method: "get", path: "/api/chat-endpoints/{endpointId}/test-status", tags: ["chat-channels"],
  summary: "Check for the current user's first setup message",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: { 200: r.ok(z.object({ messageReceivedAt: z.string().nullable() })), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});
registry.registerPath({
  method: "post", path: "/api/chat-identity-links/request-access", tags: ["chat-channels"],
  summary: "Request company membership using a private Slack identity link",
  description: "Creates a pending human join request for admin approval. Requires a valid, unexpired self-service token and a signed-in user. Does not grant access or link an identity.",
  request: { body: jsonBody(confirmChatIdentityLinkSchema) },
  responses: { 200: r.ok(z.object({ status: z.enum(["member", "pending_approval"]) })), 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/test",
  tags: ["chat-channels"],
  summary: "Complete a chat endpoint setup test",
  description:
    "Activates a verifying endpoint only after GS Agentic Manager has received a real provider event since the server-issued setup test boundary. iMessage Photon additionally requires a fresh linked sender's task and a successful outbound agent publication.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(chatEndpointResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/resources",
  tags: ["chat-channels"],
  summary: "List destinations discovered for a chat endpoint",
  description:
    "Lists provider destinations such as Slack and Discord channels, Teams channels, GitHub repositories, Telegram chats, and iMessage Photon groups. Direct-message resources are intentionally omitted.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatEndpointResourceResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/chat-endpoints/{endpointId}/resources",
  tags: ["chat-channels"],
  summary: "Replace chat endpoint destination access",
  description:
    "Enables or disables known provider destinations. Every resource must belong to the endpoint, and an unavailable or removed provider destination cannot be enabled.",
  request: {
    params: z.object({ endpointId: z.string().uuid() }),
    body: jsonBody(replaceChatEndpointResourcesSchema),
  },
  responses: {
    200: r.ok(z.array(chatEndpointResourceResponseSchema)),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/principals",
  tags: ["chat-channels"],
  summary: "List external identities seen by a chat endpoint",
  description:
    "Lists provider identities and their explicit GS Agentic Manager identity-link status for this endpoint's provider account.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatPrincipalLinkResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/principals/{principalId}/link-intent",
  tags: ["chat-channels"],
  summary: "Create an external identity-link intent",
  description:
    "Creates a short-lived confirmation URL for a human external identity belonging to this endpoint. The signed-in GS Agentic Manager user must confirm the link separately.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      principalId: z.string().uuid(),
    }),
    body: jsonBody(createChatIdentityLinkIntentSchema),
  },
  responses: {
    201: r.ok(chatIdentityLinkIntentResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/chat-endpoints/{endpointId}/principals/{principalId}/link",
  tags: ["chat-channels"],
  summary: "Revoke an external identity link",
  description:
    "Revokes the endpoint-scoped link for the external identity. An inaccessible endpoint or missing link is reported as not found.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      principalId: z.string().uuid(),
    }),
  },
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-identity-links/preview",
  tags: ["chat-channels"],
  summary: "Preview an external identity-link intent",
  description:
    "Returns the company and provider identity that a valid, unexpired confirmation token would link. Admin-created links require company access. Private links issued to a signed Slack sender allow a signed-in recipient to preview that identity and request company access.",
  request: {
    query: z.object({ token: z.string().min(32).max(4096) }).strict(),
  },
  responses: {
    200: r.ok(chatIdentityLinkPreviewResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-identity-links/confirm",
  tags: ["chat-channels"],
  summary: "Confirm an external identity link",
  description:
    "Links the token's external identity to the currently signed-in GS Agentic Manager user after rechecking active company membership and canonical-link conflicts.",
  request: { body: jsonBody(confirmChatIdentityLinkSchema) },
  responses: {
    200: r.ok(chatIdentityLinkConfirmationResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/conversations",
  tags: ["chat-channels"],
  summary: "List external conversations and bound tasks",
  description:
    "Lists each durable provider conversation-to-GS Agentic Manager-task binding for the endpoint, including provider and task links and the latest publication state.",
  request: { params: z.object({ endpointId: z.string().uuid() }) },
  responses: {
    200: r.ok(z.array(chatConversationResponseSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/activity",
  tags: ["chat-channels"],
  summary: "List chat endpoint delivery and publication activity",
  description:
    "Returns the endpoint's recent redacted inbound-delivery and outbound-publication ledger, including whether a failed item can be replayed. Supply limit (1 to 100) for a page object and follow nextCursor for older activity. Requests without pagination parameters retain the legacy recent-100 array.",
  request: { params: z.object({ endpointId: z.string().uuid() }), query: z.object({ limit: z.coerce.number().int().min(1).max(100).optional(), cursor: z.string().max(256).optional() }) },
  responses: {
    200: r.ok(z.union([z.array(chatActivityResponseSchema), z.object({ items: z.array(chatActivityResponseSchema), nextCursor: z.string().nullable() })])),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/deliveries/{deliveryId}/replay",
  tags: ["chat-channels"],
  summary: "Replay a failed inbound chat delivery",
  description:
    "Retries a failed delivery only when it is already bound to a task. Concurrent or ineligible replay attempts return a conflict.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      deliveryId: z.string().uuid(),
    }),
  },
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/publications/{publicationId}/replay",
  tags: ["chat-channels"],
  summary: "Replay a failed chat publication",
  description:
    "Retries only a publication in `failed` state. Ambiguous `delivery_unknown` rows require an explicit operator resolution instead.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      publicationId: z.string().uuid(),
    }),
  },
  responses: {
    204: r.noContent,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/publications/{publicationId}/resolve",
  tags: ["chat-channels"],
  summary: "Resolve an unconfirmed chat publication",
  description:
    "After checking the provider conversation, an operator may mark an ambiguous publication delivered, retry it while accepting duplicate risk, or cancel it. Every resolution is audited.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      publicationId: z.string().uuid(),
    }),
    body: jsonBody(resolveChatPublicationSchema),
  },
  responses: {
    204: r.noContent,
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/actions/{actionId}/resolve",
  tags: ["chat-channels"],
  summary: "Resolve an unconfirmed provider action",
  description:
    "After checking the provider, an operator may mark an ambiguous durable provider reply delivered, retry it while accepting duplicate risk, or cancel it. Slack slash-command task starts support explicit retry or cancel only. GS Agentic Manager never replays an ambiguous provider action automatically, and every resolution is audited.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      actionId: z.string().uuid(),
    }),
    body: jsonBody(resolveChatActionSchema),
  },
  responses: {
    204: r.noContent,
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications",
  tags: ["chat-channels"],
  summary: "Publish a GS Agentic Manager task comment to an external conversation",
  description:
    "Explicitly projects an eligible comment from the bound GS Agentic Manager task into the provider conversation. The endpoint, conversation, and comment must belong to the same binding. A Board send with an already-bound attachment returns 409 with code chat_board_send_attachments_already_bound and request-scoped details (endpointId, conversationId, idempotencyKey, attachmentIds). This durable rejection queues no publication and is replayed for the same key even if the file later becomes unbound. Correcting it requires an explicit new send identity. Other errors do not establish non-delivery.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      conversationId: z.string().uuid(),
    }),
    body: jsonBody(publishChatPublicationSchema),
  },
  responses: {
    201: r.ok(chatPublicationResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/chat-binding",
  tags: ["chat-channels", "issues"],
  summary: "Get a task's external chat binding",
  description:
    "Returns the task's current external conversation binding, or `null` when it has none. Requires a task UUID; synthetic agent-chat view IDs are invalid. A binding in another company is reported as not found.",
  request: { params: z.object({ issueId: z.string().uuid() }) },
  responses: {
    200: r.ok(externalChannelBindingResponseSchema.nullable()),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications/{publicationId}/status",
  tags: ["chat-channels"],
  summary: "Read authoritative delivery status for a Board publication batch",
  description:
    "Returns the complete ordered batch, its first unresolved part and separate delivered, waiting, declined, expired and cancelled counts. Dismissal is allowed only when every part is settled; a consent card or upload receipt is not final file delivery. This read-only endpoint never retries or sends provider messages. The original publication ID remains a stable batch anchor.",
  request: {
    params: z.object({
      endpointId: z.string().uuid(),
      conversationId: z.string().uuid(),
      publicationId: z.string().uuid(),
    }),
  },
  responses: {
    200: r.ok(
      z
        .object({
          publication: chatPublicationResponseSchema.pick({
            id: true,
            state: true,
            providerUrl: true,
            attempts: true,
            redactedError: true,
            nextAttemptAt: true,
            publishedAt: true,
            fileTransfer: true,
          }),
          total: z.number().int().positive(),
          published: z.number().int().nonnegative(),
          parts: z.array(
            chatPublicationResponseSchema.pick({
              id: true,
              state: true,
              providerUrl: true,
              attempts: true,
              redactedError: true,
              nextAttemptAt: true,
              publishedAt: true,
              fileTransfer: true,
            }),
          ),
          awaitingConsent: z.number().int().nonnegative(),
          declined: z.number().int().nonnegative(),
          expired: z.number().int().nonnegative(),
          cancelled: z.number().int().nonnegative(),
          settled: z.number().int().nonnegative(),
          canDismiss: z.boolean(),
        })
        .strict(),
    ),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Teams Catalog ──────────────────────────────────────────────────────────

for (const route of [
  ["get", "/api/teams/catalog", "List catalog teams"],
  ["get", "/api/teams/catalog/{catalogId}/files", "Get catalog team file"],
  ["get", "/api/teams/catalog/{catalogId}", "Get catalog team"],
  [
    "get",
    "/api/companies/{companyId}/teams/catalog/installed",
    "List installed catalog teams",
  ],
  [
    "post",
    "/api/companies/{companyId}/teams/catalog/{catalogId}/preview",
    "Preview catalog team install",
  ],
  [
    "post",
    "/api/companies/{companyId}/teams/catalog/{catalogId}/install",
    "Install catalog team",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["teams"],
    summary: route[2],
  });
}

// "Ask Greatstone to add" (GRE-434). The route returns the approval row it
// created, or the open one it reused for the same catalogue team.
const catalogTeamRequestApprovalResponseSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  type: z.literal("request_board_approval"),
  requestedByAgentId: z.string().uuid().nullable(),
  requestedByUserId: z.string().nullable(),
  status: z.enum(["pending", "revision_requested"]),
  payload: z.object({
    title: z.string(),
    summary: z.string(),
    recommendedAction: z.string(),
    nextActionOnApproval: z.string(),
    source: z.literal("team_catalog"),
    catalogTeamId: z.string(),
    catalogTeamKey: z.string(),
    catalogTeamName: z.string(),
  }),
  decisionNote: z.string().nullable(),
  decidedByUserId: z.string().nullable(),
  decidedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/teams/catalog/{catalogId}/request",
  tags: ["teams"],
  summary: "Ask the board to add a catalog team",
  description:
    "Creates a request_board_approval card that names the catalog team. Nothing is " +
    "installed. Only allowed when the instance setting teamCatalogAddMode is `request`; " +
    "otherwise 409 (use the install route). Uses the install permission check: a board " +
    "user with agents:create (or instance admin / local implicit board), or an agent of " +
    "this company that can create agents. A team hidden by the instance catalog filter " +
    "reads as not found. While an open card (pending or revision_requested) already " +
    "exists for the same team, that card is returned with 200 instead of a new one. No " +
    "request body.",
  request: {
    params: z.object({ companyId: z.string(), catalogId: z.string() }),
    query: z.object({
      ref: z
        .string()
        .optional()
        .describe("Catalog team reference; overrides the catalogId path segment."),
    }),
  },
  responses: {
    200: {
      description: "An open approval card for this team already existed and is returned",
      content: {
        "application/json": { schema: catalogTeamRequestApprovalResponseSchema },
      },
    },
    201: {
      description: "A new approval card was created",
      content: {
        "application/json": { schema: catalogTeamRequestApprovalResponseSchema },
      },
    },
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

// ─── Agents ──────────────────────────────────────────────────────────────────

registry.register("AgentAppearance", agentAppearanceSchema);
registry.registerPath({
  method: "get",
  path: "/api/agent-avatars/{version}/{palette}/{file}",
  tags: ["agents"],
  summary: "Render or retrieve a public preset agent portrait",
  description: "On-demand PNG artwork; no agent or company lookup. Logical size determines face detail independently of density. Successful URLs are immutable for one year and return a content-derived ETag. Cache entries regenerate after deletion.",
  request: {
    params: z.object({
      version: z.literal("cap-v1"),
      palette: z.enum([...AGENT_PALETTE_IDS, "muted-dream"]),
      file: z.enum(CHARACTER_STATES.map(pose => `${pose}.png`)),
    }),
    query: z.object({
      size: z.enum(AGENT_AVATAR_SIZES.map(String)).optional().default("512"),
      scale: z.enum(["1", "2"]).optional().default("1"),
    }).strict(),
  },
  responses: {
    200: { description: "PNG portrait; Cache-Control: public, max-age=31536000, immutable; ETag: SHA-256 of PNG bytes", content: { "image/png": { schema: { type: "string", format: "binary" } } } },
    304: { description: "If-None-Match matches the cached content ETag" },
    400: r.badRequest,
    429: { description: "Cold-render admission limit for this client; Cache-Control: no-store; Retry-After in seconds. Cached portraits remain available." },
    503: { description: "Retryable rendering/storage failure; Cache-Control: no-store; Retry-After: 5" },
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/built-in-agents",
  tags: ["agents"],
  summary: "List built-in agent provisioning state",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/built-in-agents/{key}/status",
  tags: ["agents"],
  summary: "Get built-in agent bundle status",
  request: { params: z.object({ companyId: z.string(), key: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/built-in-agents/{key}/reconcile",
  tags: ["agents"],
  summary: "Reconcile built-in agent managed resources",
  request: {
    params: z.object({ companyId: z.string(), key: z.string() }),
    body: jsonBody(builtInAgentEmptyMutationSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/built-in-agents/{key}/provision",
  tags: ["agents"],
  summary: "Provision a built-in agent",
  request: {
    params: z.object({ companyId: z.string(), key: z.string() }),
    body: jsonBody(builtInAgentProvisionSchema),
  },
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/built-in-agents/{key}/reset",
  tags: ["agents"],
  summary: "Reset a built-in agent",
  request: { params: z.object({ companyId: z.string(), key: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

for (const route of [
  ["enable", "Enable a built-in routine schedule", 200],
  ["disable", "Disable a built-in routine schedule", 200],
  ["run", "Run a built-in routine once", 202],
] as const) {
  registry.registerPath({
    method: "post",
    path: `/api/companies/{companyId}/built-in-agents/{key}/routines/{routineKey}/${route[0]}`,
    tags: ["agents"],
    summary: route[1],
    request: {
      params: z.object({
        companyId: z.string(),
        key: z.string(),
        routineKey: z.string(),
      }),
      body: jsonBody(builtInAgentEmptyMutationSchema),
    },
    responses: {
      [route[2]]: r.ok(),
      400: r.badRequest,
      401: r.unauthorized,
      403: r.forbidden,
      404: r.notFound,
      409: r.conflict,
      422: r.unprocessable,
    },
  });
}

registry.registerPath({
  method: "post",
  path: "/api/reauth",
  tags: ["auth"],
  summary: "Enter the password again for one release, rollback or promote (login mode only)",
  request: {
    body: jsonBody(z.object({ action: z.enum(["release", "rollback", "promote"]), password: z.string() })),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

// The release queue's pause note, as a system note (GRE-9402). Instance admin only.
registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/release-pause-note",
  tags: ["issues"],
  summary: "Post \"Paused for release <label>; resuming.\" on a task as a system note that names no one and wakes no one",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(z.object({ label: z.string() })),
  },
  responses: {
    200: r.ok(),
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

// Releases page (GRE-121). Board only, except the next title (board or the
// release manager agent) and the run flag (an agent on its own run, or the board).
const releaseCompanyParams = z.object({ companyId: z.string() });
const releaseResponses = {
  400: r.badRequest,
  401: r.unauthorized,
  403: r.forbidden,
  409: r.conflict,
  422: r.unprocessable,
};

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/releases",
  tags: ["releases"],
  summary: "Live version, candidate, next version from main, history, flagged runs and release progress",
  request: { params: releaseCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/release",
  tags: ["releases"],
  summary: "Ask for a release through the release queue (kept for older callers): an rc-* tag, or main with no tag; answers with the queue item",
  request: {
    params: releaseCompanyParams,
    body: jsonBody(z.object({ tag: z.string().optional(), title: z.string().optional() })),
  },
  responses: { 202: r.ok(), ...releaseResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/promote",
  tags: ["releases"],
  summary: "Promote a live-* release to Stable: a stable-* tag carrying the client notes",
  request: {
    params: releaseCompanyParams,
    body: jsonBody(z.object({ liveTag: z.string(), notes: z.string().optional() })),
  },
  responses: { 200: r.ok(), ...releaseResponses },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/version",
  tags: ["releases"],
  summary: "The running version and the latest release, for the in-app update prompt",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/rollback",
  tags: ["releases"],
  summary: "Roll live back to an earlier live-* tag through the same path",
  request: { params: releaseCompanyParams, body: jsonBody(z.object({ tag: z.string() })) },
  responses: { 202: r.ok(), ...releaseResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/cancel",
  tags: ["releases"],
  summary: "Cancel a release that is still holding; live stays as it is",
  request: { params: releaseCompanyParams },
  responses: { 200: r.ok(), ...releaseResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/override",
  tags: ["releases"],
  summary: "Release without waiting for runs flagged finish-before-update",
  request: { params: releaseCompanyParams },
  responses: { 200: r.ok(), ...releaseResponses },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/releases/queue",
  tags: ["releases"],
  summary: "The release queue: the running request with its step and log tail, queued requests, recent results and Fork CI on main as GitHub reports it (board or the release manager agent)",
  request: { params: releaseCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/queue",
  tags: ["releases"],
  summary: "Ask for a release: the PC's worker waits for Fork CI's full test matrix on GitHub for the commit, then runs the preview and the release in order (board owner or admin, or the release manager agent)",
  request: {
    params: releaseCompanyParams,
    body: jsonBody(z.object({ ref: z.string().optional(), title: z.string().optional() })),
  },
  responses: { 202: r.ok(), ...releaseResponses, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/releases/queue/{itemId}/cancel",
  tags: ["releases"],
  summary: "Cancel a queued release request, or stop a running one before its next step (never during the release itself)",
  request: { params: z.object({ companyId: z.string(), itemId: z.string() }) },
  responses: { 200: r.ok(), ...releaseResponses, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/releases/next",
  tags: ["releases"],
  summary: "Edit the proposed title of the next version (board or the release manager agent)",
  request: { params: releaseCompanyParams, body: jsonBody(z.object({ title: z.string() })) },
  responses: { 200: r.ok(), ...releaseResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/finish-before-update",
  tags: ["releases"],
  summary: "Set or clear the finish-before-update flag on a running run",
  request: {
    params: z.object({ runId: heartbeatRunIdParamSchema }),
    body: jsonBody(z.object({ enabled: z.boolean(), reason: z.string().optional() })),
  },
  responses: { 200: r.ok(), 404: r.notFound, ...releaseResponses },
});

const supportCompanyParams = z.object({ companyId: z.string() });
const supportResponses = { 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden };

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/support-queues",
  tags: ["support"],
  summary: "List the client support queues",
  request: { params: supportCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/support-queues",
  tags: ["support"],
  summary: "Create or update a client support queue (owner or admin)",
  request: { params: supportCompanyParams, body: jsonBody(z.object({}).passthrough()) },
  responses: { 200: r.ok(), ...supportResponses },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/support-tickets",
  tags: ["support"],
  summary: "List support tickets",
  request: { params: supportCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/support-tickets",
  tags: ["support"],
  summary: "Log a client support ticket by hand (board)",
  request: { params: supportCompanyParams, body: jsonBody(z.object({}).passthrough()) },
  responses: { 201: r.ok(), ...supportResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{issueId}/support-ticket",
  tags: ["support"],
  summary: "Triage a support ticket or record its first response",
  request: { params: z.object({ issueId: z.string() }), body: jsonBody(z.object({}).passthrough()) },
  responses: { 200: r.ok(), 404: r.notFound, ...supportResponses },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{issueId}/support-ticket/client-reply",
  tags: ["support"],
  summary: "Queue a reply for the client of a ticket from their instance; it goes out on the instance's next sync (board, or the ticket's owner, triage or cover agent)",
  request: { params: z.object({ issueId: z.string() }), body: jsonBody(z.object({ body: z.string().min(1) }).strict()) },
  responses: { 201: r.ok(), 404: r.notFound, ...supportResponses },
});

const summarySlotParams = z.object({
  companyId: z.string(),
  scopeKind: z.string(),
  slotKey: z.string(),
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
  tags: ["summaries"],
  summary: "Get a summary slot with its latest document and generation state",
  request: { params: summarySlotParams },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}/revisions",
  tags: ["summaries"],
  summary: "List dated revisions for a summary slot",
  request: { params: summarySlotParams },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}/generate",
  tags: ["summaries"],
  summary: "Manually generate (or refresh) a summary slot",
  request: {
    params: summarySlotParams,
    body: jsonBody(generateSummarySlotSchema),
  },
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/summary-slots/{scopeKind}/{slotKey}",
  tags: ["summaries"],
  summary: "Write a summary revision (Summarizer built-in agent only)",
  request: {
    params: summarySlotParams,
    body: jsonBody(writeSummarySlotSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/status-cards",
  tags: ["status-cards"],
  summary: "List status cards",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/status-cards",
  tags: ["status-cards"],
  summary: "Create a status card",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createStatusCardSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

for (const route of [
  ["get", "/api/status-cards/{id}", "Get a status card"],
  ["delete", "/api/status-cards/{id}", "Delete a status card"],
  ["post", "/api/status-cards/{id}/recompile", "Recompile a status card query"],
  [
    "get",
    "/api/status-cards/{id}/dry-run",
    "Execute stored status card queries without an LLM",
  ],
  ["get", "/api/status-cards/{id}/updates", "List status card updates"],
  [
    "get",
    "/api/status-cards/{id}/summary-revisions",
    "List status card summary revisions",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["status-cards"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "patch",
  path: "/api/status-cards/{id}",
  tags: ["status-cards"],
  summary: "Update, archive, or restore a status card",
  body: patchStatusCardSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/status-cards/{id}/refresh",
  tags: ["status-cards"],
  summary: "Refresh a status card",
  body: refreshStatusCardSchema,
});

registerCurrentRoute({
  method: "put",
  path: "/api/status-cards/{id}/query",
  tags: ["status-cards"],
  summary: "Write a compiled status card query",
  body: writeStatusCardQuerySchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/agents/me/team-chats",
  tags: ["agents"],
  summary: "The group chats this agent is in, newest activity first, with open polls",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/agents/me/team-chats",
  tags: ["agents"],
  summary: "Start a group chat with people (agents that may message people first)",
  body: createAgentTeamChatSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "put",
  path: "/api/status-cards/{id}/summary",
  tags: ["status-cards"],
  summary: "Write a generated status card summary",
  body: writeStatusCardSummarySchema,
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agents",
  tags: ["agents"],
  summary: "List agents in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agents/directory",
  tags: ["agents"],
  summary: "Find who can help: agents ranked by capabilities, title and role for a query",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ q: z.string().optional(), limit: z.string().optional() }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agents",
  tags: ["agents"],
  summary: "Create an agent",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createAgentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agent-hires",
  tags: ["agents"],
  summary: "Hire an agent",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createAgentHireSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-configurations",
  tags: ["agents"],
  summary: "List agent configurations for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/org",
  tags: ["agents"],
  summary: "Get org chart data",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me",
  tags: ["agents"],
  summary: "Get the current agent",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/inbox-lite",
  tags: ["agents"],
  summary: "Get current agent inbox (lite)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/qa-browser-login",
  tags: ["agents"],
  summary:
    "Get a one-time browser login link for this agent's QA log-in. Open `url` in the browser within 90 seconds; it works once and makes a normal session. 404 when a board owner has not given this agent browser QA access.",
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/qa-login",
  tags: ["agents"],
  summary: "Get the agent's live browser QA access, or null (board)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/qa-login",
  tags: ["agents"],
  summary: "Give the agent browser QA access: role viewer or operator, expiresInDays 1-30, default 7 (board owner only)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}/qa-login",
  tags: ["agents"],
  summary: "Revoke the agent's browser QA access now (board owner only)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/recent-done",
  tags: ["agents"],
  summary: "List the current agent's recently finished tasks, newest first",
  request: { query: z.object({ limit: z.coerce.number().int().min(1).max(50).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/failed-runs",
  tags: ["agents"],
  summary: "List the current agent's last failed or timed out runs with their errors",
  request: { query: z.object({ limit: z.coerce.number().int().min(1).max(20).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/waiting-on-me",
  tags: ["agents"],
  summary: "List the current agent's tasks that other open tasks are waiting on",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/approvals",
  tags: ["agents"],
  summary: "List approval requests the current agent filed that are still open, oldest first",
  request: { query: z.object({ all: z.enum(["true", "1"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/messages/people",
  tags: ["agents"],
  summary: "List the people Everest or an executive agent may message (agents below executives get 403)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/messages/chats",
  tags: ["agents"],
  summary: "List where the current executive agent can reach one person: its direct chat, then shared group chats",
  request: { query: z.object({ userId: z.string().min(1) }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/messages",
  tags: ["agents"],
  summary: "Message a person first, in the agent's direct chat with them or a named shared group chat (Everest and executive agents only)",
  request: { body: { content: { "application/json": { schema: sendAgentMessageSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/messages/scheduled",
  tags: ["agents"],
  summary: "List the agent's scheduled messages (reminders and follow-ups), soonest first",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/me/messages/scheduled/{id}",
  tags: ["agents"],
  summary: "Cancel a scheduled message that has not been sent",
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/messages/insights",
  tags: ["agents"],
  summary: "Per person, how often and how fast they answer the agent's messages (by time of day, length and priority), with advice (Everest and executive agents only)",
  request: { query: z.object({ days: z.coerce.number().int().min(1).max(120).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/money-radar",
  tags: ["agents"],
  summary: "List leads, deals and packs going cold, ranked by money at stake, each with the next step to draft (Everest and executive agents only)",
  request: { query: z.object({ limit: z.coerce.number().int().min(1).max(200).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/numbers",
  tags: ["agents"],
  summary: "Company numbers by month (new leads, deals won, open pipeline by stage, AI spend) with a one-line answer and a chart ready for /agents/me/charts (Everest and executive agents only)",
  request: {
    query: z.object({
      metric: z.enum(["new_leads", "deals_won", "pipeline_by_stage", "ai_spend"]),
      months: z.coerce.number().int().min(1).max(12).optional(),
      pipelineKey: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/org-health",
  tags: ["agents"],
  summary: "List failing agents and stuck, blocked or unowned work across the team, each with the fix to try first (Everest and executive agents only)",
  request: { query: z.object({ limit: z.coerce.number().int().min(1).max(200).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/watches",
  tags: ["agents"],
  summary: "List the watches the current agent has running (all=true includes finished ones)",
  request: { query: z.object({ all: z.enum(["true"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/watches",
  tags: ["agents"],
  summary: "Keep an eye on a page, task or deal; the server checks it cheaply and wakes the agent, or messages the person, only when it changes",
  request: { body: { content: { "application/json": { schema: createAgentWatchSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable, 429: r.tooManyRequests },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/me/watches/{watchId}",
  tags: ["agents"],
  summary: "Stop one of the current agent's watches",
  request: { params: z.object({ watchId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{agentId}/watches",
  tags: ["agents"],
  summary: "List what an agent is keeping an eye on (all=true includes finished ones)",
  request: { params: z.object({ agentId: z.string().uuid() }), query: z.object({ all: z.enum(["true"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{agentId}/watches/{watchId}/cancel",
  tags: ["agents"],
  summary: "Stop one of an agent's watches from the board",
  request: { params: z.object({ agentId: z.string().uuid(), watchId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/decisions",
  tags: ["agents"],
  summary: "List the decisions in the current agent's journal (awaiting=true: asked how it went and not yet answered)",
  request: { query: z.object({ userId: z.string().optional(), awaiting: z.enum(["true"]).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/decisions",
  tags: ["agents"],
  summary: "Log a person's decision with their reasoning; the server asks how it turned out at 30 and 90 days",
  request: { body: { content: { "application/json": { schema: logAgentDecisionSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/decisions/{decisionId}/review",
  tags: ["agents"],
  summary: "Record how a logged decision turned out (good, mixed or bad, with a note)",
  request: { params: z.object({ decisionId: z.string().uuid() }), body: { content: { "application/json": { schema: reviewAgentDecisionSchema } } } },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/decisions/lessons",
  tags: ["agents"],
  summary: "What reviewed decisions say about a person's judgement: hit rate, calibration, categories, lessons and advice",
  request: { query: z.object({ userId: z.string().optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/claude-chats/status",
  tags: ["agents"],
  summary: "Whether this server can wake a Claude chat (a Claude scheduled task's fire URL and token are set)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/claude-chats",
  tags: ["agents"],
  summary: "Wake a new Claude chat with a brief, through the owner's Claude scheduled task; returns the chat's claude.ai link",
  request: { body: { content: { "application/json": { schema: wakeClaudeChatSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 409: r.conflict, 422: r.unprocessable, 429: r.ok(), 502: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{agentId}/decisions",
  tags: ["agents"],
  summary: "An agent's decision journal and the lessons from it, for the board",
  request: { params: z.object({ agentId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/calendars",
  tags: ["agents"],
  summary: "List the calendars the current agent reads for people (the secret link is never returned)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/calendars",
  tags: ["agents"],
  summary: "Read a person's private iCal link so the agent briefs them before each meeting and offers the follow-up after it",
  request: { body: { content: { "application/json": { schema: connectPersonCalendarSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable, 429: r.tooManyRequests },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/calendars/upcoming",
  tags: ["agents"],
  summary: "Meetings in the next hours for the people this agent briefs, from the last calendar read (Everest and executive agents only)",
  request: { query: z.object({ userId: z.string().optional(), hours: z.coerce.number().int().min(1).max(36).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/me/calendars/{calendarId}",
  tags: ["agents"],
  summary: "Stop reading a person's calendar",
  request: { params: z.object({ calendarId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{agentId}/calendars",
  tags: ["agents"],
  summary: "List the calendars an agent reads, for the board (no secret links)",
  request: { params: z.object({ agentId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{agentId}/calendars/{calendarId}/disconnect",
  tags: ["agents"],
  summary: "Stop an agent reading a calendar, from the board",
  request: { params: z.object({ agentId: z.string().uuid(), calendarId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/my-calendar",
  tags: ["companies"],
  summary: "The signed-in person's linked calendar for meeting briefs (host only, never the secret link)",
  request: { params: z.object({ companyId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/my-calendar",
  tags: ["companies"],
  summary: "Link the signed-in person's calendar by its private iCal link, so the lead agent briefs them before meetings and offers the follow-up after",
  request: {
    params: z.object({ companyId: z.string().uuid() }),
    body: { content: { "application/json": { schema: connectPersonCalendarSchema.omit({ userId: true }) } } },
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/my-calendar",
  tags: ["companies"],
  summary: "Unlink the signed-in person's calendar",
  request: { params: z.object({ companyId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/charts",
  tags: ["agents"],
  summary: "Draw a bar or line chart as a PNG for the agent to attach to a chat reply",
  request: { body: { content: { "application/json": { schema: agentChartSchema } } } },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/missions",
  tags: ["agents"],
  summary: "Propose a mission to a person: a plan card in their chat; their yes sets up the mission task, step tasks and check-ins (executive agents only)",
  request: { body: { content: { "application/json": { schema: proposeMissionSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/missions/{approvalId}/start",
  tags: ["agents"],
  summary: "Start a proposed mission because the person said a clear yes in the chat that carries its card (their message id is the approval)",
  request: { params: z.object({ approvalId: z.string().uuid() }), body: { content: { "application/json": { schema: startMissionFromReplySchema } } } },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/missions",
  tags: ["agents"],
  summary: "List the missions the current agent runs or proposed, with step progress",
  request: { query: z.object({ all: z.enum(["true", "1"]).optional(), userId: z.string().optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/me/missions/{approvalId}",
  tags: ["agents"],
  summary: "Pause (optionally until a date), resume, cancel or change the check-in cadence of a mission the current agent runs, as the person asked",
  request: { params: z.object({ approvalId: z.string().uuid() }), body: { content: { "application/json": { schema: updateMissionSchema } } } },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/missions/{approvalId}",
  tags: ["agents"],
  summary: "One mission the current agent runs, with each step's task and status",
  request: { params: z.object({ approvalId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/missions",
  tags: ["companies"],
  summary: "List the signed-in person's missions with step progress (everyone=true for all, board only)",
  request: { params: z.object({ companyId: z.string().uuid() }), query: z.object({ all: z.enum(["true", "1"]).optional(), everyone: z.enum(["true"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/standing-orders",
  tags: ["agents"],
  summary: "Set up a standing order for a person: a routine the agent runs on a schedule, with results sent to their chat (executive agents only)",
  request: { body: { content: { "application/json": { schema: createStandingOrderSchema } } } },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/standing-orders",
  tags: ["agents"],
  summary: "List the standing orders the current agent runs",
  request: { query: z.object({ userId: z.string().optional(), all: z.enum(["true", "1"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/me/standing-orders/{routineId}",
  tags: ["agents"],
  summary: "Stop a standing order the current agent runs",
  request: { params: z.object({ routineId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/standing-orders",
  tags: ["companies"],
  summary: "List the signed-in person's standing orders",
  request: { params: z.object({ companyId: z.string().uuid() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/voice-notes",
  tags: ["agents"],
  summary: "Speak text as a voice note (audio/x-caf) for the agent to attach to a phone chat reply",
  request: { body: { content: { "application/json": { schema: z.object({ text: z.string().min(1) }) } } } },
  responses: { 200: r.ok(), 400: r.badRequest, 403: r.forbidden, 422: r.unprocessable },
});

const AgentSecretListResponseSchema = z.object({
  secrets: z.array(
    z.object({
      secretRef: z.string().guid(),
      key: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      delivery: z.enum(["env", "api", "both"]),
      projectionClass: z.string(),
      latestVersion: z.number().int().nonnegative(),
      versionSelector: z.union([
        z.literal("latest"),
        z.number().int().positive(),
      ]),
      resolvedVersion: z.number().int().positive(),
    }),
  ),
});

const createAgentSecretProposalSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("secret"),
      name: z.string().min(1),
      description: z.string().optional().nullable(),
      value: z.string().min(1),
      justification: z.string().min(1),
    }),
    z.object({
      kind: z.literal("binding"),
      secretId: z.string().guid().optional(),
      sourceConfigPath: z.string().min(1).optional(),
      secretProposalId: z.string().guid().optional(),
      targetAgentId: z.string().guid().optional(),
      configPath: z.string().min(1),
      justification: z.string().min(1),
    }),
  ])
  .superRefine((value, ctx) => {
    if (
      value.kind === "binding" &&
      [value.secretId, value.sourceConfigPath, value.secretProposalId].filter(
        (reference) => Boolean(reference),
      ).length !== 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide exactly one of secretId, sourceConfigPath, or secretProposalId",
      });
    }
  });

const approveSecretProposalSchema = z.object({
  cascade: z.boolean().optional(),
  overrides: z
    .object({
      name: z.string().min(1).optional(),
      description: z.string().optional().nullable(),
      providerConfigId: z.string().guid().optional().nullable(),
    })
    .optional(),
});

const rejectSecretProposalSchema = z.object({ reason: z.string().min(1) });

registry.registerPath({
  method: "post",
  path: "/api/agents/me/secret-proposals",
  tags: ["secrets"],
  summary: "Propose a company secret or agent secret binding",
  request: { body: jsonBody(createAgentSecretProposalSchema) },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/secret-proposals",
  tags: ["secrets"],
  summary: "List secret proposals visible to the current agent run",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/me/secret-proposals/{id}",
  tags: ["secrets"],
  summary: "Withdraw a pending secret proposal",
  request: { params: z.object({ id: z.string().guid() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/secrets",
  tags: ["secrets"],
  summary: "List secrets accessible to the current agent run",
  responses: {
    200: {
      description: "Accessible secret metadata",
      content: {
        "application/json": { schema: AgentSecretListResponseSchema },
      },
    },
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/secrets/{key}/value",
  tags: ["secrets"],
  summary: "Fetch one secret value for the current agent run",
  request: { params: z.object({ key: z.string() }) },
  responses: {
    200: {
      description: "Decrypted secret value",
      content: {
        "application/json": {
          schema: z.object({
            key: z.string(),
            value: z.string(),
            version: z.number().int().positive(),
          }),
        },
      },
    },
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/me/connections/{connectionId}/token",
  tags: ["tools"],
  summary: "Mint a short-lived token for an agent connection",
  request: {
    params: z.object({ connectionId: z.string() }),
    body: jsonBody(connectionTokenRequestSchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/me/inbox/mine",
  tags: ["agents"],
  summary: "Get current agent assigned inbox items",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}",
  tags: ["agents"],
  summary: "Get an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}",
  tags: ["agents"],
  summary: "Update an agent",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentSchema.omit({ permissions: true })),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}",
  tags: ["agents"],
  summary: "Delete an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}/permissions",
  tags: ["agents"],
  summary: "Update agent permissions",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentPermissionsSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

const agentProjectAccessResponse = z.object({ projectIds: z.array(z.string().uuid()), canManage: z.boolean() });
registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/project-access",
  tags: ["agents"],
  summary: "Read an agent's allowed projects and the operator's management capability",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(agentProjectAccessResponse), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});
registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/project-access",
  tags: ["agents"],
  summary: "Add allowed projects without replacing other permissions",
  request: { params: z.object({ id: z.string() }), body: jsonBody(addAgentProjectAccessSchema) },
  responses: { 200: r.ok(agentProjectAccessResponse), 400: r.badRequest, 401: r.unauthorized,
    403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}/instructions-path",
  tags: ["agents"],
  summary: "Update agent instructions path",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentInstructionsPathSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/instructions-bundle",
  tags: ["agents"],
  summary: "Get agent instructions bundle",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{id}/instructions-bundle",
  tags: ["agents"],
  summary: "Update agent instructions bundle",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentInstructionsBundleSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/instructions-bundle/file",
  tags: ["agents"],
  summary: "Get agent instructions file",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/agents/{id}/instructions-bundle/file",
  tags: ["agents"],
  summary: "Upsert agent instructions file",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(upsertAgentInstructionsFileSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}/instructions-bundle/file",
  tags: ["agents"],
  summary: "Delete agent instructions file",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/configuration",
  tags: ["agents"],
  summary: "Get agent configuration",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/config-revisions",
  tags: ["agents"],
  summary: "List agent config revisions",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/config-revisions/{revisionId}",
  tags: ["agents"],
  summary: "Get an agent config revision",
  request: { params: z.object({ id: z.string(), revisionId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/config-revisions/{revisionId}/rollback",
  tags: ["agents"],
  summary: "Roll back to a config revision",
  request: { params: z.object({ id: z.string(), revisionId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/runtime-state",
  tags: ["agents"],
  summary: "Get agent runtime state",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/runtime-state/reset-session",
  tags: ["agents"],
  summary: "Reset agent session",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resetAgentSessionSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/task-sessions",
  tags: ["agents"],
  summary: "List agent task sessions",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/skills",
  tags: ["agents"],
  summary: "List agent skills",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/skills/sync",
  tags: ["agents"],
  summary: "Sync desired skills onto an agent configuration",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(agentSkillSyncSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/agents/{id}/keys",
  tags: ["agents"],
  summary: "List agent API keys",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/keys",
  tags: ["agents"],
  summary: "Create an agent API key",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createAgentKeySchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agents/{id}/keys/{keyId}",
  tags: ["agents"],
  summary: "Delete an agent API key",
  request: { params: z.object({ id: z.string(), keyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/wakeup",
  tags: ["agents"],
  summary: "Wake up an agent",
  description:
    "Board failed-run retries supply failedRunId with reason retry_failed_run. GS Agentic Manager derives the exact request and current authorization; a chat retry may return a durable queued/deferred receipt before a run exists. Caller task/comment markers and fresh-session overrides do not authorize replay.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(wakeAgentSchema),
  },
  responses: {
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/pause",
  tags: ["agents"],
  summary: "Pause an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/resume",
  tags: ["agents"],
  summary: "Resume an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/clear-error",
  tags: ["agents"],
  summary: "Clear an agent error",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/terminate",
  tags: ["agents"],
  summary: "Terminate an agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/scheduler-heartbeats",
  tags: ["agents"],
  summary: "List scheduler heartbeats",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Adapters ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/models",
  tags: ["adapters"],
  summary: "List models for an adapter type and runner provider",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    query: z.object({
      provider: z
        .enum(["codex", "acpx", "opencode", "claude_managed", "aws_agentcore"])
        .optional(),
      environmentId: z.string().optional(),
      refresh: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/detect-model",
  tags: ["adapters"],
  summary: "Detect active model for an adapter",
  request: { params: z.object({ companyId: z.string(), type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/adapters/{type}/test-environment",
  tags: ["adapters"],
  summary: "Validate adapter environment access for a company",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    body: jsonBody(testAdapterEnvironmentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/auth-signal",
  tags: ["adapters"],
  summary:
    "Read the cheap host-local authentication signal for an adapter type",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    query: z.object({ environmentId: z.string().optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions",
  tags: ["adapters"],
  summary: "Start a company-scoped adapter device login",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
    body: jsonBody(startAdapterLoginSessionSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions/active",
  tags: ["adapters"],
  summary: "Read the caller's active adapter device login session",
  request: {
    params: z.object({ companyId: z.string(), type: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions/{sessionId}",
  tags: ["adapters"],
  summary: "Read an adapter device login session",
  request: {
    params: z.object({
      companyId: z.string(),
      type: z.string(),
      sessionId: z.string(),
    }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/adapters/{type}/login-sessions/{sessionId}/cancel",
  tags: ["adapters"],
  summary: "Cancel an adapter device login session",
  request: {
    params: z.object({
      companyId: z.string(),
      type: z.string(),
      sessionId: z.string(),
    }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Issues ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/issues",
  tags: ["issues"],
  summary: "List issues in a company",
  description:
    "Use `view=compact` for the board issue-list row contract. The default response remains the broad compatibility contract.",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ view: z.enum(["compact"]).optional() }).passthrough(),
  },
  responses: {
    200: r.ok(),
    304: { description: "Not Modified" },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/issues",
  tags: ["issues"],
  summary: "Create an issue",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createIssueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}",
  tags: ["issues"],
  summary: "Get an issue",
  description:
    "relatedWork carries at most 20 related tasks each way, plus outboundTotal and inboundTotal. Page the rest with GET /api/issues/{id}/related-work.",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/issues/{id}",
  tags: ["issues"],
  summary: "Update an issue",
  description:
    "When posting a comment, attachmentIds selects up to 20 unique uploaded attachments from this exact task and company. The comment, attachment binding, and issue update commit atomically. attachmentIds without a comment is rejected; Markdown links alone do not bind uploads. reviewOverride with a non-empty overrideReason lets the company owner, or a person granted reviews:override, approve (status done) or request changes (status in_progress) on a review that waits on someone else; the decision, an activity entry and a system comment record who decided and why. Agents and agent keys are refused with 403. keyTask true marks the task as a key task of its project (one of the 3 to 7 tasks that drive it; it becomes a branch of the project tree) and false clears it; send a comment with it to record why. Placing a task in the project tree is setting parentId to the key task or task it serves.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateIssueSchema.partial().extend(issueReviewOverrideFieldsSchema.shape)),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/stalled-review-decision",
  tags: ["issues"],
  summary: "Resolve a stalled issue review (board only)",
  description:
    "Board only: agents get 403. An agent reviewer records its own decision with PATCH /api/issues/{id} (status done to approve, or another status to request changes) and the decision comment in the same request.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(stalledReviewDecisionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}",
  tags: ["issues"],
  summary: "Delete an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/heartbeat-context",
  tags: ["issues"],
  summary: "Get issue heartbeat context",
  description:
    "Compact wake context: issue state, ancestors, project, goal, comment cursor, attachments and review context. " +
    "When the issue is in a project, `projectDeliverables` lists up to 10 of that project's newest deliverables " +
    "(latest version each, same company only) with `title`, `key`, `kind`, `version`, `stage`, `issueIdentifier`, " +
    "`contentPath` to open it and `detailPath` for its details and versions. Empty when the issue has no project.",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/runner-goal",
  tags: ["issues"],
  summary: "Get the effective agent session goal for an issue",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({ agentId: z.string().optional() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/runner-goal/actions",
  tags: ["issues"],
  summary: "Queue a control action for an agent session goal",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(runnerGoalActionRequestSchema),
  },
  responses: {
    202: { description: "Goal control accepted" },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/watchdog",
  tags: ["issues"],
  summary: "Get active issue watchdog",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/watchdog",
  tags: ["issues"],
  summary: "Create or update an issue watchdog",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(upsertIssueWatchdogSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/watchdog",
  tags: ["issues"],
  summary: "Disable an issue watchdog",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/work-products",
  tags: ["issues"],
  summary: "List issue work products",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({ refreshPullRequests: z.enum(["true"]).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/work-products",
  tags: ["issues"],
  summary: "Create an issue work product",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createIssueWorkProductSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/work-products/{workProductId}/review-document",
  tags: ["issues"],
  summary: "Ensure the review document for a Markdown work product",
  request: { params: z.object({ id: z.string(), workProductId: z.string() }) },
  responses: {
    200: r.ok(),
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    413: r.payloadTooLarge,
    415: r.unsupportedMediaType,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/image-generation",
  tags: ["assets"],
  summary: "Whether image generation is set up, and which image service the server uses (Higgsfield, OpenAI, practice mode or local). local lists the models this PC's graphics card (ComfyUI) has ready; it is null when ComfyUI does not answer. When the Higgsfield app is connected, plan describes Higgsfield (your plan): credits left, lowCredits under 50, agentsMaySpend and creditsPerImage, and it is the default; alsoAvailable names the API key service",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/higgsfield-plan",
  tags: ["assets"],
  summary: "Board only: allow or stop agents spending the company's Higgsfield plan credits (agentsMaySpend, off by default). People using the studio can always use the plan. 422 code higgsfield_plan_not_connected when the Higgsfield app is not connected",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(updateHiggsfieldPlanSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/generated-images",
  tags: ["assets"],
  summary: "List images made from a description, newest first, with prompt, shape, status and contentPath once ready",
  request: { params: z.object({ companyId: z.string() }), query: generatedImagesQuerySchema },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/generated-images",
  tags: ["assets"],
  summary: "Make an image from a description. Answers 202 with a pending image; poll GET /api/generated-images/{id} until status is completed (contentPath set) or failed (error explains why). Left out, provider is Higgsfield (your plan) when its app is connected, then the API key service, then this PC. provider local with model flux-schnell or sdxl makes it on this PC at no cost (seed and negativePrompt apply there). 422 code image_generation_not_configured when no image service is set, local_gpu_unavailable when ComfyUI on the PC does not answer, higgsfield_plan_agents_off when an agent asks for the plan without the board's leave, higgsfield_plan_no_credits (with planUrl) when the plan is out of credits; 429 when 6 images are already being made",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(createGeneratedImageSchema) },
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable, 429: r.tooManyRequests },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/generated-images/variations",
  tags: ["assets"],
  summary: "Make 2 to 4 takes on one description at once: count for copies of the same request, lookIds to make one per house look and compare them, or shots for a storyboard (each shot line is joined to the shared description, with the same look). Answers 202 with { images } (all pending); poll each like a single image. 422 code studio_look_not_found when a look is not in this company; 429 when they would not all fit under the limit of 6 images being made",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(createGeneratedImageVariationsSchema) },
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable, 429: r.tooManyRequests },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/generated-images/covers",
  tags: ["assets"],
  summary: "Cover pictures for task and client cards: issues and organisations, each keyed by id with imageId, contentPath and altText",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "patch",
  path: "/api/generated-images/{id}/cover",
  tags: ["assets"],
  summary: "Show a finished image on the card of its linked task (issueCover) or client (organisationCover), or stop. Setting one clears that task's or client's previous cover. 422 when the image is not finished or has no such link",
  request: { params: z.object({ id: z.string() }), body: jsonBody(updateGeneratedImageCoverSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "patch",
  path: "/api/generated-images/{id}/favourite",
  tags: ["assets"],
  summary: "Star (favourite true) or unstar a generated image as a keeper. List starred ones with ?favourite=true. 422 when starring an image that is not finished",
  request: { params: z.object({ id: z.string() }), body: jsonBody(updateGeneratedImageFavouriteSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/generated-images/{id}",
  tags: ["assets"],
  summary: "Get one generated image and its status",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/generated-images/{id}",
  tags: ["assets"],
  summary: "Delete a generated image and its stored file (board only)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/video-generation",
  tags: ["assets"],
  summary: "Say whether studio clips are switched on (configured) and which service makes them (Higgsfield, practice mode or local). local lists the video models this PC's graphics card has ready; null when ComfyUI does not answer",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/generated-videos",
  tags: ["assets"],
  summary: "List studio clips, newest first, with prompt, model, source image, status and contentPath once ready",
  request: { params: z.object({ companyId: z.string() }), query: generatedVideosQuerySchema },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/generated-videos",
  tags: ["assets"],
  summary: "Make a short clip from a description, or animate a finished studio image (sourceImageId). Answers 202 with a pending clip; poll GET /api/generated-videos/{id}, whose progress shows a local clip's place in the queue and percent done. Model wan-2.2-5b runs on this PC at no cost. 422 code video_generation_not_configured when no service is set, local_gpu_unavailable when ComfyUI on the PC does not answer; 429 when 3 clips are already being made",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(createGeneratedVideoSchema) },
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable, 429: r.tooManyRequests },
});

registry.registerPath({
  method: "patch",
  path: "/api/generated-videos/{id}/favourite",
  tags: ["assets"],
  summary: "Star (favourite true) or unstar a studio clip as a keeper. List starred ones with ?favourite=true. 422 when starring a clip that is not finished",
  request: { params: z.object({ id: z.string() }), body: jsonBody(updateGeneratedVideoFavouriteSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/generated-videos/{id}/cancel",
  tags: ["assets"],
  summary: "Stop a clip that is waiting or being made; it is marked failed with a cancelled note. 422 code generated_video_not_pending when it has already finished",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/motion-studies",
  tags: ["assets"],
  summary: "List the Motion section's studies (the Animation Lab), highest number first, with concept, theme, tech, textSafe, Status, Decision, any open agent proposal and previewPath",
  request: { params: z.object({ companyId: z.string() }), query: motionStudiesQuerySchema },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/motion-studies",
  tags: ["assets"],
  summary: "Add one new motion study (a self-contained HTML page in html). It always starts as New and Undecided; number defaults to the next one. The daily study routine sends source routine. 409 when the slug is taken",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(createMotionStudySchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/motion-studies/import",
  tags: ["assets"],
  summary: "Import the Animation Lab's existing studies, matched by slug. A study already here keeps its Status and Decision and gets the new file and fields. Studies an agent imports arrive New and Undecided",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(importMotionStudiesSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/motion-studies/{id}",
  tags: ["assets"],
  summary: "Get one motion study",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/motion-studies/{id}/preview",
  tags: ["assets"],
  summary: "The study page as HTML, sandboxed: its own inline scripts run, but it has no network, no forms and an opaque origin",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/motion-studies/{id}/poster",
  tags: ["assets"],
  summary: "The study's poster, one still frame shown on its card. 404 until a poster is captured",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/motion-studies/{id}",
  tags: ["assets"],
  summary: "Change a study's Status, Decision or notes. From a person it takes effect; from an agent, Status and Decision are saved as a proposal (with reason) for a person to accept",
  request: { params: z.object({ id: z.string() }), body: jsonBody(updateMotionStudySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/motion-studies/{id}/proposal",
  tags: ["assets"],
  summary: "Accept (accept true) or decline an agent's open proposal on a study (board only). 404 when there is none",
  request: { params: z.object({ id: z.string() }), body: jsonBody(resolveMotionStudyProposalSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/motion-studies/{id}",
  tags: ["assets"],
  summary: "Delete a motion study (board only). Its stored page stays as a company asset",
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/generated-videos/{id}",
  tags: ["assets"],
  summary: "Get one studio clip and its status",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/generated-videos/{id}",
  tags: ["assets"],
  summary: "Delete a studio clip and its stored file (board only)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/studio-looks",
  tags: ["assets"],
  summary: "List the company's house looks: saved studio style, camera picks and words, by name",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/studio-looks",
  tags: ["assets"],
  summary: "Save a house look. Pass its id as lookId when making an image or clip; the request's own picks win and the look's words are added. 409 code studio_look_name_taken when the name is in use",
  request: { params: z.object({ companyId: z.string() }), body: jsonBody(createStudioLookSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/studio-looks/{id}",
  tags: ["assets"],
  summary: "Get one house look",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/studio-looks/{id}",
  tags: ["assets"],
  summary: "Change a house look's name, description, style, camera or words",
  request: { params: z.object({ id: z.string() }), body: jsonBody(updateStudioLookSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "delete",
  path: "/api/studio-looks/{id}",
  tags: ["assets"],
  summary: "Delete a house look. Images and clips already made with it keep their settings",
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/deliverables",
  tags: ["issues"],
  summary: "List the latest version of each deliverable. q searches title, summary, task, agent, project, client and site url; each item carries appUrl (direct link in the app) and url (the live site, for link deliverables). projectId=none lists deliverables in no project. facets.projects[].count and facets.unfiledCount count matches under the other filters, ignoring projectId",
  request: {
    params: z.object({ companyId: z.string() }),
    query: deliverablesQuerySchema,
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/deliverables/{id}",
  tags: ["issues"],
  summary: "Get a deliverable with its version history",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/{id}/opened",
  tags: ["issues"],
  summary: "Record that a deliverable was opened (for the recently opened sort)",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/mark",
  tags: ["issues"],
  summary: "Mark an existing artifact as a deliverable (board only)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(markDeliverableSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/deliverables/{id}",
  tags: ["issues"],
  summary: "Relabel every version of a deliverable: confidentiality (internal, client, public) and the restricted mark",
  request: {
    params: z.object({ companyId: z.string(), id: z.string() }),
    body: jsonBody(updateDeliverableSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/cases/{caseId}/nda",
  tags: ["issues"],
  summary: "Set the client's NDA status (board only): required (default, holds client-labelled deliverables off the portal), accepted, or suspended with a reason. The older { accepted } body maps to accepted or required",
  request: {
    params: z.object({ caseId: z.string() }),
    body: jsonBody(setCaseNdaSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/cases/{caseId}/engagement",
  tags: ["issues"],
  summary: "Set the client's engagement pack status (board only): not_sent, sent or accepted. It cannot go out while the NDA is required (409)",
  request: {
    params: z.object({ caseId: z.string() }),
    body: jsonBody(setCaseEngagementSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/cases/{caseId}/engagement/online-link",
  tags: ["issues"],
  summary:
    "Make the client's online acceptance link (board only). Returns the link once; a new link revokes the older " +
    "one. Needs a cleared NDA and an uploaded pack (409)",
  request: { params: z.object({ caseId: z.string() }) },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "delete",
  path: "/api/cases/{caseId}/engagement/online-link",
  tags: ["issues"],
  summary: "Stop the client's online acceptance link (board only). 404 when there is no open link",
  request: { params: z.object({ caseId: z.string() }) },
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/client-acceptance/{token}",
  tags: ["issues"],
  summary:
    "Public, no sign-in: what a client sees on their acceptance page (company and client names, the pack, the " +
    "acceptance). 404 when the link is unknown, revoked or expired",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/client-acceptance/{token}/pack",
  tags: ["issues"],
  summary: "Public, no sign-in: the engagement pack file behind an acceptance link",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/client-acceptance/{token}/accept",
  tags: ["issues"],
  summary:
    "Public, no sign-in: the client accepts the engagement pack with their name, optional role and email. The " +
    "client's engagement moves to accepted. 409 when already accepted",
  request: { params: z.object({ token: z.string() }), body: jsonBody(acceptClientEngagementSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound, 409: r.conflict },
});

// Clients > Deliverables publishing and the engagement timeline (GRE-2373).
const casePath = z.object({ caseId: z.string() });
const publicationPath = z.object({ id: z.string() });
const boardOnly = { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict };

registry.registerPath({
  method: "get",
  path: "/api/cases/{caseId}/publications",
  tags: ["issues"],
  summary: "The client's registered approvers, deliverable publications with their audit, what blocks publishing, and whether receipts can be sent",
  request: { params: casePath },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/cases/{caseId}/timeline",
  tags: ["issues"],
  summary: "The client's engagement timeline from stored events: stages entered and left, NDA, engagement and publishing milestones. ?view=client returns only what the client may see",
  request: { params: casePath, query: z.object({ view: z.enum(["client"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/cases/{caseId}/approvers",
  tags: ["issues"],
  summary: "Register a company member as an approver of this client's deliverables (a person with Work cases)",
  request: { params: casePath, body: jsonBody(registerClientApproverSchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "delete",
  path: "/api/cases/{caseId}/approvers/{approverId}",
  tags: ["issues"],
  summary: "Remove a registered approver (a person with Work cases); the audit keeps who it was",
  request: { params: z.object({ caseId: z.string(), approverId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/cases/{caseId}/publications",
  tags: ["issues"],
  summary: "Start a draft publication from a deliverable filed under one of the client's stages (Work cases)",
  request: { params: casePath, body: jsonBody(createClientPublicationSchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/submit",
  tags: ["issues"],
  summary: "Freeze the newest version and its content fingerprint, and ask one registered approver (Work cases)",
  request: { params: publicationPath, body: jsonBody(submitClientPublicationSchema) },
  responses: { ...boardOnly, 400: r.badRequest, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/approve",
  tags: ["issues"],
  summary: "Approve (only the named, still-registered approver). 409 fingerprint_mismatch when the content changed since it was submitted",
  request: { params: publicationPath },
  responses: boardOnly,
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/reject",
  tags: ["issues"],
  summary: "Send back to draft with a reason (only the named approver)",
  request: { params: publicationPath, body: jsonBody(rejectClientPublicationSchema) },
  responses: { ...boardOnly, 400: r.badRequest },
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/publish",
  tags: ["issues"],
  summary: "Publish exactly what was approved (a person with Work cases). 409 when the NDA or engagement blocks it or the fingerprint no longer matches",
  request: { params: publicationPath },
  responses: boardOnly,
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/acceptance-link",
  tags: ["issues"],
  summary: "Make the client's link to read and accept a published deliverable (a person with Work cases). Returned once; a new link replaces the old",
  request: { params: publicationPath },
  responses: { ...boardOnly, 201: r.ok() },
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/withdraw",
  tags: ["issues"],
  summary: "Withdraw before acceptance, with a reason (a person with Work cases); the client's link stops working",
  request: { params: publicationPath, body: jsonBody(withdrawClientPublicationSchema) },
  responses: { ...boardOnly, 400: r.badRequest },
});

registry.registerPath({
  method: "post",
  path: "/api/client-publications/{id}/receipt",
  tags: ["issues"],
  summary: "Send the acceptance receipt again after it failed or before the sending-only Resend key was set (a person with Work cases)",
  request: { params: publicationPath },
  responses: boardOnly,
});

registry.registerPath({
  method: "get",
  path: "/api/client-deliverable/{token}",
  tags: ["issues"],
  summary: "Public, no sign-in: what a client sees for a published deliverable. 404 when the link is unknown, withdrawn or expired",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/client-deliverable/{token}/content",
  tags: ["issues"],
  summary: "Public, no sign-in: the published file, served sandboxed, only while it still has the published fingerprint",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/client-deliverable/{token}/accept",
  tags: ["issues"],
  summary: "Public, no sign-in: the client accepts the published deliverable; a receipt email is sent. 409 when already accepted",
  request: { params: z.object({ token: z.string() }), body: jsonBody(acceptClientEngagementSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/{id}/move",
  tags: ["issues"],
  summary: "Move every version of a deliverable to another project. People only: agents get 403. Logged as issue.deliverable_moved",
  request: { params: z.object({ companyId: z.string(), id: z.string() }), body: jsonBody(moveDeliverableSchema) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/{id}/screenshot/upload",
  tags: ["issues"],
  summary: "Upload a screenshot for a link deliverable (multipart field file: PNG, JPEG or WebP), for a site the browser cannot reach",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/builds",
  tags: ["issues"],
  summary: "List builds (tasks marked as a build, or owning a prototype deliverable) for a project or client, with their live link and subtask counts",
  request: { params: z.object({ companyId: z.string() }), query: buildsQuerySchema },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/builds/{issueId}",
  tags: ["issues"],
  summary: "Mark a task as a build ({ build: true }) or take it off the builds list ({ build: false }). Tasks under a build are its subtasks. Logged as issue.build_marked or issue.build_unmarked",
  request: { params: z.object({ companyId: z.string(), issueId: z.string() }), body: jsonBody(setIssueBuildSchema) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/prototypes",
  tags: ["issues"],
  summary: "List prototypes (link deliverables of kind prototype) with client, status, owner and whether the client sees it in their portal",
  request: { params: z.object({ companyId: z.string() }), query: prototypesQuerySchema },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/prototypes/{id}",
  tags: ["issues"],
  summary: "Get one prototype",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/prototypes/{id}/status",
  tags: ["issues"],
  summary: "Set a prototype to draft, in_review or retired. Retiring takes it out of the client portal",
  request: { params: z.object({ companyId: z.string(), id: z.string() }), body: jsonBody(setPrototypeStatusSchema) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/prototypes/{id}/visibility",
  tags: ["issues"],
  summary: "Show or hide a prototype in its client's website portal. People only: agents get 403. organisationId must be the prototype's client. Logged as issue.prototype_shared or issue.prototype_unshared",
  request: { params: z.object({ companyId: z.string(), id: z.string() }), body: jsonBody(setPrototypeVisibilitySchema) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/{id}/screenshot",
  tags: ["issues"],
  summary: "Take a new screenshot of a link deliverable's site for its card",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/deliverables/{id}/review-content",
  tags: ["issues"],
  summary: "Get an HTML deliverable version with the review script that reports selections and draws comment markers",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/deliverables/{id}/comments",
  tags: ["issues"],
  summary: "List the sent comments on a deliverable version, plus the caller's own drafts",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/{id}/comments",
  tags: ["issues"],
  summary: "Add a draft comment on a passage of a deliverable version (board only)",
  request: {
    params: z.object({ companyId: z.string(), id: z.string() }),
    body: jsonBody(createDeliverableCommentSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/deliverables/{id}/comments/{commentId}",
  tags: ["issues"],
  summary: "Edit your draft comment on a deliverable (board only)",
  request: {
    params: z.object({ companyId: z.string(), id: z.string(), commentId: z.string() }),
    body: jsonBody(updateDeliverableCommentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/deliverables/{id}/comments/{commentId}",
  tags: ["issues"],
  summary: "Delete your draft comment on a deliverable (board only)",
  request: { params: z.object({ companyId: z.string(), id: z.string(), commentId: z.string() }) },
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/deliverables/{id}/comments/send",
  tags: ["issues"],
  summary: "Send all your draft comments on a deliverable version as one task comment and wake the assignee (board only)",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/deliverables",
  tags: ["issues"],
  summary: "Register a deliverable on an issue; the same key makes the next version",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createDeliverableSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "patch",
  path: "/api/work-products/{id}",
  tags: ["issues"],
  summary: "Update a work product",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateIssueWorkProductSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/work-products/{id}",
  tags: ["issues"],
  summary: "Delete a work product",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/documents",
  tags: ["issues"],
  summary: "List issue documents",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/documents/{key}",
  tags: ["issues"],
  summary: "Get an issue document",
  request: { params: z.object({ id: z.string(), key: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/documents/{key}",
  tags: ["issues"],
  summary: "Upsert an issue document",
  request: {
    params: z.object({ id: z.string(), key: z.string() }),
    body: jsonBody(upsertIssueDocumentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/documents/{key}",
  tags: ["issues"],
  summary: "Delete an issue document",
  request: { params: z.object({ id: z.string(), key: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/documents/{key}/revisions",
  tags: ["issues"],
  summary: "List issue document revisions",
  request: { params: z.object({ id: z.string(), key: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/documents/{key}/revisions/{revisionId}/restore",
  tags: ["issues"],
  summary: "Restore a document revision",
  request: {
    params: z.object({
      id: z.string(),
      key: z.string(),
      revisionId: z.string(),
    }),
    body: jsonBody(restoreIssueDocumentRevisionSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/comments",
  tags: ["issues"],
  summary: "List issue comments",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/comments",
  tags: ["issues"],
  summary: "Add a comment to an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(addIssueCommentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/comments/{commentId}",
  tags: ["issues"],
  summary: "Delete an issue comment",
  request: { params: z.object({ id: z.string(), commentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/approvals",
  tags: ["issues"],
  summary: "List issue approvals",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/approvals",
  tags: ["issues"],
  summary: "Link an approval to an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(linkIssueApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/approvals/{approvalId}",
  tags: ["issues"],
  summary: "Unlink an approval from an issue",
  request: { params: z.object({ id: z.string(), approvalId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/checkout",
  tags: ["issues"],
  summary: "Check out an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(checkoutIssueSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/release",
  tags: ["issues"],
  summary: "Release an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/read",
  tags: ["issues"],
  summary: "Mark an issue as read",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/read",
  tags: ["issues"],
  summary: "Mark an issue as unread",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/read-receipts",
  tags: ["issues"],
  summary: "List who has read an issue's messages (Seen receipts)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/typing",
  tags: ["issues"],
  summary: "List who is typing on an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/typing",
  tags: ["issues"],
  summary: "Set or clear the caller's typing state on an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(setIssueTypingSchema),
  },
  responses: { 204: r.noContent, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/inbox-archive",
  tags: ["issues"],
  summary: "Archive issue from inbox",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(z.object({ userId: z.string().min(1).optional() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/inbox-archive",
  tags: ["issues"],
  summary: "Un-archive issue from inbox",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(z.object({ userId: z.string().min(1).optional() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/feedback-votes",
  tags: ["issues"],
  summary: "List issue feedback votes",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/feedback-votes",
  tags: ["issues"],
  summary: "Upsert a feedback vote",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(upsertIssueFeedbackVoteSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/feedback-traces",
  tags: ["issues"],
  summary: "List issue feedback traces",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/feedback-traces/{traceId}",
  tags: ["issues"],
  summary: "Get a feedback trace",
  request: { params: z.object({ traceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/feedback-traces/{traceId}/bundle",
  tags: ["issues"],
  summary: "Get a feedback trace bundle",
  request: { params: z.object({ traceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{issueId}/file-resources/availability",
  tags: ["issues"],
  summary: "Check whether issue workspace files can be opened",
  request: {
    params: z.object({ issueId: z.string() }),
    body: {
      required: true,
      content: {
        "application/json": { schema: workspaceFileAvailabilityRequestSchema },
      },
    },
  },
  responses: {
    200: r.ok(workspaceFileAvailabilityResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/file-resources/list",
  tags: ["issues"],
  summary: "List workspace files for an issue",
  request: {
    params: z.object({ issueId: z.string() }),
    query: workspaceFileListQuerySchema,
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/file-resources/resolve",
  tags: ["issues"],
  summary: "Resolve an issue workspace file",
  request: {
    params: z.object({ issueId: z.string() }),
    query: workspaceFileResourceQuerySchema,
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/file-resources/content",
  tags: ["issues"],
  summary: "Read issue workspace file content",
  request: {
    params: z.object({ issueId: z.string() }),
    query: workspaceFileResourceQuerySchema,
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
    429: r.tooManyRequests,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/attachments",
  tags: ["issues"],
  summary: "List issue attachments",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/labels",
  tags: ["issues"],
  summary: "List labels in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/labels",
  tags: ["issues"],
  summary: "Create a label",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createIssueLabelSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/labels/{labelId}",
  tags: ["issues"],
  summary: "Rename or recolour a label",
  request: {
    params: z.object({ labelId: z.string() }),
    body: { content: { "application/json": { schema: z.object({ name: z.string().optional(), color: z.string().optional() }) } } },
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 409: r.conflict },
});

registry.registerPath({
  method: "delete",
  path: "/api/labels/{labelId}",
  tags: ["issues"],
  summary: "Delete a label",
  request: { params: z.object({ labelId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Projects ────────────────────────────────────────────────────────────────

const projectGitAuthorizationResponse = z.object({
  grantId: z.string().uuid().nullable(),
  authorizedByUserId: z.string().nullable(),
  options: z.array(z.object({ grantId: z.string().uuid(), connectionName: z.string(), login: z.string() })),
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/git-authorization",
  tags: ["projects"],
  summary: "Read explicit background project Git consent and eligible personal GitHub grants",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(projectGitAuthorizationResponse), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/projects/{id}/git-authorization",
  tags: ["projects"],
  summary: "Select or revoke the signed-in project writer's personal GitHub grant",
  request: { params: z.object({ id: z.string() }), body: jsonBody(z.object({ grantId: z.string().uuid().nullable() }).strict()) },
  responses: { 200: r.ok(projectGitAuthorizationResponse), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

const projectAccessResponse = z.object({
  projectId: z.string().uuid(),
  mode: z.enum(["everyone", "restricted"]),
  entries: z.array(z.object({
    principalType: z.enum(["user", "team", "agent"]),
    principalId: z.string(),
    name: z.string().nullable(),
    memberCount: z.number().int().nullable(),
  })),
  canManage: z.boolean(),
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/access",
  tags: ["projects"],
  summary: "Read who can see a project: everyone, or only its access list plus owners and admins",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(projectAccessResponse), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/projects/{id}/access",
  tags: ["projects"],
  summary: "Restrict a project to chosen people and member teams, or open it to everyone; owner or admin only",
  request: { params: z.object({ id: z.string() }), body: jsonBody(updateProjectAccessSchema) },
  responses: { 200: r.ok(projectAccessResponse), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/project-repositories",
  tags: ["projects"],
  summary: "Discover GitHub repositories available to the current board user",
  description:
    "Deduplicates repositories across usable personal and company-shared GitHub connections. Failed connections are reported without discarding successful results.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(
      z.object({
        repositories: z.array(
          z.object({
            id: z.string(),
            fullName: z.string(),
            url: z.string(),
            private: z.boolean().optional(),
            connections: z.array(z.string()),
          }),
        ),
        connectionCount: z.number().int().nonnegative(),
        failedConnectionCount: z.number().int().nonnegative(),
      }),
    ),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/projects/{id}/repositories",
  tags: ["projects"],
  summary: "Replace selected GitHub source repositories",
  description:
    "Saves provider IDs transactionally, refreshes canonical names and URLs, and preserves legacy workspace URLs. Unavailable existing selections can remain; new selections must be available to the caller.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      createProjectSchema.pick({ repositoryIds: true }).required(),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/projects",
  tags: ["projects"],
  summary: "List projects in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/projects",
  tags: ["projects"],
  summary: "Create a project",
  description:
    "The optional repositoryIds field selects GitHub source repositories and requires a board caller. It cannot be combined with workspace. All selections are validated before the project and repository workspaces are created atomically.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createProjectSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}",
  tags: ["projects"],
  summary: "Get a project",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/projects/{id}",
  tags: ["projects"],
  summary: "Update a project",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateProjectSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/projects/{id}",
  tags: ["projects"],
  summary: "Delete a project",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/workspaces",
  tags: ["projects"],
  summary: "List project workspaces",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/workspaces/{workspaceId}/checkout-head",
  tags: ["projects"],
  summary: "Get the branch and commit a project workspace checkout is on",
  request: { params: z.object({ id: z.string(), workspaceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces/{workspaceId}/preview-update",
  tags: ["projects"],
  summary: "Pull the latest default branch into a live preview checkout and restart it",
  request: { params: z.object({ id: z.string(), workspaceId: z.string() }) },
  responses: {
    200: r.ok(), 202: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/projects/{id}/workspaces/{workspaceId}/preview-auto-update",
  tags: ["projects"],
  summary: "Turn live preview auto-update on new commits on or off",
  request: {
    params: z.object({ id: z.string(), workspaceId: z.string() }),
    body: jsonBody(setProjectWorkspacePreviewAutoUpdateSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces",
  tags: ["projects"],
  summary: "Create a project workspace",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createProjectWorkspaceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/projects/{id}/workspaces/{workspaceId}",
  tags: ["projects"],
  summary: "Update a project workspace",
  request: {
    params: z.object({ id: z.string(), workspaceId: z.string() }),
    body: jsonBody(updateProjectWorkspaceSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/projects/{id}/workspaces/{workspaceId}",
  tags: ["projects"],
  summary: "Delete a project workspace",
  request: { params: z.object({ id: z.string(), workspaceId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Routines ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/routines",
  tags: ["routines"],
  summary: "List routines in a company",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      projectId: z.string().optional(),
      assigneeAgentId: z.string().optional().describe("Agent id, or me for the calling agent"),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/routines",
  tags: ["routines"],
  summary: "Create a routine",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createRoutineSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/routines/{id}",
  tags: ["routines"],
  summary: "Get a routine",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/routines/{id}",
  tags: ["routines"],
  summary: "Update a routine",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateRoutineSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/routines/{id}/runs",
  tags: ["routines"],
  summary: "List runs for a routine",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/routines/{id}/run",
  tags: ["routines"],
  summary: "Manually run a routine",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(runRoutineSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/routines/{id}/triggers",
  tags: ["routines"],
  summary: "Create a routine trigger",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createRoutineTriggerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/routine-triggers/{id}",
  tags: ["routines"],
  summary: "Update a routine trigger",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateRoutineTriggerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/routine-triggers/{id}",
  tags: ["routines"],
  summary: "Delete a routine trigger",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/routine-triggers/{id}/rotate-secret",
  tags: ["routines"],
  summary: "Rotate a routine trigger secret",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(rotateRoutineTriggerSecretSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/routine-triggers/public/{publicId}/fire",
  tags: ["routines"],
  summary: "Fire a public routine trigger",
  request: { params: z.object({ publicId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

// ─── Agent teams ─────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-teams",
  tags: ["agents"],
  summary: "List agent teams in a company, with member agent ids",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agent-teams",
  tags: ["agents"],
  summary: "Create an agent team",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createAgentTeamSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/agent-teams/{id}",
  tags: ["agents"],
  summary: "Get an agent team",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/agent-teams/{id}",
  tags: ["agents"],
  summary: "Update an agent team; memberAgentIds, when sent, replaces the member list",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateAgentTeamSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agent-teams/{id}",
  tags: ["agents"],
  summary: "Delete an agent team",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/agent-teams/{id}/members",
  tags: ["agents"],
  summary: "Add an agent to a team",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(addAgentTeamMemberSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/agent-teams/{id}/members/{agentId}",
  tags: ["agents"],
  summary: "Remove an agent from a team",
  request: { params: z.object({ id: z.string(), agentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

// ─── Organization memory ─────────────────────────────────────────────────────

const memoryCompanyParams = z.object({ companyId: z.string() });

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/settings",
  tags: ["memory"],
  summary: "Get the company's memory setting (off by default) and retain mode",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/memory/settings",
  tags: ["memory"],
  summary: "Turn memory on or off, or switch retain mode (extract or chunks); owner or admin only",
  request: { params: memoryCompanyParams, body: jsonBody(updateMemorySettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/grants",
  tags: ["memory"],
  summary: "List memory rights by principal; owner or admin only",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/memory/grants",
  tags: ["memory"],
  summary: "Replace one agent's or member's memory rights (read, contribute, approve; organization and project scopes only, never client; never memory:admin); owner or admin only; audited, refusals too",
  request: { params: memoryCompanyParams, body: jsonBody(setMemoryGrantsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/memory/grants",
  tags: ["memory"],
  summary: "Turn one memory right of one agent or member on or off, leaving its other memory rights alone; refused with 409 when that right has its own scope settings; owner or admin only; audited, refusals too",
  request: { params: memoryCompanyParams, body: jsonBody(changeMemoryGrantSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/scopes",
  tags: ["memory"],
  summary: "List the memory scopes the caller may read; 404 while memory is off",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/scopes",
  tags: ["memory"],
  summary: "Create a memory scope (project, restricted project, client or agent); owner or admin only",
  request: { params: memoryCompanyParams, body: jsonBody(createMemoryScopeSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records",
  tags: ["memory"],
  summary: "Contribute a memory record under the caller's identity; kept as pending when the engine is down",
  request: { params: memoryCompanyParams, body: jsonBody(contributeMemorySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/import/check",
  tags: ["memory"],
  summary: "Before an import, flag entries already in the scope by source id or by much the same words; nothing is written",
  request: { params: memoryCompanyParams, body: jsonBody(checkMemoryImportSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/import",
  tags: ["memory"],
  summary:
    "Add up to 50 entries brought in from Claude or ChatGPT as unreviewed contributions with app provenance; repeats in the scope are skipped and entries with sensitive content are held back",
  request: { params: memoryCompanyParams, body: jsonBody(importMemorySchema) },
  responses: { 200: r.ok(), 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/sync",
  tags: ["memory"],
  summary:
    "Mac sync of a person's Claude Code and Codex turns and memory files into that person's own scope; text already held is skipped, a changed file is revised",
  request: { params: memoryCompanyParams, body: jsonBody(syncMemorySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/handoff",
  tags: ["memory"],
  summary:
    "Read the person's live handoff (focus, threads, waiting on, notes, last tool), with the changes since a time or since this tool last wrote it",
  request: { params: memoryCompanyParams, query: readHandoffSchema },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/handoff",
  tags: ["memory"],
  summary:
    "Update parts of the live handoff as a new version; agents may change only threads and the waiting list, and only from a live run",
  request: { params: memoryCompanyParams, body: jsonBody(updateHandoffSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/handoff/file",
  tags: ["memory"],
  summary:
    "Reconcile NOW.md from the Mac sync with the live handoff part by part (newest wins, clashes recorded) and return the text to write back",
  request: { params: memoryCompanyParams, body: jsonBody(reconcileHandoffFileSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/connections",
  tags: ["memory"],
  summary: "Apps linked to organization memory through memory-only keys, with their live keys; owner or admin signed in as a person",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/connections",
  tags: ["memory"],
  summary:
    "Link Claude, Codex or another MCP app to organization memory: a paused link agent with a new memory-only key, shown once, and optionally the memory contribute right",
  request: { params: memoryCompanyParams, body: jsonBody(createMemoryConnectionSchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/connections/{agentId}/activity",
  tags: ["memory"],
  summary: "A linked app's recent memory calls and the entries it suggested; owner or admin signed in as a person",
  request: { params: z.object({ companyId: z.string(), agentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/memory/connections/{agentId}",
  tags: ["memory"],
  summary: "Disconnect a linked app by revoking every memory-only key of its link agent",
  request: { params: z.object({ companyId: z.string(), agentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

const memoryOAuthMetadata = (path: string, summary: string) =>
  registry.registerPath({ method: "get", path, tags: ["memory"], summary, responses: { 200: r.ok(), 404: r.notFound } });
memoryOAuthMetadata("/.well-known/oauth-protected-resource", "OAuth protected resource metadata for the memory MCP endpoint");
memoryOAuthMetadata("/.well-known/oauth-protected-resource/api/mcp/memory-tools", "OAuth protected resource metadata for the memory MCP endpoint");
memoryOAuthMetadata("/.well-known/oauth-authorization-server", "OAuth authorization server metadata for the memory sign-in");
memoryOAuthMetadata("/.well-known/oauth-authorization-server/api/mcp/memory-tools", "OAuth authorization server metadata for the memory sign-in");
memoryOAuthMetadata("/.well-known/openid-configuration", "OAuth authorization server metadata for the memory sign-in");

registry.registerPath({
  method: "post",
  path: "/oauth/memory/register",
  tags: ["memory"],
  summary: "Dynamic client registration for ChatGPT, Claude.ai and other MCP apps; public clients with https or localhost redirects",
  responses: { 201: r.ok(), 400: r.badRequest, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/oauth/memory/authorize",
  tags: ["memory"],
  summary: "Check an app's sign-in request and send the browser to the Allow screen",
  responses: { 302: { description: "Redirect to the Allow screen or back to the app" }, 400: r.badRequest, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/oauth/memory/token",
  tags: ["memory"],
  summary: "Swap a single-use code (PKCE S256) for a memory-only key; refused while the company's app sign-in is off",
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/memory-oauth/status",
  tags: ["memory"],
  summary: "The memory address to paste into ChatGPT or Claude.ai; 404 where this server does not offer app sign-in",
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/memory-oauth/client",
  tags: ["memory"],
  summary: "The app asking to connect, for the Allow screen",
  request: { query: z.object({ client_id: z.string(), redirect_uri: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/memory-oauth/approve",
  tags: ["memory"],
  summary: "A signed-in person allows an app: makes or reuses their link agent and returns the app's redirect with a short-lived code",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/records/{recordId}",
  tags: ["memory"],
  summary: "Get one memory record the caller may read",
  request: { params: z.object({ companyId: z.string(), recordId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/recall",
  tags: ["memory"],
  summary: "Recall memory across the caller's readable scopes; returns available=false when the engine is down",
  request: { params: memoryCompanyParams, body: jsonBody(recallMemorySchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

const memoryRecordParams = z.object({ companyId: z.string(), recordId: z.string() });

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records/{recordId}/review",
  tags: ["memory"],
  summary: "Approve or dispute a memory record; the reviewer is the caller, never the contributor, and needs the right for the record's scope and decision class",
  request: { params: memoryRecordParams, body: jsonBody(reviewMemoryRecordSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records/{recordId}/supersede",
  tags: ["memory"],
  summary: "Supersede a record with a newer one in the same scope; the replacement becomes approved and the old record stays as history",
  request: { params: memoryRecordParams, body: jsonBody(supersedeMemoryRecordSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records/{recordId}/revise",
  tags: ["memory"],
  summary: "Propose a new version of a card at the version the caller saw; it waits for review and a changed card refuses the call (GRE-1081)",
  request: { params: memoryRecordParams, body: jsonBody(reviseMemoryRecordSchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records/{recordId}/retire",
  tags: ["memory"],
  summary: "Mark a confirmed or disputed card as no longer true at the version the caller saw; it stays as history (GRE-1081)",
  request: { params: memoryRecordParams, body: jsonBody(retireMemoryRecordSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records/{recordId}/delete",
  tags: ["memory"],
  summary: "Delete a record's content everywhere and leave a tombstone; the engine document delete is queued and retried",
  request: { params: memoryRecordParams, body: jsonBody(deleteMemoryRecordSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/records/{recordId}/history",
  tags: ["memory"],
  summary: "Supersession chain, review events and extracted-fact provenance for a record the caller may read",
  request: { params: memoryRecordParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/records/{recordId}/relationships",
  tags: ["memory"],
  summary: "Explicit relationships of a record the caller may read",
  request: { params: memoryRecordParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/relationships",
  tags: ["memory"],
  summary:
    "State a relationship between two records; needs the right to contribute to both scopes, and a client or restricted record links only inside its own scope. `contradicts` against an approved record in the same scope opens a conflict",
  request: { params: memoryCompanyParams, body: jsonBody(createMemoryRelationshipSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/link-check",
  tags: ["memory"],
  summary: "Run the link check now (owner or memory admin): propose leads between records that share names, topics, stated values or a source",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/link-leads",
  tags: ["memory"],
  summary: "Link check leads whose two records the caller may both read, with what they share",
  request: {
    params: memoryCompanyParams,
    query: z.object({ state: z.enum(["open", "confirmed", "dismissed", "all"]).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

const memoryLeadParams = z.object({ companyId: z.string(), leadId: z.string() });

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/link-leads/{leadId}/confirm",
  tags: ["memory"],
  summary: "Confirm a link check lead as a stated relationship with the caller as author; owner or a memory reviewer for both records",
  request: { params: memoryLeadParams, body: jsonBody(confirmMemoryLinkLeadSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/link-leads/{leadId}/dismiss",
  tags: ["memory"],
  summary: "Dismiss a link check lead; the pair is never proposed again",
  request: { params: memoryLeadParams, body: jsonBody(dismissMemoryLinkLeadSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/conflicts",
  tags: ["memory"],
  summary: "Possible conflicts in scopes the caller may read, grouped by the approved position they challenge",
  request: {
    params: memoryCompanyParams,
    query: z.object({ state: z.enum(["open", "resolved", "all"]).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/conflicts/{conflictId}/resolve",
  tags: ["memory"],
  summary: "Resolve a conflict; needs the review right for the approved record and no part in either entry",
  request: { params: z.object({ companyId: z.string(), conflictId: z.string() }), body: jsonBody(resolveMemoryConflictSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/retention",
  tags: ["memory"],
  summary: "List (dry run) or apply memory retention: working notes 90 days after last use, unreviewed 180 days, superseded 1 year",
  request: { params: memoryCompanyParams, body: jsonBody(runMemoryRetentionSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/operations",
  tags: ["memory"],
  summary:
    "Memory operations log, read only, for live checks (GRE-1302): rows newest first with kind, actor, outcome, numeric counts and flags (retention rows carry `forgotten`), plus a summary by kind and outcome over every matching row. `kind` (for example `retention`), `since` (ISO date-time), `limit` (default 50, max 200). No memory content. Any agent or board user of the company; 404 while memory is off",
  request: {
    params: memoryCompanyParams,
    query: z.object({
      kind: z.string().optional(),
      since: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/plan-usage",
  tags: ["memory"],
  summary: "Daily Claude plan use by memory extraction (engine deliveries and model tokens per Europe/London day); 404 while memory is off",
  request: {
    params: memoryCompanyParams,
    query: z.object({ days: z.coerce.number().int().min(1).max(90).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// Memory graph and contribution activity (GRE-864); read only, filtered on the server.

const memoryReadQuery = {
  agentId: z.string().optional(),
  userId: z.string().optional(),
  scopeId: z.string().optional(),
  projectId: z.string().optional(),
  q: z.string().optional(),
  status: z.string().optional(),
};

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/graph",
  tags: ["memory"],
  summary:
    "Records the caller may read and the edges between them: stated links, supersession, open conflicts and open link check leads, each with type, kind, author and basis",
  request: { params: memoryCompanyParams, query: z.object({ ...memoryReadQuery, limit: z.coerce.number().int().min(1).max(500).optional() }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/graph/nodes/{recordId}",
  tags: ["memory"],
  summary: "One record with its provenance, supersession chain and the edges to records the caller may read",
  request: { params: memoryRecordParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/graph/edges/{edgeId}",
  tags: ["memory"],
  summary: "One edge (`rel:`, `sup:`, `cfl:` or `lnk:`) with what it means, its basis and both ends; 404 when either end is hidden",
  request: { params: z.object({ companyId: z.string(), edgeId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/activity",
  tags: ["memory"],
  summary: "Contributions newest first with review history, from scopes the caller may read",
  request: {
    params: memoryCompanyParams,
    query: z.object({
      ...memoryReadQuery,
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
      cursor: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/activity/counts",
  tags: ["memory"],
  summary: "Activity per contributor with the feed's filters; counts are activity, not quality",
  request: {
    params: memoryCompanyParams,
    query: z.object({
      scopeId: z.string().optional(),
      projectId: z.string().optional(),
      q: z.string().optional(),
      status: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// Memory steward daily review (GRE-887)

const memoryStewardGrantBody = z
  .object({
    agentId: z.string().uuid(),
    scopeIds: z.array(z.string().uuid()).min(1).max(50),
    expiresInDays: z.number().int().min(1).max(30),
    reason: z.string().min(1).max(500),
  })
  .strict();

const stewardReviewSchema = z.object({
  sandbox: z
    .object({
      now: z.string().datetime({ offset: true }).optional().describe("Pass clock: settle window, lease expiry and run day"),
      killAfterEntries: z
        .number()
        .int()
        .min(1)
        .max(1_000_000)
        .optional()
        .describe("Stop after committing the page that holds entry N, as a crash would; outcome `killed`, run keeps its lease"),
    })
    .strict()
    .optional()
    .describe("Sandbox only (GSAM_MEMORY_STEWARD_SANDBOX_GRANTS=true); 403 otherwise"),
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/steward/review",
  tags: ["memory"],
  summary: "Run one steward review pass from the durable cursor; steward agent with a live grant only; 409 while another pass holds the lease",
  request: { params: memoryCompanyParams, body: { ...jsonBody(stewardReviewSchema), required: false } },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/steward/queue",
  tags: ["memory"],
  summary: "Open steward decision-queue items, grouped with sources, scope, approved position and proposed resolution; owner, admin or granted steward",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/steward/report",
  tags: ["memory"],
  summary: "Daily steward report: review time, plan use, missed days and queue age per Europe/London day",
  request: {
    params: memoryCompanyParams,
    query: z.object({ days: z.coerce.number().int().min(1).max(90).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/steward/grants",
  tags: ["memory"],
  summary: "Create a scoped, expiring sandbox steward grant (at most 30 days); owner or admin; 404 unless sandbox grants are enabled",
  request: { params: memoryCompanyParams, body: jsonBody(memoryStewardGrantBody) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/steward/grants/live",
  tags: ["memory"],
  summary: "Create John's live steward grant (G3): owner or admin only; organization, project and agent scopes only, never client or restricted; at most 30 days; every refusal audited",
  request: { params: memoryCompanyParams, body: jsonBody(memoryStewardGrantBody) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/steward/grants/{grantId}/revoke",
  tags: ["memory"],
  summary: "Revoke a live steward grant; owner or admin",
  request: { params: z.object({ companyId: z.string(), grantId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// Shared memory review queue and stewards per scope (GRE-1089)

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/review-queue",
  tags: ["memory"],
  summary: "List the proposals waiting for review that the caller may act on, with filters",
  request: { params: memoryCompanyParams, query: memoryReviewQueueQuerySchema },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/memory/records/{recordId}/steward-action",
  tags: ["memory"],
  summary: "Take a review action on a proposal (reviewers and the scope's stewards); 409 when the card changed since it was opened, 422 for sensitive content",
  request: { params: memoryRecordParams, body: jsonBody(memoryStewardActionSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/memory/stewards",
  tags: ["memory"],
  summary: "List the memory scopes the caller may see with their primary and backup stewards",
  request: { params: memoryCompanyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/memory/stewards/{scopeId}",
  tags: ["memory"],
  summary: "Name the primary and backup steward of an organization or project scope (owners and admins)",
  request: { params: z.object({ companyId: z.string(), scopeId: z.string() }), body: jsonBody(setMemoryScopeStewardSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// ─── Goals ───────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/goals",
  tags: ["goals"],
  summary: "List goals in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/goals",
  tags: ["goals"],
  summary: "Create a goal. A goal with a kind (the KPI cascade) answers 403 not_entitled while enableStrategy is off.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createGoalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/goals/strategic-plan",
  tags: ["goals"],
  summary:
    "Create the empty one-page strategic plan (vision, value, CSF, objective, KPI). Company owners only. " +
    "403 not_entitled while enableStrategy is off.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/goals/{id}",
  tags: ["goals"],
  summary: "Get a goal",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/goals/{id}",
  tags: ["goals"],
  summary:
    "Update a goal. Setting a kind, or editing a goal that has one, answers 403 not_entitled while enableStrategy " +
    "is off; kind: null (make it a plain goal) stays allowed.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateGoalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/goals/{id}/check-ins",
  tags: ["goals"],
  summary: "List a goal's check-ins, newest first",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/goals/{id}/check-ins",
  tags: ["goals"],
  summary: "Record a check-in on a goal (progress, status, note)",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createGoalCheckInSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/goals/{id}/board-kpi",
  tags: ["goals"],
  summary: "One KPI as the Strategy Board shows it (status, trend, owner) and what the viewer may do. 404 when the goal is not a board KPI.",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/goals/{id}/readings",
  tags: ["goals"],
  summary: "List a KPI's readings, newest first, with source and who recorded each. 403 not_entitled while enableStrategy is off.",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/goals/{id}/readings",
  tags: ["goals"],
  summary:
    "Record a KPI reading. source: owner_reported (board user, owner agent or lead agent), " +
    "agent_verified or system (an agent that is not the KPI owner). The goal must be a KPI. " +
    "403 not_entitled while enableStrategy is off.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createGoalKpiReadingSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// Board control panel (GRE-1135). Every path answers 403 not_entitled while enableStrategyBoard is off.
const companyParams = z.object({ companyId: z.string() });
const idParams = z.object({ id: z.string() });

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board",
  tags: ["strategy-board"],
  summary: "The board's view: KPI counts, slippages biggest first, areas, overdue plan actions (tasks under an objective past their due date), changes since the last board pack, and the caller's board rights",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board/alerts",
  tags: ["strategy-board"],
  summary: "KPI red spells and who the slippage alert went to, newest first",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board/members",
  tags: ["strategy-board"],
  summary: "Company members with their board member and chair rights (company owners only)",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/strategy-board/members",
  tags: ["strategy-board"],
  summary: "Set the board: viewers become board members, one member or owner is chair (company owners only)",
  request: { params: companyParams, body: jsonBody(setStrategyBoardMembersSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/strategy-board/members/{userId}/agents",
  tags: ["strategy-board"],
  summary: "Set the agents one board member may ask about performance (company owners only)",
  request: { params: z.object({ companyId: z.string(), userId: z.string() }), body: jsonBody(setStrategyBoardMemberAgentsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board/agents",
  tags: ["strategy-board"],
  summary: "The agents the signed-in board member may ask; empty for everyone else",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

for (const method of ["get", "post"] as const) {
  registry.registerPath({
    method,
    path: "/api/companies/{companyId}/strategy-board/chats/{agentId}",
    tags: ["strategy-board"],
    summary: method === "get"
      ? "The board member's questions-only chat with one of their agents, or null"
      : "Open the board member's questions-only chat with one of their agents (Ask mode)",
    request: { params: z.object({ companyId: z.string(), agentId: z.string() }) },
    responses: { 200: r.ok(), 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
  });
}

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board/settings",
  tags: ["strategy-board"],
  summary: "Board email settings: next board meeting, reminder lead days and the board secretary inbox (owners and admins)",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/strategy-board/settings",
  tags: ["strategy-board"],
  summary: "Change board email settings; the secretary inbox must be one of the company's email inboxes (company owners only)",
  request: { params: companyParams, body: jsonBody(updateStrategyBoardSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board/emails",
  tags: ["strategy-board"],
  summary: "Board emails sent: meeting reminders, slippage alerts and \"Why?\" requests, newest first (owners and admins)",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/strategy-board/packs",
  tags: ["strategy-board"],
  summary: "List board packs, newest first",
  request: { params: companyParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/strategy-board/packs",
  tags: ["strategy-board"],
  summary: "Make a board pack for a period: a frozen snapshot and a Markdown document (board members, owners, admins; the board secretary agent makes a draft)",
  request: { params: companyParams, body: jsonBody(createStrategyBoardPackSchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/strategy-board/packs/{id}",
  tags: ["strategy-board"],
  summary: "Get a board pack with its snapshot and Markdown body",
  request: { params: idParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/strategy-board/packs/{id}/accept",
  tags: ["strategy-board"],
  summary: "Accept the board secretary's draft pack as the meeting's pack (board members, owners, admins)",
  request: { params: idParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/goals/{id}/why-requests",
  tags: ["strategy-board"],
  summary: "List a KPI's \"Why?\" requests and answers, newest first",
  request: { params: idParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/goals/{id}/why-requests",
  tags: ["strategy-board"],
  summary: "Ask the KPI owner to explain a slippage; the owner gets a task (board members, owners, admins)",
  request: { params: idParams, body: jsonBody(createGoalWhyRequestSchema) },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/why-requests/{id}/answer",
  tags: ["strategy-board"],
  summary: "Answer a \"Why?\" request (the KPI owner, the lead agent, or a company owner or admin); logged on the KPI",
  request: { params: idParams, body: jsonBody(answerGoalWhyRequestSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/goals/{id}/kpi-drafts",
  tags: ["goals"],
  summary:
    "Pre-fill draft KPIs under this goal from slide-5 rows of a research pack document, in one transaction. " +
    "Each draft keeps baseline, unit, benchmark note and a link to its bullet; target stays empty and status is draft " +
    "(no RAG status) until a person sets the target and accepts it. First reading: system (agent) or owner_reported (person). " +
    "403 not_entitled while enableStrategy is off.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createKpiDraftsFromPackSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "delete",
  path: "/api/goals/{id}",
  tags: ["goals"],
  summary: "Delete a goal",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Secrets ─────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secret-providers",
  tags: ["secrets"],
  summary: "List secret providers",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secrets/catalog",
  tags: ["secrets"],
  summary:
    "List secret metadata (id, name, key, status), accessible to agents",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secrets",
  tags: ["secrets"],
  summary: "List secrets in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/secrets",
  tags: ["secrets"],
  summary: "Create a secret",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createSecretSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/secret-proposals",
  tags: ["secrets"],
  summary: "List company secret proposals for board review",
  request: {
    params: z.object({ companyId: z.string().guid() }),
    query: z.object({
      status: z
        .enum(["pending", "approved", "rejected", "withdrawn", "expired"])
        .optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/secret-proposals/{id}/approve",
  tags: ["secrets"],
  summary: "Approve and execute a secret proposal as the approving board user",
  request: {
    params: z.object({ companyId: z.string().guid(), id: z.string().guid() }),
    body: jsonBody(approveSecretProposalSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/secret-proposals/{id}/reject",
  tags: ["secrets"],
  summary: "Reject a pending secret proposal and dependent bindings",
  request: {
    params: z.object({ companyId: z.string().guid(), id: z.string().guid() }),
    body: jsonBody(rejectSecretProposalSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/secrets/{id}",
  tags: ["secrets"],
  summary: "Update a secret",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateSecretSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/secrets/{id}/rotate",
  tags: ["secrets"],
  summary: "Rotate a secret",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(rotateSecretSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/secrets/{id}",
  tags: ["secrets"],
  summary: "Delete a secret",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/user-secret-definitions",
  tags: ["secrets"],
  summary: "List user secret definitions",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/user-secret-definitions",
  tags: ["secrets"],
  summary: "Create a user secret definition",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createUserSecretDefinitionSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/user-secret-definitions/{definitionId}",
  tags: ["secrets"],
  summary: "Update a user secret definition",
  request: {
    params: z.object({ companyId: z.string(), definitionId: z.string() }),
    body: jsonBody(updateUserSecretDefinitionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/user-secret-definitions/{definitionId}",
  tags: ["secrets"],
  summary: "Delete a user secret definition",
  request: {
    params: z.object({ companyId: z.string(), definitionId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/user-secret-definitions/{definitionId}/coverage",
  tags: ["secrets"],
  summary: "Get user secret definition coverage",
  request: {
    params: z.object({ companyId: z.string(), definitionId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/me/user-secrets",
  tags: ["secrets"],
  summary: "List my user secret values",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/me/user-secrets",
  tags: ["secrets"],
  summary: "Create my user secret value",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createUserSecretValueSchema),
  },
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/me/user-secrets/{secretId}",
  tags: ["secrets"],
  summary: "Update my user secret value",
  request: {
    params: z.object({ companyId: z.string(), secretId: z.string() }),
    body: jsonBody(updateUserSecretValueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/me/user-secrets/{secretId}/rotate",
  tags: ["secrets"],
  summary: "Rotate my user secret value",
  request: {
    params: z.object({ companyId: z.string(), secretId: z.string() }),
    body: jsonBody(rotateUserSecretValueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/me/user-secrets/{secretId}",
  tags: ["secrets"],
  summary: "Delete my user secret value",
  request: {
    params: z.object({ companyId: z.string(), secretId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Approvals ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/approvals",
  tags: ["approvals"],
  summary: "List approvals in a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/approvals",
  tags: ["approvals"],
  summary: "Create an approval",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/approvals/{id}",
  tags: ["approvals"],
  summary: "Get an approval",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/approvals/{id}/issues",
  tags: ["approvals"],
  summary: "List issues linked to an approval",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/approve",
  tags: ["approvals"],
  summary: "Approve an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resolveApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/reject",
  tags: ["approvals"],
  summary: "Reject an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resolveApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/request-revision",
  tags: ["approvals"],
  summary: "Request revision on an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(requestApprovalRevisionSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/escalate",
  tags: ["approvals"],
  summary: "Escalate an approval to the owner with a short note",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(escalateToOwnerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/escalate",
  tags: ["issues"],
  summary: "Escalate a task, or a review waiting on you, to the owner with a short note",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(escalateToOwnerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/members/{userId}/activity",
  tags: ["activity"],
  summary: "One member's activity trail (owner only): actions, decisions, escalations, comments, runs, chats, sign-ins",
  request: {
    params: z.object({ companyId: z.string(), userId: z.string() }),
    query: z.object({
      from: z.string().optional(),
      to: z.string().optional(),
      types: z.string().optional(),
      limit: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/resubmit",
  tags: ["approvals"],
  summary: "Resubmit an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(resubmitApprovalSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/approvals/{id}/comments",
  tags: ["approvals"],
  summary: "List approval comments",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/approvals/{id}/comments",
  tags: ["approvals"],
  summary: "Add a comment to an approval",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(addApprovalCommentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Costs ───────────────────────────────────────────────────────────────────

const costSummaryPaths = [
  "summary",
  "by-agent",
  "by-agent-model",
  "by-provider",
  "by-biller",
  "by-project",
  "by-billing-code",
  "finance-summary",
  "finance-by-biller",
  "finance-by-kind",
  "finance-events",
  "window-spend",
  "quota-windows",
  "api-equivalent",
  "subscriptions",
] as const;

for (const segment of costSummaryPaths) {
  registry.registerPath({
    method: "get",
    path: `/api/companies/{companyId}/costs/${segment}`,
    tags: ["costs"],
    summary: `Cost report: ${segment}`,
    request: { params: z.object({ companyId: z.string() }) },
    responses: { 200: r.ok(), 401: r.unauthorized },
  });
}

const usageBreakdownRowSchema = z.object({
  key: z.string(),
  apiEquivalentCents: z.number(),
  outputTokens: z.number(),
  runCount: z.number(),
  runtimeMs: z.number(),
});

const usageTurnaroundSchema = z.object({
  count: z.number(),
  medianHours: z.number().nullable(),
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/costs/usage-breakdown",
  tags: ["costs"],
  summary: "Usage by role, kind of work and turnaround",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      from: z.string().optional(),
      to: z.string().optional(),
      projectId: z.string().optional(),
    }),
  },
  responses: {
    200: r.ok(z.object({
      from: z.string().nullable(),
      to: z.string().nullable(),
      projectId: z.string().nullable(),
      total: usageBreakdownRowSchema,
      byRole: z.array(usageBreakdownRowSchema),
      byWork: z.array(usageBreakdownRowSchema),
      daily: z.array(usageBreakdownRowSchema.extend({ day: z.string() })),
      turnaround: z.object({
        withAgentReview: usageTurnaroundSchema,
        withoutAgentReview: usageTurnaroundSchema,
      }),
    })),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

const costLedgerMonthQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/costs/ledger",
  tags: ["costs"],
  summary: "Monthly cost ledger per agent, provider and tool",
  request: { params: z.object({ companyId: z.string() }), query: costLedgerMonthQuery },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/costs/ledger/export",
  tags: ["costs"],
  summary: "Export the monthly cost ledger as CSV",
  request: { params: z.object({ companyId: z.string() }), query: costLedgerMonthQuery },
  responses: {
    200: {
      description: "Monthly cost ledger CSV",
      content: { "text/csv": { schema: z.string() } },
    },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/cost-events",
  tags: ["costs"],
  summary: "Record a cost event",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createCostEventSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/costs/subscriptions",
  tags: ["costs"],
  summary: "Add a model subscription the company pays for",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createCompanySubscriptionSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/costs/subscriptions/{subscriptionId}",
  tags: ["costs"],
  summary: "Edit a model subscription",
  request: {
    params: z.object({ companyId: z.string(), subscriptionId: z.string() }),
    body: jsonBody(updateCompanySubscriptionSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/costs/subscriptions/{subscriptionId}",
  tags: ["costs"],
  summary: "Remove a model subscription",
  request: { params: z.object({ companyId: z.string(), subscriptionId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/finance-events",
  tags: ["costs"],
  summary: "Record a finance event",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createFinanceEventSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budgets/policies",
  tags: ["costs"],
  summary: "Create or update a budget policy",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(upsertBudgetPolicySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/budgets/authority",
  tags: ["costs"],
  summary: "Read the operator budget ceiling and named override approvers",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/budgets/authority",
  tags: ["costs"],
  summary: "Set the budget ceiling and named override approvers (hosting operator only)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateBudgetAuthoritySchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/budgets/top-ups",
  tags: ["costs"],
  summary: "List one month's top-ups and pre-authorised ceilings, with the headroom left",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ windowStart: z.string().optional() }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budgets/top-ups",
  tags: ["costs"],
  summary: "Ask for a top-up of this month (applies at once when approved or pre-authorised, else 202)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(requestBudgetTopUpSchema),
  },
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budgets/pre-authorisations",
  tags: ["costs"],
  summary: "Pre-authorise top-ups for one month up to an amount (operator or named approver)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(recordBudgetPreAuthorisationSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budgets/top-ups/{topUpId}/invoice-line",
  tags: ["costs"],
  summary: "Name the invoice line that bills a top-up or ceiling (hosting operator only)",
  request: {
    params: z.object({ companyId: z.string(), topUpId: z.string() }),
    body: jsonBody(attachBudgetTopUpInvoiceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/ai-route-change-requests",
  tags: ["instance"],
  summary: "Ask the hosting operator to change the AI route (applies at once for the operator)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(requestAiRouteChangeSchema),
  },
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/budget-incidents/{incidentId}/resolve",
  tags: ["costs"],
  summary: "Resolve a budget incident",
  request: {
    params: z.object({ companyId: z.string(), incidentId: z.string() }),
    body: jsonBody(resolveBudgetIncidentSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/budgets/overview",
  tags: ["costs"],
  summary: "Get budget overview",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/budgets",
  tags: ["costs"],
  summary: "Update company budget",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateBudgetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/agents/{agentId}/budgets",
  tags: ["costs"],
  summary: "Update agent budget",
  request: {
    params: z.object({ agentId: z.string() }),
    body: jsonBody(updateBudgetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Activity ────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/activity",
  tags: ["activity"],
  summary: "List company activity",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/activity/mine",
  tags: ["activity"],
  summary: "List what others did on the signed-in person's own tasks",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      since: z.string().datetime().optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/audit/agent-actions",
  tags: ["activity"],
  summary: "List agent action audit entries",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      agentId: z.string().guid().optional(),
      responsibleUserId: z.string().min(1).optional(),
      runId: z.string().guid().optional(),
      entityType: z.string().min(1).optional(),
      entityId: z.string().min(1).optional(),
      action: z.string().min(1).optional(),
      actorType: z.enum(["agent", "user", "system", "plugin"]).optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      cursor: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/audit/agent-actions.csv",
  tags: ["activity"],
  summary: "Export agent action audit entries as CSV",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      agentId: z.string().guid().optional(),
      responsibleUserId: z.string().min(1).optional(),
      runId: z.string().guid().optional(),
      entityType: z.string().min(1).optional(),
      entityId: z.string().min(1).optional(),
      action: z.string().min(1).optional(),
      actorType: z.enum(["agent", "user", "system", "plugin"]).optional(),
      from: z.string().datetime().optional(),
      to: z.string().datetime().optional(),
      cursor: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
  },
  responses: {
    200: {
      description: "Agent action audit export",
      content: { "text/csv": { schema: z.string() } },
    },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/activity",
  tags: ["activity"],
  summary: "Create an activity entry",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        actorType: z.enum(["agent", "user", "system", "plugin"]).optional(),
        actorId: z.string().min(1),
        action: z.string().min(1),
        entityType: z.string().min(1),
        entityId: z.string().min(1),
        agentId: z.string().guid().optional().nullable(),
        details: z.record(z.string(), z.unknown()).optional().nullable(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/activity",
  tags: ["activity"],
  summary: "List activity for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/runs",
  tags: ["activity"],
  summary: "List runs for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/issues",
  tags: ["activity"],
  summary: "List issues for a heartbeat run",
  request: { params: z.object({ runId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Dashboard ───────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/dashboard",
  tags: ["dashboard"],
  summary: "Get dashboard data",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/recovery-observability",
  tags: ["dashboard"],
  summary: "Get recovery observability report",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      weeks: z.string().optional(),
      threshold: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Sidebar ─────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/sidebar-badges",
  tags: ["sidebar"],
  summary: "Get sidebar badge counts",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/attention",
  tags: ["inbox"],
  summary: "List decision-only attention feed items",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      includeDismissed: z.enum(["true", "false"]).optional(),
      archived: z.enum(["true", "false"]).optional(),
      all: z.enum(["true", "false"]).optional(),
      activitySince: z.string().datetime().optional(),
      activityUntil: z.string().datetime().optional(),
      queue: z.string().min(1).optional(),
      sort: z.enum(["activity", "decide"]).optional(),
      cursor: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/push/config",
  tags: ["inbox"],
  summary: "Web Push public key for phone decision notifications, and whether this device is registered",
  request: { params: z.object({ companyId: z.string() }), query: z.object({ endpoint: z.string().url().optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/push/subscriptions",
  tags: ["inbox"],
  summary: "Register this phone for decision notifications (existing decisions are marked as seen)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }),
        },
      },
    },
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/push/subscriptions",
  tags: ["inbox"],
  summary: "Stop decision notifications on this phone",
  request: {
    params: z.object({ companyId: z.string() }),
    body: { content: { "application/json": { schema: z.object({ endpoint: z.string().url() }) } } },
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

const apnsDeviceBody = z.object({ deviceToken: z.string(), environment: z.enum(["production", "sandbox"]).optional() });

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/push/apns",
  tags: ["inbox"],
  summary: "Register the iPhone app's Apple push token (returns whether the server delivers through APNs yet)",
  request: { params: z.object({ companyId: z.string() }), body: { content: { "application/json": { schema: apnsDeviceBody } } } },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/push/apns",
  tags: ["inbox"],
  summary: "Stop Apple push notifications to this iPhone",
  request: { params: z.object({ companyId: z.string() }), body: { content: { "application/json": { schema: apnsDeviceBody } } } },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/push/test",
  tags: ["inbox"],
  summary: "Send a test notification to the caller's registered phones",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/push/recent",
  tags: ["inbox"],
  summary: "The caller's notifications that reached a phone in the last two weeks, newest first",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/morning-summary",
  tags: ["inbox"],
  summary: "The caller's morning summary: what needs them, what finished in the last 24 hours (or since the start of their day with window=day), what is stuck",
  request: { params: z.object({ companyId: z.string() }), query: z.object({ window: z.enum(["24h", "day"]).optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/daily-brief/open",
  tags: ["inbox"],
  summary: "The caller opened the phone app: record it and return today's brief (needs you, finished since the last open, stuck); brief is null when dismissed today",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/daily-brief/dismiss",
  tags: ["inbox"],
  summary: "Hide the caller's daily brief until their next local day",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/weekly-report",
  tags: ["inbox"],
  summary: "This week at the company: finished work by agent, stuck tasks, pipeline moves, what needs the caller and spend by agent",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/year-report",
  tags: ["inbox"],
  summary: "A calendar year (UTC) in totals: finished work by month and agent, the caller's decisions, deals won and lost, and spend",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ year: z.coerce.number().int().min(2000).optional() }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-daily-digests",
  tags: ["inbox"],
  summary: "The nightly digests of what each agent did, with spend, for a range of UTC days (default: the last seven)",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/notification-preferences",
  tags: ["inbox"],
  summary: "The caller's notification choices in this company (defaults when never set)",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/notification-preferences",
  tags: ["inbox"],
  summary: "Change the caller's notification choices: topics, quiet hours and time zone",
  request: {
    params: z.object({ companyId: z.string() }),
    body: { content: { "application/json": { schema: updateNotificationPreferencesSchema } } },
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/decisions-feed",
  tags: ["inbox"],
  summary: "List the one Decisions feed: one card per task, stale cards cleared, with actions",
  description:
    "Only cards the viewer can move. Each card carries `decision` (what is asked), `why` (what it holds up, since when), `facts` (latest agent comment, blocker chain, links), `recommendation` (from the interaction's `recommendation` field, a recommended question option, or a `Recommendation:` line in the owning agent's latest comment) and `actions`, each with its consequence in `description`. Agent-side stalls go to the lead agent first (`routedToLead`). A stall a live agent owns stays with the lead and never becomes a card: a person sees it only through a card or an unblock step addressed to them. After 7 days with no status change, comment or blocker change it shows to the lead's sweep as a `quiet_lead_stall` item in `GET /api/companies/{companyId}/block-check`, still not here. A stall no live agent owns reaches a person when the owning agent's latest comment names them and an action, or 24 hours after it was handed to the lead with no change.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/agent-work-digest",
  tags: ["inbox"],
  summary: "Digest of agent work since a time (default: your last visit), grouped by agent",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ since: z.string().datetime({ offset: true }).optional() }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/blocked-work",
  tags: ["issues"],
  summary: "Blocked work overview: how long each blocked task has waited, who must act, and the root task holding each chain",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/block-check",
  tags: ["issues"],
  summary: "Block check for project leads: unexplained or stale blocks, conditions in titles, and asks to a person older than a day",
  description:
    "Grouped by project, biggest first. Item kinds: `unexplained` (blocked, no open blocker, no pending card, no recorded reason), `blockers_closed` (every blocker done or cancelled), `card_answered` (a card on it was answered after it was blocked, nothing open holds it), `condition_in_title` (the title names a condition such as \"(after John accepts the proof)\") `old_human_ask` (a card or a recorded ask to a person or the board older than a day) and `quiet_lead_stall` (a stall a live agent owns, handed to the lead, with no status change, comment or blocker change for 7 days; read only, it adds no Decisions card and no wake). Each project has a `fingerprint` that changes only when its items change. Pass `leadAgentId=me` to get only the projects the calling agent leads.",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      projectId: z.string().uuid().optional(),
      leadAgentId: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/recovery-holds",
  tags: ["issues"],
  summary: "Tasks held until someone records what their last run did",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/calendar",
  tags: ["calendar"],
  summary: "Task due dates, scheduled routine runs and goal target dates between two dates (at most 62 days)",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/team-scorecard",
  tags: ["agents"],
  summary: "Each agent's finished tasks in the last 7, 14, 30 or 60 days, and the tasks it holds now",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({ days: z.enum(["7", "14", "30", "60"]).optional() }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/agent-work-digest/visit",
  tags: ["inbox"],
  summary: "Record that you have seen the digest; the next digest starts from now",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/decisions-feed/count",
  tags: ["inbox"],
  summary: "Get the one \"needs you\" count (NeedsMe.decisionCount): decision cards outside At your desk, overdue waits and expired questions, the number every surface shows",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/needs-me",
  tags: ["inbox"],
  summary: "List what needs the board user: open decisions, tasks assigned to them that are not done, waits on them or the board older than 24h with their age, and agents' questions that expired unanswered in the last two days",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/decisions-feed/cards/{cardId}/clarity",
  tags: ["inbox"],
  summary: "Ask the owning agent of a Decisions card for clarity and wake it",
  request: {
    params: z.object({ companyId: z.string(), cardId: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({ question: z.string().min(1).max(2000), clientRequestId: z.string().uuid().optional() }),
        },
      },
    },
  },
  responses: { 200: r.ok(), 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

// ─── Decisions ──────────────────────────────────────────────────────────────

// Decision queues and triage

const decisionQueueSeedRuleSchema = z
  .object({
    key: z.string(),
    description: z.string(),
    signal: z.enum([
      "issue_has_pull_request_work_product",
      "plan_document_confirmation",
      "ask_user_questions",
    ]),
  })
  .strict();

const decisionQueueSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    key: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    createdByType: z.enum(["agent", "user", "system"]),
    createdByAgentId: z.string().nullable(),
    createdByUserId: z.string().nullable(),
    createdByRunId: z.string().nullable(),
    retentionDays: z.number().int().nullable(),
    seedRules: z.array(decisionQueueSeedRuleSchema),
    seedRulesEnabled: z.boolean(),
    itemCount: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const decisionQueueItemSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    queueId: z.string(),
    sourceKind: decisionAttentionSourceKindSchema,
    sourceId: z.string(),
    addedByType: z.enum(["agent", "user", "system"]),
    addedByAgentId: z.string().nullable(),
    addedByUserId: z.string().nullable(),
    addedByRunId: z.string().nullable(),
    responsibleUserId: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

const decisionTriageSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    sourceKind: decisionAttentionSourceKindSchema,
    sourceId: z.string(),
    decideBy: z.string().nullable(),
    snoozedUntil: z.string().datetime().nullable(),
    setByType: z.enum(["agent", "user"]),
    setByAgentId: z.string().nullable(),
    setByUserId: z.string().nullable(),
    setByRunId: z.string().nullable(),
    responsibleUserId: z.string().nullable(),
    version: z.number().int().positive(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const decisionRetentionSchema = z
  .object({
    id: z.string(),
    companyId: z.string(),
    sourceKind: decisionAttentionSourceKindSchema,
    sourceId: z.string(),
    sourceActivityAt: z.string().datetime(),
    keep: z.boolean(),
    archivedAt: z.string().datetime().nullable(),
    archivedReason: z.string().nullable(),
    archivedByType: z.enum(["agent", "user", "system"]).nullable(),
    archivedByAgentId: z.string().nullable(),
    archivedByUserId: z.string().nullable(),
    archivedByRunId: z.string().nullable(),
    version: z.number().int().positive(),
    archiveVersion: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-queue-seed-rules",
  tags: ["decision-queues"],
  summary: "List built-in decision queue seed rules",
  responses: {
    200: r.ok(z.array(decisionQueueSeedRuleSchema)),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-queues",
  tags: ["decision-queues"],
  summary: "List decision queues",
  responses: {
    200: r.ok(z.array(decisionQueueSchema)),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-queues",
  tags: ["decision-queues"],
  summary: "Create a decision queue",
  body: createDecisionQueueSchema,
  responses: {
    200: r.ok(decisionQueueSchema),
    201: r.ok(decisionQueueSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/decision-queues/{key}",
  tags: ["decision-queues"],
  summary: "Update a decision queue",
  body: updateDecisionQueueSchema,
  responses: {
    200: r.ok(decisionQueueSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-queues/{key}/items",
  tags: ["decision-queues"],
  summary: "List visible items in a decision queue",
  responses: {
    200: r.ok(z.array(decisionQueueItemSchema)),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-queues/{key}/items",
  tags: ["decision-queues"],
  summary: "Add an item to a decision queue",
  body: addDecisionQueueItemSchema,
  responses: {
    200: r.ok(decisionQueueItemSchema),
    201: r.ok(decisionQueueItemSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/decision-queues/{key}/items/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Remove an item from a decision queue",
  body: removeDecisionQueueItemSchema,
  responses: {
    200: r.ok(decisionQueueItemSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-triage/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Get decision triage for an attention source",
  responses: {
    200: r.ok(decisionTriageSchema.nullable()),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/decision-triage/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Set decision triage for an attention source",
  body: updateDecisionTriageSchema,
  responses: {
    200: r.ok(decisionTriageSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/decision-retention/{sourceKind}/{sourceId}",
  tags: ["decision-queues"],
  summary: "Set Keep for an attention source",
  body: updateDecisionRetentionSchema,
  responses: {
    200: r.ok(decisionRetentionSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

for (const action of ["archive", "revive"] as const) {
  registerCurrentRoute({
    method: "post",
    path: `/api/companies/{companyId}/decision-retention/{sourceKind}/{sourceId}/${action}`,
    tags: ["decision-queues"],
    summary:
      action === "archive"
        ? "Archive an attention source"
        : "Revive an archived attention source",
    responses: {
      200: r.ok(decisionRetentionSchema),
      400: r.badRequest,
      401: r.unauthorized,
      403: r.forbidden,
      404: r.notFound,
    },
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-archive-proposals",
  tags: ["decisions"],
  summary: "Propose one signed bulk archive decision",
  body: createDecisionArchiveProposalSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

// Decisions

const createDecisionBodySchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    body: z.string().max(100_000),
    ruleKey: z.string().trim().max(240).nullable().optional(),
    options: decisionOptionsSchema,
    inputs: decisionInputsSchema.nullable().optional(),
    expiresAt: z.string().datetime().optional(),
    idempotencyKey: z.string().trim().min(1).max(500).nullable().optional(),
    continuationPolicy: z.enum(["none", "wake_origin_agent"]).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decisions",
  tags: ["decisions"],
  summary: "Propose a decision",
  body: createDecisionBodySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-bundles",
  tags: ["decisions"],
  summary: "Propose a decision bundle",
  body: z
    .object({
      title: z.string().trim().min(1).max(500),
      summary: z.string().max(100_000),
      decisions: z.array(createDecisionBodySchema).min(1).max(50),
    })
    .strict(),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decisions",
  tags: ["decisions"],
  summary: "List decisions",
  query: z.object({
    status: z.enum(["open", "decided", "expired", "cancelled"]).optional(),
    bundleId: z.string().guid().optional(),
    targetIssueId: z.string().guid().optional(),
    originAgentId: z.string().guid().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
  }),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decisions/stats",
  tags: ["decisions"],
  summary: "Get decision telemetry grouped by rule key",
  query: z.object({
    groupBy: z.literal("ruleKey"),
    originAgentId: z.string().guid().optional(),
    since: z.string().datetime().optional(),
  }),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/decisions/{id}",
  tags: ["decisions"],
  summary: "Get a decision outcome",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/decisions/{id}/decide",
  tags: ["decisions"],
  summary: "Resolve a decision",
  body: z
    .object({
      optionId: z.string().trim().min(1).max(120),
      inputValues: z.record(z.string(), z.string().max(20_000)).optional(),
      idempotencyKey: z.string().trim().min(1).max(500).nullable().optional(),
    })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/decisions/{id}/dismiss",
  tags: ["decisions"],
  summary: "Dismiss a decision",
  body: z
    .object({ reason: z.string().max(20_000).nullable().optional() })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/decisions/{id}/cancel",
  tags: ["decisions"],
  summary: "Cancel a decision",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

// ─── Decision training ──────────────────────────────────────────────────────

const decisionTrainingSourceKindSchema = z.enum([
  "interaction",
  "approval",
  "execution_decision",
]);

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-training",
  tags: ["decision-training"],
  summary: "Capture a decision training example",
  body: z
    .object({
      sourceKind: decisionTrainingSourceKindSchema,
      sourceId: z.string().guid(),
      issueId: z.string().guid(),
      notes: z.string().max(100_000).default(""),
    })
    .strict(),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/decision-training/preview",
  tags: ["decision-training"],
  summary: "Preview a decision training snapshot",
  body: z
    .object({
      sourceKind: decisionTrainingSourceKindSchema,
      sourceId: z.string().guid(),
      issueId: z.string().guid(),
    })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-training",
  tags: ["decision-training"],
  summary: "List decision training examples",
  query: z.object({
    project: z.string().guid().optional(),
    kind: decisionTrainingSourceKindSchema.optional(),
    author: z.string().optional(),
    q: z.string().max(500).optional(),
  }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/decision-training/export.jsonl",
  tags: ["decision-training"],
  summary: "Export decision training examples as JSONL",
});

registerCurrentRoute({
  method: "get",
  path: "/api/decision-training/{id}",
  tags: ["decision-training"],
  summary: "Get a decision training example",
});

registerCurrentRoute({
  method: "patch",
  path: "/api/decision-training/{id}",
  tags: ["decision-training"],
  summary: "Update decision training notes",
  body: z.object({ notes: z.string().max(100_000) }).strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/decision-training/{id}",
  tags: ["decision-training"],
  summary: "Delete a decision training example",
  responses: {
    204: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Get current user sidebar preferences",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "put",
  path: "/api/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Update current user sidebar preferences",
  request: { body: jsonBody(upsertSidebarOrderPreferenceSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

const privateNoStoreHeaders = {
  "Cache-Control": { schema: { type: "string", enum: ["private, no-store"] } },
};

registry.registerPath({
  method: "get",
  path: "/api/tour-dismissals/me",
  tags: ["sidebar"],
  summary: "List the guided tours the current user has finished or skipped",
  description: "Personal preference that follows the board user across devices. Agents cannot call it.",
  responses: {
    200: { ...r.ok(z.array(z.object({ tourKey: z.string(), tourVersion: z.number().int(), seenAt: z.string() }))), headers: privateNoStoreHeaders },
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/tour-dismissals/me",
  tags: ["sidebar"],
  summary: "Mark a guided tour as seen for the current user",
  description: "Idempotent: repeating it keeps the first seenAt. Replaying a tour does not reset it.",
  request: { body: jsonBody(markTourSeenSchema) },
  responses: {
    204: { ...r.noContent, headers: privateNoStoreHeaders },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/tour-dismissals/me",
  tags: ["sidebar"],
  summary: "Show every guided tour again for the current user",
  description: "Clears only the caller's own seen records, on every device.",
  responses: {
    204: { ...r.noContent, headers: privateNoStoreHeaders },
    401: r.unauthorized,
    403: r.forbidden,
  },
});

const questState = z.object({
  role: z.string(),
  roleLabel: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  done: z.number().int(),
  total: z.number().int(),
  autoOpen: z.boolean(),
  practiceIssueId: z.string().nullable(),
  practiceArchived: z.boolean(),
  features: z.record(z.string(), z.boolean()),
  chapters: z.array(z.record(z.string(), z.unknown())),
  control: z.record(z.string(), z.unknown()),
});
for (const [method, path, summary, body] of [
  ["get", "/api/companies/{companyId}/onboarding/me", "The current user's Getting started quest, progress and what they control", null],
  ["post", "/api/companies/{companyId}/onboarding/me/start", "Start Getting started: the start mark and one practice task, idempotent", null],
  ["post", "/api/companies/{companyId}/onboarding/me/visits", "Record a page visit that completes a visit step", z.object({ step: z.string() })],
  ["post", "/api/companies/{companyId}/onboarding/me/chapters", "Skip a chapter, or bring it back", z.object({ chapter: z.string(), skipped: z.boolean() })],
  ["post", "/api/companies/{companyId}/onboarding/me/practice/clear", "Archive the current user's practice items", null],
  ["post", "/api/companies/{companyId}/onboarding/me/replay", "Clear Getting started and start again with fresh practice items", null],
  ["get", "/api/companies/{companyId}/members/{memberId}/onboarding", "A member's Getting started progress, for people who manage access", null],
] as const) {
  registry.registerPath({
    method,
    path,
    tags: ["access"],
    summary,
    description: "People only; agents cannot call it.",
    request: {
      params: path.includes("{memberId}") ? z.object({ companyId: z.string(), memberId: z.string() }) : z.object({ companyId: z.string() }),
      ...(body ? { body: jsonBody(body) } : {}),
    },
    responses: {
      200: { ...r.ok(questState), headers: privateNoStoreHeaders },
      400: r.badRequest,
      401: r.unauthorized,
      403: r.forbidden,
      404: r.notFound,
    },
  });
}

registry.registerPath({
  method: "get",
  path: "/api/sidebar-preferences/me/sections",
  tags: ["sidebar"],
  summary: "Get the current user's sidebar section order",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "put",
  path: "/api/sidebar-preferences/me/sections",
  tags: ["sidebar"],
  summary: "Update the current user's sidebar section order",
  request: { body: jsonBody(upsertSidebarSectionOrderSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/sidebar-preferences/me/layout",
  tags: ["sidebar"],
  summary: "Get the current user's sidebar layout (item order, sections, hidden, pinned, folded)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "put",
  path: "/api/sidebar-preferences/me/layout",
  tags: ["sidebar"],
  summary: "Save the current user's sidebar layout",
  request: { body: jsonBody(upsertSidebarLayoutSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Get sidebar preferences for company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/sidebar-preferences/me",
  tags: ["sidebar"],
  summary: "Update sidebar preferences for company",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(upsertSidebarOrderPreferenceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/chat-pins/me",
  tags: ["sidebar"],
  summary: "List the current user's pinned chats in Messages (the default chat agent is pinned until unpinned)",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/chat-pins/me",
  tags: ["sidebar"],
  summary: "Pin or unpin one of the current user's chats",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(setChatPinSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

// ─── Announcements ───────────────────────────────────────────────────────────

const announcementResponseHeaders = {
  "Cache-Control": { schema: { type: "string", enum: ["private, no-store"] } },
};

registry.registerPath({
  method: "get",
  path: "/api/announcements/current",
  tags: ["announcements"],
  summary: "Get the current user's eligible announcement",
  description: "Returns null for dismissed, disabled, unavailable, expired or incompatible content. Dismissals follow the board user across companies within this instance; no-login installations use local-board.",
  responses: {
    200: { ...r.ok(announcementSchema.nullable()), headers: announcementResponseHeaders },
    401: r.unauthorized,
    403: r.forbidden,
    500: r.serverError,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/announcements/{id}/image",
  tags: ["announcements"],
  summary: "Get the current announcement's validated image",
  description: "Proxies only the content-addressed raster asset in the eligible manifest. Arbitrary URLs and asset paths are not accepted.",
  request: { params: z.object({ id: announcementIdSchema }) },
  responses: {
    200: {
      description: "Validated announcement image",
      headers: announcementResponseHeaders,
      content: {
        "image/png": { schema: { type: "string", format: "binary" } },
        "image/jpeg": { schema: { type: "string", format: "binary" } },
        "image/webp": { schema: { type: "string", format: "binary" } },
      },
    },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/announcements/{id}/animation",
  tags: ["announcements"],
  summary: "Get the current announcement's isolated HTML/CSS animation",
  description: "Board-only, validated content-addressed HTML. Scripts, links, forms and embedded resources are rejected; CSP sandbox and resource restrictions also apply to direct visits. Missing or invalid assets return 404 and the card uses its static image.",
  request: { params: z.object({ id: announcementIdSchema }) },
  responses: {
    200: {
      description: "Validated visual HTML/CSS document",
      headers: { ...announcementResponseHeaders, "Content-Security-Policy": { schema: { type: "string" } } },
      content: { "text/html": { schema: { type: "string" } } },
    },
    400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/announcements/{id}/dismiss",
  tags: ["announcements"],
  summary: "Dismiss an announcement for the current user",
  description: "Idempotently saves a personal preference. The supplied company is validated audit context; viewers may dismiss their own announcement. The first dismissal and its audit entry commit together. IDs from a previously validated feed remain valid for offline retries; unknown IDs return 404 without creating records.",
  request: {
    params: z.object({ id: announcementIdSchema }),
    body: jsonBody(dismissAnnouncementSchema),
  },
  responses: {
    204: { ...r.noContent, headers: announcementResponseHeaders },
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    500: r.serverError,
  },
});

// ─── Inbox dismissals ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/inbox-dismissals",
  tags: ["inbox"],
  summary: "List inbox dismissals",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/inbox-dismissals",
  tags: ["inbox"],
  summary: "Create an inbox dismissal or snooze",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        itemKey: z
          .string()
          .trim()
          .min(1)
          .regex(
            /^(approval|join|run|attention|issue):.+$/,
            "Unsupported inbox item key",
          ),
        kind: z.enum(["dismiss", "snooze"]).optional(),
        snoozedUntil: z.string().datetime().optional(),
      }),
    ),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/inbox-dismissals/{itemKey}",
  tags: ["inbox"],
  summary: "Restore an inbox dismissal or snooze",
  request: { params: z.object({ companyId: z.string(), itemKey: z.string() }) },
  responses: { 204: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Following and recently opened tasks (Desk) ─────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/issue-follows",
  tags: ["issues"],
  summary: "List the tasks the current user follows, each with a rollup of its subtree",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/follow",
  tags: ["issues"],
  summary: "Whether the current user follows a task",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/follow",
  tags: ["issues"],
  summary: "Follow a task and everything under it",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/follow",
  tags: ["issues"],
  summary: "Stop following a task",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree",
  tags: ["issues"],
  summary: "A task and everything under it, with what blocks what",
  description:
    "Accepts a task id or key. Returns the root first, then its sub-tasks breadth first: status, priority, owner, parent, blocking task ids, direct sub-task counts and last update. Branches the actor cannot read are left out. Capped at 300 tasks and 12 levels; truncated is true when the tree was cut.",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/tree",
  tags: ["projects"],
  summary: "A project as a tree: its key tasks and their open work, and the unsorted work",
  description:
    "keyTaskIds are the project's key tasks (each a branch); unsortedIds are open tasks at the top of the project under no key task. nodes holds open work, the tasks above it up to its branch, and every key task; finished work is counted in hiddenDoneByParent, keyTaskProgress and counts instead of sent, unless finished=1. project.lead is the project's lead agent, or the company lead covering (covering true) when it has none. openTidyTaskId is the open tidy task, if any. Capped at 300 tasks and 12 levels; truncated is true when cut.",
  request: {
    params: z.object({ id: z.string() }),
    query: z.object({ finished: z.enum(["0", "1", "true", "false"]).optional() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/tidy",
  tags: ["projects"],
  summary: "Ask the project lead to place the project's unsorted tasks",
  description:
    "Creates one task for the project lead (or the company lead when the project has none) listing the open tasks with no parent that are not key tasks, and wakes it. 409 while a tidy task for the project is open (taskId says which), when nothing is unsorted, or when there is no lead to ask.",
  request: { params: z.object({ id: z.string() }) },
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/recent-issues",
  tags: ["issues"],
  summary: "List the tasks the current user opened most recently",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/projects/{projectId}/focus",
  tags: ["projects"],
  summary: "The current user's Focus view of a project: recent chats, pinned tasks and work waiting on them",
  request: { params: z.object({ companyId: z.string(), projectId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/recent-view",
  tags: ["issues"],
  summary: "Record that the current user opened a task",
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// ─── Instance settings ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/instance/settings",
  tags: ["instance"],
  summary: "Get instance settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/instance/settings",
  tags: ["instance"],
  summary: "Update instance settings",
  request: { body: jsonBody(patchInstanceSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/settings/general",
  tags: ["instance"],
  summary: "Get general instance settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/instance/settings/general",
  tags: ["instance"],
  summary: "Update general instance settings",
  request: { body: jsonBody(patchInstanceGeneralSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// GRE-1369: the billing account of this instance. Every board user reads it; only the
// hosting operator writes it (403 settings_operator_managed otherwise). Cancel is the
// one client write, by a company owner or admin.
registry.registerPath({
  method: "get",
  path: "/api/instance/billing-account",
  tags: ["instance"],
  summary: "Get the billing account, its renewal and cancel status, this month's AI usage (GRE-1389), and invoices (newest first). A client gets usage as a percent of the allowance, and money only for extra usage in the account currency; the operator also gets the US amounts, allowance and exchange rate (GRE-1395)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/instance/billing-account",
  tags: ["instance"],
  summary: "Set the billing account (hosting operator only)",
  request: { body: jsonBody(upsertBillingAccountSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/billing-account/invoices",
  tags: ["instance"],
  summary: "Add or correct one invoice line by its reference (hosting operator only)",
  request: { body: jsonBody(recordBillingInvoiceSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/billing-account/cancel",
  tags: ["instance"],
  summary: "Cancel: stop the next renewal and keep access to the end of the paid period",
  request: { body: jsonBody(cancelBillingAccountSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/billing-account/resume-renewal",
  tags: ["instance"],
  summary: "Lift a cancel or stopped renewal (hosting operator only)",
  request: { body: jsonBody(resumeBillingRenewalSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/sign-in-activity",
  tags: ["instance"],
  summary: "Wrong passwords and passwords held at the two-step code across the instance, with counts for the last day (instance admins)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/system-memory",
  tags: ["instance"],
  summary: "Get read-only host memory for the run-cap suggestion",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/run-admission/recommendation",
  tags: ["instance"],
  summary: "Get a read-only suggestion for the instance run-admission settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/run-admission/status",
  tags: ["instance"],
  summary: "Get the instance run cap in force and how many runs are running and queued",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/settings/experimental",
  tags: ["instance"],
  summary: "Get experimental instance settings",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/instance/settings/experimental",
  tags: ["instance"],
  summary: "Update experimental instance settings",
  request: { body: jsonBody(patchInstanceExperimentalSettingsSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/task-drain",
  tags: ["instance"],
  summary:
    "Get the task-drain status for this process only; quiescent counts in-process work, and a process restart clears it even when the database still holds running rows",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/task-drain",
  tags: ["instance"],
  summary:
    "Start a task drain, so new run admission holds until active runs finish",
  request: { body: jsonBody(startTaskDrainRequestSchema) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/instance/task-drain",
  tags: ["instance"],
  summary: "End a task drain and restore run admission",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/lifecycle",
  tags: ["instance"],
  summary:
    "Read the Cloud-pinned primary company's lifecycle status and how many other companies are not archived; 404 when the instance is not Cloud-managed",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/lifecycle/unarchive-primary",
  tags: ["instance"],
  summary:
    "Unarchive the Cloud-pinned primary company (idempotent); used by the Cloud control plane while restoring an archived stack",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/instance/entitlements",
  tags: ["instance"],
  summary: "Get the instance's effective feature entitlements (board users)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/instance/entitlements/sync",
  tags: ["instance"],
  summary: "Re-read the entitlement file now instead of waiting for the timer (instance admins); 409 when entitlements are not configured",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

// ─── Board chat (Conference Room Chat, experimental) ──────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/board/chat/stream",
  tags: ["instance"],
  summary:
    "Stream a board-level chat response",
  request: {
    body: jsonBody(
      z.object({
        companyId: z.string(),
        message: z.string(),
        taskId: z.string().optional(),
        attachmentIds: z.array(z.string()).max(5).optional(),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/board/chat/issue",
  tags: ["instance"],
  summary:
    "Find or create the board conversation's issue, so files can be attached before the first message",
  request: { body: jsonBody(z.object({ companyId: z.string() })) },
  responses: {
    200: r.ok(z.object({ issueId: z.string() })),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

// ─── Access / invites / members ───────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/invites",
  tags: ["access"],
  summary: "List company invites",
  description: "Board members or agents holding users:invite in this company. Lists invite records; it never returns invite tokens.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/invites",
  tags: ["access"],
  summary: "Create a company invite",
  description: "Board members or agents holding users:invite in this company. Creates a shareable join link (inviteUrl) that the person who should join opens; it does not send email and has no email field. Write the returned inviteUrl as a Markdown link in your reply. Membership starts only after the person accepts the link (and a join request is approved when required). humanRole defaults to operator.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createCompanyInviteSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/join-requests",
  tags: ["access"],
  summary: "List company join requests",
  description: "Board members or agents holding joins:approve in this company.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/join-requests/{requestId}/approve",
  tags: ["access"],
  summary: "Approve a company join request",
  description: "Board members or agents holding joins:approve in this company.",
  request: {
    params: z.object({ companyId: z.string(), requestId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/join-requests/{requestId}/reject",
  tags: ["access"],
  summary: "Reject a company join request",
  description: "Board members or agents holding joins:approve in this company.",
  request: {
    params: z.object({ companyId: z.string(), requestId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/invites/{inviteId}/revoke",
  tags: ["access"],
  summary: "Revoke an invite",
  request: { params: z.object({ inviteId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}",
  tags: ["access"],
  summary: "Get an invite by token",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/invites/{token}/accept",
  tags: ["access"],
  summary: "Accept an invite and create or replay a join request",
  request: {
    params: z.object({ token: z.string() }),
    body: jsonBody(acceptInviteSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/members",
  tags: ["access"],
  summary: "List company members",
  description: "Board members or agents holding users:manage_permissions in this company. Returns each member's role, status and explicit grants. Changing a member's role, grants or status is done by a person on the Members page at /<prefix>/company/settings/members (prefix = the company's issue prefix); link that page as a Markdown link.",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/members/{memberId}",
  tags: ["access"],
  summary: "Update a company member status or role",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(updateCompanyMemberSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/members/{memberId}/role-and-grants",
  tags: ["access"],
  summary: "Update a company member role and explicit grants",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(updateCompanyMemberWithPermissionsSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/members/{memberId}/archive",
  tags: ["access"],
  summary: "Archive a company member",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(archiveCompanyMemberSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/members/{memberId}/two-step/reset",
  tags: ["access"],
  summary: "Reset a member's two-step sign-in after a lost phone",
  description:
    "Removes the person's authenticator key and backup codes and signs them out everywhere. An instance admin may reset anyone but themselves; a company owner or admin may reset someone below their role who belongs to no other organisation.",
  request: { params: z.object({ companyId: z.string(), memberId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/legacy-board/retire",
  tags: ["access"],
  summary: "Retire the legacy local-board account",
  description:
    "Authenticated mode only, active company owner only (never local-board itself). With `dryRun: true` it lists the open work that would move to the caller and what would be switched off, and writes nothing. Otherwise, in one transaction, it moves that work to the caller, suspends local-board's membership, revokes its board API keys, ends its sessions and logs the change. History it authored is untouched. Refused when it would leave no active owner.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(z.object({ dryRun: z.boolean() }).strict()),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/legacy-board/restore",
  tags: ["access"],
  summary: "Restore the retired legacy local-board account",
  description:
    "Authenticated mode only, active company owner only. Makes local-board's membership active again (and gives back the instance admin role if retire removed it). Moved work, revoked keys and ended sessions stay as they are.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(z.object({}).strict()),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/members/{memberId}/handover",
  tags: ["access"],
  summary: "Hand over and remove a person",
  description:
    "Owners and admins; only owners for an owner or admin; never yourself or the last active owner. Lists everything in the company that depends on the person (open work, pending asks, routines, the company default responsible person, queued runs, agents that would run on their AI account, their connections, memory and other grants, membership, instance admin role, board API keys and sessions) with a recommended action and the planned target after `overrides`. With `dryRun: true` it writes nothing. Otherwise, when there are no blockers, it applies every move in one transaction, archives the membership (suspends an owner or admin), revokes personal connections, keys and sessions, creates a handover task for the successor and logs the counts. Blocked plans answer 422 with `details.blockers`. In local_trusted mode the legacy local-board account is refused.",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(z.object({
      successorUserId: z.string(),
      overrides: z.array(z.object({
        itemRef: z.string(),
        toUserId: z.string().optional(),
        toAgentId: z.string().optional(),
        action: z.enum(["leave", "unassign", "close", "clear", "use_personal_default", "use_shared_connection"]).optional(),
        sharedGrantId: z.string().optional(),
      }).strict()).optional(),
      dryRun: z.boolean(),
      removeInstanceAdmin: z.boolean().optional(),
    }).strict()),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/members/{memberId}/restore",
  tags: ["access"],
  summary: "Restore a handed-over person",
  description:
    "Owners and admins; only owners for an owner or admin. Makes an archived or suspended membership active again, gives back the permissions the handover removed (not memory rights) and an instance admin role it removed. Moved work, revoked connections, keys and sessions stay as they are.",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(z.object({}).strict()),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/members/{memberId}/permissions",
  tags: ["access"],
  summary: "Update explicit company member permissions",
  request: {
    params: z.object({ companyId: z.string(), memberId: z.string() }),
    body: jsonBody(updateMemberPermissionsSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/user-directory",
  tags: ["access"],
  summary: "Get company user directory",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/cli-auth/me",
  tags: ["access"],
  summary: "Get current CLI auth session",
  description: "Board-credential read used by `npx gsam auth whoami` in the person's own terminal. Agent API keys receive 401: an agent cannot sign a terminal in as a person. To connect someone's terminal, see POST /api/cli-auth/challenges.",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/openclaw/invite-prompt",
  tags: ["access"],
  summary: "Create an OpenClaw invite prompt bundle",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createOpenClawInvitePromptSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/challenges",
  tags: ["access"],
  summary: "Connect a person's terminal to GS Agentic Manager: create a CLI auth challenge for terminal login",
  description: "Called by the GS Agentic Manager CLI in a person's own terminal, never by an agent on their behalf. To connect someone's terminal to GS Agentic Manager as themselves, tell them to run `npx gsam auth login --api-base <this GS Agentic Manager URL>` in that terminal (add `--company-id <companyId>` to name the company). The URL is the address the person already opens GS Agentic Manager at in their browser; leave it as that placeholder instead of looking it up, because addresses an agent can see (such as a runner-local API URL) may not be reachable from the person's machine. The CLI prints an approval link; they open it in a browser where they are signed in, review the requesting command, company and Board access, and approve. Only that CLI receives the resulting Board credential. `npx gsam auth whoami` confirms who it is signed in as and `npx gsam auth logout` revokes it. Agent API keys are a separate identity: never hand out an agent key, create or approve a challenge yourself, or ask for the person's password in chat.",
  request: { body: jsonBody(createCliAuthChallengeSchema) },
  responses: { 200: r.ok(), 400: r.badRequest },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/challenges/{id}/approve",
  tags: ["access"],
  summary: "Approve a CLI auth challenge",
  description: "Only the signed-in person approves, from the approval page their own CLI printed; agent API keys receive 401. To connect someone's terminal, give them the `npx gsam auth login` command (see POST /api/cli-auth/challenges).",
  request: {
    params: z.object({ id: cliAuthChallengeIdParamSchema }),
    body: jsonBody(resolveCliAuthChallengeSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/challenges/{id}/cancel",
  tags: ["access"],
  summary: "Cancel a CLI auth challenge",
  request: {
    params: z.object({ id: cliAuthChallengeIdParamSchema }),
    body: jsonBody(resolveCliAuthChallengeSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/cli-auth/revoke-current",
  tags: ["access"],
  summary: "Revoke current CLI auth session",
  description: "Used by `npx gsam auth logout` with the CLI's own Board credential; it revokes only that credential and leaves agent API keys untouched.",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/skills/available",
  tags: ["access"],
  summary: "List available skills",
  responses: { 200: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/skills/index",
  tags: ["access"],
  summary: "Get skills index",
  responses: { 200: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/skills/{skillName}",
  tags: ["access"],
  summary: "Get a skill by name",
  request: { params: z.object({ skillName: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/join-requests/{requestId}/claim-api-key",
  tags: ["access"],
  summary: "Claim the initial API key for an approved agent join request",
  request: {
    params: z.object({ requestId: z.string() }),
    body: jsonBody(claimJoinRequestApiKeySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/admin/users",
  tags: ["admin"],
  summary: "List all users (admin)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/preferences",
  tags: ["auth"],
  summary: "Get the signed-in user's personal preferences",
  request: { query: z.object({ expectedUserId: z.string().min(1) }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});
registry.registerPath({
  method: "patch",
  path: "/api/auth/preferences",
  tags: ["auth"],
  summary: "Update personal preferences with a company audit context",
  request: { body: jsonBody(updateCurrentUserPreferencesSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

// ─── Auth / profile ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/auth/get-session",
  tags: ["auth"],
  summary: "Get current session",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/profile",
  tags: ["auth"],
  summary: "Get current user profile",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/sessions",
  tags: ["auth"],
  summary: "Where the current user is signed in (live sessions, no tokens)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/sign-in-history",
  tags: ["auth"],
  summary: "The current user's recent sign-in attempts (signed in, wrong password, waiting for a two-step code)",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/auth/sessions/revoke-others",
  tags: ["auth"],
  summary: "Sign the current user out everywhere except this device",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/auth/sessions/{sessionId}/revoke",
  tags: ["auth"],
  summary: "Sign the current user out on one other device",
  request: { params: z.object({ sessionId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/auth/two-step-status",
  tags: ["auth"],
  summary: "Whether two-step sign-in is on for the current user",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/auth/profile",
  tags: ["auth"],
  summary: "Update current user profile",
  request: { body: jsonBody(updateCurrentUserProfileSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/users/{userSlug}/profile",
  tags: ["auth"],
  summary: "Get a user profile within a company",
  request: {
    params: z.object({ companyId: z.string(), userSlug: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/managed-agent-profiles",
  tags: ["agents"],
  summary: "List Claude Managed Agent profiles for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/managed-agent-profiles",
  tags: ["agents"],
  summary: "Create or operator-attest a Claude Managed Agent profile",
  description: "Board only: agent credentials get 403. A Claude Managed Agent runs on Anthropic's managed-agents beta. A board operator creates the company profile with an Anthropic API-key secret and a limited environment (no hosts, no packages), attests its qualification and explicitly acknowledges stateful retention before it can be enabled.",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        profileKey: z.string(),
        displayName: z.string(),
        anthropicAgentId: z.string(),
        agentVersion: z.string(),
        environmentId: z.string(),
        defaultModel: z.literal("claude-sonnet-5").optional(),
        defaultMaxListCostUsd: z.number().positive().optional(),
        apiKeySecretId: z.string(),
        enabled: z.boolean().optional(),
        retentionAcknowledged: z.boolean().optional(),
        qualification: z
          .object({
            probedAt: z.string().datetime(),
            betaVersion: z.literal("managed-agents-2026-04-01"),
            environmentPolicy: z.literal("limited_no_hosts_no_packages"),
            agentCapabilities: z.literal(
              "no_tools_no_mcp_no_skills_no_multiagent",
            ),
          })
          .strict()
          .optional(),
      }),
    ),
  },
  responses: {
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/remote-agent-profiles",
  tags: ["agents"],
  summary: "List remote AgentCore profiles for a company",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      service: z.literal("aws_bedrock_agentcore_harness").optional(),
    }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/remote-agent-profiles",
  tags: ["agents"],
  summary: "Create or operator-attest a remote AgentCore profile",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(
      z.object({
        profileKey: z.string(),
        displayName: z.string(),
        service: z.literal("aws_bedrock_agentcore_harness"),
        configuration: z.record(z.string(), z.unknown()),
        enabled: z.boolean().optional(),
        retentionAcknowledged: z.boolean().optional(),
        qualification: z
          .object({ suite: z.literal("aws-agentcore-harness-context-v2") })
          .strict()
          .optional(),
      }),
    ),
  },
  responses: {
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

// ─── Heartbeat runs ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/heartbeat-runs",
  tags: ["runs"],
  summary: "List heartbeat runs for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/heartbeat-runs/failure-rate",
  tags: ["runs"],
  summary: "Failed runs per 100 finished runs in a window (default: last 7 days)",
  description:
    "Counts runs by `finishedAt` in [since, before). Failed is failed + timed_out + interrupted; the base is those plus succeeded. Cancelled runs are counted in byStatus but not in the base (same rule as tracked number R2).",
  request: {
    params: z.object({ companyId: z.string() }),
    query: z.object({
      since: z.string().optional().describe("Inclusive ISO 8601 time. Default: 7 days before `before`."),
      before: z.string().optional().describe("Exclusive ISO 8601 time. Default: now."),
      agentId: z.string().optional(),
    }),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/provider-traces",
  tags: ["runs"],
  summary: "List provider trace metadata for selected runs",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/live-runs",
  tags: ["runs"],
  summary: "List live runs for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/run-transcript-digests",
  tags: ["runs"],
  summary: "Structure-only transcripts of finished runs, for folded run rows",
  request: {
    params: z.object({ issueId: z.string() }),
    query: z.object({ runIds: z.string().optional() }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/live-runs",
  tags: ["runs"],
  summary: "List live runs for an issue",
  request: { params: z.object({ issueId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/execution",
  tags: ["runs"],
  summary: "Get the current issue execution and permitted recovery actions",
  request: { params: z.object({ issueId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{issueId}/active-run",
  tags: ["runs"],
  summary: "Get active run for an issue",
  request: { params: z.object({ issueId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}",
  tags: ["runs"],
  summary: "Get a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/cancel",
  tags: ["runs"],
  summary: "Cancel a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/provider-trace",
  tags: ["runs"],
  summary: "Inspect a redacted provider trace",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/provider-trace/reproject-workspace-diffs",
  tags: ["runs"],
  summary: "Reproject retained Codex workspace diffs into run events",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/provider-trace/frames/{frameId}/reveal",
  tags: ["runs"],
  summary: "Reveal one exact provider trace frame",
  request: {
    params: z.object({
      runId: heartbeatRunIdParamSchema,
      frameId: z.coerce.number().int().positive(),
    }),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/provider-trace/download",
  tags: ["runs"],
  summary: "Download an exact provider trace as NDJSON",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/heartbeat-runs/{runId}/provider-trace",
  tags: ["runs"],
  summary: "Permanently delete a provider trace",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/queued-comments",
  tags: ["issues"],
  summary: "List queued comments for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/issues/{id}/queued-comments/{commentId}",
  tags: ["issues"],
  summary: "Edit a queued issue comment",
  request: {
    params: z.object({ id: z.string(), commentId: z.string().uuid() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        body: z.string().min(1).max(200_000),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "put",
  path: "/api/issues/{id}/queued-comments/order",
  tags: ["issues"],
  summary: "Reorder queued issue comments",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        orderedCommentIds: z.array(z.string().min(1)).max(500),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/issues/{id}/queued-comments/{commentId}",
  tags: ["issues"],
  summary: "Delete a queued issue comment",
  request: {
    params: z.object({ id: z.string(), commentId: z.string().uuid() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/queued-comments/interrupt",
  tags: ["issues"],
  summary: "Interrupt the active legacy run and continue its queued comments",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        targetRunId: z.string().uuid().nullable(),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/queued-comments/{commentId}/steer",
  tags: ["issues"],
  summary: "Steer a queued issue comment into the active native run",
  request: {
    params: z.object({ id: z.string(), commentId: z.string().uuid() }),
    body: jsonBody(
      z.object({
        queueId: z.string().min(1),
        revision: z.string().min(1),
        targetRunId: z.string().uuid(),
      }),
    ),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/runtime-requests/{requestId}/resolve",
  tags: ["runs"],
  summary: "Resolve a pending GS Agentic Manager runner runtime request",
  request: {
    params: z.object({ runId: heartbeatRunIdParamSchema, requestId: z.string() }),
    body: jsonBody(
      z.object({
        turnId: z.string().min(1).max(160),
        requestKind: z.enum([
          "command_approval",
          "file_approval",
          "permission_approval",
          "user_input",
          "elicitation",
        ]),
        resolution: z.union([
          z.object({
            action: z.enum([
              "accept",
              "accept_for_session",
              "decline",
              "cancel",
            ]),
          }),
          z.object({
            action: z.literal("submit"),
            answers: z.record(
              z.string(),
              z.object({ answers: z.array(z.string()) }),
            ),
          }),
          z.object({
            action: z.literal("submit"),
            content: z.record(z.string(), z.unknown()),
          }),
        ]),
      }),
    ),
  },
  responses: {
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/heartbeat-runs/{runId}/watchdog-decisions",
  tags: ["runs"],
  summary: "Submit watchdog decisions for a run",
  request: {
    params: z.object({ runId: heartbeatRunIdParamSchema }),
    body: jsonBody(
      z.object({
        decision: z.enum(["snooze", "continue", "dismissed_false_positive"]),
        evaluationIssueId: z.string().optional().nullable(),
        reason: z.string().optional().nullable(),
        snoozedUntil: z.string().datetime().optional().nullable(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/events",
  tags: ["runs"],
  summary: "Get events for a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/log",
  tags: ["runs"],
  summary: "Get log for a heartbeat run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/heartbeat-runs/{runId}/workspace-operations",
  tags: ["runs"],
  summary: "List workspace operations for a run",
  request: { params: z.object({ runId: heartbeatRunIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/workspace-operations/{operationId}/log",
  tags: ["runs"],
  summary: "Get log for a workspace operation",
  request: { params: z.object({ operationId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Agent runs & heartbeat ───────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/approve",
  tags: ["agents"],
  summary: "Approve a pending agent action",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/heartbeat/invoke",
  tags: ["agents"],
  summary: "Invoke agent heartbeat",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/agents/{id}/claude-login",
  tags: ["agents"],
  summary: "Trigger Claude login for agent",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// Company-and-environment Claude setup-token login session routes. The owner
// user starts one session for one adapter in one environment. The scope carries
// no agent id, so a hire flow with no agent still starts one session. The owner
// reads the login prompt, submits the browser code from the browser, and reads
// the completion claim. The prompt, code, and completion responses require a
// confidential transport; the guard returns 403 when the transport is not
// confidential. No response carries a token; the completion returns the
// non-secret `storedSessionId` claim.
//
// The stored-token status read returns only the secret id and the latest version
// of the owner value; it returns no token. The server derives the owner from the
// authenticated actor. A missing or a foreign value returns the same fixed 404,
// so the read discloses no existence distinction. The response is `no-store`.
registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/claude-oauth-token-status",
  tags: ["companies"],
  summary:
    "Read the stored Claude OAuth token status for the authenticated owner",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(claudeOAuthTokenStatusResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions",
  tags: ["companies"],
  summary: "Start a company-and-environment Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(startClaudeSetupTokenSessionRequestSchema),
  },
  responses: {
    201: r.ok(claudeSetupTokenSessionOwnerResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    503: r.serverError,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/setup-token-login-sessions/active",
  tags: ["companies"],
  summary: "Read the caller's active Claude setup-token login session",
  request: { params: z.object({ companyId: z.string() }) },
  responses: {
    200: r.ok(claudeSetupTokenSessionOwnerResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}",
  tags: ["companies"],
  summary: "Read the status of a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(claudeSetupTokenSessionResponseSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/prompt",
  tags: ["companies"],
  summary: "Read the login prompt for a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(claudeSetupTokenSessionPromptSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/code",
  tags: ["companies"],
  summary: "Submit the browser code for a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
    body: jsonBody(submitBrowserCodeRequestSchema),
  },
  responses: {
    200: r.ok(claudeSetupTokenSessionResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/completion",
  tags: ["companies"],
  summary: "Read the completion claim of a Claude setup-token login session",
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(claudeSetupTokenCompletionResponseSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/cancel",
  tags: ["companies"],
  summary: "Cancel a Claude setup-token login session",
  // The 404 is reserved for the pre-scope non-member gate. The company-access
  // gate runs before the cancel logic and returns a fixed 404 for a non-member.
  // Cancel itself is idempotent and stays uniform: a same-company owner-scoped
  // missing, terminal, or foreign session id all return 200. So the route never
  // confirms a session exists for the owner.
  request: {
    params: z.object({ companyId: z.string(), sessionId: z.string() }),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Issue interactions & tree ───────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/interactions",
  tags: ["issues"],
  summary: "List issue thread interactions",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions",
  tags: ["issues"],
  summary: "Create an issue thread interaction",
  description:
    "Resolver policy defaults to canonical `anyone` for every interaction kind. `not_creator` and `human_only` are opt-in restrictions; deprecated `board_or_agents` and `board_only` inputs are accepted as compatibility aliases. Optional `recommendation` (up to 1000 characters) is what the asking agent recommends and why; the person's decision card shows it beside the options. When a person must act (reply to an email, sign in, choose), ask through an interaction like this one rather than only in a comment, so the ask reaches their Decisions as a structured card. Use kind `request_steps` to guide a person through steps only a person can do (numbered steps with copy chips, https links and what they should see; optional secret field saved straight into the company secrets, never returned). It is human-only, addressed to the task's responsible person unless `addresseeUserId` names someone, wakes you on Done with `{ secretId, secretName, linkedAgentIds }` and on \"I can't do this\" with the reason.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createIssueThreadInteractionSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/accept",
  tags: ["issues"],
  summary: "Accept an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(acceptIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/reject",
  tags: ["issues"],
  summary: "Reject an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(rejectIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/respond",
  tags: ["issues"],
  summary: "Answer questions on an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(respondIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/verdicts",
  tags: ["issues"],
  summary: "Submit item verdicts on an issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(submitIssueThreadInteractionVerdictsSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/withdraw",
  tags: ["issues"],
  summary: "Withdraw a pending issue thread interaction",
  request: {
    params: z.object({ id: z.string(), interactionId: z.string() }),
    body: jsonBody(withdrawIssueThreadInteractionSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/children",
  tags: ["issues"],
  summary: "Create child issues",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createChildIssueSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/admin/force-release",
  tags: ["issues"],
  summary: "Force-release an issue (admin)",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree-control/state",
  tags: ["issues"],
  summary: "Get issue tree control state",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/tree-control/preview",
  tags: ["issues"],
  summary: "Preview issue tree control changes",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(previewIssueTreeControlSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree-holds",
  tags: ["issues"],
  summary: "List issue tree holds",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/tree-holds",
  tags: ["issues"],
  summary: "Create an issue tree hold",
  description: "Board-only. An agent cannot pause, cancel or resume a task tree, and this denial is final for agents. A person pauses the parent task and all of its sub-tasks on the company-prefixed task page /{prefix}/issues/{identifier}: More task actions, then Pause task and sub-tasks. The person resumes it later on the same page with Resume task and sub-tasks. Link that task page. Moving tasks to backlog or changing assignees is not a tree pause.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(createIssueTreeHoldSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/tree-holds/{holdId}",
  tags: ["issues"],
  summary: "Get an issue tree hold",
  request: { params: z.object({ id: z.string(), holdId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/tree-holds/{holdId}/release",
  tags: ["issues"],
  summary: "Release an issue tree hold",
  request: {
    params: z.object({ id: z.string(), holdId: z.string() }),
    body: jsonBody(releaseIssueTreeHoldSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// "Not now" (GRE-262): table a task, bring it back, list tabled tasks.
registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/table",
  tags: ["issues"],
  summary: "Table a task (Not now): park it in backlog with an optional return date; no agent wakes until it returns",
  description: [
    "Board users can table any task. To wait on someone outside the company, send `waitingOn` (who, free text) and `returnAt`:",
    "the task is tabled until that date, the note is recorded as a comment, and the task comes back by itself on the date.",
    "Agents may call this only for a task assigned to them, and only with both `waitingOn` and `returnAt`.",
  ].join(" "),
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(tableIssueSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// GRE-8958: park a blocked task behind its parked blocker.
registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/park-behind-blocker",
  tags: ["issues"],
  summary: "Park a blocked task behind its parked blocker; it returns to blocked and its agent is woken when the blocker leaves backlog",
  description: [
    "Use this only after checking for another way to do the task without the blocker.",
    "The task must be blocked, and `blockerIssueId` must be one of its blockers that is parked in backlog.",
    "Agents may call this only for a task assigned to them.",
  ].join(" "),
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(parkBehindBlockerSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/bring-back",
  tags: ["issues"],
  summary: "Bring a tabled task back to the status it had before it was tabled",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/looks-finished/dismiss",
  tags: ["issues"],
  summary: "Not finished: clear the hourly check's looks-finished flag; it is not set again until new work happens on the task",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/tabled-issues",
  tags: ["issues"],
  summary: "List tabled tasks (soonest return date first, then open-ended)",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Attachments ──────────────────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/issues/{issueId}/attachments",
  tags: ["assets"],
  summary: "Upload an attachment to an issue",
  request: { params: z.object({ companyId: z.string(), issueId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/attachments/{attachmentId}/content",
  tags: ["assets"],
  summary: "Download attachment content",
  request: { params: z.object({ attachmentId: z.string() }) },
  responses: {
    200: { description: "File content" },
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/attachments/{attachmentId}/annotate",
  tags: ["assets"],
  summary: "An HTML attachment with the review tools (pins, drawing, text edits) inside its sandbox",
  request: { params: z.object({ attachmentId: z.string() }) },
  responses: { 200: { description: "HTML page" }, 401: r.unauthorized, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "post",
  path: "/api/attachments/{attachmentId}/annotate/render",
  tags: ["assets"],
  summary: "Render an HTML attachment with review markup drawn on it, as a PNG",
  request: { params: z.object({ attachmentId: z.string() }) },
  responses: { 200: { description: "PNG image" }, 204: { description: "No headless browser on this server" }, 401: r.unauthorized, 404: r.notFound, 422: r.unprocessable },
});

// Live design (Impeccable's page tools; GSAM stands in for its helper).
const liveSession = z.object({ sessionId: z.string() });
for (const [method, path, summary, extra] of [
  ["post", "/api/attachments/{attachmentId}/live", "Start (or rejoin) live design on an HTML attachment and wake the task's agent", { 422: r.unprocessable }],
  ["get", "/api/live-design/{sessionId}", "A live design session: status, chat and versions", {}],
  ["post", "/api/live-design/{sessionId}/helper", "One call from Impeccable's page scripts to their helper, answered by GSAM", { 400: r.badRequest }],
  ["get", "/api/live-design/{sessionId}/stream", "Long-poll the helper events for the live page", {}],
  ["post", "/api/live-design/{sessionId}/steer", "A note from the board to the live design agent", { 400: r.badRequest, 409: r.conflict }],
  ["post", "/api/live-design/{sessionId}/undo", "Take back the newest edit not saved yet", { 409: r.conflict }],
  ["post", "/api/live-design/{sessionId}/redo", "Put back the edit Undo took", { 409: r.conflict }],
  ["post", "/api/live-design/{sessionId}/quick", "Make a simple change at once, as an edit not saved yet; anything else goes to the agent", { 400: r.badRequest, 409: r.conflict }],
  ["post", "/api/live-design/{sessionId}/end", "End live design, which lets the agent's run finish", {}],
  ["post", "/api/live-design/{sessionId}/restore", "Bring back an earlier version of the page as its newest version", { 400: r.badRequest, 409: r.conflict, 422: r.unprocessable }],
  ["get", "/api/live-design/{sessionId}/poll", "The session's agent: long-poll the next live design event", { 403: r.forbidden }],
  ["get", "/api/live-design/{sessionId}/page", "The page being designed, as HTML, for the session's agent or a person on it", { 403: r.forbidden, 409: r.conflict }],
  ["post", "/api/live-design/{sessionId}/reply", "The session's agent: send versions, a note, a saved page or an error", { 400: r.badRequest, 403: r.forbidden }],
] as const) {
  registry.registerPath({
    method,
    path,
    tags: ["assets"],
    summary,
    request: { params: path.includes("{attachmentId}") ? z.object({ attachmentId: z.string() }) : liveSession },
    responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound, ...extra },
  });
}

registry.registerPath({
  method: "delete",
  path: "/api/attachments/{attachmentId}",
  tags: ["assets"],
  summary: "Delete an attachment",
  request: { params: z.object({ attachmentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Assets ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/assets/images",
  tags: ["assets"],
  summary: "Upload an image asset",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// The reference studio: labelled images people and agents refer to.
registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/references",
  tags: ["assets"],
  summary: "List the reference studio's images (optional ?tag=)",
  request: { params: z.object({ companyId: z.string() }), query: z.object({ tag: z.string().optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/references",
  tags: ["assets"],
  summary: "File an uploaded image in the reference studio with a title, notes and tags",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 201: r.ok(), 401: r.unauthorized, 404: r.notFound, 422: r.unprocessable },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/references/{id}",
  tags: ["assets"],
  summary: "Update a reference's title, notes or tags",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/references/{id}",
  tags: ["assets"],
  summary: "Archive a reference",
  request: { params: z.object({ companyId: z.string(), id: z.string() }) },
  responses: { 204: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

// The links register (GRE-4252): every shared link, by client and project.
registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/links",
  tags: ["links"],
  summary: "List and search the links register (q, clientCaseId, projectId, type, status, includeArchived)",
  query: z.object({
    q: z.string().optional(),
    clientCaseId: z.string().optional(),
    projectId: z.string().optional(),
    type: z.string().optional(),
    status: z.string().optional(),
    includeArchived: z.string().optional(),
    limit: z.string().optional(),
  }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/links/{id}",
  tags: ["links"],
  summary: "Get one link",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/links",
  tags: ["links"],
  summary: "Add a link; the same URL again updates the stored row (201 created, 200 updated)",
  responses: { 200: r.ok(), 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/links/{id}",
  tags: ["links"],
  summary: "Update a link's title, client, project, type, status, notes or date",
  body: updateLinkSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/links/{id}/archive",
  tags: ["links"],
  summary: "Archive a link (status archived; rows are never deleted)",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/links/import",
  tags: ["links"],
  summary: "Import a CSV export of the Notion link register ({ csv })",
  body: importLinksSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/links/backfill",
  tags: ["links"],
  summary: "Fill the register from existing link deliverables and previews (safe to run again)",
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/logo",
  tags: ["assets"],
  summary: "Upload company logo",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/onboarding-seed",
  tags: ["companies"],
  summary: "Apply the onboarding seed the cloud service collected at signup",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/assets/{assetId}/content",
  tags: ["assets"],
  summary: "Download asset content",
  request: {
    params: z.object({ assetId: z.string() }),
    query: z.object({
      as: z.literal("png").optional().describe("Gives an SVG as a PNG, for apps that cannot draw SVG. Other types come as they are."),
    }),
  },
  responses: {
    200: { description: "File content" },
    401: r.unauthorized,
    404: r.notFound,
  },
});

// ─── Company skills ───────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills",
  tags: ["skills"],
  summary: "List skills for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}",
  tags: ["skills"],
  summary: "Get a company skill",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/update-status",
  tags: ["skills"],
  summary: "Get skill update status",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/files",
  tags: ["skills"],
  summary: "List skill files",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/rename",
  tags: ["skills"],
  summary: "Rename a managed company skill",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillRenameSchema),
  },
  responses: {
    200: r.ok(companySkillRenameResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills",
  tags: ["skills"],
  summary: "Create a company skill",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillCreateSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/skills/{skillId}/files",
  tags: ["skills"],
  summary: "Update a skill file",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillFileUpdateSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}/files",
  tags: ["skills"],
  summary: "Delete a skill file or folder",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillFileDeleteSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs",
  tags: ["skills"],
  summary: "List skill test inputs",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs",
  tags: ["skills"],
  summary: "Create a skill test input",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillTestInputCreateSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs/{inputId}",
  tags: ["skills"],
  summary: "Update a skill test input",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      inputId: z.string(),
    }),
    body: jsonBody(companySkillTestInputUpdateSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}/test-inputs/{inputId}",
  tags: ["skills"],
  summary: "Delete a skill test input",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      inputId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skill-test-run-templates",
  tags: ["skills"],
  summary: "List skill test-run templates",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skill-test-run-templates",
  tags: ["skills"],
  summary: "Create a skill test-run template",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillTestRunTemplateCreateSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/companies/{companyId}/skill-test-run-templates/{templateId}",
  tags: ["skills"],
  summary: "Update a skill test-run template",
  request: {
    params: z.object({ companyId: z.string(), templateId: z.string() }),
    body: jsonBody(companySkillTestRunTemplateUpdateSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skill-test-run-templates/{templateId}",
  tags: ["skills"],
  summary: "Delete a skill test-run template",
  request: {
    params: z.object({ companyId: z.string(), templateId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs",
  tags: ["skills"],
  summary: "List skill test runs",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    query: companySkillTestRunListQuerySchema,
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs/{runId}",
  tags: ["skills"],
  summary: "Get a skill test run",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      runId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs",
  tags: ["skills"],
  summary: "Create a skill test run",
  request: {
    params: z.object({ companyId: z.string(), skillId: z.string() }),
    body: jsonBody(companySkillTestRunCreateSchema),
  },
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs/{runId}/cancel",
  tags: ["skills"],
  summary: "Cancel a skill test run",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      runId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}/test-runs/{runId}",
  tags: ["skills"],
  summary: "Delete a skill test run",
  request: {
    params: z.object({
      companyId: z.string(),
      skillId: z.string(),
      runId: z.string(),
    }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/import",
  tags: ["skills"],
  summary: "Import a skill",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillImportSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/browse-project",
  tags: ["skills"],
  summary: "Browse a project workspace for skills",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillProjectBrowseRequestSchema),
  },
  responses: {
    200: r.ok(companySkillProjectBrowseResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/scan-projects",
  tags: ["skills"],
  summary: "Scan project for skills",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companySkillProjectScanRequestSchema),
  },
  responses: {
    200: r.ok(companySkillProjectScanResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skills/{skillId}/install-update",
  tags: ["skills"],
  summary: "Install a skill update",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skills/{skillId}",
  tags: ["skills"],
  summary: "Delete a company skill",
  request: { params: z.object({ companyId: z.string(), skillId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/skill-policy",
  tags: ["skills"],
  summary: "Get the effective company skill policy",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/skill-policy",
  tags: ["skills"],
  summary: "Replace the company skill policy",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(replaceSkillPolicySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/companies/{companyId}/skill-policy",
  tags: ["skills"],
  summary: "Reset the company skill policy to the open default",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/skill-policy/evaluate",
  tags: ["skills"],
  summary: "Evaluate a company skill policy decision",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(evaluateSkillPolicySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/users/me/inbox-agent-policy",
  tags: ["companies"],
  summary: "Get the current user's inbox agent policy",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/users/me/inbox-agent-policy",
  tags: ["companies"],
  summary: "Update the current user's inbox agent policy",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(updateInboxAgentPolicySchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/users/{userId}/inbox-agent-policy",
  tags: ["companies"],
  summary: "Get a company user's inbox agent policy",
  request: { params: z.object({ companyId: z.string(), userId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/companies/{companyId}/users/{userId}/inbox-agent-policy",
  tags: ["companies"],
  summary: "Update a company user's inbox agent policy",
  request: {
    params: z.object({ companyId: z.string(), userId: z.string() }),
    body: jsonBody(updateInboxAgentPolicySchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

// ─── Execution workspaces ─────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/execution-workspaces",
  tags: ["execution-workspaces"],
  summary: "List execution workspaces for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/workspace-overview",
  tags: ["execution-workspaces"],
  summary: "List bounded execution workspace overview rows for a company",
  request: {
    params: z.object({ companyId: z.string() }),
    query: workspaceOverviewQuerySchema,
  },
  responses: { 200: r.ok(), 401: r.unauthorized, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/execution-workspaces/{id}",
  tags: ["execution-workspaces"],
  summary: "Get an execution workspace",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/execution-workspaces/{id}/close-readiness",
  tags: ["execution-workspaces"],
  summary: "Check close-readiness of a workspace",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/execution-workspaces/{id}/workspace-operations",
  tags: ["execution-workspaces"],
  summary: "List workspace operations",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/execution-workspaces/{id}",
  tags: ["execution-workspaces"],
  summary: "Update an execution workspace",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateExecutionWorkspaceSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/reconcile-branch",
  tags: ["execution-workspaces"],
  summary: "Reconcile an execution workspace branch record",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(reconcileExecutionWorkspaceBranchSchema),
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/login-handoff",
  tags: ["execution-workspaces"],
  summary: "Issue a single-use workspace login handoff",
  description:
    "Mints a short-lived, single-use ticket the isolated workspace exchanges for its own " +
    "instance-scoped session, so opening a managed workspace does not depend on a cloned " +
    "password. Board actors only. The response `url` must be navigated to, not stored: the " +
    "workspace answers it with a redirect so the ticket never enters browser history. A refusal " +
    "carries a machine `reason` and, where the control plane probed it, the workspace's own " +
    "readiness.",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(
      z.object({
        next: z
          .string()
          .optional()
          .describe(
            "Same-origin path to land on; anything else collapses to `/`.",
          ),
      }),
    ),
  },
  responses: {
    201: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    501: r.serverError,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/runtime-services/{action}",
  tags: ["execution-workspaces"],
  summary: "Control a runtime service in a workspace",
  request: {
    params: z.object({ id: z.string(), action: z.string() }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/execution-workspaces/{id}/runtime-commands/{action}",
  tags: ["execution-workspaces"],
  summary: "Run a runtime command in a workspace",
  request: {
    params: z.object({ id: z.string(), action: z.string() }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Environments ─────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/environments",
  tags: ["environments"],
  summary: "List environments for a company",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/environments/capabilities",
  tags: ["environments"],
  summary: "Get environment capabilities",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/environments",
  tags: ["environments"],
  summary: "Create an environment",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(createEnvironmentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}",
  tags: ["environments"],
  summary: "Get an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}/delete-blast-radius",
  tags: ["environments"],
  summary: "Get environment delete blast radius",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}/secret-refs",
  tags: ["environments"],
  summary:
    "Describe an environment's config secret refs (name, status, owning company; never values)",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{id}/leases",
  tags: ["environments"],
  summary: "List leases for an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/environment-leases/{leaseId}",
  tags: ["environments"],
  summary: "Get an environment lease",
  request: { params: z.object({ leaseId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "patch",
  path: "/api/environments/{id}",
  tags: ["environments"],
  summary: "Update an environment",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(updateEnvironmentSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/environments/{id}",
  tags: ["environments"],
  summary: "Delete an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{id}/probe",
  tags: ["environments"],
  summary: "Probe an environment",
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/environments/probe-config",
  tags: ["environments"],
  summary: "Probe environment config",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(probeEnvironmentConfigSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/environments/{environmentId}/custom-image-template",
  tags: ["environments"],
  summary:
    "Get the active customImage template and setup status for an environment",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
  },
  responses: {
    200: r.ok(environmentCustomImageOverviewSchema),
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{environmentId}/custom-image-setup-sessions",
  tags: ["environments"],
  summary: "Start an interactive environment customImage setup session",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
    body: jsonBody(startEnvironmentCustomImageSetupSessionSchema),
  },
  responses: {
    201: r.ok(environmentCustomImageSetupSessionResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}",
  tags: ["environments"],
  summary: "Get and refresh an environment customImage setup session",
  request: { params: z.object({ sessionId: z.string() }) },
  responses: {
    200: r.ok(environmentCustomImageSetupSessionResultSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}/terminal-session-token",
  tags: ["environments"],
  summary:
    "Mint a short-lived terminal websocket token for a customImage SSH setup session",
  request: {
    params: z.object({ sessionId: z.string() }),
    body: jsonBody(createEnvironmentCustomImageTerminalSessionTokenSchema),
  },
  responses: {
    201: r.ok(environmentCustomImageTerminalSessionTokenSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}/finish",
  tags: ["environments"],
  summary: "Capture and promote an environment customImage setup session",
  request: {
    params: z.object({ sessionId: z.string() }),
    body: jsonBody(finishEnvironmentCustomImageSetupSessionSchema),
  },
  responses: {
    200: r.ok(environmentCustomImageSetupSessionFinishResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environment-custom-image-setup-sessions/{sessionId}/cancel",
  tags: ["environments"],
  summary: "Cancel an environment customImage setup session",
  request: {
    params: z.object({ sessionId: z.string() }),
    body: jsonBody(cancelEnvironmentCustomImageSetupSessionSchema),
  },
  responses: {
    200: r.ok(environmentCustomImageSetupSessionSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{environmentId}/custom-image-template/rollback",
  tags: ["environments"],
  summary:
    "Roll back an environment customImage template to the previous captured template",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
  },
  responses: {
    200: r.ok(environmentCustomImageTemplateRollbackResultSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/environments/{environmentId}/custom-image-template/relink",
  tags: ["environments"],
  summary:
    "Relink a detached environment customImage template to the current config",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: environmentCustomImageCompanyQuerySchema,
    body: jsonBody(relinkEnvironmentCustomImageTemplateSchema),
  },
  responses: {
    200: r.ok(environmentCustomImageTemplateRelinkResultSchema),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
  },
});

registry.registerPath({
  method: "delete",
  path: "/api/environments/{environmentId}/custom-image-template",
  tags: ["environments"],
  summary: "Disable the active environment customImage template",
  request: {
    params: z.object({ environmentId: z.string() }),
    query: disableEnvironmentCustomImageTemplateQuerySchema,
  },
  responses: {
    200: r.ok(environmentCustomImageTemplateSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Adapters (full) ──────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/adapters",
  tags: ["adapters"],
  summary: "List all adapters",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/adapters/install",
  tags: ["adapters"],
  summary: "Install an adapter",
  request: {
    body: jsonBody(
      z.object({
        packageName: z.string(),
        isLocalPath: z.boolean().optional(),
        version: z.string().optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/adapters/{type}",
  tags: ["adapters"],
  summary: "Enable or disable an adapter",
  request: {
    params: z.object({ type: z.string() }),
    body: jsonBody(z.object({ disabled: z.boolean() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "patch",
  path: "/api/adapters/{type}/override",
  tags: ["adapters"],
  summary: "Pause or resume an adapter's override of a builtin",
  request: {
    params: z.object({ type: z.string() }),
    body: jsonBody(z.object({ paused: z.boolean() })),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "delete",
  path: "/api/adapters/{type}",
  tags: ["adapters"],
  summary: "Delete an adapter",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/adapters/{type}/reload",
  tags: ["adapters"],
  summary: "Reload an adapter",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/adapters/{type}/reinstall",
  tags: ["adapters"],
  summary: "Reinstall an adapter",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/adapters/{type}/config-schema",
  tags: ["adapters"],
  summary: "Get adapter config schema",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Plugins ──────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/plugins",
  tags: ["plugins"],
  summary: "List installed plugins",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/examples",
  tags: ["plugins"],
  summary: "List example plugins",
  responses: { 200: r.ok() },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/ui-contributions",
  tags: ["plugins"],
  summary: "List plugin UI contributions",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/tools",
  tags: ["plugins"],
  summary: "List plugin tools",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/tools/execute",
  tags: ["plugins"],
  summary: "Execute a plugin tool",
  request: {
    body: jsonBody(
      z.object({
        tool: z.string(),
        parameters: z.record(z.string(), z.unknown()).optional(),
        runContext: z.object({
          agentId: z.string(),
          runId: z.string(),
          companyId: z.string(),
          projectId: z.string(),
        }),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/install",
  tags: ["plugins"],
  summary: "Install a plugin",
  request: {
    body: jsonBody(
      z.object({
        packageName: z.string(),
        version: z.string().optional(),
        isLocalPath: z.boolean().optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}",
  tags: ["plugins"],
  summary: "Get a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/plugins/{pluginId}",
  tags: ["plugins"],
  summary: "Delete a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/enable",
  tags: ["plugins"],
  summary: "Enable a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/disable",
  tags: ["plugins"],
  summary: "Disable a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/health",
  tags: ["plugins"],
  summary: "Get plugin health",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/logs",
  tags: ["plugins"],
  summary: "Get plugin logs",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/upgrade",
  tags: ["plugins"],
  summary: "Upgrade a plugin",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/config",
  tags: ["plugins"],
  summary: "Get company-scoped plugin config",
  request: {
    params: z.object({ pluginId: z.string() }),
    query: z.object({ companyId: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/config",
  tags: ["plugins"],
  summary: "Set company-scoped plugin config",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string(),
        configJson: z.record(z.string(), z.unknown()),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/config/test",
  tags: ["plugins"],
  summary: "Test company-scoped plugin config",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string(),
        configJson: z.record(z.string(), z.unknown()),
      }),
    ),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/jobs",
  tags: ["plugins"],
  summary: "List plugin jobs",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/jobs/{jobId}/runs",
  tags: ["plugins"],
  summary: "List runs for a plugin job",
  request: { params: z.object({ pluginId: z.string(), jobId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/jobs/{jobId}/trigger",
  tags: ["plugins"],
  summary: "Trigger a plugin job",
  request: { params: z.object({ pluginId: z.string(), jobId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/webhooks/{endpointKey}",
  tags: ["plugins"],
  summary: "Deliver an external webhook payload to a plugin",
  request: {
    params: z.object({ pluginId: z.string(), endpointKey: z.string() }),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/dashboard",
  tags: ["plugins"],
  summary: "Get plugin dashboard data",
  request: { params: z.object({ pluginId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/bridge/data",
  tags: ["plugins"],
  summary: "Send data via plugin bridge",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        key: z.string(),
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/bridge/action",
  tags: ["plugins"],
  summary: "Send action via plugin bridge",
  request: {
    params: z.object({ pluginId: z.string() }),
    body: jsonBody(
      z.object({
        key: z.string(),
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/data/{key}",
  tags: ["plugins"],
  summary: "Get plugin data by key (URL-keyed bridge)",
  request: {
    params: z.object({ pluginId: z.string(), key: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/plugins/{pluginId}/actions/{key}",
  tags: ["plugins"],
  summary: "Invoke a plugin action (URL-keyed bridge)",
  request: {
    params: z.object({ pluginId: z.string(), key: z.string() }),
    body: jsonBody(
      z.object({
        companyId: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
    ),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

// ─── Instance database backups ────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/instance/database-backups",
  tags: ["instance"],
  summary: "Trigger a database backup",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

// ─── Fleet hub (GRE-1082) ──────────────────────────────────────────────────────
// Every fleet route answers 404 unless the server runs with GSAM_FLEET_HUB=true.

const fleetIdParams = z.object({ id: z.string().uuid() });
const fleetSignedBody = z.object({ message: z.string().describe("Compact EdDSA JWS signed by the spoke's own key") });

registry.registerPath({
  method: "get",
  path: "/api/fleet/instances",
  tags: ["fleet"],
  summary: "List client instances the hub oversees",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/instances",
  tags: ["fleet"],
  summary: "Add a client instance and make its one-time registration code",
  request: { body: { content: { "application/json": { schema: z.object({ code: z.string() }) } } } },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/instances/{id}/registration-code",
  tags: ["fleet"],
  summary: "Make a new one-time registration code for a pending or revoked instance",
  request: { params: fleetIdParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/instances/{id}/revoke",
  tags: ["fleet"],
  summary: "Revoke an instance's key from the hub",
  request: { params: fleetIdParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "delete",
  path: "/api/fleet/instances/{id}",
  tags: ["fleet"],
  summary: "Remove an instance's record and its check-ins from the hub",
  request: { params: fleetIdParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/fleet/instances/{id}/check-ins",
  tags: ["fleet"],
  summary: "Recent check-ins of one instance",
  request: { params: fleetIdParams, query: z.object({ limit: z.coerce.number().int().optional() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/register",
  tags: ["fleet"],
  summary: "Spoke: trade the one-time code and a signed proof for a registration",
  request: {
    body: {
      content: {
        "application/json": {
          schema: z.object({ registrationCode: z.string(), publicKey: z.object({ kty: z.string(), crv: z.string(), x: z.string() }), proof: z.string() }),
        },
      },
    },
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/check-in",
  tags: ["fleet"],
  summary: "Spoke: one signed check-in (fixed schema, no business data)",
  request: { body: { content: { "application/json": { schema: fleetSignedBody } } } },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/revoke",
  tags: ["fleet"],
  summary: "Spoke: revoke its own key",
  request: { body: { content: { "application/json": { schema: fleetSignedBody } } } },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/delete",
  tags: ["fleet"],
  summary: "Spoke: remove its own record and check-ins (client-instance delete)",
  request: { body: { content: { "application/json": { schema: fleetSignedBody } } } },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "put",
  path: "/api/fleet/instances/{id}/support-queue",
  tags: ["fleet"],
  summary: "Set the support queue an instance's Get help tickets land in; null stops intake",
  request: { params: fleetIdParams, body: jsonBody(z.object({ supportQueueId: z.string().uuid().nullable() }).strict()) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/support-sync",
  tags: ["fleet"],
  summary: "Spoke: send its support tickets and receive their status and replies (only its own tickets)",
  request: { body: { content: { "application/json": { schema: fleetSignedBody } } } },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/support-attachment",
  tags: ["fleet"],
  summary: "Spoke: upload one file for one of its own support tickets",
  request: { body: jsonBody(fleetSupportAttachmentRequestSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/licences",
  tags: ["fleet"],
  summary: "Make a licence key (shown once) for a new pending instance with its first signed entitlement document",
  request: { body: jsonBody(fleetLicenceCreateSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "put",
  path: "/api/fleet/instances/{id}/entitlement",
  tags: ["fleet"],
  summary: "Issue a newer signed entitlement document; the install gets it with its next check-in answer",
  request: { params: fleetIdParams, body: jsonBody(fleetEntitlementInputSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "get",
  path: "/api/fleet/instances/{id}/operator-login",
  tags: ["fleet"],
  summary: "The Greatstone operator log-in of a licensed install, for remote help",
  request: { params: fleetIdParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/instances/{id}/orders",
  tags: ["fleet"],
  summary: "Sign an operator order (pause, resume, stop, update); it rides on the install's next check-in answer",
  request: { params: fleetIdParams, body: jsonBody(fleetOrderCreateSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/spoke/activate",
  tags: ["fleet"],
  summary: "Spoke: activate a licence key (one use, rate limited per address)",
  request: { body: jsonBody(fleetActivateRequestSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound, 409: r.conflict, 429: r.tooManyRequests, 503: { description: "The hub has no entitlement signing key" } },
});

// GSAM for Mac (P3): payments and modules.

// Plain object (the shared schema has refinements); the route validates with fleetBillingItemInputSchema.
const fleetBillingItemBody = z.object({
  kind: z.enum(["module", "package", "deal"]),
  name: z.string(),
  description: z.string().nullable().optional(),
  features: z.array(z.string()).optional().describe("Module only: governed feature keys"),
  limits: z.record(z.string(), z.number().int()).optional(),
  moduleIds: z.array(z.string().uuid()).optional().describe("Package or deal: its modules"),
  monthlyAmount: z.number().int().nullable().optional().describe("Minor units; null: not sold monthly"),
  annualAmount: z.number().int().nullable().optional().describe("Minor units; null: not sold annually"),
  currency: z.string().optional(),
  stripeCustomerId: z.string().nullable().optional().describe("Deal only: the one Stripe customer it is for"),
});

registry.registerPath({
  method: "get",
  path: "/api/fleet/catalogue",
  tags: ["fleet"],
  summary: "List modules, packages and deals, with their active Stripe prices",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/catalogue",
  tags: ["fleet"],
  summary: "Add a module, package or deal and mirror it to Stripe",
  request: { body: jsonBody(fleetBillingItemBody) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 502: { description: "Saved on the hub; Stripe refused the mirror" } },
});

registry.registerPath({
  method: "put",
  path: "/api/fleet/catalogue/{id}",
  tags: ["fleet"],
  summary: "Change a catalogue item; a new price archives the old Stripe price and makes a new one",
  request: { params: fleetIdParams, body: jsonBody(fleetBillingItemBody) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 502: { description: "Saved on the hub; Stripe refused the mirror" } },
});

registry.registerPath({
  method: "delete",
  path: "/api/fleet/catalogue/{id}",
  tags: ["fleet"],
  summary: "Archive a catalogue item and its Stripe product and prices (subscriptions on it keep their features)",
  request: { params: fleetIdParams },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 502: { description: "Stripe refused the archive" } },
});

registry.registerPath({
  method: "put",
  path: "/api/fleet/instances/{id}/billing",
  tags: ["fleet"],
  summary: "Link an install to its Stripe customer, so that customer's checkout and events drive it",
  request: { params: fleetIdParams, body: jsonBody(fleetBillingLinkSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/fleet/billing/events",
  tags: ["fleet"],
  summary: "A Stripe event, signed with the shared billing secret (Stripe-Signature header: t=<unix seconds>,v1=<hex HMAC-SHA256 of t.body>); re-signs the install's document. Idempotent on the event id",
  request: {
    body: jsonBody(z.object({ id: z.string(), type: z.string(), created: z.number().int(), data: z.object({ object: z.record(z.string(), z.unknown()) }) })),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: r.conflict,
    502: { description: "Stripe could not be read; send again" },
    503: { description: "The hub has no billing secret, Stripe key or signing key" },
  },
});

// ─── LLM text endpoints ───────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/llms/agent-configuration.txt",
  tags: ["llms"],
  summary: "Get agent configuration as plain text (for LLM context)",
  responses: {
    200: { description: "Plain text agent configuration" },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/llms/agent-configuration/{adapterType}.txt",
  tags: ["llms"],
  summary: "Get agent configuration for a specific adapter type",
  request: { params: z.object({ adapterType: z.string() }) },
  responses: {
    200: { description: "Plain text agent configuration" },
    401: r.unauthorized,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/llms/agent-icons.txt",
  tags: ["llms"],
  summary: "Get agent icon names as plain text",
  responses: {
    200: { description: "Plain text icon list" },
    401: r.unauthorized,
  },
});

// ─── Issues (legacy / misc) ───────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/issues",
  tags: ["issues"],
  summary:
    "Legacy: returns error directing to /api/companies/{companyId}/issues",
  responses: { 400: r.badRequest },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/comments/{commentId}",
  tags: ["issues"],
  summary: "Get a single issue comment",
  request: { params: z.object({ id: z.string(), commentId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/external-objects",
  tags: ["issues"],
  summary: "List external objects mentioned by an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/issues/{id}/external-object-summary",
  tags: ["issues"],
  summary: "Get external object status summary for an issue",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/issues/external-object-summaries",
  tags: ["issues"],
  summary: "Get external object status summaries for issues",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(externalObjectSummariesBodySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/issues/{id}/external-objects/refresh",
  tags: ["issues"],
  summary: "Refresh external objects mentioned by an issue",
  request: {
    params: z.object({ id: z.string() }),
    body: jsonBody(refreshExternalObjectsBodySchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/projects/{id}/external-object-summary",
  tags: ["projects"],
  summary: "Get external object status summary for a project",
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Org chart images ─────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/org.svg",
  tags: ["companies"],
  summary: "Get org chart as SVG",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: { description: "SVG image" }, 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/org.png",
  tags: ["companies"],
  summary: "Get org chart as PNG",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: { description: "PNG image" }, 401: r.unauthorized },
});

// ─── Company portability (legacy routes) ─────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/companies/issues",
  tags: ["companies"],
  summary: "Legacy: returns error directing to correct issues path",
  responses: { 400: r.badRequest },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/{companyId}/export",
  tags: ["companies"],
  summary: "Export a company (legacy singular form)",
  request: {
    params: z.object({ companyId: z.string() }),
    body: jsonBody(companyPortabilityExportSchema),
  },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "get",
  path: "/api/companies/{companyId}/export/fidelity",
  tags: ["companies"],
  summary: "Report company data that an export bundle does not include",
  request: { params: z.object({ companyId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/import/preview",
  tags: ["companies"],
  summary: "Preview a company import (legacy route)",
  description:
    "Accepts either the inline JSON body (`application/json`) or the raw company " +
    "package uploaded as a compressed zip (`multipart/form-data` with a `package` " +
    "file field plus a JSON `meta` field carrying the other import fields, or a bare " +
    "`application/zip` body with the `meta` JSON in the `meta` query parameter). The " +
    'zip is unzipped server-side into the same `{ source: { type: "inline", ... } }` ' +
    "bundle the JSON body carries.",
  request: { body: importRequestBody(companyPortabilityPreviewSchema) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/companies/import",
  tags: ["companies"],
  summary: "Apply a company import (legacy route)",
  description:
    "Accepts either the inline JSON body (`application/json`) or the raw company package " +
    "uploaded as a compressed zip (`multipart/form-data` with a `package` file field plus a " +
    "JSON `meta` field, or a bare `application/zip` body with the `meta` JSON in the `meta` " +
    "query parameter); the zip is unzipped server-side into the same import bundle. " +
    "Callers can opt into asynchronous processing: trusted Cloud tenants set the " +
    "`x-paperclip-cloud-async-import: 1` header (browsers cannot, because the Cloud harness proxy " +
    "strips inbound `x-paperclip-cloud-*` headers), while board sessions use the proxy-safe " +
    "`?async=1` query parameter. Either way the server responds 202 with a job id and status " +
    "URL instead of holding the connection open for the whole import. While a board actor " +
    "already has an async job running, a resubmit returns 409 carrying the running job's id " +
    "and status URL. Jobs are held in memory and are lost on restart.",
  request: {
    query: z.object({ async: z.enum(["1"]).optional() }),
    body: importRequestBody(companyPortabilityImportSchema),
  },
  responses: {
    200: r.ok(),
    202: { description: "Async import job accepted" },
    400: r.badRequest,
    401: r.unauthorized,
    409: {
      description: "An async import job is already running for this actor",
    },
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: COMPANY_IMPORT_TRANSFERS_API_PATH,
  tags: ["companies"],
  summary: "Declare a chunked company import transfer",
  description:
    "Declares the caller's existing company package .zip as content-addressed byte-range parts " +
    "(whole-file plus per-part sha256). Re-declaring the same zip resumes the prior transfer " +
    "with its uploaded parts intact; the response carries the transfer id and the part indexes " +
    "still missing.",
  request: { body: jsonBody(companyImportTransferDeclarationSchema) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "put",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}/parts/{partIndex}`,
  tags: ["companies"],
  summary: "Upload one declared part of a company import transfer",
  description:
    "Raw part bytes as the request body. The upload is verified against the declared byte size " +
    "and sha256 before it is spooled; re-uploading an already completed part is a no-op success. " +
    "Uploading against a transfer the abandoned-spool sweep has expired returns 410, and the client " +
    "re-creates the transfer.",
  request: {
    params: z.object({ transferId: z.string(), partIndex: z.string() }),
    body: {
      content: {
        "application/octet-stream": {
          schema: {
            type: "string",
            format: "binary",
            description: "The raw part bytes.",
          },
        },
      },
      required: true as const,
    },
  },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    409: { description: "The transfer has already been applied" },
    410: {
      description: "The transfer expired and its spooled parts were deleted",
    },
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "get",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}`,
  tags: ["companies"],
  summary: "Get company import transfer progress",
  description:
    "Resume polling for a chunked import transfer: the transfer status plus which declared " +
    "parts are completed and which are still missing.",
  request: { params: z.object({ transferId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}/preview`,
  tags: ["companies"],
  summary: "Preview a completed company import transfer",
  description:
    "Runs the import preview against the assembled spool without consuming the transfer: the " +
    "ledger run stays open and the parts stay spooled, so the subsequent apply reuses them " +
    "instead of re-uploading. The JSON body carries the same fields as the multipart preview " +
    "route's `meta` field (include, target, collisionStrategy, ...).",
  request: {
    params: z.object({ transferId: z.string() }),
    body: jsonBody(companyPortabilityPreviewSchema.omit({ source: true })),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: {
      description:
        "Parts are still missing, an apply is in progress, or the transfer was already applied",
    },
    410: {
      description: "The transfer expired and its spooled parts were deleted",
    },
    422: r.unprocessable,
  },
});

registry.registerPath({
  method: "post",
  path: `${COMPANY_IMPORT_TRANSFERS_API_PATH}/{transferId}/apply`,
  tags: ["companies"],
  summary: "Apply a completed company import transfer",
  description:
    "Assembles the spooled parts back into the original zip, verifies the whole file against " +
    "the declared hash fail-closed, and runs it through the same import pipeline as the " +
    "single-shot upload, including the async import job machinery via the proxy-safe " +
    "`?async=1` query parameter. The JSON body carries the same import fields as the multipart " +
    "route's `meta` field (include, target, collisionStrategy, ...). Overlapping applies of " +
    "the same transfer are serialized: exactly one proceeds, the rest get 409.",
  request: {
    params: z.object({ transferId: z.string() }),
    query: z.object({ async: z.enum(["1"]).optional() }),
    body: jsonBody(companyPortabilityImportSchema.omit({ source: true })),
  },
  responses: {
    200: r.ok(),
    202: { description: "Async import job accepted" },
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    409: {
      description:
        "Parts are still missing, an apply is already in progress, or the transfer was already applied",
    },
    410: {
      description: "The transfer expired and its spooled parts were deleted",
    },
    422: r.unprocessable,
  },
});

// ─── Board claim & CLI auth ───────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/board-claim/{token}",
  tags: ["access"],
  summary: "Get board claim details by token",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "post",
  path: "/api/board-claim/{token}/claim",
  tags: ["access"],
  summary: "Claim a board token",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/cli-auth/challenges/{id}",
  tags: ["access"],
  summary: "Get a CLI auth challenge",
  request: { params: z.object({ id: cliAuthChallengeIdParamSchema }) },
  responses: { 200: r.ok(), 400: r.badRequest, 404: r.notFound },
});

// ─── Invite onboarding ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/logo",
  tags: ["access"],
  summary: "Get company logo for an invite",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: { description: "Image file" }, 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/onboarding",
  tags: ["access"],
  summary: "Get onboarding data for an invite",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/onboarding.txt",
  tags: ["access"],
  summary: "Get onboarding instructions as plain text",
  request: { params: z.object({ token: z.string() }) },
  responses: {
    200: { description: "Plain text onboarding instructions" },
    404: r.notFound,
  },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/skills/index",
  tags: ["access"],
  summary: "Get skills index for an invite",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/skills/{skillName}",
  tags: ["access"],
  summary: "Get a skill by name for an invite",
  request: { params: z.object({ token: z.string(), skillName: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

registry.registerPath({
  method: "get",
  path: "/api/invites/{token}/test-resolution",
  tags: ["access"],
  summary: "Test invite token resolution",
  request: { params: z.object({ token: z.string() }) },
  responses: { 200: r.ok(), 404: r.notFound },
});

// ─── Admin ────────────────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/admin/users/{userId}/company-access",
  tags: ["admin"],
  summary: "Get company access for a user (admin)",
  request: { params: z.object({ userId: z.string() }) },
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registry.registerPath({
  method: "put",
  path: "/api/admin/users/{userId}/company-access",
  tags: ["admin"],
  summary: "Set company access for a user (admin)",
  request: {
    params: z.object({ userId: z.string() }),
    body: jsonBody(updateUserCompanyAccessSchema),
  },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/admin/users/{userId}/promote-instance-admin",
  tags: ["admin"],
  summary: "Promote a user to instance admin",
  request: { params: z.object({ userId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registry.registerPath({
  method: "post",
  path: "/api/admin/users/{userId}/demote-instance-admin",
  tags: ["admin"],
  summary: "Demote a user from instance admin",
  request: { params: z.object({ userId: z.string() }) },
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

// ─── Project workspace runtime ────────────────────────────────────────────────

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces/{workspaceId}/runtime-services/{action}",
  tags: ["projects"],
  summary: "Control a runtime service in a project workspace",
  request: {
    params: z.object({
      id: z.string(),
      workspaceId: z.string(),
      action: z.string(),
    }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registry.registerPath({
  method: "post",
  path: "/api/projects/{id}/workspaces/{workspaceId}/runtime-commands/{action}",
  tags: ["projects"],
  summary: "Run a runtime command in a project workspace",
  request: {
    params: z.object({
      id: z.string(),
      workspaceId: z.string(),
      action: z.string(),
    }),
    body: jsonBody(workspaceRuntimeControlTargetSchema),
  },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

// ─── Plugin bridge stream ─────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/plugins/{pluginId}/bridge/stream/{channel}",
  tags: ["plugins"],
  summary: "Subscribe to a plugin bridge SSE stream",
  request: { params: z.object({ pluginId: z.string(), channel: z.string() }) },
  responses: {
    200: { description: "Server-sent event stream (text/event-stream)" },
    401: r.unauthorized,
  },
});

// ─── Plugin UI static ─────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/_plugins/{pluginId}/ui/{filePath}",
  tags: ["plugins"],
  summary: "Serve plugin UI static file",
  request: { params: z.object({ pluginId: z.string(), filePath: z.string() }) },
  responses: { 200: { description: "Static file content" }, 404: r.notFound },
});

// ─── Adapter UI parser ────────────────────────────────────────────────────────

registry.registerPath({
  method: "get",
  path: "/api/adapters/{type}/ui-parser.js",
  tags: ["adapters"],
  summary: "Get adapter UI parser script",
  request: { params: z.object({ type: z.string() }) },
  responses: { 200: { description: "JavaScript file" }, 404: r.notFound },
});

// ─── Current route coverage ─────────────────────────────────────────────────

registerCurrentRoute({
  method: "get",
  path: "/api/adapters/{type}",
  tags: ["adapters"],
  summary: "Get adapter registration details",
});

registerCurrentRoute({
  method: "get",
  path: "/api/health/live-release",
  tags: ["health"],
  summary: "Is a commit live? The running commit, its live-* tag, the last recorded live start, and whether ?ref= is contained",
  responses: {
    200: r.ok(),
    400: { description: "ref is not a commit SHA or an rc-* / live-* tag" },
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/health/dev-server/restart",
  tags: ["health"],
  summary: "Request a managed dev-server restart",
  responses: {
    202: r.ok(),
    403: r.forbidden,
    404: r.notFound,
    409: { description: "Restart is not required" },
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/bootstrap/claim",
  tags: ["access"],
  summary: "Claim first instance admin from a browser session",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    404: r.notFound,
    409: { description: "Instance admin already claimed" },
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/board-api-keys",
  tags: ["access"],
  summary: "List board API keys",
  responses: { 200: r.ok(), 401: r.unauthorized },
});

registerCurrentRoute({
  method: "post",
  path: "/api/board-api-keys",
  tags: ["access"],
  summary: "Create a named board API key",
  body: createBoardApiKeySchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/board-api-keys/{keyId}",
  tags: ["access"],
  summary: "Revoke a board API key",
});

registry.registerPath({
  method: "get",
  path: "/api/companies/import/jobs/{jobId}",
  tags: ["companies"],
  summary: "Get company import job status",
  description:
    "A job is readable only by the actor that created it: the board user or the trusted Cloud " +
    "tenant identity from the async import submission. Any other caller gets the same 404 as an " +
    "unknown id. Jobs are held in memory: they are dropped a few minutes after finishing and do " +
    "not survive a server restart.",
  request: { params: z.object({ jobId: z.string() }) },
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

for (const route of [
  ["get", "/api/companies/{companyId}/search", "Search company data"],
  [
    "get",
    "/api/companies/{companyId}/search/extract",
    "Extract company search matches",
  ],
  [
    "get",
    "/api/companies/{companyId}/search/quiet-clients",
    "List open deals and leads with no recent contact",
  ],
  [
    "get",
    "/api/companies/{companyId}/search/recent-client-activity",
    "List recent client notes, calls, meetings and emails",
  ],
  [
    "get",
    "/api/companies/{companyId}/search/client-brief",
    "Brief on the organisation that best matches a name",
  ],
  [
    "get",
    "/api/companies/{companyId}/search/closing-deals",
    "List open deals and leads by expected close date",
  ],
  [
    "get",
    "/api/companies/{companyId}/search/pipeline-summary",
    "Summarise open deals per stage with value and the largest deals, optionally for one owner",
  ],
  [
    "get",
    "/api/companies/{companyId}/search/won-lost",
    "List deals won and lost lately with value and lost reasons",
  ],
  [
    "get",
    "/api/companies/{companyId}/issues/count",
    "Count issues in a company",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["companies"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/folders",
  tags: ["folders"],
  summary: "List folders for a company item kind",
  query: z.object({ kind: folderKindSchema }),
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders",
  tags: ["folders"],
  summary: "Create a folder",
  body: createFolderSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders/ensure-my",
  tags: ["folders"],
  summary: "Ensure the current user's personal skill folder exists",
  body: ensureMySkillFolderSchema,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/folders/{folderId}",
  tags: ["folders"],
  summary: "Update a folder",
  body: updateFolderSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders/items/move",
  tags: ["folders"],
  summary: "Move an item into or out of a folder",
  body: moveFolderItemSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/folders/{folderId}/move",
  tags: ["folders"],
  summary: "Move or reorder a folder",
  body: moveFolderSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/folders/{folderId}",
  tags: ["folders"],
  summary: "Delete a folder",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/cost-summary",
  tags: ["costs"],
  summary: "Get issue cost summary",
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/resource-memberships/me/documents/{documentId}",
  tags: ["resource-memberships"],
  summary: "Star or unstar a document resource",
  body: updateDocumentResourceMembershipSchema,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/resource-memberships/me/pipelines/{pipelineId}",
  tags: ["resource-memberships"],
  summary: "Pin or unpin a pipeline in the sidebar",
  body: updateDocumentResourceMembershipSchema,
});

for (const route of [
  [
    "get",
    "/api/companies/{companyId}/resource-memberships/me",
    "List current user's resource memberships",
  ],
  [
    "put",
    "/api/companies/{companyId}/resource-memberships/me/agents/{agentId}",
    "Join or leave an agent resource",
  ],
  [
    "put",
    "/api/companies/{companyId}/resource-memberships/me/projects/{projectId}",
    "Join or leave a project resource",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["resource-memberships"],
    summary: route[2],
    ...(route[0] === "put" ? { body: updateResourceMembershipSchema } : {}),
  });
}

for (const route of [
  [
    "get",
    "/api/companies/{companyId}/secret-providers/health",
    "Check configured secret providers",
  ],
  [
    "get",
    "/api/companies/{companyId}/secret-provider-configs",
    "List secret provider configurations",
  ],
  [
    "get",
    "/api/secret-provider-configs/{id}",
    "Get a secret provider configuration",
  ],
  [
    "delete",
    "/api/secret-provider-configs/{id}",
    "Delete a secret provider configuration",
  ],
  [
    "post",
    "/api/secret-provider-configs/{id}/default",
    "Set the default secret provider configuration",
  ],
  [
    "post",
    "/api/secret-provider-configs/{id}/health",
    "Check a secret provider configuration",
  ],
  ["get", "/api/secrets/{id}/usage", "Get secret usage"],
  ["get", "/api/secrets/{id}/access-events", "List secret access events"],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["secrets"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secret-provider-configs",
  tags: ["secrets"],
  summary: "Create a secret provider configuration",
  body: createSecretProviderConfigSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/secret-provider-configs/{id}",
  tags: ["secrets"],
  summary: "Update a secret provider configuration",
  body: updateSecretProviderConfigSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secret-provider-configs/discovery/preview",
  tags: ["secrets"],
  summary: "Preview secret provider discovery",
  body: secretProviderConfigDiscoveryPreviewSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secrets/remote-import/preview",
  tags: ["secrets"],
  summary: "Preview remote secret import",
  body: remoteSecretImportPreviewSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/secrets/remote-import",
  tags: ["secrets"],
  summary: "Import remote secrets",
  body: remoteSecretImportSchema,
});

for (const route of [
  ["get", "/api/skills/catalog", "List catalog skills"],
  ["get", "/api/skills/catalog/{catalogId}", "Get a catalog skill"],
  ["get", "/api/skills/catalog/{catalogId}/files", "List catalog skill files"],
  [
    "post",
    "/api/companies/{companyId}/skills/install-catalog",
    "Install a catalog skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/categories",
    "List company skill categories",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/audit",
    "Audit a company skill",
  ],
  [
    "patch",
    "/api/companies/{companyId}/skills/{skillId}",
    "Update a company skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/versions",
    "List skill versions",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/versions",
    "Create a skill version",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/versions/{versionId}",
    "Get a skill version",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/star",
    "Star a company skill",
  ],
  [
    "delete",
    "/api/companies/{companyId}/skills/{skillId}/star",
    "Unstar a company skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/fork-precheck",
    "Preview company skill fork impact",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/fork",
    "Fork a company skill",
  ],
  [
    "get",
    "/api/companies/{companyId}/skills/{skillId}/comments",
    "List skill comments",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/comments",
    "Create a skill comment",
  ],
  [
    "patch",
    "/api/companies/{companyId}/skills/{skillId}/comments/{commentId}",
    "Update a skill comment",
  ],
  [
    "delete",
    "/api/companies/{companyId}/skills/{skillId}/comments/{commentId}",
    "Delete a skill comment",
  ],
  [
    "post",
    "/api/companies/{companyId}/skills/{skillId}/reset",
    "Reset a company skill",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["skills"],
    summary: route[2],
    ...(route[0] === "post"
      ? { body: z.record(z.string(), z.unknown()).optional() }
      : {}),
  });
}

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/accepted-plan-decompositions",
  tags: ["issues"],
  summary: "List accepted plan decompositions",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/accepted-plan-decompositions",
  tags: ["issues"],
  summary: "Create accepted plan decomposition child issues",
  body: createAcceptedPlanDecompositionSchema,
});

for (const route of [
  [
    "get",
    "/api/issues/{id}/documents/{key}/annotations",
    "List document annotation threads",
  ],
  [
    "get",
    "/api/issues/{id}/documents/{key}/annotations/{threadId}",
    "Get a document annotation thread",
  ],
  ["post", "/api/issues/{id}/documents/{key}/lock", "Lock an issue document"],
  [
    "post",
    "/api/issues/{id}/documents/{key}/unlock",
    "Unlock an issue document",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["issues"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/document-links",
  tags: ["issues"],
  summary: "List documents linked into an issue from other issues",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/document-links",
  tags: ["issues"],
  summary: "Link another issue's document into this issue",
  body: createIssueDocumentLinkSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/issues/{id}/document-links/{linkId}",
  tags: ["issues"],
  summary: "Remove a linked document from an issue",
});

registerCurrentRoute({
  method: "put",
  path: "/api/issues/{id}/documents/{key}/maker",
  tags: ["issues"],
  summary: "Name the maker agent allowed to write an issue document",
  body: setIssueDocumentMakerSchema,
});

registerCurrentRoute({
  method: "put",
  path: "/api/issues/{id}/documents/{key}/approved-revision",
  tags: ["issues"],
  summary: "Mark or clear the approved revision of an issue document",
  body: setIssueDocumentApprovedRevisionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/documents/{key}/annotations",
  tags: ["issues"],
  summary: "Create a document annotation thread",
  body: createDocumentAnnotationThreadSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/documents/{key}/annotations/{threadId}/comments",
  tags: ["issues"],
  summary: "Add a document annotation comment",
  body: createDocumentAnnotationCommentSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/low-trust/promotions",
  tags: ["issues"],
  summary: "Promote quarantined low-trust output",
  body: z.object({
    sourceArtifactKind: z.enum([
      "comment",
      "document",
      "work_product",
      "issue",
    ]),
    sourceArtifactId: z.string().guid(),
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().min(1).max(8_000),
  }),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/issues/{id}/documents/{key}/annotations/{threadId}",
  tags: ["issues"],
  summary: "Update a document annotation thread",
  body: updateDocumentAnnotationThreadSchema,
});

// GRE-1146: evidence trail on issue documents.
for (const route of [
  [
    "get",
    "/api/issues/{id}/documents/{key}/evidence",
    "List a document's bullets with their source links and the missing-label check",
  ],
  [
    "get",
    "/api/issues/{id}/documents/{key}/evidence/export",
    "Export evidence notes, footnotes and source appendix for the deck (format=markdown for text)",
  ],
  [
    "delete",
    "/api/issues/{id}/documents/{key}/evidence/{bulletId}",
    "Remove one bullet's source links",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["issues"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "put",
  path: "/api/issues/{id}/documents/{key}/evidence",
  tags: ["issues"],
  summary: "Set source links and labels for document bullets, by bullet ID",
  body: upsertDocumentEvidenceSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
    422: r.unprocessable,
  },
});

for (const route of [
  [
    "get",
    "/api/routines/{id}/description/annotations",
    "List routine description annotation threads",
  ],
  [
    "get",
    "/api/routines/{id}/description/annotations/{threadId}",
    "Get a routine description annotation thread",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["routines"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations",
  tags: ["routines"],
  summary: "Create a routine description annotation thread",
  body: createDocumentAnnotationThreadSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations/{threadId}/comments",
  tags: ["routines"],
  summary: "Add a routine description annotation comment",
  body: createDocumentAnnotationCommentSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/routines/{id}/description/annotations/{threadId}",
  tags: ["routines"],
  summary: "Update a routine description annotation thread",
  body: updateDocumentAnnotationThreadSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/related-work",
  tags: ["issues"],
  summary:
    "Page one direction of an issue's related work. Issue reads carry only the first 20 rows each way plus outboundTotal and inboundTotal.",
  query: listIssueRelatedWorkQuerySchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/diagnostics/blockers",
  tags: ["issues"],
  summary: "Get blocker diagnostics for an issue",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/diagnostics/wakes",
  tags: ["issues"],
  summary: "Get wake diagnostics for an issue",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/diagnostics/subtree",
  tags: ["issues"],
  summary: "Get bounded subtree wake and blocker diagnostics for an issue",
});

registerCurrentRoute({
  method: "get",
  path: "/api/issues/{id}/recovery-actions",
  tags: ["issues"],
  summary: "List issue recovery actions",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/recovery-actions/resolve",
  tags: ["issues"],
  summary: "Resolve an issue recovery action",
  body: resolveIssueRecoveryActionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/scheduled-retry/retry-now",
  tags: ["issues"],
  summary: "Retry a scheduled issue run now",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/monitor/check-now",
  tags: ["issues"],
  summary: "Run an issue monitor check now",
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/cancel",
  tags: ["issues"],
  summary: "Cancel an issue question interaction",
  body: cancelIssueThreadInteractionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/skip",
  tags: ["issues"],
  summary: "Skip a pending issue thread interaction",
  body: skipIssueThreadInteractionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/withdraw",
  tags: ["issues"],
  summary: "Withdraw a pending issue thread interaction",
  body: withdrawIssueThreadInteractionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/interactions/{interactionId}/steps-progress",
  tags: ["issues"],
  summary: "Save which steps a person has ticked on a pending step-by-step card (request_steps)",
  body: stepsProgressSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/agent-questions",
  tags: ["issues"],
  summary: "Ask another agent in the same company a question on this task",
  body: createAgentQuestionSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/issues/{id}/agent-questions/{interactionId}/answer",
  tags: ["issues"],
  summary: "Answer a question another agent asked you on its task",
  body: answerAgentQuestionSchema,
});

for (const route of [
  ["get", "/api/routines/{id}/revisions", "List routine revisions"],
  [
    "post",
    "/api/routines/{id}/revisions/{revisionId}/restore",
    "Restore a routine revision",
  ],
  [
    "get",
    "/api/routines/{id}/description/annotations",
    "List routine description annotation threads",
  ],
  [
    "get",
    "/api/routines/{id}/description/annotations/{threadId}",
    "Get a routine description annotation thread",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["routines"],
    summary: route[2],
  });
}

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations",
  tags: ["routines"],
  summary: "Create a routine description annotation thread",
  body: createDocumentAnnotationThreadSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/routines/{id}/description/annotations/{threadId}/comments",
  tags: ["routines"],
  summary: "Add a routine description annotation comment",
  body: createDocumentAnnotationCommentSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/routines/{id}/description/annotations/{threadId}",
  tags: ["routines"],
  summary: "Update a routine description annotation thread",
  body: updateDocumentAnnotationThreadSchema,
});

const pluginLocalFolderRequestSchema = z.object({
  path: z.string().min(1),
  access: z.enum(["read", "readWrite"]).optional(),
  requiredDirectories: z.array(z.string()).optional(),
  requiredFiles: z.array(z.string()).optional(),
});

for (const route of [
  [
    "get",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders",
    "List plugin local folders",
  ],
  [
    "get",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders/{folderKey}/status",
    "Get plugin local folder status",
  ],
  [
    "post",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders/{folderKey}/validate",
    "Validate a plugin local folder",
  ],
  [
    "put",
    "/api/plugins/{pluginId}/companies/{companyId}/local-folders/{folderKey}",
    "Save a plugin local folder",
  ],
] as const) {
  registerCurrentRoute({
    method: route[0],
    path: route[1],
    tags: ["plugins"],
    summary: route[2],
    ...(route[0] === "post" || route[0] === "put"
      ? { body: pluginLocalFolderRequestSchema }
      : {}),
  });
}

// --- Connection intents ------------------------------------------------------

registerCurrentRoute({
  method: "post",
  path: "/api/mcp/project-tools",
  tags: ["projects"],
  summary: "Call project and task tools through the active task run's MCP transport",
  body: z.object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string(), z.number()]).nullable().optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/mcp/memory-tools",
  tags: ["memory"],
  summary: "Call memory_recall, memory_contribute, memory_get and memory_link through the active task run's MCP transport; 404 while memory is off",
  body: z.object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string(), z.number()]).nullable().optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/mcp/memory-tools",
  tags: ["memory"],
  summary: "Refuse an MCP SSE stream request: the memory tools endpoint is POST only",
  responses: { 405: r.mcpNoSseStream },
});

registerCurrentRoute({
  method: "get",
  path: "/api/mcp/project-tools",
  tags: ["projects"],
  summary: "Refuse an MCP SSE stream request: the project tools endpoint is POST only",
  responses: { 405: r.mcpNoSseStream },
});

registerCurrentRoute({
  method: "post",
  path: "/runtime-tools/github/credentials",
  tags: ["connection-intents"],
  summary:
    "Resolve operation credentials using a run capability with github_credentials scope; browser sessions are rejected",
  responses: {
    200: r.ok(),
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/mcp/runtime-tools",
  tags: ["connection-intents"],
  summary: "Validate the runtime tools token, then refuse an MCP SSE stream request: the endpoint is POST only",
  responses: {
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    405: r.mcpNoSseStream,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/mcp/runtime-tools",
  tags: ["connection-intents"],
  summary: "Call the heartbeat-bound runtime tools MCP endpoint",
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/runtime-tools/connections/search",
  tags: ["connection-intents"],
  summary: "Search connections available to the active heartbeat run",
  body: connectionsSearchInputSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/runtime-tools/connections/request",
  tags: ["connection-intents"],
  summary: "Request a connection for the active heartbeat run",
  body: connectionRequestInputSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/connection-intents/{interactionId}/setup-options",
  tags: ["connection-intents"],
  summary: "Get setup options for an addressed connection request",
});

registerCurrentRoute({
  method: "post",
  path: "/api/connection-intents/{interactionId}/phase",
  tags: ["connection-intents"],
  summary: "Update the setup phase for an addressed connection request",
  body: z
    .object({
      phase: z.enum(["requested", "authorizing", "needs_retry"]),
    })
    .strict(),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/connection-intents/{interactionId}/complete",
  tags: ["connection-intents"],
  summary: "Complete an addressed connection request",
  body: completeConnectionIntentSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/connection-intents/{interactionId}/decline",
  tags: ["connection-intents"],
  summary: "Decline an addressed connection request",
  body: declineConnectionIntentSchema,
});

// --- AI runtime connections -------------------------------------------------

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections",
  tags: ["ai-connections"],
  summary: "List available AI connections and personal defaults",
  query: z.object({ agentId: z.string().uuid().optional() }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections",
  tags: ["ai-connections"],
  summary: "Validate and connect an AI API key, or reconnect its existing grant",
  body: createAiConnectionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/ai-connections/default",
  tags: ["ai-connections"],
  summary: "Set the signed-in owner’s personal AI default",
  body: z.object({ grantId: z.string().uuid() }),
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections/{connectionId}/active-runs",
  tags: ["ai-connections"],
  summary: "List active runs attributed to an AI connection",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-connections/login/{sessionId}",
  tags: ["ai-connections"],
  summary: "Get the connection saved by an owned completed login",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// --- Teams of people and AI access ------------------------------------------

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/member-teams",
  tags: ["ai-connections"],
  summary: "List the company's teams of people",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/member-teams",
  tags: ["ai-connections"],
  summary: "Create a team of people",
  body: createMemberTeamSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/member-teams/{teamId}",
  tags: ["ai-connections"],
  summary: "Rename a team or replace its people",
  body: updateMemberTeamSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/member-teams/{teamId}",
  tags: ["ai-connections"],
  summary: "Delete a team of people",
  responses: { 204: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/ai-access",
  tags: ["ai-connections"],
  summary: "Show which AI account each member's agent runs use",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

// --- Tool access -------------------------------------------------------------

registerCurrentRoute({ method: "post", path: "/api/agents/me/tool-connections", tags: ["tool-access"],
  summary: "Save a credential-free personal remote MCP draft for the responsible user",
  body: delegatedToolConnectionCreateSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound } });
registerCurrentRoute({ method: "get", path: "/api/agents/me/tool-connections/{connectionId}", tags: ["tool-access"],
  summary: "Read personal tool connection metadata without credentials" });
registerCurrentRoute({ method: "patch", path: "/api/agents/me/tool-connections/{connectionId}", tags: ["tool-access"],
  summary: "Rename an authorized personal tool connection", body: delegatedToolConnectionConfigureSchema });
registerCurrentRoute({ method: "post", path: "/api/agents/me/tool-connections/{connectionId}/reconnect", tags: ["tool-access"],
  summary: "Request responsible-user reconnection of a personal tool connection" });
registerCurrentRoute({ method: "post", path: "/api/agents/me/tool-connections/{connectionId}/installs/{targetAgentId}", tags: ["tool-access"],
  summary: "Install an authorized personal tool connection on one named agent" });

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/gallery",
  tags: ["tool-access"],
  summary: "List tool app gallery entries",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/apps/{galleryKey}/preflight",
  tags: ["tool-access"],
  summary:
    "Inspect a curated app's public MCP and OAuth metadata without credentials or registration",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/apps/connect",
  tags: ["tool-access"],
  summary: "Create a draft app connection from gallery input",
  body: connectToolAppSchema,
  responses: {
    200: r.ok(),
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/apps/{connectionId}/finish",
  tags: ["tool-access"],
  summary: "Finish a gallery app connection and profile setup",
  body: finishToolAppSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/apps/{connectionId}/finalize-oauth-access",
  tags: ["tool-access"],
  summary: "Choose personal or company-wide access after OAuth sign-in",
  body: finalizeOAuthAccessSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/apps/attention",
  tags: ["tool-access"],
  summary: "List tool apps needing attention",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/agent-access",
  tags: ["tool-access"],
  summary: "List what each agent can reach and what needs attention",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/action-requests",
  tags: ["tool-access"],
  summary: "List pending tool action requests",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/examples",
  tags: ["tool-access"],
  summary: "List installable tool examples",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/examples/{id}/install",
  tags: ["tool-access"],
  summary: "Install a safe tool example",
  responses: {
    200: r.ok(),
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/examples/{id}/smoke",
  tags: ["tool-access"],
  summary: "Run tool example governance smoke checks",
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/applications",
  tags: ["tool-access"],
  summary: "List tool applications",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/applications",
  tags: ["tool-access"],
  summary: "Create a tool application",
  body: createToolApplicationSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-applications/{applicationId}",
  tags: ["tool-access"],
  summary: "Update a tool application",
  body: updateToolApplicationSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-applications/{applicationId}",
  tags: ["tool-access"],
  summary: "Delete a tool application",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/connections",
  tags: ["tool-access"],
  summary: "List tool connections",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/connections",
  tags: ["tool-access"],
  summary: "Create a tool connection",
  body: createToolConnectionSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}",
  tags: ["tool-access"],
  summary: "Get a tool connection",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/connections/{connectionId}/start-authorization",
  tags: ["tool-access"],
  summary: "Start user authorization for a tool connection",
  body: startConnectionAuthorizationSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/agents/me/connections/{connectionId}/start-authorization",
  tags: ["tool-access"],
  summary: "Start user authorization for an agent tool connection",
  body: startConnectionAuthorizationSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/grants",
  tags: ["tool-access"],
  summary: "List tool connection grants",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/grants/installations",
  tags: ["tool-access"],
  summary: "Add an installation grant to a tool connection",
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}/delegations",
  tags: ["tool-access"],
  summary: "Delegate a personal tool connection grant to an agent",
  body: createConnectionGrantDelegationSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}/delegations/{delegationId}",
  tags: ["tool-access"],
  summary: "Revoke a personal tool connection grant delegation",
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}",
  tags: ["tool-access"],
  summary: "Revoke a tool connection grant",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/usage",
  tags: ["tool-access"],
  summary: "Get tool connection usage",
});

registerCurrentRoute({
  method: "put",
  path: "/api/tool-connections/{connectionId}/grants/{grantId}/members",
  tags: ["tool-access"],
  summary: "Replace the member audience of a tool connection grant",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/railway/ssh",
  tags: ["tool-access"],
  summary: "Prepare, enable, or remove a Railway container SSH key",
  body: configureRailwaySshSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/installs",
  tags: ["tool-access"],
  summary: "List tool connection installs",
});

registerCurrentRoute({
  method: "put",
  path: "/api/tool-connections/{connectionId}/installs",
  tags: ["tool-access"],
  summary: "Sync tool connection installs",
  body: putToolConnectionInstallsSchema,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-connections/{connectionId}",
  tags: ["tool-access"],
  summary: "Update a tool connection",
  body: updateToolConnectionSchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-connections/{connectionId}",
  tags: ["tool-access"],
  summary: "Archive a tool connection",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/reenable-after-pause",
  tags: ["tool-access"],
  summary: "Turn back on a connection a company pause turned off; it runs a health check first and stays off if that fails (creator or connection manager)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/client-metadata",
  tags: ["tool-access"],
  summary: "Get this deployment's OAuth Client ID Metadata Document (public; no company or secret data)",
  responses: { 200: r.ok() },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/health-check",
  tags: ["tool-access"],
  summary: "Run a tool connection health check",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/reconnect",
  tags: ["tool-access"],
  summary: "Reconnect a tool app with replacement credentials",
  body: reconnectToolAppSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/catalog/refresh",
  tags: ["tool-access"],
  summary: "Refresh a tool connection catalog",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/catalog",
  tags: ["tool-access"],
  summary: "List a tool connection catalog",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/activity",
  tags: ["tool-access"],
  summary: "List tool connection activity",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/test-agents",
  tags: ["tool-access"],
  summary: "List agents available for tool connection test calls",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/test-agents/{agentId}/access",
  tags: ["tool-access"],
  summary: "Summarize one agent's effective access to a tool connection",
});

// "Test as agent" (GRE-341). Mirrors ToolConnectionAgentCheckResult in
// @greatstone/shared. A failed check is still a 200 with ok: false.
const toolConnectionAgentCheckResultSchema = z
  .object({
    ok: z.boolean(),
    reason: z
      .enum([
        "no_access",
        "no_grant",
        "expired_token",
        "scope_missing",
        "service_error",
      ])
      .nullable(),
    code: z.string().nullable(),
    message: z.string(),
    agentId: z.string(),
    connectionId: z.string(),
    grantKind: z.enum(["organization", "user", "agent"]).nullable(),
    access: z
      .object({
        toolCount: z.number().int().nonnegative(),
        allowedCount: z.number().int().nonnegative(),
        askFirstCount: z.number().int().nonnegative(),
        offCount: z.number().int().nonnegative(),
      })
      .strict(),
    checkedAt: z.string().datetime(),
  })
  .strict();

registry.registerPath({
  method: "post",
  path: "/api/tool-connections/{connectionId}/test-agents/{agentId}/check",
  tags: ["tool-access"],
  summary: "Check a tool connection with one agent's access",
  description:
    "Board actors only, with tools:use or tools:manage_connections in the connection's " +
    "company and permission to assign work to the agent. Resolves the agent's tool " +
    "profile, policies, grant and credential, then runs one read-only tools/list probe " +
    "with that credential. Starts no run, calls no model, and does not save the result " +
    "as the connection's health. A failed check returns 200 with ok: false and a reason. " +
    "No request body.",
  request: {
    params: z.object({ connectionId: z.string(), agentId: z.string() }),
  },
  responses: {
    200: r.ok(toolConnectionAgentCheckResultSchema),
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: {
      description: "AI connections are checked from the AI account, not as an agent",
      content: { "application/json": { schema: ErrorSchema } },
    },
    501: {
      description: "Tool gateway service is not configured",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-connections/{connectionId}/test-calls",
  tags: ["tool-access"],
  summary: "Run a tool connection test call",
  body: toolConnectionTestCallSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
    501: r.ok(),
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-connections/{connectionId}/test-calls/{actionRequestId}",
  tags: ["tool-access"],
  summary: "Get a tool connection test call status",
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    501: r.ok(),
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tools/oauth/{connectionId}/start",
  tags: ["tool-access"],
  summary: "Start OAuth sign-in for a tool connection",
  body: startToolOAuthSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/callback",
  tags: ["tool-access"],
  summary: "Handle a tool app OAuth callback, or pass it to the phone app from a signed-out browser",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/cloud-connector/callback",
  tags: ["tool-access"],
  summary: "Handle a brokered cloud connector OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/paperclip-id/callback",
  tags: ["tool-access"],
  summary: "Handle a legacy brokered GS Agentic Manager ID OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/cloud-connector/enrollment",
  tags: ["tool-access"],
  summary: "Get cloud connector enrolment status",
});

registerCurrentRoute({
  method: "post",
  path: "/api/tools/oauth/cloud-connector/enrollment",
  tags: ["tool-access"],
  summary: "Start cloud connector enrolment",
  body: z
    .object({ companyId: z.string().min(1), label: z.string().optional() })
    .strict(),
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/oauth/cloud-connector/enrollment-callback",
  tags: ["tool-access"],
  summary: "Complete cloud connector enrolment",
  query: z
    .object({
      enrollment_id: z.string().min(1),
      approval_code: z.string().min(1),
      state: z.string().min(1),
    })
    .strict(),
});

registerCurrentRoute({
  method: "get",
  path: "/api/tools/vercel-connect/callback",
  tags: ["tool-access"],
  summary: "Handle a managed Vercel Connect OAuth callback",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/profiles",
  tags: ["tool-access"],
  summary: "List tool access profiles with entries and bindings",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/profiles",
  tags: ["tool-access"],
  summary: "Create a tool access profile",
  body: createToolProfileWithEntriesSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/profiles/effective/agents/{agentId}",
  tags: ["tool-access"],
  summary: "Resolve effective tool access profiles for an agent",
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-profiles/{profileId}/new-tools",
  tags: ["tool-access"],
  summary: "List new catalog tools pending profile review",
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-profiles/{profileId}",
  tags: ["tool-access"],
  summary: "Update a tool access profile",
  body: updateToolProfileWithEntriesSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-profiles/{profileId}/duplicate",
  tags: ["tool-access"],
  summary: "Duplicate a tool access profile",
  body: duplicateToolProfileSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-profiles/{profileId}",
  tags: ["tool-access"],
  summary: "Delete a tool access profile",
  body: deleteToolProfileSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-profiles/{profileId}/new-tools/review",
  tags: ["tool-access"],
  summary: "Review new catalog tools for a profile",
  body: reviewToolProfileNewToolsSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-profiles/{profileId}/entries",
  tags: ["tool-access"],
  summary: "Create a tool access profile entry",
  body: createToolProfileEntryForProfileSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-profile-entries/{entryId}",
  tags: ["tool-access"],
  summary: "Update a tool access profile entry",
  body: updateToolProfileEntrySchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/tool-profile-entries/{entryId}",
  tags: ["tool-access"],
  summary: "Delete a tool access profile entry",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/profiles/{profileId}/bind",
  tags: ["tool-access"],
  summary:
    "Bind a tool access profile to a company, agent, project, routine, or issue",
  body: createToolProfileBindingForProfileSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/profiles/{profileId}/unbind",
  tags: ["tool-access"],
  summary:
    "Unbind a tool access profile from a company, agent, project, routine, or issue",
  body: unbindToolProfileBindingSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/runtime-slots",
  tags: ["tool-access"],
  summary: "List MCP runtime slots",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/runtime-slots/{id}/stop",
  tags: ["tool-access"],
  summary: "Stop a local stdio MCP runtime slot",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/runtime-slots/{id}/restart",
  tags: ["tool-access"],
  summary: "Restart a local stdio MCP runtime slot",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/runtime-health",
  tags: ["tool-access"],
  summary: "Summarize MCP runtime health and alert recommendations",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/runs/{runId}/decisions",
  tags: ["tool-access"],
  summary: "Get governed tool decisions for a run transcript",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/trust-rules",
  tags: ["tool-access"],
  summary: "List tool trust rules",
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/policies",
  tags: ["tool-access"],
  summary: "List tool policies",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policies/reorder",
  tags: ["tool-access"],
  summary: "Reorder tool policies",
  body: reorderToolPoliciesSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policies",
  tags: ["tool-access"],
  summary: "Create a tool policy",
  body: createToolPolicySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policies/{policyId}/duplicate",
  tags: ["tool-access"],
  summary: "Duplicate a tool policy",
  body: duplicateToolPolicySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/tools/policies/{policyId}",
  tags: ["tool-access"],
  summary: "Update a tool policy",
  body: updateToolPolicySchema,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/tools/policies/{policyId}",
  tags: ["tool-access"],
  summary: "Delete a tool policy",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/action-requests/{actionRequestId}/trust-rule",
  tags: ["tool-access"],
  summary: "Create a tool trust rule from an action request",
  body: createToolTrustRuleFromActionRequestSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/trust-rules/{policyId}/revoke",
  tags: ["tool-access"],
  summary: "Revoke a tool trust rule",
  body: revokeToolTrustRuleSchema,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/stdio-templates",
  tags: ["tool-access"],
  summary: "List approved stdio MCP templates",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/stdio-templates",
  tags: ["tool-access"],
  summary: "Create an approved stdio MCP template",
  body: createToolStdioCommandTemplateSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/stdio-templates/{templateId}/disable",
  tags: ["tool-access"],
  summary: "Disable an approved stdio MCP template",
  body: disableToolStdioCommandTemplateSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/mcp/import-json",
  tags: ["tool-access"],
  summary: "Preview MCP JSON import",
  body: importMcpJsonSchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/policy/test",
  tags: ["tool-access"],
  summary: "Test tool policy decision",
  body: toolPolicyTestRequestSchema,
});

// --- Tool gateway ------------------------------------------------------------

const toolGatewaySessionSchema = z.object({
  companyId: z.string().optional(),
  agentId: z.string().optional(),
  runId: z.string().optional(),
  issueId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  ttlMs: z.number().int().positive().optional(),
});

const toolGatewayCallSchema = z.object({
  tool: z.string(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  timeoutMs: z.number().int().positive().optional(),
  approvedActionRequestId: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

const toolGatewayCompanyQuerySchema = z.object({
  companyId: z.string().optional(),
});
const toolGatewayCompanyBodySchema = z
  .object({
    companyId: z.string(),
  })
  .passthrough();

const mcpGatewayProtocolSchema = z.record(z.string(), z.unknown());

registerCurrentRoute({
  method: "get",
  path: "/mcp/gateways/{gatewayPublicId}",
  tags: ["tool-gateway"],
  summary: "Refuse an MCP SSE stream request: the public gateway endpoint is POST only",
  responses: { 405: r.mcpNoSseStream },
});

registerCurrentRoute({
  method: "post",
  path: "/mcp/gateways/{gatewayPublicId}",
  tags: ["tool-gateway"],
  summary: "Handle MCP gateway protocol requests by public id",
  body: mcpGatewayProtocolSchema,
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: r.ok(),
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/tools/gateways",
  tags: ["tool-gateway"],
  summary: "List named MCP gateways",
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/tools/gateways",
  tags: ["tool-gateway"],
  summary: "Create a named MCP gateway",
  body: createToolMcpGatewaySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/tool-gateway/gateways/{gatewayId}",
  tags: ["tool-gateway"],
  summary: "Update a named MCP gateway",
  body: toolGatewayCompanyBodySchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/gateways/{gatewayId}/tokens",
  tags: ["tool-gateway"],
  summary: "Create a named MCP gateway token",
  body: toolGatewayCompanyBodySchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/gateway-tokens/{tokenId}/revoke",
  tags: ["tool-gateway"],
  summary: "Revoke a named MCP gateway token",
  body: toolGatewayCompanyQuerySchema.required({ companyId: true }),
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/gateways/{gatewayId}/mcp",
  tags: ["tool-gateway"],
  summary: "Refuse an MCP SSE stream request: the named gateway endpoint is POST only",
  responses: { 405: r.mcpNoSseStream },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/gateways/{gatewayId}/mcp",
  tags: ["tool-gateway"],
  summary: "Handle named MCP gateway protocol requests",
  body: mcpGatewayProtocolSchema,
  responses: {
    200: r.ok(),
    202: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
    429: r.ok(),
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/sessions",
  tags: ["tool-gateway"],
  summary: "Create a tool gateway session",
  body: toolGatewaySessionSchema,
  responses: {
    201: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/sessions/{sessionId}/revoke",
  tags: ["tool-gateway"],
  summary: "Revoke a tool gateway session",
  body: toolGatewayCompanyQuerySchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/tools",
  tags: ["tool-gateway"],
  summary: "List tools available to a gateway session",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/tools/call",
  tags: ["tool-gateway"],
  summary: "Execute a tool through the gateway",
  body: toolGatewayCallSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/action-requests/{id}/approve",
  tags: ["tool-gateway"],
  summary: "Approve a deferred tool gateway action request",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/action-requests/{id}/decline",
  tags: ["tool-gateway"],
  summary: "Decline a deferred tool gateway action request",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/runtime-slots",
  tags: ["tool-gateway"],
  summary: "List gateway runtime slots",
  query: toolGatewayCompanyQuerySchema,
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/runtime-slots/{slotId}/stop",
  tags: ["tool-gateway"],
  summary: "Stop a gateway runtime slot",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "post",
  path: "/api/tool-gateway/runtime-slots/{slotId}/restart",
  tags: ["tool-gateway"],
  summary: "Restart a gateway runtime slot",
  query: toolGatewayCompanyQuerySchema,
  body: z.object({ companyId: z.string().optional() }),
});

registerCurrentRoute({
  method: "get",
  path: "/api/tool-gateway/audit",
  tags: ["tool-gateway"],
  summary: "List tool gateway audit events",
  query: z.object({
    companyId: z.string().optional(),
    limit: z.number().int().positive().optional(),
    app: z.string().optional(),
    agent: z.string().optional(),
    outcome: z.string().optional(),
    window: z.enum(["1h", "24h", "7d", "30d"]).optional(),
    search: z.string().optional(),
    cursor: z.string().optional(),
  }),
});

// ─── Pipelines: typed fields, case contacts, project links, client files ─────
// Reads need pipeline or case access; changes also need Work cases (or
// Administer for fields). Agents with the same grants may call them.

const pipelineReadResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };
const pipelineCreateResponses = { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };

registerCurrentRoute({
  method: "get",
  path: "/api/pipelines/{pipelineId}/fields",
  tags: ["pipelines"],
  summary: "List a pipeline's typed fields; archived ones only with includeArchived",
  query: listPipelineFieldsQuerySchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/pipelines/{pipelineId}/fields",
  tags: ["pipelines"],
  summary: "Add a typed field to a pipeline (pipeline writers)",
  body: createPipelineFieldSchema,
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/pipelines/{pipelineId}/fields/{fieldId}",
  tags: ["pipelines"],
  summary: "Edit, archive or restore a pipeline's typed field; fields are never deleted (pipeline writers)",
  body: updatePipelineFieldSchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/project-links",
  tags: ["pipelines"],
  summary: "List the projects linked to a pipeline case, with their goals; only projects the caller may read",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/project-links",
  tags: ["pipelines"],
  summary: "Link a project in the case's own company to a pipeline case (Work cases); 409 when already linked",
  body: createProjectLinkSchema,
  responses: { ...pipelineCreateResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/cases/{caseId}/project-links/{projectId}",
  tags: ["pipelines"],
  summary: "Unlink a project from a pipeline case (Work cases)",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/projects/{id}/pipeline-cases",
  tags: ["pipelines"],
  summary: "List the live pipeline cases a project is linked to, with pipeline and stage",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/contacts",
  tags: ["pipelines"],
  summary: "List the contacts on a pipeline case",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/contacts",
  tags: ["pipelines"],
  summary: "Add a contact to a pipeline case (Work cases)",
  body: createCaseContactSchema,
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/cases/{caseId}/contacts/{contactId}",
  tags: ["pipelines"],
  summary: "Edit a contact on a pipeline case (Work cases)",
  body: updateCaseContactSchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/cases/{caseId}/contacts/{contactId}",
  tags: ["pipelines"],
  summary: "Remove a contact from a pipeline case (Work cases)",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/files",
  tags: ["pipelines"],
  summary: "List a client's files on a pipeline case: evidence and deliverables, with a name search",
  query: clientFilesSearchSchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/evidence",
  tags: ["pipelines"],
  summary: "List the evidence (the client's own material) filed on a pipeline case",
  query: clientFilesSearchSchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/evidence/candidates",
  tags: ["pipelines"],
  summary: "List files that could be filed as evidence on a pipeline case",
  query: clientFilesSearchSchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/evidence",
  tags: ["pipelines"],
  summary: "File evidence on a pipeline case (Work cases, and read access to the source task)",
  body: createClientEvidenceSchema,
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/evidence/upload",
  tags: ["pipelines"],
  summary:
    "Upload a file straight onto a pipeline case as evidence (Work cases). multipart/form-data: a `file` field, " +
    "with optional `title`, `note`, `stageId` (a stage on the case's own pipeline) and `requestId` (a document " +
    "request this file meets)",
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/evidence/{evidenceId}/content",
  tags: ["pipelines"],
  summary: "Get the file behind an uploaded evidence item; ?download=1 asks for a download",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/document-requests",
  tags: ["pipelines"],
  summary:
    "Ask the client for documents at one stage (Work cases). Titles the stage already asks for are skipped",
  body: createClientDocumentRequestsSchema,
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/document-requests/standard",
  tags: ["pipelines"],
  summary: "Add a stage's standard document list (stage config `requestedDocuments`) to the client (Work cases)",
  body: addStandardClientDocumentRequestsSchema,
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/cases/{caseId}/document-requests/{requestId}",
  tags: ["pipelines"],
  summary: "Remove a document request from a client (Work cases)",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/engagement/pack",
  tags: ["pipelines"],
  summary:
    "Upload the engagement pack sent to the client (board only). multipart/form-data: a `file` field. The file is " +
    "filed in the client's evidence and the pack is marked sent; refused while the NDA is required",
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/engagement/acceptance",
  tags: ["pipelines"],
  summary:
    "Upload the client's signed acceptance of the engagement pack (board only). multipart/form-data: a `file` " +
    "field. The file is filed in the client's evidence and the pack is marked accepted",
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/nda/signed",
  tags: ["pipelines"],
  summary:
    "Upload a client's signed NDA (board only). multipart/form-data: a `file` field. The file is filed in the " +
    "client's evidence and the NDA is marked accepted",
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/cases/{caseId}/evidence/{evidenceId}",
  tags: ["pipelines"],
  summary: "Remove evidence from a pipeline case (Work cases)",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/crm-history",
  tags: ["pipelines"],
  summary: "Get the CRM history filed on a client case: activities, notes, calls, emails, stage changes and files",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/journey",
  tags: ["pipelines"],
  summary: "Get a client's journey by stage: each stage's templates and the deliverables filed under it",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/portal",
  tags: ["pipelines"],
  summary: "Get the portal view of a client's journey: client-facing final deliverables of completed stages, outcome fields only",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/journey/deliverables",
  tags: ["pipelines"],
  summary: "File a deliverable under a stage of a client's journey (Work cases)",
  body: createClientJourneyDeliverableSchema,
  responses: pipelineCreateResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/cases/{caseId}/journey/deliverables/{linkId}",
  tags: ["pipelines"],
  summary: "Move or flag a deliverable filed under a journey stage (Work cases)",
  body: updateClientJourneyDeliverableSchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/cases/{caseId}/journey/deliverables/{linkId}",
  tags: ["pipelines"],
  summary: "Remove a deliverable from a journey stage (Work cases)",
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/client-files",
  tags: ["pipelines"],
  summary: "List client files by client (caseId) or by project (projectId), with a name search",
  query: clientFilesQuerySchema,
  responses: pipelineReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/pipeline-access",
  tags: ["pipelines"],
  summary: "Get the pipeline access matrix and the viewer's own pipeline write rights",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/pipeline-access/agents/{agentId}",
  tags: ["pipelines"],
  summary: "Set an agent's pipeline access level (board users with users:manage_permissions)",
  body: setAgentPipelineLevelSchema,
  responses: pipelineReadResponses,
});

// ─── Organisations (CRM) ──────────────────────────────────────────────────────
// Everyone in the company reads; writers need Work cases. Pipelines must be enabled.

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/organisations",
  tags: ["organisations"],
  summary: "List the company's organisations, with a search and status filter; with limit, one page of { items, nextCursor }; view=summary keeps only the list fields",
  query: listOrganisationsQuerySchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/organisations/counts",
  tags: ["organisations"],
  summary: "How many organisations match the list filters (not status), in all and by status",
  query: organisationCountsQuerySchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations",
  tags: ["organisations"],
  summary: "Create an organisation (Work cases)",
  body: createOrganisationSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/import/pipedrive",
  tags: ["organisations"],
  summary: "Import organisations, people, pipelines and every deal from a Pipedrive connection, read only (company owners); 409 while an import runs",
  body: importOrganisationsFromPipedriveSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
    502: { description: "Pipedrive error", content: { "application/json": { schema: ErrorSchema } } },
    503: { description: "Pipedrive rate limit reached", content: { "application/json": { schema: ErrorSchema } } },
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/import/pipedrive-export",
  tags: ["organisations"],
  summary: "Import Pipedrive export files (organisations, people, deals, activities) without an API key (company owners); 409 while an import runs",
  body: importPipedriveExportSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/import/hubspot-export",
  tags: ["organisations"],
  summary: "Import HubSpot export files (companies, contacts, deals) without an API key (company owners); 409 while an import runs",
  body: importHubspotExportSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/import/notion",
  tags: ["organisations"],
  summary: "Preview or import client notes from a Notion export's Markdown pages without a Notion key (company owners); 409 while an import runs",
  body: importNotionSchema,
  responses: {
    200: r.ok(),
    400: r.badRequest,
    401: r.unauthorized,
    403: r.forbidden,
    409: r.conflict,
    422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/organisations/{organisationId}",
  tags: ["organisations"],
  summary: "Get an organisation with its contacts",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/organisations/{organisationId}/history",
  tags: ["organisations"],
  summary: "Get an organisation's change history",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/organisation-contacts",
  tags: ["organisations"],
  summary: "Search people across every organisation (q, two characters or more)",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/organisation-contacts/unassigned",
  tags: ["organisations"],
  summary: "List people with no organisation (CRM imports)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/crm-products",
  tags: ["organisations"],
  summary: "List the CRM product catalogue with the deals each product is on",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/crm-files/{fileId}/content",
  tags: ["organisations"],
  summary: "Download a file copied from a CRM import",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/organisations/{organisationId}",
  tags: ["organisations"],
  summary: "Edit an organisation (Work cases)",
  body: updateOrganisationSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/{organisationId}/archive",
  tags: ["organisations"],
  summary: "Archive an organisation (Work cases)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/organisations/{organisationId}/website-link",
  tags: ["organisations"],
  summary: "Link an organisation to its website organisation, or clear the link with null (Work cases, website view)",
  body: setOrganisationWebsiteLinkSchema,
  responses: {
    200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound,
    409: r.conflict, 422: r.unprocessable,
  },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/{organisationId}/contacts",
  tags: ["organisations"],
  summary: "Add a contact to an organisation (Work cases)",
  body: createOrganisationContactSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/organisations/{organisationId}/contacts/{contactId}",
  tags: ["organisations"],
  summary: "Edit an organisation's contact (Work cases)",
  body: updateOrganisationContactSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/{organisationId}/contacts/{contactId}/archive",
  tags: ["organisations"],
  summary: "Archive an organisation's contact (Work cases)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/organisations/{organisationId}/timeline",
  tags: ["organisations"],
  summary: "Write a call, meeting or note on an organisation's timeline (Work cases)",
  body: createOrganisationTimelineEntrySchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/organisations/{organisationId}/timeline/{entryId}",
  tags: ["organisations"],
  summary: "Remove a timeline entry written in GSAM; entries from a CRM import stay (Work cases)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// ─── CRM sync ─────────────────────────────────────────────────────────────────
// Reads for anyone in the company (another company's ids answer 404). Binding
// changes and conflict decisions are board users; agents with Work cases may
// propose resolutions and suggest changes. Pipelines must be enabled.

const crmSyncResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/crm-sync/bindings",
  tags: ["crm-sync"],
  summary: "List the company's CRM sync bindings",
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/crm-sync/bindings",
  tags: ["crm-sync"],
  summary: "Bind a CRM container to a pipeline with a field map (board users)",
  body: createCrmSyncBindingSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/crm-sync/bindings/{bindingId}",
  tags: ["crm-sync"],
  summary: "Get a CRM sync binding",
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/crm-sync/bindings/{bindingId}",
  tags: ["crm-sync"],
  summary: "Change a CRM sync binding's direction or status (board users)",
  body: updateCrmSyncBindingSchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/crm-sync/bindings/{bindingId}",
  tags: ["crm-sync"],
  summary: "Delete a CRM sync binding and dismiss its open conflicts (board users)",
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/crm-sync/bindings/{bindingId}/field-map",
  tags: ["crm-sync"],
  summary: "Get a CRM sync binding's field map",
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/crm-sync/bindings/{bindingId}/field-map",
  tags: ["crm-sync"],
  summary: "Replace a CRM sync binding's field map (board users)",
  body: replaceCrmSyncFieldMapSchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/crm-sync/bindings/{bindingId}/sync",
  tags: ["crm-sync"],
  summary: "Queue a sync run for a binding now (board users)",
  body: runCrmSyncBindingSchema,
  responses: { 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/crm-sync/bindings/{bindingId}/events",
  tags: ["crm-sync"],
  summary: "List a CRM sync binding's events, newest first",
  query: listCrmSyncEventsQuerySchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/crm-sync/conflicts",
  tags: ["crm-sync"],
  summary: "List the company's CRM sync conflicts and suggestions (open by default)",
  query: listCrmSyncConflictsQuerySchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/crm-sync/conflicts/{conflictId}/resolve",
  tags: ["crm-sync"],
  summary: "Resolve a CRM sync conflict (a person with Administer on the bound pipeline)",
  body: resolveCrmSyncConflictSchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/crm-sync/conflicts/{conflictId}/accept-proposal",
  tags: ["crm-sync"],
  summary: "Accept the proposed resolution of a CRM sync conflict (a person with Administer on the bound pipeline)",
  body: acceptCrmSyncConflictProposalSchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/crm-sync/conflicts/{conflictId}/propose",
  tags: ["crm-sync"],
  summary: "Propose a resolution for a CRM sync conflict without changing either side (Work cases; agents too)",
  body: proposeCrmSyncConflictResolutionSchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/crm-sync/conflicts/{conflictId}/dismiss",
  tags: ["crm-sync"],
  summary: "Dismiss a CRM sync conflict (Administer), or withdraw your own suggestion",
  body: dismissCrmSyncConflictSchema,
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{caseId}/crm-sync/suggestions",
  tags: ["crm-sync"],
  summary: "Suggest a change to a CRM-owned field of a case; it waits for a person before write-back (Work cases; agents too)",
  body: createCrmSyncSuggestionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/crm-sync/links",
  tags: ["crm-sync"],
  summary: "List a case's links to CRM records",
  responses: crmSyncResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/cases/{caseId}/crm-sync/status",
  tags: ["crm-sync"],
  summary: "Get a case's CRM sync status",
  responses: crmSyncResponses,
});

// ─── Team chats (direct messages and group chats) ────────────────────────────
// Board users only. Members (and company owners) read and manage a chat;
// messages use the issue comment routes. enableTeamChat gates every route.

const teamChatResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/chats",
  tags: ["team-chats"],
  summary: "List the caller's agent chats with the newest message preview and unread counts",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

// A chat by its own id (GRE-8959). Its messages, cards and files still use the
// issue routes. Only the owner archives; admins read other people's chats.
registerCurrentRoute({
  method: "get",
  path: "/api/chats/{chatId}",
  tags: ["team-chats"],
  summary: "Get a chat by its id, with its title for the caller, the caller's access and its backing issue",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/chats/{chatId}",
  tags: ["team-chats"],
  summary: "Archive or bring back your own chat with an agent; cards stay open",
  body: updateChatSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/team-chats",
  tags: ["team-chats"],
  summary: "List the caller's direct messages and group chats with members and unread counts",
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/team-chats",
  tags: ["team-chats"],
  summary: "Start a group chat with people and agents",
  body: createTeamChatSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/team-chats/direct",
  tags: ["team-chats"],
  summary: "Open the direct message with one person, reusing an existing one",
  body: createDirectMessageSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/team-chats/{id}",
  tags: ["team-chats"],
  summary: "Get one team chat with its members",
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/team-chats/{id}/members",
  tags: ["team-chats"],
  summary: "Add people or agents to a group chat",
  body: addTeamChatMembersSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/team-chats/{id}/mute",
  tags: ["team-chats"],
  summary: "Mute or unmute a chat for the caller; a muted chat still alerts on @mentions",
  body: setTeamChatMuteSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/team-chats/{id}/open-items",
  tags: ["team-chats"],
  summary: "What is still open in a group: tasks agreed there, polls waiting and unanswered cards",
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/team-chats/{id}/reactions",
  tags: ["team-chats"],
  summary: "Reactions on the chat's messages, grouped by message",
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/team-chats/{id}/messages/{commentId}/reactions",
  tags: ["team-chats"],
  summary: "Add, take away or flip a reaction on a message (people and member agents)",
  body: toggleTeamChatReactionSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/team-chats/{id}/messages/{commentId}/pin",
  tags: ["team-chats"],
  summary: "Pin a message to the top of the chat, or take the pin off (people and member agents; five pins at most)",
  body: setTeamChatPinSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/team-chats/{id}/polls",
  tags: ["team-chats"],
  summary: "Polls in a group chat with their tallies and the caller's choice",
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/team-chats/{id}/polls",
  tags: ["team-chats"],
  summary: "Start a poll in a group chat (people or member agents)",
  body: createTeamChatPollSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/team-chats/{id}/polls/{commentId}/vote",
  tags: ["team-chats"],
  summary: "Vote on a poll (an empty choice takes the vote back); returns the chat's polls",
  body: voteTeamChatPollSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/team-chats/{id}/agents/{agentId}/listening",
  tags: ["team-chats"],
  summary: "Let a member agent join in by itself when it can help, or reply only when @mentioned",
  body: setTeamChatListeningSchema,
  responses: teamChatResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/team-chats/{id}/members/{type}/{principalId}",
  tags: ["team-chats"],
  summary: "Remove a person or agent from a group chat",
  responses: teamChatResponses,
});

// ─── Voice calls with agents ───────────────────────────────────────────────────
// A signed-in member calls an agent by voice. Speech runs on the local voice
// service or hosted speech (Settings, Voice calls); the brain runs on the
// agent's own AI account. Each call has its own short-lived board key, which
// is the only credential its MCP endpoint accepts.

const voiceCallResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/voice-calls/status",
  tags: ["voice-calls"],
  summary: "Whether voice calls are available here, and if not, why",
  responses: voiceCallResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/speech",
  tags: ["voice-calls"],
  summary: "Read text aloud: answers WAV audio in the voice-note voice (the app's Listen button); X-Speech-Truncated is 1 when only the first part was spoken",
  body: z.object({ text: z.string().min(1) }),
  responses: voiceCallResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/voice-calls",
  tags: ["voice-calls"],
  summary: "Start a voice call with an agent (board user)",
  body: z.object({ agentId: z.string().uuid() }),
  responses: { ...voiceCallResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "post",
  path: "/api/voice-calls/{callId}/turns",
  tags: ["voice-calls"],
  summary: "Send one spoken turn as audio (or ?greet=1 with no body); answers newline-delimited JSON events as the reply is spoken",
  query: z.object({ greet: z.literal("1").optional() }),
  responses: voiceCallResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/voice-calls/{callId}/answers/{answerId}/played",
  tags: ["voice-calls"],
  summary: "The browser played this answer to the end; answers it does not confirm are posted to the agent chat when the call ends",
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/voice-calls/{callId}",
  tags: ["voice-calls"],
  summary: "Hang up: saves the transcript to the agent chat and revokes the call's key",
  responses: { 204: r.noContent, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "get",
  path: "/api/voice-calls/{callId}/mcp",
  tags: ["voice-calls"],
  summary: "No SSE stream (405)",
  responses: { 405: r.mcpNoSseStream },
});

registerCurrentRoute({
  method: "post",
  path: "/api/voice-calls/{callId}/mcp",
  tags: ["voice-calls"],
  summary: "The call's own MCP tools endpoint, used by its brain with the call's board key",
  body: z.object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string(), z.number()]).nullable().optional(),
    method: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  responses: { 200: r.ok(), 202: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

// ─── Intelligence (Daily Pulse and AI Intelligence Hub) ───────────────────────
// Everyone in the company reads. Board users write, or an agent with the
// intelligence:write grant. Accept, dismiss and create-task are board actions.
// enableIntelligence gates every route: off answers 403 not_entitled.

const intelligenceResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/settings",
  tags: ["intelligence"],
  summary: "Get the topics this company's intelligence follows (configured is false until the owner sets them up)",
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/intelligence/settings",
  tags: ["intelligence"],
  summary: "Replace the company's intelligence topics and Pulse section titles (owner or admin)",
  body: updateIntelligenceSettingsSchema,
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/reports",
  tags: ["intelligence"],
  summary: "List intelligence reports, newest first, optionally by kind",
  query: z.object({ kind: z.string().optional(), limit: z.coerce.number().int().min(1).max(366).optional() }),
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/reports/{reportDate}",
  tags: ["intelligence"],
  summary: "Get the intelligence report for one date (YYYY-MM-DD)",
  query: z.object({ kind: z.string().optional() }),
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/intelligence/reports/{reportDate}",
  tags: ["intelligence"],
  summary: "Write the intelligence report for one date as a draft or published (board users, or agents with intelligence:write)",
  body: upsertIntelligenceReportSchema,
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/boards",
  tags: ["intelligence"],
  summary: "Get the leaderboards with movement against an earlier snapshot",
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/boards/history",
  tags: ["intelligence"],
  summary: "Get each leaderboard's recent snapshots, oldest first (date caps the newest; limit 2 to 90, default 12)",
  query: z.object({ date: z.string().optional(), limit: z.string().optional() }),
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/logo/{domain}",
  tags: ["intelligence"],
  summary: "Brand logo for a domain, proxied and cached from Logo.dev (404 when no key or no logo, so the page shows a monogram)",
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/image",
  tags: ["intelligence"],
  summary: "Article image (an image URL, or a page's og:image) fetched through the private-network guard, size-capped and cached",
  query: z.object({ url: z.string() }),
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/intelligence/boards/{board}/snapshots/{snapshotDate}",
  tags: ["intelligence"],
  summary: "Write one leaderboard's snapshot for a date (board users, or agents with intelligence:write)",
  body: upsertBoardSnapshotSchema,
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/intelligence/recommendations",
  tags: ["intelligence"],
  summary: "List intelligence recommendations",
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/intelligence/recommendations",
  tags: ["intelligence"],
  summary: "Add an intelligence recommendation (board users, or agents with intelligence:write); 409 for a duplicate title",
  body: createIntelligenceRecommendationSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/intelligence/recommendations/{id}",
  tags: ["intelligence"],
  summary: "Accept, dismiss or reopen an intelligence recommendation (board users)",
  body: updateIntelligenceRecommendationSchema,
  responses: intelligenceResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/intelligence/recommendations/{id}/task",
  tags: ["intelligence"],
  summary: "Create a task from an intelligence recommendation and accept it (board users); 200 when it already has one",
  body: createIntelligenceRecommendationTaskSchema,
  responses: { 200: r.ok(), 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// ─── Mailboxes (read-only) ────────────────────────────────────────────────────
// Board users with tools:manage_connections add and remove them; agents reach
// only the mailboxes installed for them.

const mailboxResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/mailbox-oauth/apps",
  tags: ["mailboxes"],
  summary: "List the mailbox sign-in OAuth apps and the redirect URI to register (connection managers)",
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/mailbox-oauth/apps/{provider}",
  tags: ["mailboxes"],
  summary: "Save the OAuth app for one mailbox sign-in provider (connection managers)",
  body: mailboxOAuthAppSchema,
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailbox-oauth/start",
  tags: ["mailboxes"],
  summary: "Start a mailbox OAuth sign-in and get the provider URL (connection managers)",
  body: mailboxOAuthStartSchema,
  responses: { ...mailboxResponses, 422: r.unprocessable },
});

registry.registerPath({
  method: "get",
  path: "/api/mailbox-oauth/callback",
  tags: ["mailboxes"],
  summary: "Complete a mailbox OAuth sign-in",
  description: "Requires the same signed-in board user who started it and single-use state. A signed-out browser gets a page that passes the answer to the phone app, which calls this again with its own sign-in. Otherwise always answers with a redirect, never a 4xx.",
  request: { query: z.object({ state: z.string().optional(), code: z.string().optional(), error: z.string().optional() }) },
  responses: {
    200: { description: "Signed-out browser: a page that opens the phone app" },
    303: { description: "Redirect back to the app's mailboxes page with the outcome" },
  },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/mailboxes",
  tags: ["mailboxes"],
  summary: "List mailboxes: all of them for connection managers, the installed ones for an agent",
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailboxes",
  tags: ["mailboxes"],
  summary: "Connect a read-only mailbox (connection managers)",
  body: mailboxConnectSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/agents",
  tags: ["mailboxes"],
  summary: "Set which agents may read a mailbox (connection managers)",
  body: mailboxAgentsSchema,
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/drafts",
  tags: ["mailboxes"],
  summary: "Turn agent email drafts on or off for a mailbox (connection managers). Off by default.",
  body: mailboxDraftsSettingSchema,
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/calendar-feed",
  tags: ["calendar"],
  summary: "Whether the company's subscribed calendar feed of deadlines is on, and when a calendar app last fetched it",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/calendar-feed",
  tags: ["calendar"],
  summary: "Turn on the calendar feed with a new secret URL, replacing any earlier one; the URL is returned this once (connection managers)",
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/calendar-feed",
  tags: ["calendar"],
  summary: "Turn off the calendar feed; its URL stops working (connection managers)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/calendar-feeds/{file}",
  tags: ["calendar"],
  summary: "iCalendar feed of task due dates and goal dates, for Google Calendar, Outlook or Apple Calendar. The secret token in the file name is the credential.",
  responses: { 200: r.ok(), 404: r.notFound },
});

const inboundHookResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/inbound-task-hooks",
  tags: ["inbound-task-hooks"],
  summary: "List the company's inbound task webhooks (connection managers)",
  responses: inboundHookResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/inbound-task-hooks",
  tags: ["inbound-task-hooks"],
  summary: "Make an inbound task webhook; the answer holds its token, shown this once (connection managers)",
  body: createInboundTaskHookSchema,
  responses: inboundHookResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/inbound-task-hooks/{hookId}",
  tags: ["inbound-task-hooks"],
  summary: "Rename, reassign, or turn an inbound task webhook on or off (connection managers)",
  body: updateInboundTaskHookSchema,
  responses: inboundHookResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/inbound-task-hooks/{hookId}/rotate",
  tags: ["inbound-task-hooks"],
  summary: "Replace an inbound task webhook's token; the old one stops working (connection managers)",
  responses: inboundHookResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/inbound-task-hooks/{hookId}",
  tags: ["inbound-task-hooks"],
  summary: "Delete an inbound task webhook (connection managers)",
  responses: inboundHookResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/integration-keys",
  tags: ["integrations"],
  summary: "Integrations waiting on an outside key or sign-in, with the variable names and whether each is set; values are never returned",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

const outboundWebhookResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/outbound-webhooks",
  tags: ["outbound-webhooks"],
  summary: "List the company's outbound webhooks, with their addresses masked (connection managers)",
  responses: outboundWebhookResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/outbound-webhooks",
  tags: ["outbound-webhooks"],
  summary: "Add an outbound webhook; the answer holds its signing secret, shown this once (connection managers)",
  body: createOutboundWebhookSchema,
  responses: outboundWebhookResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/outbound-webhooks/{webhookId}",
  tags: ["outbound-webhooks"],
  summary: "Rename, change the address or events of, or turn an outbound webhook on or off (connection managers)",
  body: updateOutboundWebhookSchema,
  responses: outboundWebhookResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/outbound-webhooks/{webhookId}/test",
  tags: ["outbound-webhooks"],
  summary: "Send a sample payload to an outbound webhook now and return the delivery (connection managers)",
  responses: outboundWebhookResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/outbound-webhooks/{webhookId}/deliveries",
  tags: ["outbound-webhooks"],
  summary: "The last 50 deliveries to an outbound webhook, newest first (connection managers)",
  responses: outboundWebhookResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/outbound-webhooks/{webhookId}",
  tags: ["outbound-webhooks"],
  summary: "Remove an outbound webhook and its delivery log (connection managers)",
  responses: outboundWebhookResponses,
});

const alertRuleResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/alert-rules",
  tags: ["alert-rules"],
  summary: "List the company's alert rules: whose big actions are watched, which kinds, and who is told (people managers)",
  responses: alertRuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/alert-rules",
  tags: ["alert-rules"],
  summary: "Add an alert rule: when this person does one of these kinds of action, message that person at once (people managers)",
  body: createAlertRuleSchema,
  responses: alertRuleResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/alert-rules/{ruleId}",
  tags: ["alert-rules"],
  summary: "Change an alert rule, or turn it on or off (people managers)",
  body: updateAlertRuleSchema,
  responses: alertRuleResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/alert-rules/{ruleId}",
  tags: ["alert-rules"],
  summary: "Remove an alert rule (people managers)",
  responses: alertRuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/inbound/tasks/{publicId}",
  tags: ["inbound-task-hooks"],
  summary: "Create a task from an outside tool, with files as base64. Authenticated by the hook token (Authorization: Bearer).",
  body: inboundTaskSchema,
  responses: { 200: r.ok(), 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 413: r.unprocessable, 415: r.unprocessable, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}",
  tags: ["mailboxes"],
  summary: "Remove a mailbox (connection managers)",
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/test",
  tags: ["mailboxes"],
  summary: "Test a mailbox connection (connection managers)",
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/folders",
  tags: ["mailboxes"],
  summary: "List a mailbox's folders (connection managers, or an agent it is installed for)",
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/search",
  tags: ["mailboxes"],
  summary: "Search a mailbox (connection managers, or an agent it is installed for)",
  body: mailboxSearchSchema,
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/read",
  tags: ["mailboxes"],
  summary: "Read one message from a mailbox (connection managers, or an agent it is installed for)",
  body: mailboxReadSchema,
  responses: mailboxResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/save",
  tags: ["mailboxes"],
  summary: "Save a message (as .eml) or one attachment from a mailbox onto a task (connection managers, or an agent it is installed for)",
  body: mailboxSaveSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/mailboxes/{mailboxId}/draft",
  tags: ["mailboxes"],
  summary: "Save an email draft in the mailbox's Drafts folder; nothing is sent (403 mailbox_drafts_off until drafts are turned on)",
  body: mailboxDraftSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// ─── Website view ─────────────────────────────────────────────────────────────
// enableWebsiteView gates every route: off answers 403 not_entitled.

const websiteResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website",
  tags: ["website"],
  summary: "Get the website overview: its properties and whether Google sign-in is available",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/website/properties",
  tags: ["website"],
  summary: "Set up a website property (owners and admins); the GA4 property id and the project that builds it are optional",
  body: createWebsitePropertySchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/website/properties/{propertyId}",
  tags: ["website"],
  summary: "Edit a website property (owners and admins); send ga4PropertyId null to unlink Google Analytics",
  body: updateWebsitePropertySchema,
  responses: websiteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/website-ping/{siteId}",
  tags: ["website"],
  summary: "A connected website says something is new; GSAM pulls that site over its signed bridge (no body, no key, rate limited, always 202)",
  responses: { 202: { description: "Accepted" } },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/website/properties/{propertyId}",
  tags: ["website"],
  summary: "Remove a website property (owners and admins); refused while a non-archived site record uses it",
  responses: { ...websiteResponses, 204: r.noContent },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website/properties/{propertyId}/report",
  tags: ["website"],
  summary: "Get a website property's latest stored report, last pull time and errors",
  responses: websiteResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website/properties/{propertyId}/hub",
  tags: ["website"],
  summary: "Get the linked project's website work: recent deliverables and work products, the latest website-sitemap file, and Netlify preview links posted on its tasks (board users)",
  responses: websiteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/website/properties/{propertyId}/google/connect",
  tags: ["website"],
  summary: "Start Google sign-in for a website property and get the authorization URL (owners and admins)",
  body: startWebsiteGoogleConnectSchema,
  responses: { ...websiteResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/website/properties/{propertyId}/google/disconnect",
  tags: ["website"],
  summary: "Disconnect Google from a website property and remove its token from the vault (owners and admins)",
  responses: websiteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/website/properties/{propertyId}/pull",
  tags: ["website"],
  summary: "Pull a website property's data now (board users)",
  responses: websiteResponses,
});

registry.registerPath({
  method: "get",
  path: "/api/website/google/callback",
  tags: ["website"],
  summary: "Complete Google sign-in for a website property",
  description: "Called by Google after consent. Only the board user who started the sign-in may finish it, into the company it was started for; redirects back to the app.",
  request: { query: z.object({ state: z.string(), code: z.string().optional(), error: z.string().optional() }) },
  responses: { 302: { description: "Redirect back to the website page with the outcome" }, 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

// ─── Website module (sites, pages, entries) ───────────────────────────────────
// GRE-2105, ADR GRE-1914 section 6. Checks run in this order: company access,
// then website:view, website:edit or website:publish (scope { siteIds }), then
// the row by company. Another company's site, page or entry, or a site outside
// a scoped grant, answers 404. Agents can hold view and edit, never publish.

const siteParams = "/api/companies/{companyId}/website/sites/{siteId}";
const websiteModuleResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };
const websiteSaveResponses = {
  200: r.ok(),
  400: r.badRequest,
  401: r.unauthorized,
  403: r.forbidden,
  404: r.notFound,
  409: r.conflict,
  422: r.unprocessable,
};

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website/sites",
  tags: ["website"],
  summary: "List the company's website sites the caller can view (website:view). The Netlify token is never returned; hasNetlifyToken says whether one is stored, netlifyTokenSource whether it is the site's own (own) or a company secret it uses (shared), and netlifyTokenSecretName names that secret",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website/token-secrets",
  tags: ["website"],
  summary: "List the company's active secrets ({ id, name } only, never values) that a site can use as its Netlify token (website:publish, people only)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website/access",
  tags: ["website"],
  summary: "Say what the caller may do on the website: { view, edit, publish } booleans. With no siteId it is the company-wide right (connect a site); with siteId it is that site's right, so scoped grants count. Another company's or a malformed siteId answers all false. Agents never get publish",
  query: z.object({ siteId: z.string().optional() }),
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/website/sites",
  tags: ["website"],
  summary: "Connect a site: name, domain, repo (owner/site-name; a GitHub address is stored as owner/site-name), Netlify site id and either a pasted Netlify token (netlifyToken, stored as the site's own secret) or an existing company secret (netlifyTokenSecretId, never rotated or deleted by the site; another company's secret is 404) (website:publish, people only)",
  body: createWebsiteSiteSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: siteParams,
  tags: ["website"],
  summary: "Get a website site (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "patch",
  path: siteParams,
  tags: ["website"],
  summary: "Change a site's settings or archive it (website:publish, people only). netlifyToken rotates the site's own token secret; when the site uses a shared secret it creates a new site-owned secret instead and leaves the shared one unchanged. netlifyTokenSecretId links an existing company secret (404 for another company's), null unlinks it without deleting it",
  body: updateWebsiteSiteSchema,
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/home`,
  tags: ["website"],
  summary: "The Website Home at a glance (website:view): page counts by status, entry counts by collection (media excluded), the approved sitemap option and how many options await review, the latest and live releases with who published them, the open website_publish proposal, and the last 8 website events with actor names",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/style`,
  tags: ["website"],
  summary: "The site's style at a glance (website:view): colours with roles and contrast ratings, fonts, the type scale, building blocks (buttons, links, cards, pills), radius, spacing and motion tokens and background surfaces, read from the site's deployed stylesheet with the release theme tokens on top",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/enquiries`,
  tags: ["website"],
  summary: "List website enquiries in GSAM, newest first (website:view; pipelines:cases for the enquiry pipeline)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/enquiries/check`,
  tags: ["website"],
  summary: "Import new website enquiries from the read-only admin bridge (website:edit, board users only); 409 when the bridge is not connected",
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages`,
  tags: ["website"],
  summary: "List a site's pages with their sitemap fields (parent, menu, menu order, status planned to published); includeArchived=true adds archived pages (website:view)",
  query: z.object({ includeArchived: z.enum(["true", "false"]).optional() }),
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages`,
  tags: ["website"],
  summary: "Create a page (status planned or draft) with its first revision (website:edit)",
  body: createWebsitePageSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}`,
  tags: ["website"],
  summary: "Get a page with its latest content and latestRevisionId (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "patch",
  path: `${siteParams}/pages/{pageId}`,
  tags: ["website"],
  summary: "Change a page's path, title, SEO, status (planned, draft or review) or sitemap place: parent page, menu and menu order; archived false restores an archived page at the top level (website:edit). 409 when the path is taken or the site is disconnected",
  body: updateWebsitePageSchema,
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "put",
  path: `${siteParams}/pages/{pageId}/content`,
  tags: ["website"],
  summary: "Save a page revision from baseRevisionId: 200 saved, 409 conflict (a newer revision exists, or the site is disconnected; nothing written) or 422 failed (website:edit)",
  body: saveWebsiteContentSchema,
  responses: websiteSaveResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages/{pageId}/live`,
  tags: ["website"],
  summary: "Open live design on a page (plan revision 8 on GRE-1831): the live designer, else the website lead, works it; every kept change is a new revision (website:edit)",
  responses: { ...websiteModuleResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}/live-frame`,
  tags: ["website"],
  summary: "The page at ?revision= as HTML with Impeccable's live tools, served sandboxed for the live editor",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}/live-draft`,
  tags: ["website"],
  summary: "The page at ?revision= as { page, chrome, stylesheet }, for the site's /live-design route that the live editor frames (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/deploy-changes`,
  tags: ["website"],
  summary: "Commits on website staging that the public site does not have yet, for the live editor's deploy button (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/production`,
  tags: ["website"],
  summary: "greatstoneint.com only: what staging serves, what is live, what Deploy would change, the pre-Deploy checks and recent Deploys and Roll backs (website:view); 503 when GitHub or Netlify cannot say",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/production/deploy`,
  tags: ["website"],
  summary: "John's Deploy: signs a 15 minute single-use ticket for the commit and content release staging serves and starts the website repo's production workflow (a signed-in person with an explicit website:deploy grant; never an agent or API key)",
  body: z.object({ stagingCommit: z.string(), stagingRelease: z.number().int() }),
  responses: { ...websiteModuleResponses, 202: r.ok(), 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/production/deploy-direct`,
  tags: ["website"],
  summary: "John's Deploy straight to live (skip staging): makes a content release of the approved content and deploys main's head with it through the production workflow, with a direct-mode ticket (a signed-in person with an explicit website:deploy grant; never an agent or API key)",
  body: z.object({ mainCommit: z.string(), confirm: z.literal("live") }),
  responses: { ...websiteModuleResponses, 202: r.ok(), 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/production/rollback`,
  tags: ["website"],
  summary: "John's Roll back: puts the previous live deploy of greatstoneint.com back through the production workflow (a signed-in person with an explicit website:deploy grant; never an agent or API key)",
  body: z.object({ deployId: z.string() }),
  responses: { ...websiteModuleResponses, 202: r.ok(), 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/staging-release`,
  tags: ["website"],
  summary: "greatstoneint.com only, staging on the PC: the content release Deploy straight to live would make now from the approved content, built but not saved or uploaded, for the PC copy of the site (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/stylesheet`,
  tags: ["website"],
  summary: "The site stylesheet for HTML pages (release schema 2), as CSS, so agents can use its classes and tokens (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/import-html`,
  tags: ["website"],
  summary: "Import the site's pages, shared header, nav, footer and stylesheet from a release schema 2 export as draft revisions; nothing is published (people, website:edit)",
  responses: { ...websiteModuleResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages/{pageId}/live-restore`,
  tags: ["website"],
  summary: "Restore an earlier revision in the open live session; it becomes the newest revision (website:edit)",
  body: z.object({ revisionId: z.string().uuid() }),
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages/{pageId}/archive`,
  tags: ["website"],
  summary: "Archive a page (never deleted); its sub-pages move up to its parent (website:edit). 409 when the site is disconnected",
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}/revisions`,
  tags: ["website"],
  summary: "List a page's revisions, newest first (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}/revisions/{revisionId}`,
  tags: ["website"],
  summary: "Read one revision of a page with its content (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages/{pageId}/revisions/{revisionId}/restore`,
  tags: ["website"],
  summary: "Restore a page revision as a new revision; 409 when baseRevisionId is not the latest (website:edit)",
  body: restoreWebsiteRevisionSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}/editor`,
  tags: ["website"],
  summary: "Load a page for the editor frame: draft, theme, site, navigation and media; 422 until the editor address is set and allowed (website:view)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages/{pageId}/change-requests`,
  tags: ["website"],
  summary: "Click to change and Ask an agent: create one task for the website agent with the page, revision and width, and the picked block's durable reference when there is one (block id and type, engine commit; file and line only as a hint). No block means the whole page. 201 created, 200 with the same task on a repeated requestId; 422 when the block or revision is not on the page (website:edit)",
  body: createWebsiteChangeRequestSchema,
  responses: { 200: r.ok(), 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/pages/{pageId}/change-requests/{issueId}/images`,
  tags: ["website"],
  summary: "Ask an agent: attach an image (multipart `file`) to that page's change request task. PNG, JPEG, WebP or GIF by its bytes, no SVG, at most 8 MB; 404 when the task is not a change request on this page (website:edit)",
  responses: { 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/pages/{pageId}/change-requests`,
  tags: ["website"],
  summary: "List the page's open comments for the agents (change request tasks not done or cancelled), oldest first and numbered (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/media`,
  tags: ["website"],
  summary: "List a site's media entries whose asset is in the same company (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/media/{file}`,
  tags: ["website"],
  summary: "Stream the stored file for <sha256>.<ext> when one of this site's own media entries (draft or released) names a same-company asset with that hash and ext; used by the live design frame. With sig (<expiry>.<hmac> over company, site and file) only the signature is checked, so the sandboxed frame needs no session; without sig it needs website:view. Any unknown, other-site, wrong-ext, bad or expired request answers 404",
  query: z.object({ sig: z.string().optional() }),
  responses: {
    200: { description: "The media file, with its stored content type", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
    401: r.unauthorized,
    403: r.forbidden,
    404: r.notFound,
  },
});

registerCurrentRoute({
  method: "patch",
  path: `${siteParams}/media/{entryId}`,
  tags: ["website"],
  summary: "Rename a media entry (its name only; the file stays) (website:edit). 409 when the name is taken",
  body: renameWebsiteMediaSchema,
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "delete",
  path: `${siteParams}/media/{entryId}`,
  tags: ["website"],
  summary: "Delete a media entry: it leaves the site at the next Publish and the file stays (website:edit). 409 website_media_in_use while a page's draft or live version uses it",
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/redirects`,
  tags: ["website"],
  summary: "List a site's redirects with their review status (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/redirects`,
  tags: ["website"],
  summary: "Add a redirect as a draft; a person approves it and it goes live with the next Publish (website:edit). The same add twice answers 200 with the existing one. 409 when the old path has a redirect; 422 for a page's own path, a redirect to itself or a loop",
  body: websiteRedirectInputSchema,
  responses: { 200: r.ok(), 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "patch",
  path: `${siteParams}/redirects/{entryId}`,
  tags: ["website"],
  summary: "Change a redirect's old path, new path or HTTP status (301, 302, 307 or 308) at the version read (baseRevisionId) (website:edit); same checks as add",
  body: saveWebsiteRedirectSchema,
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "delete",
  path: `${siteParams}/redirects/{entryId}`,
  tags: ["website"],
  summary: "Delete a redirect; it leaves the site at the next Publish (website:edit)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/entries`,
  tags: ["website"],
  summary: "List a site's collection entries, optionally for one collection (website:view)",
  query: z.object({ collection: z.string().optional(), includeArchived: z.enum(["true", "false"]).optional() }),
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/entries/import-public-drafts`,
  tags: ["website"],
  summary: "Import public catalogue and team snapshots as drafts, skipping entries already present (website:publish)",
  responses: { ...websiteModuleResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/entries`,
  tags: ["website"],
  summary: "Create a collection entry (product, category, team, redirect, form, media or a site's own collection) with its first revision (website:edit)",
  body: createWebsiteEntrySchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/entries/{entryId}`,
  tags: ["website"],
  summary: "Get a collection entry with its latest content (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "patch",
  path: `${siteParams}/entries/{entryId}`,
  tags: ["website"],
  summary: "Change an entry's key, org id, sort order or status (draft or review); archived false restores an archived entry (website:edit). 409 when the key is taken or the site is disconnected",
  body: updateWebsiteEntrySchema,
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "put",
  path: `${siteParams}/entries/{entryId}/content`,
  tags: ["website"],
  summary: "Save an entry revision from baseRevisionId: 200 saved, 409 conflict (or the site is disconnected) or 422 failed (website:edit)",
  body: saveWebsiteContentSchema,
  responses: websiteSaveResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/entries/{entryId}/archive`,
  tags: ["website"],
  summary: "Archive a collection entry (never deleted) (website:edit). 409 when the site is disconnected",
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/entries/{entryId}/revisions`,
  tags: ["website"],
  summary: "List an entry's revisions, newest first (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/entries/{entryId}/revisions/{revisionId}`,
  tags: ["website"],
  summary: "Get one entry revision (website:view)",
  responses: websiteModuleResponses,
});

// GRE-2108: Publish and rollback. Publish, Retry and Rollback are a signed-in
// person's click only (never an agent, a board API key, an approval or a
// timer); each answers 202 and the job reports progress on the release.

const websiteReleaseActionResponses = {
  202: r.ok(),
  400: r.badRequest,
  401: r.unauthorized,
  403: r.forbidden,
  404: r.notFound,
  409: r.conflict,
  422: r.unprocessable,
};

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/releases`,
  tags: ["website"],
  summary: "List a site's releases, newest first, with status, Pending reason, checks and the Netlify deploy (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/releases`,
  tags: ["website"],
  summary: "Publish: build a release from the approved revisions, check it, upload it, switch current and start one content-only rebuild (about 15 credits). 409 while a publish or rollback runs (website:publish, a person's click only)",
  responses: websiteReleaseActionResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/releases/{releaseId}`,
  tags: ["website"],
  summary: "Get a release (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/releases/{releaseId}/retry`,
  tags: ["website"],
  summary: "What Retry will do for a Pending release: check again (free) or one new rebuild (about 15 credits) (website:publish)",
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/releases/{releaseId}/retry`,
  tags: ["website"],
  summary: "Retry a Pending release. A rebuild needs confirmRebuild: true (website:publish, a person's click only)",
  body: websiteReleaseActionSchema,
  responses: websiteReleaseActionResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/releases/{releaseId}/rollback`,
  tags: ["website"],
  summary: "What rolling back to this release will do: restore its deploy (0 credits) or rebuild it (about 15 credits) (website:publish)",
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/releases/{releaseId}/rollback`,
  tags: ["website"],
  summary: "Roll back to an earlier Live release as a new release. A rebuild needs confirmRebuild: true (website:publish, a person's click only)",
  body: websiteReleaseActionSchema,
  responses: websiteReleaseActionResponses,
});

// Review and Publish proposals (GRE-2109, ADR GRE-1914 section 6). Agents and
// people with website:edit submit and propose; only a person with
// website:publish for the site approves a change or a Publish.

const websiteReviewResponses = { ...websiteModuleResponses, 422: r.unprocessable };

for (const kind of ["pages", "entries"] as const) {
  const one = kind === "pages" ? "page" : "entry";
  const idParam = kind === "pages" ? "{pageId}" : "{entryId}";
  registerCurrentRoute({
    method: "post",
    path: `${siteParams}/${kind}/${idParam}/submit`,
    tags: ["website"],
    summary: `Send a ${one} for review: a person with Publish rights approves it (website:edit; agents can). A planned or archived ${one} answers 422`,
    responses: websiteReviewResponses,
  });
  registerCurrentRoute({
    method: "post",
    path: `${siteParams}/${kind}/${idParam}/approve`,
    tags: ["website"],
    summary: `Approve a ${one}: its latest revision goes live with the next Publish (website:publish, people only; an agent gets 403)`,
    responses: websiteReviewResponses,
  });
  registerCurrentRoute({
    method: "post",
    path: `${siteParams}/${kind}/${idParam}/send-back`,
    tags: ["website"],
    summary: `Send a ${one} in review back to draft with a note (website:publish, people only)`,
    body: sendBackWebsiteContentSchema,
    responses: websiteReviewResponses,
  });
}

// Bulk approve (GRE-4078): one click for every page and entry in review.
registerCurrentRoute({
  method: "get",
  path: `${siteParams}/review`,
  tags: ["website"],
  summary: "Every page and entry in review on the site (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/review/approve`,
  tags: ["website"],
  summary: "Approve every page and entry in review, or only the given ids, with the same record a single approve makes (website:publish, people only; an agent gets 403). Items not in review are not changed. Nothing is published",
  body: approveWebsiteReviewSchema,
  responses: websiteReviewResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/publish-proposals`,
  tags: ["website"],
  summary: "Propose a Publish of every approved change (website:edit; this is how an agent asks to Publish). Returns a website_publish approval: 201 new, 200 when one is already open for the site. Nothing approved answers 422. A person with website:publish for the site approves it with POST /api/approvals/{id}/approve, which starts the Publish in their name",
  responses: { 200: r.ok(), 201: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// Sitemap options (GRE-2111): named drafts of a site's structure. Agents and
// people with website:edit propose and edit them; approving one writes the
// site's pages and menus and needs website:publish (people only).

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/sitemap/options`,
  tags: ["website"],
  summary: "List a site's sitemap options (drafts and the approved one); includeArchived=true adds archived options (website:view)",
  query: z.object({ includeArchived: z.enum(["true", "false"]).optional() }),
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/sitemap/options`,
  tags: ["website"],
  summary: "Propose a sitemap option: a tree of pages (path, parent, order, menu, menu column, board position) and named journeys (website:edit)",
  body: createWebsiteSitemapOptionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/sitemap/options/import`,
  tags: ["website"],
  summary: "Import a sitemap option from a nested JSON tree of pages with children; journeys name pages by path (website:edit)",
  body: importWebsiteSitemapOptionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/sitemap/options/{optionId}`,
  tags: ["website"],
  summary: "Get a sitemap option with its tree (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "put",
  path: `${siteParams}/sitemap/options/{optionId}`,
  tags: ["website"],
  summary: "Rename a sitemap option or replace its tree; a stale baseUpdatedAt answers 409 and writes nothing (website:edit)",
  body: updateWebsiteSitemapOptionSchema,
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/sitemap/options/{optionId}/archive`,
  tags: ["website"],
  summary: "Archive a sitemap option that is not the approved one (website:edit)",
  responses: { ...websiteModuleResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/sitemap/options/{optionId}/approve`,
  tags: ["website"],
  summary: "Approve a sitemap option (website:publish, people only): its pages become the site's pages and menus; new pages are planned, pages it no longer names are archived",
  responses: { ...websiteModuleResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/sitemap.xml`,
  tags: ["website"],
  summary: "Preview the sitemap.xml made from the site's live, non-noindex pages (website:view); publishing it is a separate step",
  responses: websiteModuleResponses,
});

// ─── Website data bridge (GRE-2323) ───────────────────────────────────────────

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/website/activity/{organisationId}",
  tags: ["website"],
  summary: "List stored website activity for one client organisation in source sequence order, limited to sites the caller can view (website:view). Optional cursor pages the local stream without calling the website",
  responses: { ...websiteModuleResponses, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data-bridge/status`,
  tags: ["website"],
  summary: "Whether GSAM can read the site's own records through the signed admin bridge: not_set_up, connected or failing, with the read key's id (website:view). Checked at most once a minute",
  responses: websiteModuleResponses,
});

const websiteBridgeReadResponses = {
  ...websiteModuleResponses,
  409: r.conflict,
  422: r.unprocessable,
  502: { description: "The site's signed read failed or the upstream response was invalid" },
};

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data-bridge/health`,
  tags: ["website"],
  summary: "Read fresh signed bridge health, including siteContract: 1 (website:view). No query parameters",
  responses: websiteBridgeReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data-bridge/activity-events`,
  tags: ["website"],
  summary: "Read a signed activity page (website:view). Cursor is a non-negative signed 64-bit decimal integer; limit is 1 to 100",
  query: z.object({ cursor: z.string(), limit: z.string() }),
  responses: websiteBridgeReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data-bridge/schema`,
  tags: ["website"],
  summary: "Read signed table-existence booleans for billing_lines and client_activity_outbox, without customer rows (website:view). No query parameters",
  responses: websiteBridgeReadResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/data-bridge/key`,
  tags: ["website"],
  summary: "Make a new Ed25519 key for the site's admin bridge (website:publish, people only): capability read (default), write (Deep Dive sync and commerce writes) or refund_request. The private key goes to the company's secrets; the answer is the public key to add to the site's GSAM_BRIDGE_KEYS",
  body: createWebsiteDataBridgeKeySchema,
  responses: { ...websiteModuleResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data/{resource}`,
  tags: ["website"],
  summary: "List the site's own records, read only, through the signed admin bridge: customers, quotes, orders, invoices, licences, portal-documents, portal-acceptances or enquiries (website:view). Filters: customer, updatedSince, cursor, limit",
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable, 502: { description: "The website's data bridge refused the read or did not answer; the message says which" } },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data/{resource}/{itemId}`,
  tags: ["website"],
  summary: "Read one of the site's own records by id through the signed admin bridge (website:view)",
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable, 502: { description: "The website's data bridge refused the read or did not answer; the message says which" } },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/data/{resource}/{itemId}/{file}`,
  tags: ["website"],
  summary: "Download one record's file through the signed admin bridge (website:view): quotes/{id}/po-document or orders/{id}/po-document (the buyer's PO), enquiries/fd-{uuid}/agent-package (the lead's agent package .zip). Sent to the caller only, never cached",
  responses: { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable, 502: { description: "The website's data bridge refused the read or did not answer; the message says which" } },
});

// ─── Website commerce reads (GRE-2354 2c(a)) ──────────────────────────────────

const commerceReadResponses = { ...websiteModuleResponses, 409: r.conflict, 422: r.unprocessable, 502: { description: "The website's data bridge refused the read or did not answer; the message says which" } };

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/commerce/fx`,
  tags: ["website"],
  summary: "The site's USD to GBP display rate, its row version and its last 50 changes, read only through the signed admin bridge (website:view)",
  responses: commerceReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/commerce/payments`,
  tags: ["website"],
  summary: "The payment report from the site's own orders: orders paid by Stripe, refunds and refund requests, and whether the site's Stripe key is test or live. Never a Stripe id or key; no Stripe call (website:view). Filters: from, to (YYYY-MM-DD)",
  responses: commerceReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/commerce/{resource}`,
  tags: ["website"],
  summary: "List the site's commerce records, read only, through the signed admin bridge: offerings, categories, vendors, pricing-rules, customer-tiers or imports (website:view). Filters: updatedSince, cursor, limit",
  responses: commerceReadResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/commerce/{resource}/{itemId}`,
  tags: ["website"],
  summary: "Read one commerce record by id through the signed admin bridge (website:view). An import job comes with a page of its rows (cursor, limit)",
  responses: commerceReadResponses,
});

// ─── Website commerce writes and refund requests (GRE-2354 2c(b)) ─────────────

const commerceWriteResponses = {
  ...websiteModuleResponses, 201: r.ok(), 409: r.conflict, 413: r.payloadTooLarge, 422: r.unprocessable,
  502: { description: "The website's data bridge refused the change or did not answer; the message says which" },
};
const commerceWriteSummary = (method: string) => `${method} one typed commerce change on the site through the signed admin bridge's write key `
  + "(website:commerce). {path} is one of the site's write operations, e.g. offerings, offerings/{id}, offerings/{id}/variants/{variantId}, "
  + "pricing-rules/{id}/targets, quotes/{id}, quotes/{id}/convert, invoices/{id}, imports. People only (403 for an agent or a board API key): "
  + "…/{id}/publish, …/{id}/archive, PATCH fx, imports/{id}/apply, invoices/{id}/issue. Commerce settings (GRE-4783): orders/{id}, "
  + "enquiries/{si-|fd-id}, customers, customers/{id}, customers/{id}/engagements, engagements/{id}, licences/{id}, customer-tiers, "
  + "customer-tiers/{id}; people only: orders/{id}/notify-licence, DELETE enquiries/{fd-id}, customers/{id}/licences, licences/{id}/revoke "
  + "and /reissue, engagements/{id}/share and /unshare, portal-acceptances/{id}/resend, and a body with tierId, licenceKey or downloadUrl "
  + "(an agent asks with commerce/change-requests). The body is the site's to check. Optional "
  + "Idempotency-Key header (22 base64url characters) makes a repeat write once. 409 capability_not_configured when the site has no write "
  + "key, with no call to the site; 409 website_bridge_conflict with details.current on a stale expectedRowVersion";

for (const method of ["post", "patch", "delete"] as const) {
  registerCurrentRoute({
    method,
    path: `${siteParams}/commerce/{path}`,
    tags: ["website"],
    summary: commerceWriteSummary(method.toUpperCase()),
    responses: commerceWriteResponses,
  });
}

registerCurrentRoute({
  method: "put",
  path: `${siteParams}/commerce/vendors/{vendorId}/activation-steps`,
  tags: ["website"],
  summary: "Set or clear one vendor's licence activation steps on the site, through the signed admin bridge's write key "
    + "(website:commerce; GRE-3982). Body: activationSteps (1 to 20000 characters, or null to clear) and expectedRowVersion. The "
    + "answer is the vendor's steps, rowVersion and licencesInRange; never a licence key. Optional Idempotency-Key header. "
    + "400 website_bridge_licence_key_in_text when the text holds a full licence key; 403 website_bridge_denied for an agent on "
    + "a published vendor; 409 website_bridge_conflict with details.current on a stale expectedRowVersion; 409 "
    + "capability_not_configured when the site has no write key",
  body: websiteVendorActivationStepsSchema,
  responses: { ...commerceWriteResponses, 400: r.badRequest },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/commerce/refund-requests`,
  tags: ["website"],
  summary: "Ask for a refund on a website order (website:commerce; agents may). Records the request on the site with the refund_request key "
    + "and opens a commerce_refund_request approval; a person with website:commerce decides it with POST /api/approvals/{id}/approve or "
    + "/reject, which sends the decision to the site in their name. Moves no money: a person refunds in Stripe. 201 recorded; 202 the card "
    + "is open but the site's answer was lost (deciding records it first, once); 409 capability_not_configured, over_refundable",
  body: websiteCommerceRefundRequestSchema,
  responses: { ...commerceWriteResponses, 202: { description: "The card is open; the site's answer was lost" } },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/commerce/publish-requests`,
  tags: ["website"],
  summary: "Ask a person to publish or archive one catalogue record (website:commerce; agents may; GRE-4089). Reads the record and opens a "
    + "commerce_publish_request approval with it; publishes nothing. A person with website:commerce approves with POST /api/approvals/{id}/approve, "
    + "which publishes it on the write key in their name, once; a record changed since the ask voids the card (409 commerce_publish_request_void). "
    + "201 a new card; 200 the same open card for the same record, action and row version; 409 capability_not_configured; 422 already in that state",
  body: websiteCommercePublishRequestSchema,
  responses: { ...commerceWriteResponses, 200: { description: "The open card for this ask" } },
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/commerce/change-requests`,
  tags: ["website"],
  summary: "Ask a person for one commerce settings change (website:commerce; agents may; GRE-4783): a client email, a licence, a client's "
    + "tier, a shared timeline item or deleting a lead. Opens a commerce_change_request approval and changes nothing; a licenceKey or "
    + "downloadUrl in the body goes to the vault, and the card shows a key's last four only. A person with website:commerce approves with "
    + "POST /api/approvals/{id}/approve, which makes the change on the write key in their name, once; the site's refusal closes the card. "
    + "201 a new card; 200 the same open card for the same change; 409 capability_not_configured; 422 not a commerce settings change",
  body: websiteCommerceChangeRequestSchema,
  responses: { ...commerceWriteResponses, 200: { description: "The open card for this ask" } },
});

// ─── Website people and access (GRE-4085) ──────────────────────────────────────

const accessChangeSummary = (what: string) => `${what}, on the site's write key in the caller's name (website:publish; a signed-in person `
  + "only: 403 website_access_people_only for an agent or a board API key, with no call to the site). An agent asks with "
  + "access/change-requests instead. Optional Idempotency-Key header (22 base64url characters). 409 capability_not_configured when the "
  + "site has no write key; the site's 404, 409 (the last active owner, an email already in use) come back as website_bridge_*";

for (const [path, what] of [
  ["access/staff", "The site's staff, by email: role, active, can sign in, portal approver"],
  ["access/portal-approvers", "The site's portal approvers, oldest first"],
  ["access/clients/{customerId}/members", "One client company's members, oldest first; 404 when the client is not this site's"],
] as const) {
  registerCurrentRoute({ method: "get", path: `${siteParams}/${path}`, tags: ["website"],
    summary: `${what}, read only through the signed admin bridge (website:view; any actor). One page; nextCursor is null`,
    responses: commerceReadResponses });
}
registerCurrentRoute({ method: "patch", path: `${siteParams}/access/staff/{staffId}`, tags: ["website"],
  summary: accessChangeSummary("Change one staff member's role"), body: websiteStaffRoleSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "put", path: `${siteParams}/access/portal-approvers/{staffId}`, tags: ["website"],
  summary: accessChangeSummary("Make a staff member a portal approver, or change their label"), body: websitePortalApproverSchema,
  responses: commerceWriteResponses });
registerCurrentRoute({ method: "delete", path: `${siteParams}/access/portal-approvers/{staffId}`, tags: ["website"],
  summary: accessChangeSummary("Remove a portal approver"), responses: commerceWriteResponses });
registerCurrentRoute({ method: "post", path: `${siteParams}/access/clients/{customerId}/members`, tags: ["website"],
  summary: accessChangeSummary("Add a person to a client company: makes their sign-in (no password) and the membership"),
  body: websiteClientMemberAddSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "patch", path: `${siteParams}/access/clients/{customerId}/members/{membershipId}`, tags: ["website"],
  summary: accessChangeSummary("Change a client member's role"), body: websiteClientMemberRoleSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "delete", path: `${siteParams}/access/clients/{customerId}/members/{membershipId}`, tags: ["website"],
  summary: accessChangeSummary("End a client membership (the person keeps their sign-in)"), responses: commerceWriteResponses });
registerCurrentRoute({
  method: "post",
  path: `${siteParams}/access/change-requests`,
  tags: ["website"],
  summary: "Ask a person for one access change (website:view; agents may; GRE-4085). Reads the row the change touches and opens a "
    + "website_access_change approval with it; changes nothing. A person with website:publish approves with POST /api/approvals/{id}/approve, "
    + "which makes the change on the write key in their name, once; a row changed since the ask voids the card (409 website_access_request_void). "
    + "201 a new card; 200 the same open card for the same change; 409 capability_not_configured; 422 nothing to change or no such person",
  body: websiteAccessChangeRequestSchema,
  responses: { ...commerceWriteResponses, 200: { description: "The open card for this ask" } },
});

// ─── Website portal documents (GRE-4083) ───────────────────────────────────────

const portalDocumentSummary = (what: string, who: string) => `${what}, on the site's write key (${who}; GRE-4083). Answer: { item }, the `
  + "document without its PDF path. Optional Idempotency-Key header (22 base64url characters). 409 website_bridge_conflict with "
  + "details.current on a wrong status or stale expectedRowVersion; 409 capability_not_configured when the site has no write key";
const portalPeopleOnly = "website:publish; a signed-in person only: 403 website_publish_agent_refused for an agent and "
  + "website_portal_people_only for a board API key, with no call to the site";

registerCurrentRoute({ method: "post", path: `${siteParams}/portal-documents`, tags: ["website"],
  summary: `${portalDocumentSummary("Create a draft portal document for one client of the site", "website:edit; agents may")}. 201 created`,
  body: websitePortalDocumentCreateSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "patch", path: `${siteParams}/portal-documents/{documentId}`, tags: ["website"],
  summary: portalDocumentSummary("Change a draft portal document at its row version; null clears a field", "website:edit; agents may"),
  body: websitePortalDocumentEditSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "post", path: `${siteParams}/portal-documents/{documentId}/submit`, tags: ["website"],
  summary: portalDocumentSummary("Send a draft for approval: pending_approval, with its content frozen and fingerprinted", "website:edit; agents may"),
  body: websitePortalDocumentStepSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "post", path: `${siteParams}/portal-documents/{documentId}/return-to-draft`, tags: ["website"],
  summary: portalDocumentSummary("Take a document that waits for approval back to draft", "website:edit; agents may"),
  body: websitePortalDocumentStepSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "post", path: `${siteParams}/portal-documents/{documentId}/approve-and-publish`, tags: ["website"],
  summary: `${portalDocumentSummary("Approve and publish a pending document at its content fingerprint; the answer adds approvalId", portalPeopleOnly)}. `
    + "The site also refuses (403 website_bridge_denied) anyone who is not a registered portal approver",
  body: websitePortalDocumentApproveSchema, responses: commerceWriteResponses });
registerCurrentRoute({ method: "post", path: `${siteParams}/portal-documents/{documentId}/withdraw`, tags: ["website"],
  summary: portalDocumentSummary("Withdraw a published document from the client portal", portalPeopleOnly),
  body: websitePortalDocumentStepSchema, responses: commerceWriteResponses });

// ─── Deep Dive sync to the website (GRE-2439) ──────────────────────────────────

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/deep-dive-sync/{clientCaseId}/preview`,
  tags: ["website"],
  summary: "Exactly what a Deep Dive sync would send the site for one client, without sending it: Shared items, Shared files, document requests linked Shared, published deliverables (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/deep-dive-sync/{clientCaseId}`,
  tags: ["website"],
  summary: "Send one client's Deep Dive snapshot to the site with the write key, replacing what the site held for that client (website:publish, people only). Internal items never leave GSAM",
  responses: { ...websiteModuleResponses, 409: r.conflict, 502: { description: "The website refused the sync or did not answer; the message says which" } },
});

// v2 (GRE-2896): keyed by the website organisation id, with the client's GSAM engagement stage.
registerCurrentRoute({
  method: "get",
  path: `${siteParams}/deep-dive-sync/organisations/{websiteOrganisationId}/preview`,
  tags: ["website"],
  summary: "Exactly what a v2 Deep Dive sync would send the site for one website organisation, without sending it: the v1 snapshot of its one GSAM case plus engagementStage, or no stage and engagementStageMissing (no_case, ambiguous_case) (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/deep-dive-sync/organisations/{websiteOrganisationId}`,
  tags: ["website"],
  summary: "Send one website organisation's v2 Deep Dive snapshot to the site with the write key (website:publish, people only). Refused (409) when the organisation has more than one GSAM case",
  responses: { ...websiteModuleResponses, 409: r.conflict, 502: { description: "The website refused the sync or did not answer; the message says which" } },
});

registerCurrentRoute({
  method: "put",
  path: `${siteParams}/data-bridge/site-key`,
  tags: ["website"],
  summary: "Record the site's own Ed25519 public key for its signed calls back to GSAM (website:publish, people only). One key id names one site",
  body: setWebsiteBridgeSiteKeySchema,
  responses: { ...websiteModuleResponses, 409: r.conflict },
});

registry.registerPath({
  method: "post",
  path: "/api/website-bridge/v1/tenants/{tenantId}/document-requests/{requestId}/answer",
  tags: ["website"],
  summary:
    "No GSAM sign-in: the website's call back, signed gs-bridge-v1 with the site's own key, when a client answers a " +
    "document request. GSAM marks the request received with its own time and the answering client. Errors are " +
    "{ error: { code } } only: bad_key, expired, bad_signature or replay (401), bad_request (400), not_found (404)",
  request: { params: z.object({ tenantId: z.string(), requestId: z.string() }), body: jsonBody(websiteDocumentRequestAnswerSchema) },
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 404: r.notFound },
});

// ─── Website features (GRE-2325) ───────────────────────────────────────────────

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/features`,
  tags: ["website"],
  summary: "List the site's feature registry in order: route prefixes, collections, owner, lead agent, project and on/off (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "post",
  path: `${siteParams}/features`,
  tags: ["website"],
  summary: "Add a feature to the site's registry; the key is made from the name when left out (website:publish, people only)",
  body: createWebsiteFeatureSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/feature-cards`,
  tags: ["website"],
  summary: "The Features cards of Website Home: pages, open tasks, what needs a person, the last release that touched each feature and a health dot (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "get",
  path: `${siteParams}/features/{featureId}`,
  tags: ["website"],
  summary: "A feature with the pages in its slice and its recent changes (website:view)",
  responses: websiteModuleResponses,
});

registerCurrentRoute({
  method: "patch",
  path: `${siteParams}/features/{featureId}`,
  tags: ["website"],
  summary: "Change a feature: owner, lead agent, project, routes, collections or on/off. Off hides its screens and deletes nothing (website:publish, people only)",
  body: updateWebsiteFeatureSchema,
  responses: { ...websiteModuleResponses, 400: r.badRequest, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "delete",
  path: `${siteParams}/features/{featureId}`,
  tags: ["website"],
  summary: "Remove a feature from the registry; its pages, entries and tasks stay (website:publish, people only)",
  responses: { 204: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

// ─── Workflow templates ───────────────────────────────────────────────────────

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/workflow-templates",
  tags: ["workflow-templates"],
  summary: "List the company's workflow templates",
  query: z.object({ includeArchived: z.enum(["true", "false"]).optional() }),
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/workflow-templates",
  tags: ["workflow-templates"],
  summary: "Create a workflow template (board members with tasks:assign)",
  body: createWorkflowTemplateSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/workflow-templates/{id}",
  tags: ["workflow-templates"],
  summary: "Get a workflow template",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/workflow-templates/{id}",
  tags: ["workflow-templates"],
  summary: "Edit or archive a workflow template (board members with tasks:assign)",
  body: updateWorkflowTemplateSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "post",
  path: "/api/workflow-templates/{id}/start",
  tags: ["workflow-templates"],
  summary: "Start a workflow template: create its coordinator and step tasks (the caller must be allowed to assign each step)",
  body: startWorkflowTemplateSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// ─── Client support ("Get help" in a client instance) ─────────────────────────
// The client's board users open, edit and attach files to tickets; the host
// script reads the outbox and writes back the hub's answer as an instance admin.

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/client-support/tickets",
  tags: ["support"],
  summary: "List the company's Get help tickets",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/client-support/tickets",
  tags: ["support"],
  summary: "Open a Get help ticket or upgrade request (board users)",
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/companies/{companyId}/client-support/tickets/{ticketId}",
  tags: ["support"],
  summary: "Edit a Get help ticket's title or summary (board users)",
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/client-support/tickets/{ticketId}/attachments",
  tags: ["support"],
  summary: "Attach a file (base64) to a Get help ticket (board users)",
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/instance/client-support/outbox",
  tags: ["support"],
  summary: "Read the Get help outbox the host script sends to the hub (instance admins)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden },
});

registerCurrentRoute({
  method: "get",
  path: "/api/instance/client-support/attachments/{attachmentId}/content",
  tags: ["support"],
  summary: "Read one outgoing Get help attachment's content (instance admins)",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});

registerCurrentRoute({
  method: "post",
  path: "/api/instance/client-support/inbox",
  tags: ["support"],
  summary: "Write back the hub's answer: what was sent, what was refused, and ticket status and replies (instance admins)",
  body: clientSupportInboxSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden },
});

// Every experimental REST route remains discoverable while its runtime feature
// flag and actor checks stay authoritative. Shared validators prevent drift.
for (const [method, path, body] of experimentalApiPaths) {
  const query = experimentalApiQueries[`${method.toUpperCase()} ${path}`];
  const metadata = experimentalApiMetadata[`${method.toUpperCase()} ${path}`];
  registry.registerPath({
    method,
    path,
    tags: ["Experimental"],
    summary: `${method.toUpperCase()} ${path
      .replace(/\{[^}]+\}/g, "")
      .replace(/\/api\//, "")
      .replaceAll("/", " ")}`,
    description:
      "Experimental API; the corresponding instance feature must be enabled. Existing route authorization applies." +
      (path.startsWith("/api/cases/{caseId}")
        ? " Pipeline case resource. On overlapping /cases routes the server selects the handler by resource identity; use a pipeline case ID."
        : path.startsWith("/api/cases/{id}")
          ? " Cases resource (not a pipeline case). Overlapping /cases routes select their handler by resource identity."
          : ""),
    request: {
      params: z.object(
        Object.fromEntries(
          [...path.matchAll(/\{([^}]+)\}/g)].map((match) => [
            match[1],
            z.string(),
          ]),
        ),
      ),
      ...(query ? { query } : {}),
      ...(path === "/api/cases/{id}/attachments"
        ? {
            body: {
              required: true,
              content: {
                "multipart/form-data": {
                  schema: {
                    type: "object",
                    required: ["file"],
                    properties: { file: { type: "string", format: "binary" } },
                  },
                },
              },
            },
          }
        : body
          ? {
              body: {
                required: true,
                content: { "application/json": { schema: body } },
              },
            }
          : {}),
    },
    responses: {
      ...Object.fromEntries(
        (metadata?.successStatuses ?? [200]).map((status) => [
          status,
          responses.ok(),
        ]),
      ),
      400: responses.badRequest,
      403: responses.forbidden,
      404: responses.notFound,
    },
  });
}

// ─── Spec builder ─────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildOpenApiDocument(): any {
  return applyDocumentFixups({
    openapi: "3.0.0",
    info: {
      title: "GS Agentic Manager API",
      version: "1.0.0",
      description: "REST API for the GS Agentic Manager AI agent management platform",
    },
    servers: [{ url: "/" }],
    components: registry.buildComponents(),
    paths: registry.buildPaths(),
  });
}

export const buildOpenApiSpec = buildOpenApiDocument;

export function openApiRoutes(
  opts: { deploymentMode?: DeploymentMode } = {},
) {
  const router = Router();
  const deploymentMode = opts.deploymentMode ?? "local_trusted";
  router.get("/openapi.json", (req, res) => {
    if (
      deploymentMode === "authenticated" &&
      (!req.actor || req.actor.type === "none")
    ) {
      throw unauthorized();
    }
    res.json(buildOpenApiDocument());
  });
  return router;
}

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local",
  tags: ["ai-connections"],
  summary: "Verify and save the local operator's CLI subscription account",
  body: localAiConnectionSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local/attempts",
  tags: ["ai-connections"], summary: "Prepare an isolated local subscription sign-in",
  body: localAiLoginStartSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "delete",
  path: "/api/companies/{companyId}/ai-connections/local/attempts/{sessionId}",
  tags: ["ai-connections"], summary: "Cancel an owned local subscription sign-in",
  responses: { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound },
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/ai-connections/local/check",
  tags: ["ai-connections"], summary: "Check the local operator's subscription sign-in without saving a connection",
  body: localAiConnectionSchema,
  responses: { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 422: r.unprocessable },
});

// Deep Dive tiles and agent drafts (GRE-4430). Every draft route names the Deep
// Dive with ?recordId=. Agents log interviews and propose rows as drafts; only a
// person approves or rejects.
const draftResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };
registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dives",
  tags: ["deep-dive"],
  summary: "List every client's Deep Dive, one tile each, with drafts and findings waiting for a person",
  responses: draftResponses,
});
registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/drafts",
  tags: ["deep-dive"],
  summary: "List one Deep Dive's agent drafts (?recordId=, optional ?status=draft|approved|rejected)",
  responses: draftResponses,
});
registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/drafts/{draftId}",
  tags: ["deep-dive"],
  summary: "Read one draft of this Deep Dive (?recordId=); another Deep Dive's draft is 404",
  responses: draftResponses,
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/drafts/interview-log",
  tags: ["deep-dive"],
  summary:
    "Log an interview from a Notion transcript as a draft (?recordId=): every question answered (answer and verbatim quote), " +
    "unclear or not answered, plus outside notes. Agents need a run id. draftId with expectedVersion revises an open draft",
  body: logDeepDiveInterviewSchema,
  responses: { 201: r.ok(), ...draftResponses, 409: r.conflict, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/drafts/record-proposal",
  tags: ["deep-dive"],
  summary: "Propose a register row (risk, decision, evidence and so on) as a draft (?recordId=)",
  body: proposeDeepDiveRecordSchema,
  responses: { 201: r.ok(), ...draftResponses, 409: r.conflict, 422: r.unprocessable },
});
registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/drafts/{draftId}/decision",
  tags: ["deep-dive"],
  summary: "Approve or reject a draft against the version read (people only, ?recordId=)",
  body: decideDeepDiveDraftSchema,
  responses: { ...draftResponses, 409: r.conflict },
});

// Deep Dive findings (GRE-2367). Proposed by a person or an agent; only a
// person validates, rejects or shares. A finding is never edited.
const findingResponses = { 200: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/findings",
  tags: ["deep-dive"],
  summary: "List the company's Deep Dive findings, optionally for one Investigation Stream",
  query: listDeepDiveFindingsQuerySchema,
  responses: findingResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/findings",
  tags: ["deep-dive"],
  summary:
    "Propose a finding in one GIF cell of a stream, citing evidence of the stream's client; supersedesFindingId " +
    "proposes a replacement for a validated finding (409 when one is already proposed)",
  body: proposeDeepDiveFindingSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "get",
  path: "/api/deep-dive/findings/{findingId}",
  tags: ["deep-dive"],
  summary: "Get one Deep Dive finding with its evidence",
  responses: findingResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/findings/{findingId}/decision",
  tags: ["deep-dive"],
  summary: "Validate or reject a proposed finding (people only); validating a replacement supersedes the old finding",
  body: decideDeepDiveFindingSchema,
  responses: { ...findingResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/findings/{findingId}",
  tags: ["deep-dive"],
  summary: "Set a finding Internal or Shared (people only); any other change is refused with 409, a finding is never edited",
  body: setDeepDiveFindingVisibilitySchema,
  responses: { ...findingResponses, 409: r.conflict },
});

// Deep Dive evidence and files (GRE-2395). One client file can be linked to
// many Deep Dive items; each link is Internal unless a person shares it.
const deepDiveFileResponses = { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/files",
  tags: ["deep-dive"],
  summary: "Evidence and files screen: each client file with where it came from, and held vs missing per Deep Dive item",
  responses: deepDiveFileResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/cases/{id}/deep-dive-files",
  tags: ["deep-dive"],
  summary:
    "Link one file or document request of the item's client to a Deep Dive item; Internal by default, " +
    "only a person may link it Shared (409 when already linked)",
  body: linkDeepDiveFileSchema,
  responses: { 201: r.ok(), 400: r.badRequest, 401: r.unauthorized, 403: r.forbidden, 404: r.notFound, 409: r.conflict, 422: r.unprocessable },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/cases/{id}/deep-dive-files/{linkId}",
  tags: ["deep-dive"],
  summary: "Set a file link Internal or Shared (only a person may share)",
  body: patchDeepDiveFileSchema,
  responses: { ...deepDiveFileResponses, 400: r.badRequest },
});

registerCurrentRoute({
  method: "delete",
  path: "/api/cases/{id}/deep-dive-files/{linkId}",
  tags: ["deep-dive"],
  summary: "Unlink a file from one Deep Dive item; the file and its other links stay",
  responses: deepDiveFileResponses,
});

// Deep Dive sessions (GRE-2368). Planned -> Live -> Closed; each question comes
// back with what is already known about its GIF cell.
const sessionResponses = { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };
const sessionWriteResponses = { ...sessionResponses, 400: r.badRequest, 409: r.conflict, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/sessions",
  tags: ["deep-dive"],
  summary: "List the company's Deep Dive sessions with question and answer counts",
  responses: sessionResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/sessions",
  tags: ["deep-dive"],
  summary: "Plan a session (Planned, Internal), optionally with questions in GIF cells of the company's streams",
  body: planDeepDiveSessionSchema,
  responses: { ...sessionWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "get",
  path: "/api/deep-dive/sessions/{sessionId}",
  tags: ["deep-dive"],
  summary: "Get a session with its questions, each with what is already known about its GIF cell",
  responses: sessionResponses,
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/sessions/{sessionId}",
  tags: ["deep-dive"],
  summary: "Change a session's title or date until it closes, or set it Internal/Shared (only a person may share)",
  body: updateDeepDiveSessionSchema,
  responses: sessionWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/sessions/{sessionId}/start",
  tags: ["deep-dive"],
  summary: "Start a planned session that has questions (Planned -> Live)",
  responses: sessionWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/sessions/{sessionId}/close",
  tags: ["deep-dive"],
  summary: "Close a live session (Live -> Closed); a closed session is kept as it was run",
  responses: sessionWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/sessions/{sessionId}/questions",
  tags: ["deep-dive"],
  summary: "Add a question in one GIF cell to a planned or live session; the prompt defaults to the GIF question",
  body: addDeepDiveSessionQuestionSchema,
  responses: { ...sessionWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/session-questions/{questionId}",
  tags: ["deep-dive"],
  summary: "Change a question's prompt while planned, or record its answer while live",
  body: updateDeepDiveSessionQuestionSchema,
  responses: sessionWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/session-questions/{questionId}",
  tags: ["deep-dive"],
  summary: "Remove a question while its session is planned",
  responses: sessionWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/session-questions/{questionId}/finding",
  tags: ["deep-dive"],
  summary:
    "Turn an answer into a proposed finding in the question's stream and GIF cell (once per answer); " +
    "the statement defaults to the answer",
  body: answerToDeepDiveFindingSchema,
  responses: { ...sessionWriteResponses, 201: r.ok() },
});

// Parallel Interview rounds (GRE-2611): one round per Deep Dive, a question set
// per team or person drafted from what is known, and a person's approval.
const interviewResponses = { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };
const interviewWriteResponses = { ...interviewResponses, 400: r.badRequest, 409: r.conflict, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/interview-round",
  tags: ["deep-dive"],
  summary: "Get the Parallel Interview round (or null) with its question sets, and the teams or people not yet given a set",
  responses: interviewResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/interview-round",
  tags: ["deep-dive"],
  summary: "Set up the company's one interview round: per team or per person, target length and Everest's context pack",
  body: createDeepDiveInterviewRoundSchema,
  responses: { ...interviewWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/interview-rounds/{roundId}",
  tags: ["deep-dive"],
  summary: "Change the round's mode, length or context pack while it is in Setup (the mode only while it has no sets)",
  body: updateDeepDiveInterviewRoundSchema,
  responses: interviewWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/sets",
  tags: ["deep-dive"],
  summary:
    "Draft a question set for one team or person: Known cells are placed, Indicated validated, Unknown investigated",
  body: draftDeepDiveInterviewSetSchema,
  responses: { ...interviewWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/interview-sets/{setId}",
  tags: ["deep-dive"],
  summary: "Replace a set's questions while the round is in Setup; the set goes back to Draft",
  body: updateDeepDiveInterviewSetSchema,
  responses: interviewWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-sets/{setId}/redraft",
  tags: ["deep-dive"],
  summary: "Draft a set again from what the Deep Dive knows now; the set goes back to Draft",
  responses: interviewWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-sets/{setId}/approve",
  tags: ["deep-dive"],
  summary: "Approve a set's questions (only a person may approve)",
  responses: interviewWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/interview-sets/{setId}",
  tags: ["deep-dive"],
  summary: "Remove a question set while the round is in Setup",
  responses: interviewWriteResponses,
});

// Parallel Interview invites (GRE-2665): open the round on the website, invite
// people (only website ids are stored), send again or remind, and read the live
// status per team and per person. Only a person opens and sends.
registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/interview-round/progress",
  tags: ["deep-dive"],
  summary: "Read the round's live status per team and per person from the website (names and emails are not stored)",
  responses: { ...interviewResponses, 409: r.conflict, 502: { description: "The website did not answer or answered in a form GSAM does not understand" } },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/open",
  tags: ["deep-dive"],
  summary: "Open the round on the website (only a person; refused until every question set is approved)",
  body: openDeepDiveInterviewRoundSchema,
  responses: { ...interviewWriteResponses, 502: { description: "The website did not answer or answered in a form GSAM does not understand" } },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/invites",
  tags: ["deep-dive"],
  summary: "Invite people from the board or by hand; the website makes the account or uses an existing website user",
  body: inviteDeepDiveInterviewPeopleSchema,
  responses: { ...interviewWriteResponses, 502: { description: "The website did not answer or answered in a form GSAM does not understand" } },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/invites/send",
  tags: ["deep-dive"],
  summary: "Email the join link again (resend) or a reminder (remind) to people this round invited",
  body: sendDeepDiveInterviewInvitesSchema,
  responses: { ...interviewWriteResponses, 502: { description: "The website did not answer or answered in a form GSAM does not understand" } },
});

// Parallel Interview synthesis (GRE-2666): the tool a GSAM agent calls. It reads
// the round's interviews through gs-interview-v1, applies the rules in code
// (two voices, quote gate, label merge, roll-up by team) and writes only
// Proposed, Internal items. Only a person accepts or rejects one.
const bridgeDown = { 502: { description: "The website did not answer or answered in a form GSAM does not understand" } };

registerCurrentRoute({
  method: "get",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/evidence",
  tags: ["deep-dive"],
  summary:
    "Read the round's interviews with every synthesis rule applied: merged themes with voices and promotion, " +
    "allowed quotes, roll-up by team and people for the board (no raw answers)",
  responses: { ...interviewResponses, 409: r.conflict, ...bridgeDown },
});

registerCurrentRoute({
  method: "get",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/proposals",
  tags: ["deep-dive"],
  summary: "List the round's synthesis proposals and what a person decided",
  responses: { ...interviewResponses, 409: r.conflict },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/proposals",
  tags: ["deep-dive"],
  summary:
    "Submit the agent's statements for promoted themes, with quotes; checked against fresh evidence, " +
    "all or nothing, and written as Proposed and Internal",
  body: submitDeepDiveSynthesisSchema,
  responses: { ...interviewWriteResponses, 201: r.ok(), ...bridgeDown },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/withdrawals",
  tags: ["deep-dive"],
  summary: "Apply the website's withdrawals: remove the withdrawn people's quotes and undecided proposals",
  responses: { ...interviewResponses, 409: r.conflict, ...bridgeDown },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-proposals/{proposalId}/decision",
  tags: ["deep-dive"],
  summary: "Accept or reject a synthesis proposal (only a person). Accepting makes its Internal Deep Dive record: a pain or finding becomes a proposed finding in the given stream and GIF cell, a process a process candidate, a person a board person named live from the website, a quote evidence for its theme",
  body: decideDeepDiveInterviewProposalSchema,
  responses: interviewWriteResponses,
});

// Parallel Interview release (GRE-2667): only a person releases the reviewed
// synthesis to the client's website, keyed by the organisation id, or
// withdraws it. Agents get 403 on both.
registerCurrentRoute({
  method: "get",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/release",
  tags: ["deep-dive"],
  summary: "Read what the client sees now (read live from the website) and whether the synthesis is reviewed enough to release",
  responses: { ...interviewResponses, 409: r.conflict, ...bridgeDown },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/release",
  tags: ["deep-dive"],
  summary:
    "Release the reviewed synthesis to the client (only a person): the accepted themes and quotes are pushed to the " +
    "website under the round's organisation id and the client sees them at once",
  body: releaseDeepDiveInterviewSynthesisSchema,
  responses: { ...interviewWriteResponses, ...bridgeDown },
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/interview-rounds/{roundId}/synthesis/withdraw",
  tags: ["deep-dive"],
  summary: "Withdraw the released synthesis (only a person): the client stops seeing it at once",
  responses: { ...interviewWriteResponses, ...bridgeDown },
});

// Deep Dive boards (GRE-2369). Every write answers with the whole board it
// changed. An arrow on the process board is a recorded handoff, nothing else.
const boardResponses = { 200: r.ok(), 401: r.unauthorized, 403: r.forbidden, 404: r.notFound };
const boardWriteResponses = { ...boardResponses, 400: r.badRequest, 409: r.conflict, 422: r.unprocessable };

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/organisation",
  tags: ["deep-dive"],
  summary: "Get the organisation board: units, people (placed and unplaced) and each person's tasks with their fate",
  responses: boardResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/org-units",
  tags: ["deep-dive"],
  summary: "Add a unit (Internal) to the organisation board",
  body: createDeepDiveUnitSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/org-units/{unitId}",
  tags: ["deep-dive"],
  summary: "Change a unit: name, type, parent, lead, headcount, order, or Internal/Shared (only a person may share)",
  body: updateDeepDiveUnitSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/org-units/{unitId}",
  tags: ["deep-dive"],
  summary: "Remove a unit; units under it move to the top and its people become unplaced",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/people",
  tags: ["deep-dive"],
  summary: "Add a person (Internal), placed in a unit or unplaced",
  body: createDeepDivePersonSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/people/{personId}",
  tags: ["deep-dive"],
  summary: "Change a person: name, role, side, unit, who they report to, or Internal/Shared (only a person may share)",
  body: updateDeepDivePersonSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/people/{personId}",
  tags: ["deep-dive"],
  summary: "Remove a person and their tasks",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/deep-dive/people/{personId}/tasks",
  tags: ["deep-dive"],
  summary: "Record a task a person does, with hours and its fate in the target state",
  body: createDeepDiveTaskSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/person-tasks/{taskId}",
  tags: ["deep-dive"],
  summary: "Change a task, its hours or its fate, or Internal/Shared (only a person may share)",
  body: updateDeepDiveTaskSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/person-tasks/{taskId}",
  tags: ["deep-dive"],
  summary: "Remove a task",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/process-board",
  tags: ["deep-dive"],
  summary: "Get the process board: offerings (lanes), processes with saved positions, and recorded handoffs (the only arrows)",
  responses: boardResponses,
});

registerCurrentRoute({
  method: "put",
  path: "/api/companies/{companyId}/deep-dive/process-board/layout",
  tags: ["deep-dive"],
  summary: "Save where process cards sit; layout only, it never draws an arrow",
  body: saveDeepDiveProcessLayoutSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/offerings",
  tags: ["deep-dive"],
  summary: "Add an offering (a lane on the process board)",
  body: createDeepDiveOfferingSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/offerings/{offeringId}",
  tags: ["deep-dive"],
  summary: "Rename or reorder an offering, or set it Internal/Shared (only a person may share)",
  body: updateDeepDiveOfferingSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/offerings/{offeringId}",
  tags: ["deep-dive"],
  summary: "Remove an offering; its processes move to the lane no offering names",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/processes",
  tags: ["deep-dive"],
  summary: "Add a process (Internal) to a lane",
  body: createDeepDiveProcessSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/processes/{processId}",
  tags: ["deep-dive"],
  summary: "Change a process: name, offering (lane), who runs it, unit, or Internal/Shared (only a person may share)",
  body: updateDeepDiveProcessSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/processes/{processId}",
  tags: ["deep-dive"],
  summary: "Remove a process with its handoffs and their arrows",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/handoffs",
  tags: ["deep-dive"],
  summary: "Record a handoff between two processes, naming what is handed over; this is the only way an arrow appears",
  body: recordDeepDiveHandoffSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/handoffs/{handoffId}",
  tags: ["deep-dive"],
  summary: "Change what a handoff hands over, or set it Internal/Shared (only a person may share)",
  body: updateDeepDiveHandoffSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/handoffs/{handoffId}",
  tags: ["deep-dive"],
  summary: "Remove a handoff and its arrow",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/opportunities",
  tags: ["deep-dive"],
  summary: "Get opportunities with the validated findings that point at them, builds, and KPIs with the processes that move them",
  responses: boardResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/opportunities",
  tags: ["deep-dive"],
  summary: "Add an opportunity (Internal); it needs a desired outcome and links only validated findings",
  body: createDeepDiveOpportunitySchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/opportunities/{opportunityId}",
  tags: ["deep-dive"],
  summary: "Change an opportunity or the set of findings that point at it; only a person validates or shares it",
  body: updateDeepDiveOpportunitySchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/opportunities/{opportunityId}",
  tags: ["deep-dive"],
  summary: "Remove an opportunity; its builds stay and serve no opportunity",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/builds",
  tags: ["deep-dive"],
  summary: "Add a proposed build (Internal), optionally serving one opportunity",
  body: createDeepDiveBuildSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/builds/{buildId}",
  tags: ["deep-dive"],
  summary: "Change a build, its state (some states need a reason) or the opportunity it serves; only a person shares it",
  body: updateDeepDiveBuildSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/builds/{buildId}",
  tags: ["deep-dive"],
  summary: "Remove a build",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/kpis",
  tags: ["deep-dive"],
  summary: "Add a KPI (Internal) with its owner, baseline (value, definition, period) and target, and the processes that move it",
  body: createDeepDiveKpiSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/kpis/{kpiId}",
  tags: ["deep-dive"],
  summary: "Change a KPI or the set of processes that move it; only a person shares it",
  body: updateDeepDiveKpiSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/kpis/{kpiId}",
  tags: ["deep-dive"],
  summary: "Remove a KPI and its process links",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/traceability",
  tags: ["deep-dive"],
  summary: "Get the chain North Star → Source → Finding → Opportunity → Design → Commercial → Roadmap → KPI and every link that is broken",
  responses: boardResponses,
});

registerCurrentRoute({
  method: "get",
  path: "/api/companies/{companyId}/deep-dive/overview",
  tags: ["deep-dive"],
  summary: "Get what is next, progress by stream, the next session, open findings and the work only a person can do",
  responses: boardResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/commercials",
  tags: ["deep-dive"],
  summary: "Add a commercial case (Internal), optionally for one design",
  body: createDeepDiveCommercialSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/commercials/{commercialId}",
  tags: ["deep-dive"],
  summary: "Change a commercial case or the design it is for; only a person shares it",
  body: updateDeepDiveCommercialSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/commercials/{commercialId}",
  tags: ["deep-dive"],
  summary: "Remove a commercial case; roadmap items that delivered it stay and show as broken",
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "post",
  path: "/api/companies/{companyId}/deep-dive/roadmap",
  tags: ["deep-dive"],
  summary: "Add a roadmap item (Internal), optionally delivering one commercial case and moving KPIs",
  body: createDeepDiveRoadmapItemSchema,
  responses: { ...boardWriteResponses, 201: r.ok() },
});

registerCurrentRoute({
  method: "patch",
  path: "/api/deep-dive/roadmap/{roadmapItemId}",
  tags: ["deep-dive"],
  summary: "Change a roadmap item, its commercial case or the set of KPIs it moves; only a person shares it",
  body: updateDeepDiveRoadmapItemSchema,
  responses: boardWriteResponses,
});

registerCurrentRoute({
  method: "delete",
  path: "/api/deep-dive/roadmap/{roadmapItemId}",
  tags: ["deep-dive"],
  summary: "Remove a roadmap item and its KPI links",
  responses: boardWriteResponses,
});
