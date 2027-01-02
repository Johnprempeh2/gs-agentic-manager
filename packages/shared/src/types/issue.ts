import type { DraftDiffSegment } from "../draft-diff.js";
import type { AskType } from "../ask-types.js";
import type { RequestStepsRisk } from "../constants.js";
import type { ExecutionProjection, ExecutionBlocker } from "./execution-projection.js";
import type { ChatProvider } from "./chat-channels.js";
import type {
  IssueCommentAuthorType,
  IssueCommentMetadataRowType,
  IssueCommentPresentationKind,
  IssueCommentPresentationTone,
  IssueCommentPresentationDensity,
  IssueExecutionMonitorClearReason,
  IssueExecutionMonitorKind,
  IssueExecutionMonitorRecoveryPolicy,
  IssueExecutionMonitorStateStatus,
  IssueExecutionDecisionOutcome,
  IssueMonitorScheduledBy,
  IssueExecutionPolicyMode,
  IssueReferenceSourceKind,
  IssueExecutionStageType,
  IssueExecutionStateStatus,
  IssueHarnessKind,
  IssueOriginKind,
  IssuePriority,
  IssueReviewPolicy,
  IssueUnblockWaitingOn,
  IssueRecoveryActionKind,
  IssueRecoveryActionOutcome,
  IssueRecoveryActionOwnerType,
  IssueRecoveryActionStatus,
  IssueWorkMode,
  IssueThreadInteractionContinuationPolicy,
  IssueThreadInteractionCanonicalResolverPolicy,
  IssueThreadInteractionEffectiveResolverPolicySource,
  IssueThreadInteractionKind,
  IssueThreadInteractionLegacyResolverPolicyAlias,
  IssueThreadInteractionResolverPolicy,
  IssueThreadInteractionResolverPolicyProvenance,
  IssueThreadInteractionStatus,
  IssueStatus,
  GoalKind,
} from "../constants.js";
import type { Goal } from "./goal.js";
import type { Project, ProjectWorkspace } from "./project.js";
import type { ExecutionWorkspace, IssueExecutionWorkspaceSettings } from "./workspace-runtime.js";
import type { IssueWorkProduct } from "./work-product.js";
import type {
  LowTrustReviewPresetPolicy,
  SourceTrustMetadata,
  TrustAuthorizationPolicy,
} from "../trust-policy.js";

export type { IssueWorkMode };

export interface IssueAncestorProject {
  id: string;
  name: string;
  description: string | null;
  status: string;
  goalId: string | null;
  workspaces: ProjectWorkspace[];
  primaryWorkspace: ProjectWorkspace | null;
}

export interface IssueAncestorGoal {
  id: string;
  title: string;
  description: string | null;
  level: string;
  status: string;
}

export interface IssueAncestor {
  id: string;
  identifier: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  projectId: string | null;
  goalId: string | null;
  project: IssueAncestorProject | null;
  goal: IssueAncestorGoal | null;
}

export interface IssueLabel {
  id: string;
  companyId: string;
  name: string;
  color: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface IssueAssigneeAdapterOverrides {
  adapterConfig?: Record<string, unknown>;
  useProjectWorkspace?: boolean;
}

export type DocumentFormat = "markdown";

export interface IssueDocumentSummary {
  id: string;
  companyId: string;
  issueId: string;
  key: string;
  title: string | null;
  format: DocumentFormat;
  latestRevisionId: string | null;
  latestRevisionNumber: number;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  updatedByAgentId: string | null;
  updatedByUserId: string | null;
  lockedAt: Date | null;
  lockedByAgentId: string | null;
  lockedByUserId: string | null;
  sourceTrust?: SourceTrustMetadata | null;
  /** One extra agent allowed to write this document besides the task's assignee. */
  makerAgentId?: string | null;
  /** The revision marked as the current approved one, if any. */
  approvedRevisionId?: string | null;
  approvedRevisionNumber?: number | null;
  approvedAt?: Date | null;
  approvedByAgentId?: string | null;
  approvedByUserId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IssueDocument extends IssueDocumentSummary {
  body: string;
}

/**
 * A task's link to a document owned by another task in the same company. The
 * linking task reads the one live document instead of keeping a copy.
 */
export interface IssueDocumentLink {
  id: string;
  companyId: string;
  issueId: string;
  sourceIssueId: string;
  sourceIssueIdentifier: string | null;
  sourceIssueTitle: string;
  sourceIssueAssigneeAgentId: string | null;
  documentId: string;
  key: string;
  title: string | null;
  latestRevisionId: string | null;
  latestRevisionNumber: number;
  makerAgentId: string | null;
  approvedRevisionId: string | null;
  approvedRevisionNumber: number | null;
  approvedAt: Date | null;
  documentUpdatedAt: Date;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
}

export interface DocumentRevision {
  id: string;
  companyId: string;
  documentId: string;
  issueId: string;
  key: string;
  revisionNumber: number;
  title: string | null;
  format: DocumentFormat;
  body: string;
  changeSummary: string | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
}

export interface LegacyPlanDocument {
  key: "plan";
  body: string;
  source: "issue_description";
}

export type AcceptedPlanDecompositionStatus = "in_flight" | "completed";

export interface AcceptedPlanDecompositionChild {
  projectId?: string | null;
  projectWorkspaceId?: string | null;
  goalId?: string | null;
  blockedByIssueIds?: string[];
  title: string;
  description?: string | null;
  status: IssueStatus;
  workMode: IssueWorkMode;
  harnessKind?: IssueHarnessKind | null;
  priority: IssuePriority;
  reviewPolicy?: IssueReviewPolicy | null;
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
  requestDepth?: number;
  billingCode?: string | null;
  assigneeAdapterOverrides?: IssueAssigneeAdapterOverrides | null;
  executionPolicy?: IssueExecutionPolicy | null;
  executionWorkspaceId?: string | null;
  executionWorkspacePreference?: string | null;
  executionWorkspaceSettings?: IssueExecutionWorkspaceSettings | null;
  labelIds?: string[];
  acceptanceCriteria?: string[];
  blockParentUntilDone?: boolean;
}

export interface AcceptedPlanDecomposition {
  id: string;
  companyId: string;
  sourceIssueId: string;
  acceptedPlanRevisionId: string;
  acceptedInteractionId: string | null;
  status: AcceptedPlanDecompositionStatus;
  requestFingerprint: string;
  requestedChildCount: number;
  childIssueIds: string[];
  ownerAgentId: string | null;
  ownerUserId: string | null;
  ownerRunId: string | null;
  completedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface AcceptedPlanDecompositionResult {
  decomposition: AcceptedPlanDecomposition;
  childIssueIds: string[];
  newlyCreatedChildIssueIds: string[];
}

export interface AcceptedPlanDecompositionChildIssue {
  id: string;
  identifier: string | null;
  title: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}

export interface AcceptedPlanDecompositionSummary extends AcceptedPlanDecomposition {
  acceptedPlanRevisionNumber: number | null;
  childIssues: AcceptedPlanDecompositionChildIssue[];
}

export interface IssueRelationIssueSummary {
  id: string;
  identifier: string | null;
  title: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  terminalBlockers?: IssueRelationIssueSummary[];
  activeRecoveryAction?: IssueRecoveryAction | null;
  scheduledRetry?: IssueScheduledRetry | null;
}

export type IssueBlockerDiagnosticFlag =
  | "done_but_blocking"
  | "cancelled_blocker_in_set"
  | "workspace_finalize_pending";

export interface IssueBlockerDiagnosticIssueSummary {
  id: string;
  identifier: string | null;
  title: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}

export interface IssueBlockerDiagnosticNode extends IssueBlockerDiagnosticIssueSummary {
  isUnresolved: boolean;
  isDependencyReady: boolean;
  isPendingFinalize: boolean;
  flags: IssueBlockerDiagnosticFlag[];
}

export interface IssueBlockerDiagnosticsReadiness {
  allBlockersDone: boolean;
  isDependencyReady: boolean;
  unresolvedBlockerCount: number;
  pendingFinalizeBlockerCount: number;
}

export interface IssueBlockerDiagnosticsResponse {
  issue: IssueBlockerDiagnosticIssueSummary;
  diagnosis: string | null;
  readiness: IssueBlockerDiagnosticsReadiness | null;
  blockers: IssueBlockerDiagnosticNode[];
  omittedUnauthorizedBlockerCount: number | null;
  truncated: boolean;
  caps: {
    maxBlockers: number;
  };
}

export type IssueWakeDiagnosticWakeFailureClass = "failed" | "cancelled" | "skipped";

export interface IssueWakeDiagnosticWakeRequest {
  kind: "wake_request";
  agentId: string | null;
  source: string;
  reason: string | null;
  status: string;
  coalescedCount: number;
  runId: string | null;
  requestedAt: string;
  claimedAt: string | null;
  finishedAt: string | null;
  failureClass: IssueWakeDiagnosticWakeFailureClass | null;
}

export interface IssueWakeDiagnosticActivityRecord {
  kind: "activity";
  action: string;
  entityType: string;
  agentId: string | null;
  runId: string | null;
  createdAt: string;
  source: string | null;
  requestedReason: string | null;
  previousReason: string | null;
  rootIssueId: string | null;
  holdId: string | null;
  summary: string;
}

export type IssueWakeDiagnosticEvent =
  | IssueWakeDiagnosticWakeRequest
  | IssueWakeDiagnosticActivityRecord;

/** GRE-7657: the recovery hold that parks every wake on the task. */
export interface IssueWakeDiagnosticRecoveryHold {
  /** Withheld, like other internal ids, from readers outside the company. */
  recoveryActionId: string | null;
  runId: string | null;
  cause: string;
  heldSince: string;
}

export interface IssueWakeDiagnosticsResponse {
  issue: IssueBlockerDiagnosticIssueSummary;
  diagnosis: string | null;
  likelyReason: string | null;
  recoveryHold?: IssueWakeDiagnosticRecoveryHold | null;
  events: IssueWakeDiagnosticEvent[];
  wakeRequestCount: number;
  activityRecordCount: number;
  truncated: boolean;
  truncatedSections: {
    wakeRequests: boolean;
    activityRecords: boolean;
  };
  caps: {
    maxWakeRequests: number;
    maxActivityRecords: number;
    lookbackDays: number;
  };
}

export interface IssueSubtreeDiagnosticNode {
  issue: IssueBlockerDiagnosticIssueSummary;
  parentId: string | null;
  depth: number;
  diagnosis: string | null;
  likelyReason: string | null;
  blockers: IssueBlockerDiagnosticNode[];
  blockerReadiness: IssueBlockerDiagnosticsReadiness | null;
  omittedUnauthorizedBlockerCount: number | null;
  wakeEvents: IssueWakeDiagnosticEvent[];
  wakeRequestCount: number;
  activityRecordCount: number;
  truncated: boolean;
  truncatedSections: {
    blockers: boolean;
    wakeRequests: boolean;
    activityRecords: boolean;
  };
}

export type IssueSubtreeDiagnosticEdge =
  | {
    kind: "parent";
    fromIssueId: string;
    toIssueId: string;
    timestamp: string | null;
  }
  | {
    kind: "blocks";
    fromIssueId: string;
    toIssueId: string;
    timestamp: string | null;
  }
  | {
    kind: "wake_request";
    issueId: string;
    agentId: string | null;
    reason: string | null;
    status: string;
    timestamp: string;
  }
  | {
    kind: "activity";
    issueId: string;
    action: string;
    timestamp: string;
  };

export interface IssueSubtreeDiagnosticsResponse {
  issue: IssueBlockerDiagnosticIssueSummary;
  diagnosis: string | null;
  likelyReason: string | null;
  nodes: IssueSubtreeDiagnosticNode[];
  edges: IssueSubtreeDiagnosticEdge[];
  nodeCount: number;
  omittedUnauthorizedNodeCount: number | null;
  truncated: boolean;
  truncatedSections: {
    nodes: boolean;
    depth: boolean;
    blockers: boolean;
    wakeRequests: boolean;
    activityRecords: boolean;
  };
  caps: {
    maxDepth: number;
    maxNodes: number;
    maxBlockersPerNode: number;
    maxWakeRequestsPerNode: number;
    maxActivityRecordsPerNode: number;
    lookbackDays: number;
  };
}

export type IssueBlockerAttentionState = "none" | "covered" | "stalled" | "needs_attention";

export type IssueBlockerAttentionReason =
  | "active_child"
  | "active_dependency"
  | "stalled_review"
  | "attention_required"
  | null;

export interface IssueBlockerAttentionIssueSummary {
  id: string;
  identifier: string | null;
  title: string;
}

export interface IssueBlockerAttention {
  state: IssueBlockerAttentionState;
  reason: IssueBlockerAttentionReason;
  unresolvedBlockerCount: number;
  coveredBlockerCount: number;
  stalledBlockerCount: number;
  attentionBlockerCount: number;
  pendingFinalizeBlockerIssueIds?: string[];
  sampleBlockerIdentifier: string | null;
  sampleStalledBlockerIdentifier: string | null;
  /**
   * True when a blocker or one of its open descendants is actively progressing,
   * or, for a blocked task with no open blockers, when the task itself has a
   * run, a pending ask of a person, or a scheduled monitor.
   */
  blockingTreeLive?: boolean;
  /** The direct blocker whose chain contains the sampled terminal blocker. */
  directBlockerIssueId?: string | null;
  /** The sampled blocker that requires action, rather than the blocked root. */
  terminalBlockerIssueId?: string | null;
  /** Link-ready details for the sampled blocker, including non-terminal intermediate nodes. */
  terminalBlocker?: IssueBlockerAttentionIssueSummary | null;
}

export type IssueReviewAttentionState = "none" | "covered" | "stalled";

export type IssueReviewAttentionPathKind =
  | "execution_participant"
  | "interaction"
  | "approval"
  | "monitor"
  | "human_reviewer"
  | "active_run"
  | "queued_wake"
  | "recovery"
  | "blocker";

export interface IssueReviewAttentionPath {
  kind: IssueReviewAttentionPathKind;
  label: string;
  responder: string | null;
  since: string | null;
  ref: string | null;
}

export interface IssueReviewAttention {
  state: IssueReviewAttentionState;
  paths: IssueReviewAttentionPath[];
  reason: string | null;
}

export type StalledReviewDecisionAction = "approve" | "request_changes" | "send_back";

export interface StalledReviewDecisionResponse {
  issue: Issue;
  action: StalledReviewDecisionAction;
  comment: IssueComment | null;
  wakeQueued: boolean;
}

export type IssueInboxAttentionKind = "blocked";

export type IssueBlockedInboxState =
  | "needs_attention"
  | "awaiting_decision"
  | "external_wait"
  | "recovery_open"
  | "missing_disposition";

export type IssueBlockedInboxSeverity = "critical" | "high" | "medium" | "low";

export type IssueBlockedInboxReason =
  | "blocked_by_unassigned_issue"
  | "blocked_by_assigned_backlog_issue"
  | "blocked_by_uninvokable_assignee"
  | "blocked_by_cancelled_issue"
  | "blocked_without_action_path"
  | "blocked_chain_stalled"
  | "invalid_review_participant"
  | "in_review_without_action_path"
  | "missing_successful_run_disposition"
  | "pending_board_decision"
  | "pending_user_decision"
  | "external_owner_action"
  | "open_recovery_issue";

export type IssueBlockedInboxOwnerType = "agent" | "user" | "board" | "external" | "unknown";

export interface IssueBlockedInboxIssueRef {
  id: string;
  identifier: string | null;
  title: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}

export interface IssueBlockedInboxOwner {
  type: IssueBlockedInboxOwnerType;
  agentId: string | null;
  userId: string | null;
  label: string | null;
}

export interface IssueBlockedInboxAction {
  label: string;
  detail: string | null;
}

export interface IssueBlockedInboxAttention {
  kind: IssueInboxAttentionKind;
  state: IssueBlockedInboxState;
  reason: IssueBlockedInboxReason;
  severity: IssueBlockedInboxSeverity;
  stoppedSinceAt: string | null;
  owner: IssueBlockedInboxOwner;
  action: IssueBlockedInboxAction;
  sourceIssue: IssueBlockedInboxIssueRef | null;
  leafIssue: IssueBlockedInboxIssueRef | null;
  recoveryIssue: IssueBlockedInboxIssueRef | null;
  approvalId: string | null;
  interactionId: string | null;
  sampleIssueIdentifier: string | null;
  redaction: {
    externalDetailsRedacted: boolean;
    secretFieldsOmitted: true;
  };
}

export type IssueUnblockOwner = { agentId: string } | { userId: string } | "board";

export interface IssueUnblockDescriptor {
  owner: IssueUnblockOwner;
  action: string;
  /** Who the task is waiting on: a client, the board, or someone outside the company. */
  waitingOn?: IssueUnblockWaitingOn;
  /** The calendar day (YYYY-MM-DD, UTC) the task expects to hear back by. */
  expectedBy?: string;
  /**
   * The card (issue-thread interaction) the task waits on. When that card is
   * answered, the task goes back to todo and its assignee is woken (GRE-2286).
   */
  interactionId?: string;
  /**
   * Set by the server only: the recheck day (`expectedBy`, or a date named in
   * `action`) the unblock owner or assignee was already woken for, so the
   * "date passed" wake fires once per date.
   */
  expectedByWokenFor?: string;
}

export interface IssueRecoveryAction {
  id: string;
  companyId: string;
  sourceIssueId: string;
  recoveryIssueId: string | null;
  kind: IssueRecoveryActionKind;
  status: IssueRecoveryActionStatus;
  ownerType: IssueRecoveryActionOwnerType;
  ownerAgentId: string | null;
  ownerUserId: string | null;
  previousOwnerAgentId: string | null;
  returnOwnerAgentId: string | null;
  cause: string;
  fingerprint: string;
  evidence: Record<string, unknown>;
  nextAction: string;
  wakePolicy: Record<string, unknown> | null;
  monitorPolicy: Record<string, unknown> | null;
  attemptCount: number;
  maxAttempts: number | null;
  timeoutAt: Date | string | null;
  lastAttemptAt: Date | string | null;
  outcome: IssueRecoveryActionOutcome | null;
  resolutionNote: string | null;
  resolvedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export type SuccessfulRunHandoffStateKind = "required" | "resolved" | "escalated";

export interface SuccessfulRunHandoffState {
  state: SuccessfulRunHandoffStateKind;
  required: boolean;
  hasLiveContinuation: boolean;
  liveRunId?: string | null;
  sourceRunId: string | null;
  correctiveRunId: string | null;
  assigneeAgentId: string | null;
  detectedProgressSummary: string | null;
  createdAt: Date | string | null;
}

export type IssueScheduledRetryStatus = "scheduled_retry" | "queued" | "running" | "cancelled";

export interface IssueScheduledRetry {
  runId: string;
  status: IssueScheduledRetryStatus;
  agentId: string;
  agentName: string | null;
  retryOfRunId: string | null;
  scheduledRetryAt: Date | string | null;
  scheduledRetryAttempt: number;
  scheduledRetryReason: string | null;
  retryExhaustedReason?: string | null;
  error?: string | null;
  errorCode?: string | null;
}

/** The task's most recent finished run, so list rows can say why it stopped (GRE-403). */
export interface IssueLatestRun {
  status: string;
  errorCode: string | null;
  finishedAt: Date | string | null;
}

export type IssueRetryNowOutcome =
  | "promoted"
  | "already_promoted"
  | "no_scheduled_retry"
  | "gate_suppressed";

export interface IssueRetryNowResponse {
  outcome: IssueRetryNowOutcome;
  message: string;
  scheduledRetry: IssueScheduledRetry | null;
}

export interface IssueRelation {
  id: string;
  companyId: string;
  issueId: string;
  relatedIssueId: string;
  type: "blocks";
  relatedIssue: IssueRelationIssueSummary;
}

export interface IssueReferenceSource {
  kind: IssueReferenceSourceKind;
  sourceRecordId: string | null;
  label: string;
  matchedText: string | null;
}

export interface IssueRelatedWorkItem {
  issue: IssueRelationIssueSummary;
  mentionCount: number;
  sources: IssueReferenceSource[];
}

export type IssueRelatedWorkDirection = "outbound" | "inbound";

export interface IssueRelatedWorkSummary {
  outbound: IssueRelatedWorkItem[];
  inbound: IssueRelatedWorkItem[];
  /**
   * Issue reads carry only the first ISSUE_RELATED_WORK_PREVIEW_LIMIT rows each
   * way; these give the full counts. Page the rest from
   * GET /api/issues/:id/related-work.
   */
  outboundTotal?: number;
  inboundTotal?: number;
}

export interface IssueRelatedWorkPage {
  direction: IssueRelatedWorkDirection;
  items: IssueRelatedWorkItem[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
}

export interface IssueExecutionStagePrincipal {
  type: "agent" | "user";
  agentId?: string | null;
  userId?: string | null;
}

export interface IssueExecutionStageParticipant extends IssueExecutionStagePrincipal {
  id: string;
}

export interface IssueExecutionStage {
  id: string;
  type: IssueExecutionStageType;
  approvalsNeeded: 1;
  participants: IssueExecutionStageParticipant[];
}

export interface IssueExecutionMonitorPolicy {
  nextCheckAt: string;
  notes: string | null;
  scheduledBy: IssueMonitorScheduledBy;
  kind?: IssueExecutionMonitorKind | null;
  serviceName?: string | null;
  externalRef?: string | null;
  timeoutAt?: string | null;
  maxAttempts?: number | null;
  recoveryPolicy?: IssueExecutionMonitorRecoveryPolicy | null;
  /**
   * True when the caller gave no maxAttempts or timeoutAt and the server set
   * the default bound (GRE-9910). At that bound the manager is told.
   */
  defaultBound?: boolean;
}

export interface IssueExecutionPolicy {
  mode: IssueExecutionPolicyMode;
  commentRequired: boolean;
  stages: IssueExecutionStage[];
  monitor?: IssueExecutionMonitorPolicy | null;
  reviewPreset?: LowTrustReviewPresetPolicy;
  authorizationPolicy?: TrustAuthorizationPolicy;
  /**
   * Accepted for stored policies; no longer routes anything. A stage hands
   * its review only to its listed participants, whatever the round count
   * (GRE-2161).
   */
  maxReviewRounds?: number | null;
}

export interface IssueExecutionMonitorState {
  status: IssueExecutionMonitorStateStatus;
  nextCheckAt: string | null;
  lastTriggeredAt: string | null;
  attemptCount: number;
  notes: string | null;
  scheduledBy: IssueMonitorScheduledBy | null;
  kind?: IssueExecutionMonitorKind | null;
  serviceName?: string | null;
  externalRef?: string | null;
  timeoutAt?: string | null;
  maxAttempts?: number | null;
  recoveryPolicy?: IssueExecutionMonitorRecoveryPolicy | null;
  defaultBound?: boolean;
  clearedAt: string | null;
  clearReason: IssueExecutionMonitorClearReason | null;
}

export interface IssueReviewRequest {
  instructions: string;
}

export interface IssueExecutionState {
  status: IssueExecutionStateStatus;
  currentStageId: string | null;
  currentStageIndex: number | null;
  currentStageType: IssueExecutionStageType | null;
  currentParticipant: IssueExecutionStagePrincipal | null;
  returnAssignee: IssueExecutionStagePrincipal | null;
  reviewRequest: IssueReviewRequest | null;
  completedStageIds: string[];
  lastDecisionId: string | null;
  lastDecisionOutcome: IssueExecutionDecisionOutcome | null;
  monitor?: IssueExecutionMonitorState | null;
  /** Consecutive agent-initiated changes-requested rounds on the current stage. */
  changesRequestedCount?: number;
}

export interface IssueExecutionDecision {
  id: string;
  companyId: string;
  issueId: string;
  stageId: string;
  stageType: IssueExecutionStageType;
  actorAgentId: string | null;
  actorUserId: string | null;
  outcome: IssueExecutionDecisionOutcome;
  body: string;
  createdByRunId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type IssueWatchdogStatus = "active" | "disabled";

export interface IssueWatchdogSummary {
  id: string;
  companyId: string;
  issueId: string;
  watchdogAgentId: string;
  instructions: string | null;
  status: IssueWatchdogStatus;
  watchdogIssueId: string | null;
  lastObservedFingerprint: string | null;
  lastReviewedFingerprint: string | null;
  lastTriggeredAt: Date | null;
  lastCompletedAt: Date | null;
  triggerCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface IssueWatchdog extends IssueWatchdogSummary {
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdByRunId: string | null;
  updatedByAgentId: string | null;
  updatedByUserId: string | null;
  updatedByRunId: string | null;
}

export interface IssueChangeReceiptEntry {
  from: unknown;
  to: unknown;
  updated?: true;
}

export type IssueChanges = Record<string, IssueChangeReceiptEntry>;

export interface Issue {
  conversationAgentId?: string | null;
  conversationUserId?: string | null;
  /** Server-owned Slack lifecycle projection; not writable through task updates. */
  externalConversationState?: "active" | "waiting" | null;
  conversationState?: "active" | "waiting" | null;
  conversationSessionGeneration?: number;
  conversationBoundaryCommentId?: string | null;
  activeRun?: { id: string; status: string; agentId: string; invocationSource: string;
    triggerDetail: string | null; startedAt: Date | string | null; finishedAt: Date | string | null;
    createdAt: Date | string; execution?: ExecutionProjection } | null;
  id: string;
  companyId: string;
  projectId: string | null;
  projectWorkspaceId: string | null;
  goalId: string | null;
  /**
   * Kind of the linked goal (`goalId`), not of the issue itself: most issues link to the
   * company `vision` goal and show `vision`. Only list reads set it; single-issue reads omit it.
   */
  goalKind?: GoalKind | null;
  parentId: string | null;
  ancestors?: IssueAncestor[];
  title: string;
  description: string | null;
  descriptionTruncated?: boolean;
  status: IssueStatus;
  workMode: IssueWorkMode;
  priority: IssuePriority;
  reviewPolicy: IssueReviewPolicy | null;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  /** The team the task was assigned to (GRE-437); the assignee is its lead. */
  teamId?: string | null;
  checkoutRunId: string | null;
  executionRunId: string | null;
  executionAgentNameKey: string | null;
  executionLockedAt: Date | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  responsibleUserId: string | null;
  issueNumber: number | null;
  identifier: string | null;
  originKind?: IssueOriginKind;
  originId?: string | null;
  originRunId?: string | null;
  originIdentityContextId?: string | null;
  continuationIdentityContextId?: string | null;
  originFingerprint?: string | null;
  requestDepth: number;
  billingCode: string | null;
  assigneeAdapterOverrides: IssueAssigneeAdapterOverrides | null;
  executionPolicy?: IssueExecutionPolicy | null;
  executionState?: IssueExecutionState | null;
  monitorNextCheckAt?: Date | null;
  monitorLastTriggeredAt?: Date | null;
  monitorAttemptCount?: number;
  monitorNotes?: string | null;
  monitorScheduledBy?: IssueMonitorScheduledBy | null;
  executionWorkspaceId: string | null;
  executionWorkspacePreference: string | null;
  executionWorkspaceSettings: IssueExecutionWorkspaceSettings | null;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  hiddenAt: Date | null;
  /** "Not now": set while the task is tabled (parked, no agent wakes). */
  tabledAt?: Date | null;
  /** Optional return date; null means tabled until brought back. */
  tabledUntil?: Date | null;
  tabledByUserId?: string | null;
  /** Status the task returns to when it comes back. */
  tabledFromStatus?: IssueStatus | null;
  /** Set by the hourly "looks finished" check; the task's status is unchanged. */
  looksFinishedAt?: Date | null;
  /** Why the check thinks the task is finished, one sentence each. */
  looksFinishedReasons?: string[] | null;
  /** Set when the project lead marks this task as one that drives the project. */
  keyTaskAt?: Date | null;
  /**
   * Deadline "YYYY-MM-DD" of a plan action (GRE-1188). Only tasks under a
   * plan objective carry one; the board lists the overdue ones.
   */
  dueDate?: string | null;
  sourceTrust?: SourceTrustMetadata | null;
  labelIds?: string[];
  labels?: IssueLabel[];
  blockedBy?: IssueRelationIssueSummary[];
  blocks?: IssueRelationIssueSummary[];
  blockerAttention?: IssueBlockerAttention;
  reviewAttention?: IssueReviewAttention;
  blockedInboxAttention?: IssueBlockedInboxAttention | null;
  unblockDescriptor?: IssueUnblockDescriptor | null;
  blockedTransitionAt?: Date | null;
  blockedOwnerNotifiedAt?: Date | null;
  activeRecoveryAction?: IssueRecoveryAction | null;
  successfulRunHandoff?: SuccessfulRunHandoffState | null;
  executionBlocker?: ExecutionBlocker | null;
  watchdog?: IssueWatchdogSummary | null;
  scheduledRetry?: IssueScheduledRetry | null;
  latestRun?: IssueLatestRun | null;
  liveDescendantCount?: number;
  relatedWork?: IssueRelatedWorkSummary;
  referencedIssueIdentifiers?: string[];
  planDocument?: IssueDocument | null;
  documentSummaries?: IssueDocumentSummary[];
  legacyPlanDocument?: LegacyPlanDocument | null;
  project?: Project | null;
  goal?: Goal | null;
  currentExecutionWorkspace?: ExecutionWorkspace | null;
  workProducts?: IssueWorkProduct[];
  /** Present when this task is the durable counterpart of an external chat conversation. */
  externalChannelBinding?: import("./chat-channels.js").ExternalChannelBindingSummary | null;
  mentionedProjects?: Project[];
  myLastTouchAt?: Date | null;
  /** When the signed-in user last commented; only on lists asked for with a user context. */
  myLastCommentAt?: Date | null;
  /** When the signed-in user last opened the task; same lists as myLastCommentAt. */
  myLastReadAt?: Date | null;
  lastExternalCommentAt?: Date | null;
  lastActivityAt?: Date | null;
  isUnreadForMe?: boolean;
  archivedAt?: Date | null;
  archivedByActorType?: "user" | "agent" | null;
  archivedByAgentId?: string | null;
  archivedByRunId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CompactIssue = Pick<
  Issue,
  | "externalConversationState"
  | "id"
  | "companyId"
  | "projectId"
  | "projectWorkspaceId"
  | "goalId"
  | "goalKind"
  | "parentId"
  | "title"
  | "description"
  | "status"
  | "workMode"
  | "priority"
  | "reviewPolicy"
  | "assigneeAgentId"
  | "assigneeUserId"
  | "checkoutRunId"
  | "executionRunId"
  | "executionAgentNameKey"
  | "executionLockedAt"
  | "createdByAgentId"
  | "createdByUserId"
  | "issueNumber"
  | "identifier"
  | "originKind"
  | "originId"
  | "originRunId"
  | "requestDepth"
  | "billingCode"
  | "executionWorkspaceId"
  | "startedAt"
  | "completedAt"
  | "cancelledAt"
  | "createdAt"
  | "updatedAt"
  | "dueDate"
> & {
  labelIds?: string[];
  labels?: IssueLabel[];
  blockedBy?: IssueRelationIssueSummary[];
  blockerAttention?: IssueBlockerAttention;
  reviewAttention?: IssueReviewAttention;
  blockedInboxAttention?: IssueBlockedInboxAttention | null;
  unblockDescriptor?: IssueUnblockDescriptor | null;
  scheduledRetry?: IssueScheduledRetry | null;
  latestRun?: IssueLatestRun | null;
  /** Lets list rows show the waiting clock without the full monitor object. */
  monitorNextCheckAt?: Date | null;
  liveDescendantCount?: number;
  myLastTouchAt?: Date | null;
  /** When the signed-in user last commented; only on lists asked for with a user context. */
  myLastCommentAt?: Date | null;
  /** When the signed-in user last opened the task; same lists as myLastCommentAt. */
  myLastReadAt?: Date | null;
  lastExternalCommentAt?: Date | null;
  lastActivityAt?: Date | null;
  isUnreadForMe?: boolean;
  archivedAt?: Date | null;
  archivedByActorType?: "user" | "agent" | null;
  archivedByAgentId?: string | null;
  archivedByRunId?: string | null;
  activeRecoveryAction: IssueRecoveryAction | null;
  successfulRunHandoff: SuccessfulRunHandoffState | null;
};

/**
 * Where a comment's derived (non-stored-author) agent attribution came from,
 * in descending confidence:
 * - `run_id`: comment carries a `createdByRunId`/`derivedCreatedByRunId` whose
 *   run resolves directly to an agent (lossless).
 * - `run_log_comment_post`: a run log within the comment window contains the
 *   `comment id: {id}` post marker (lossless: the run recorded posting it).
 *
 * Only lossless signals are used. Pure run-window timing overlap is NOT a
 * source — it cannot distinguish an agent comment from a human board comment
 * that coincided with a run (Option A).
 */
export type IssueCommentDerivedAuthorSource =
  | "run_id"
  | "run_log_comment_post";

export interface IssueComment {
  clientRequestId?: string | null;
  conversationSessionGeneration?: number | null;
  id: string;
  companyId: string;
  issueId: string;
  authorType: IssueCommentAuthorType;
  authorAgentId: string | null;
  authorUserId: string | null;
  /** Responsible user attribution. Legacy and plugin-provided comment values may omit it. */
  onBehalfOfUserId?: string | null;
  createdByRunId?: string | null;
  derivedAuthorAgentId?: string | null;
  derivedCreatedByRunId?: string | null;
  derivedAuthorSource?: IssueCommentDerivedAuthorSource | null;
  body: string;
  presentation: IssueCommentPresentation | null;
  metadata: IssueCommentMetadata | null;
  deletedAt?: Date | null;
  deletedByType?: "agent" | "user" | null;
  deletedByAgentId?: string | null;
  deletedByUserId?: string | null;
  deletedByRunId?: string | null;
  sourceTrust?: SourceTrustMetadata | null;
  followUpRequested?: boolean;
  /** Delivery of this comment to the task's linked external chat, if any. */
  chatDelivery?: IssueCommentChatDelivery | null;
  /** The chat message this one replies to (same task only). */
  replyToCommentId?: string | null;
  /** A short quote of that message, for display and for the agent's wake. Null when it was removed. */
  replyTo?: IssueCommentReplyTo | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The message a chat reply answers, as a short quote. */
export interface IssueCommentReplyTo {
  commentId: string;
  authorType: IssueCommentAuthorType;
  authorAgentId: string | null;
  authorUserId: string | null;
  /** The first ~300 characters of the quoted message, on one line. */
  excerpt: string;
}

/**
 * `sending` covers queued and in-flight work. `delivery_unknown` means the
 * provider may or may not have shown it; it is never resent automatically.
 */
export type IssueCommentChatDeliveryState =
  | "sending"
  | "sent"
  | "failed"
  | "delivery_unknown"
  | "cancelled";

export interface IssueCommentChatDelivery {
  provider: ChatProvider;
  /** The least settled state across the comment's text and file parts. */
  state: IssueCommentChatDeliveryState;
  /** Safe provider error for a failed or unknown part. */
  error: string | null;
  updatedAt: Date;
}

export type IssueQueuedCommentProtocol = "paperclip_runner_v1" | "legacy";
export type IssueQueuedCommentQueueState = "deferred" | "queued";
export type IssueQueuedCommentSteeringDisposition =
  | "available"
  | "unsupported"
  | "temporarily_unavailable";

export interface IssueQueuedCommentEntry {
  /** Immutable response projected from its durable interaction receipt. */
  source?: {
    kind: "interaction";
    interactionId: string;
    interactionKind: string;
    requiresFreshSession?: boolean;
  };
  comment: IssueComment;
  position: number;
  canEdit: boolean;
  canDiscard: boolean;
}

/**
 * Authoritative projection of comments waiting to be delivered to an issue
 * run. `queueId` remains stable while a deferred wake is promoted to a queued
 * run. `revision` is opaque and must be echoed by queue mutations so a stale
 * browser cannot overwrite newer queue content or ordering.
 */
export interface IssueQueuedCommentQueue {
  issueId: string;
  queueId: string | null;
  state: IssueQueuedCommentQueueState | null;
  /** The currently-running turn that can accept same-turn steering. */
  targetRunId: string | null;
  revision: string;
  protocol: IssueQueuedCommentProtocol;
  steeringDisposition: IssueQueuedCommentSteeringDisposition;
  entries: IssueQueuedCommentEntry[];
  /** Current admission condition for a saved user continuation. */
  executionWait?: { reason: string; message: string } | null;
}

interface IssueCommentMetadataRowBase {
  type: IssueCommentMetadataRowType;
  label?: string | null;
}

export interface IssueCommentMetadataTextRow extends IssueCommentMetadataRowBase {
  type: "text";
  text: string;
}

export interface IssueCommentMetadataCodeRow extends IssueCommentMetadataRowBase {
  type: "code";
  code: string;
  language?: string | null;
}

export interface IssueCommentMetadataKeyValueRow extends IssueCommentMetadataRowBase {
  type: "key_value";
  label: string;
  value: string;
}

export interface IssueCommentMetadataIssueLinkRow extends IssueCommentMetadataRowBase {
  type: "issue_link";
  issueId?: string | null;
  identifier?: string | null;
  title?: string | null;
}

export interface IssueCommentMetadataAgentLinkRow extends IssueCommentMetadataRowBase {
  type: "agent_link";
  agentId: string;
  name?: string | null;
}

export interface IssueCommentMetadataRunLinkRow extends IssueCommentMetadataRowBase {
  type: "run_link";
  runId: string;
  agentId?: string | null;
  title?: string | null;
}

export type IssueCommentMetadataRow =
  | IssueCommentMetadataTextRow
  | IssueCommentMetadataCodeRow
  | IssueCommentMetadataKeyValueRow
  | IssueCommentMetadataIssueLinkRow
  | IssueCommentMetadataAgentLinkRow
  | IssueCommentMetadataRunLinkRow;

export interface IssueCommentMetadataSection {
  title?: string | null;
  rows: IssueCommentMetadataRow[];
}

export interface IssueCommentMetadata {
  version: 1;
  correction?: { targetRunId: string | null };
  /** Inbound channel attribution; never an authorization input. */
  sourceChannel?: "imessage-photon";
  sourceRunId?: string | null;
  sourceIdentityContextId?: string | null;
  authorizationReason?: string | null;
  /** Server-set on a message an executive agent sent first (agent messages); never accepted from a request. */
  outreach?: { priority: "urgent" | "normal" | "fyi"; subjectKey?: string | null; approvalId?: string | null };
  /** Server-set on a team chat poll (team chats); votes live in team_chat_poll_votes. */
  poll?: { question: string; options: Array<{ id: string; label: string }>; multiple: boolean; completedAt?: string | null };
  /** Server-set when a team chat member pins the message to the top of the chat. */
  pinned?: { byType: "user" | "agent"; byId: string; at: string };
  /** Server-set on a message that came in from a linked WhatsApp group (a guest, outside GSAM). */
  whatsappGroup?: { messageId: string; group: string; from: string };
  /** Display snapshot only. Retry authority comes from the current recovery action. */
  recovery?: {
    kind: "disposition_repair_escalated";
    actionId: string;
    attemptCount: number;
    maxAttempts: number;
    reason: string;
    assigneeAgentId: string | null;
  };
  sections: IssueCommentMetadataSection[];
}

export interface IssueCommentPresentation {
  kind: IssueCommentPresentationKind;
  tone: IssueCommentPresentationTone;
  title?: string | null;
  detailsDefaultOpen: boolean;
  density?: IssueCommentPresentationDensity;
}

export interface IssueThreadInteractionActorFields {
  createdByAgentId?: string | null;
  createdByUserId?: string | null;
  resolvedByAgentId?: string | null;
  resolvedByRunId?: string | null;
  resolvedByUserId?: string | null;
}

export interface SuggestedTaskDraft {
  clientKey: string;
  parentClientKey?: string | null;
  parentId?: string | null;
  title: string;
  description?: string | null;
  priority?: IssuePriority | null;
  workMode?: IssueWorkMode | null;
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
  projectId?: string | null;
  goalId?: string | null;
  billingCode?: string | null;
  labels?: string[];
  hiddenInPreview?: boolean;
}

export interface SuggestTasksPayload {
  version: 1;
  defaultParentId?: string | null;
  tasks: SuggestedTaskDraft[];
}

export interface SuggestTasksResultCreatedTask {
  clientKey: string;
  issueId: string;
  identifier?: string | null;
  title?: string | null;
  parentIssueId?: string | null;
  parentIdentifier?: string | null;
}

export interface SuggestTasksResult {
  version: 1;
  outcome?: "skipped" | "withdrawn" | "issue_closed" | "addressee_deleted";
  reason?: string | null;
  createdTasks?: SuggestTasksResultCreatedTask[];
  skippedClientKeys?: string[];
  rejectionReason?: string | null;
}

export interface AskUserQuestionsQuestionOption {
  id: string;
  label: string;
  description?: string | null;
  /**
   * When true, selecting this option reveals an inline free-text field instead
   * of acting as an inert choice. The typed answer is submitted as the
   * question's `otherText`. Author at most one free-text option per question and
   * do not add dead "I'll describe it" options that only duplicate the built-in
   * free-text affordance.
   */
  freeText?: boolean;
}

export interface AskUserQuestionsQuestion {
  id: string;
  prompt: string;
  helpText?: string | null;
  selectionMode: "single" | "multi";
  required?: boolean;
  /** False suppresses the legacy free-form fallback for closed select sets. */
  allowOther?: boolean;
  options: AskUserQuestionsQuestionOption[];
}

/**
 * Provider-neutral presentation retained when a live harness question has to
 * fall back to the durable issue interaction lifecycle. This intentionally
 * mirrors `paperclip.question_set.v1` without making the shared package depend
 * on a particular runner implementation.
 */
export interface PaperclipQuestionSetOption {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface PaperclipQuestionSetQuestion {
  id: string;
  header?: string;
  prompt: string;
  helpText?: string;
  required: boolean;
  answerMode: "single_select" | "multi_select" | "text";
  options?: PaperclipQuestionSetOption[];
  customAnswer?: {
    enabled: true;
    label?: string;
    placeholder?: string;
  };
  textValidation?: {
    minLength?: number;
    maxLength?: number;
    pattern?: string;
    inputType?: "text" | "number" | "integer";
    minimum?: number;
    maximum?: number;
  };
}

export interface PaperclipQuestionSetPayload {
  schema: "paperclip.question_set.v1";
  title?: string;
  description?: string;
  submitLabel?: string;
  questions: PaperclipQuestionSetQuestion[];
}

export interface AskUserQuestionsPayload {
  version: 1;
  title?: string | null;
  submitLabel?: string | null;
  supersedeOnUserComment?: boolean;
  questions: AskUserQuestionsQuestion[];
  /** Exact presentation for a recovered harness request. */
  questionSet?: PaperclipQuestionSetPayload;
  /** Correlates a recovered interaction with the live runtime request it replaces. */
  runtimeRequestId?: string | null;
  /** Needs the board user at the computer (GRE-450). */
  atDesk?: InteractionAtDesk | null;
}

/** A card that needs the board user at the computer, not on the phone (GRE-450). */
export interface InteractionAtDesk {
  /** The exact command to run, shown in a copy box. */
  command?: string | null;
}

export interface AskUserQuestionsAnswer {
  questionId: string;
  optionIds: string[];
  otherText?: string | null;
}

export interface AskUserQuestionsResult {
  version: 1;
  outcome?: "skipped" | "withdrawn" | "issue_closed" | "addressee_deleted";
  reason?: string | null;
  answers: AskUserQuestionsAnswer[];
  cancelled?: true;
  cancellationReason?: string | null;
  expirationReason?: "superseded_by_comment" | "superseded_by_newer_interaction";
  commentId?: string | null;
  // Set with expirationReason "superseded_by_newer_interaction": the newer
  // sibling ask_user_questions that replaced this one (PAP-437).
  supersededByInteractionId?: string | null;
  summaryMarkdown?: string | null;
}

export interface RequestConfirmationIssueDocumentTarget {
  type: "issue_document";
  issueId?: string | null;
  documentId?: string | null;
  key: string;
  revisionId: string;
  revisionNumber?: number | null;
  label?: string | null;
  href?: string | null;
}

export interface RequestConfirmationCustomTarget {
  type: "custom";
  key: string;
  revisionId?: string | null;
  revisionNumber?: number | null;
  label?: string | null;
  href?: string | null;
}

export type RequestConfirmationTarget =
  | RequestConfirmationIssueDocumentTarget
  | RequestConfirmationCustomTarget;

/**
 * Enrichment block carried on a `request_confirmation` interaction when it gates
 * a write/destructive MCP tool call (PAP-13726 §D1). Its presence flips the feed
 * card into the dedicated tool-approval rendering (PAP-13745). Arguments are
 * redacted server-side before this reaches the client.
 */
export interface RequestConfirmationToolActionPayload {
  version: 1;
  actionRequestId: string;
  invocationId: string;
  toolName: string;
  toolDisplayName: string;
  connectionId: string | null;
  applicationId: string | null;
  appDisplayName: string | null;
  risk: "read" | "write" | "destructive";
  rememberActionScope?: string;
  previewMarkdown: string;
  argumentsSummaryJson: string;
  argumentsHash: string;
  expiresAt: string;
}

export interface RequestConfirmationSecretProposalPayload {
  version: 1;
  proposalId: string;
  sourceSecretLabel: string;
  configPath: string;
  targetAgentId: string;
  targetAgentName: string;
  justification: string;
  expiresAt: string;
}

/**
 * Lifecycle status written back onto the resolved interaction once the operator
 * approves. `approve = run`, so the terminal states are executed/failed/expired —
 * never a bare "accepted".
 */
export interface RequestConfirmationToolActionResult {
  version: 1;
  rememberedAction?: boolean;
  status: "approved" | "executing" | "executed" | "failed" | "expired";
  errorCode?: string | null;
  errorMessage?: string | null;
  resultSummary?: string | null;
  resultHref?: string | null;
  updatedAt: string;
}

export interface RequestConfirmationSecretProposalResult {
  version: 1;
  status: "executed" | "failed" | "rejected" | "withdrawn" | "expired";
  errorCode?: string | null;
  updatedAt: string;
}

/**
 * Presentation metadata for a connection-authorization confirmation
 * (PAP-17835). The interaction kind and the server-addressed audience are
 * unchanged; this block only lets the card render "Connect your Gmail to
 * continue" and name the agent that is waiting, instead of parsing a magic
 * title string to work out what the card is about.
 */
export interface RequestConfirmationConnectionAuthorizationPayload {
  version: 1;
  /** Provider label for the copy, e.g. "Gmail". Never a secret name or ref. */
  providerName: string;
  /** The connection's display name, when it differs from the provider. */
  connectionName?: string | null;
  /** The agent whose work is blocked, for "<Agent> needs your <Provider> identity". */
  requestingAgentName?: string | null;
}

export type ConnectionIntentPhase = "requested" | "authorizing" | "needs_retry";

/**
 * Server-authored request for a responsible user to connect a first-party app.
 * It intentionally contains presentation-safe identifiers only; credentials and
 * authorization URLs are returned solely from addressed board endpoints.
 */
export interface ConnectionIntentPayload {
  version: 1;
  upstreamService?: { slug: string; name: string; selectionInteractionId?: string };
  /** Runtime authentication requests cannot be satisfied by tool credentials. */
  purpose?: "ai";
  serviceSlug: string;
  serviceName: string;
  serviceLogoUrl?: string | null;
  serviceDarkLogoUrl?: string | null;
  requestingAgentId: string;
  requestingAgentName: string;
  phase: ConnectionIntentPhase;
}

export interface ConnectionIntentResult {
  version: 1;
  /** Server-authored next steps for the resumed agent. */
  instruction?: string;
  outcome: "connected" | "declined" | "superseded" | "expired";
  connectionId?: string | null;
  reason?: string | null;
  supersededByInteractionId?: string | null;
}

/** The saved document revision, on the card's own issue, that holds the exact diff being approved. */
export interface RequestConfirmationProofDocument {
  key: string;
  revisionId: string;
}

export interface RequestConfirmationPayload {
  version: 1;
  prompt: string;
  acceptLabel?: string | null;
  rejectLabel?: string | null;
  rejectRequiresReason?: boolean;
  rejectReasonLabel?: string | null;
  allowDeclineReason?: boolean;
  declineReasonPlaceholder?: string | null;
  detailsMarkdown?: string | null;
  supersedeOnUserComment?: boolean;
  target?: RequestConfirmationTarget | null;
  proofDocument?: RequestConfirmationProofDocument | null;
  toolAction?: RequestConfirmationToolActionPayload;
  secretProposal?: RequestConfirmationSecretProposalPayload;
  connectionAuthorization?: RequestConfirmationConnectionAuthorizationPayload;
  /** Needs the board user at the computer (GRE-450). */
  atDesk?: InteractionAtDesk | null;
  /** What the agent needs the person to do; names the ask in Decisions and always wakes the agent. */
  askType?: AskType | null;
}

export interface RequestCheckboxConfirmationOption {
  id: string;
  label: string;
  description?: string | null;
}

export interface RequestCheckboxConfirmationPayload {
  version: 1;
  prompt: string;
  detailsMarkdown?: string | null;
  options: RequestCheckboxConfirmationOption[];
  defaultSelectedOptionIds?: string[];
  minSelected?: number;
  maxSelected?: number | null;
  acceptLabel?: string | null;
  rejectLabel?: string | null;
  rejectRequiresReason?: boolean;
  rejectReasonLabel?: string | null;
  allowDeclineReason?: boolean;
  declineReasonPlaceholder?: string | null;
  supersedeOnUserComment?: boolean;
  target?: RequestConfirmationTarget | null;
}

export type RequestItemVerdictValue = "approve" | "reject" | "defer";

export interface RequestItemVerdictsItem {
  id: string;
  label: string;
  description?: string | null;
  previewMarkdown?: string | null;
  href?: string | null;
  attachmentId?: string | null;
}

export interface RequestItemVerdictsPayload {
  version: 1;
  prompt: string;
  detailsMarkdown?: string | null;
  items: RequestItemVerdictsItem[];
  verdicts?: RequestItemVerdictValue[];
  requireReasonOn?: RequestItemVerdictValue[];
  reasonLabel?: string | null;
  allowBulkApprove?: boolean;
  supersedeOnUserComment?: boolean;
  target?: RequestConfirmationTarget | null;
}

/**
 * An agent's draft for a person to edit, approve or send back (an email, a
 * client message, a post, a document section). Resolved through accept
 * (approve as is, or send edits) and reject (ask for a redraft).
 */
export interface RequestDraftReviewPayload {
  version: 1;
  /** What the draft is for, e.g. "Email to Acme". */
  purpose: string;
  body: string;
  subject?: string | null;
  recipients?: string[];
  /** Where it will go: email, linkedin, chat, document and so on. */
  channel?: string | null;
  detailsMarkdown?: string | null;
  supersedeOnUserComment?: boolean;
  target?: RequestConfirmationTarget | null;
}

export interface RequestDraftReviewResultDraft {
  originalBody: string;
  finalBody: string;
  edited: boolean;
  changeCount: number;
  diff: DraftDiffSegment[];
  /** Factual one-line summary of the edit (counts only). */
  editSummary: string;
  /** The person allowed the agent to keep a note of these edits. */
  learnFromEdits: boolean;
}

export interface RequestDraftReviewResult extends RequestConfirmationResult {
  draft?: RequestDraftReviewResultDraft | null;
}

/**
 * A step-by-step card (request_steps): an agent guides a person through
 * steps only a person can do (a dashboard, a key, a payment setting). Done
 * resolves it through accept; "I can't do this" through reject with a reason.
 */
export interface RequestStepsStep {
  /** Markdown: bold menu paths with arrows, `code`. */
  text: string;
  /** Non-secret values shown as click-to-copy chips. */
  copy?: string[];
  /** https only. */
  link?: { label: string; url: string } | null;
  /** What the person should see once the step worked. */
  expect?: string | null;
}

export interface RequestStepsSecretField {
  /** Saved under this name in the company secrets. */
  secretName: string;
  description: string;
  /** Warn (never block) when the value does not start with this. */
  expectedPrefix?: string | null;
  linkToAgentIds?: string[];
  /** Linked as `access.<adapterEnvKey>` on each agent in linkToAgentIds. */
  adapterEnvKey?: string | null;
}

export interface RequestStepsPayload {
  version: 1;
  title: string;
  why: string;
  minutes: number;
  risk: RequestStepsRisk;
  steps: RequestStepsStep[];
  secret?: RequestStepsSecretField | null;
  afterDone?: string | null;
  supersedeOnUserComment?: boolean;
  /** Server-owned: the ticks a person made so far, by step index. */
  progress?: { tickedSteps: number[] } | null;
  /** Server-owned at create: whether the addressee may save the secret, and who can. */
  secretAccess?: { addresseeCanSave: boolean; whoCan: string[] } | null;
}

/** The only secret facts a steps result ever holds; never the value. */
export interface RequestStepsResultSecret {
  secretId: string;
  secretName: string;
  linkedAgentIds: string[];
  /** Set when linking was asked for but the person may not configure agents. */
  linkingNeedsOwner?: boolean;
}

export interface RequestStepsResult extends RequestConfirmationResult {
  secret?: RequestStepsResultSecret | null;
}

export interface RequestConfirmationResult {
  version: 1;
  outcome:
    | "accepted"
    | "rejected"
    | "superseded_by_comment"
    | "superseded_by_newer_request"
    | "stale_target"
    | "skipped"
    | "withdrawn"
    | "issue_closed"
    | "addressee_deleted";
  reason?: string | null;
  commentId?: string | null;
  supersededByInteractionId?: string | null;
  staleTarget?: RequestConfirmationTarget | null;
  resumeFailure?: {
    status: "retrying" | "needs_attention";
    errorCode: string | null;
    attempt: number;
    maxAttempts: number;
    runId?: string | null;
    retryRunId?: string | null;
    recoveryActionId?: string | null;
    updatedAt?: string | null;
  } | null;
  toolAction?: RequestConfirmationToolActionResult;
  secretProposal?: RequestConfirmationSecretProposalResult;
}

export interface RequestCheckboxConfirmationResult extends RequestConfirmationResult {
  selectedOptionIds?: string[];
}

export interface RequestItemVerdictsResultItem {
  id: string;
  verdict: RequestItemVerdictValue;
  reason?: string | null;
  resolvedByUserId?: string | null;
  resolvedByAgentId?: string | null;
  resolvedByRunId?: string | null;
  resolvedAt: Date | string;
  commentId?: string | null;
}

export interface RequestItemVerdictsResult {
  version: 1;
  outcome: "resolved" | "superseded_by_comment" | "stale_target" | "cancelled" | "skipped" | "withdrawn" | "issue_closed" | "addressee_deleted";
  reason?: string | null;
  complete: boolean;
  items: RequestItemVerdictsResultItem[];
  commentId?: string | null;
  staleTarget?: RequestConfirmationTarget | null;
}

/** An agent asks another agent in the same company a question on its own task. */
export interface AskAgentPayload {
  version: 1;
  question: string;
}

export interface AskAgentResult {
  version: 1;
  outcome: "answered" | "withdrawn" | "issue_closed" | "addressee_deleted" | "skipped";
  answer?: string | null;
  reason?: string | null;
}

export interface IssueThreadInteractionBase extends IssueThreadInteractionActorFields {
  id: string;
  companyId: string;
  issueId: string;
  kind: IssueThreadInteractionKind;
  idempotencyKey?: string | null;
  originCommentIds?: string[];
  sourceCommentId?: string | null;
  sourceRunId?: string | null;
  sourceIdentityContextId?: string | null;
  addresseeAgentId?: string | null;
  addresseeUserId?: string | null;
  /** Named people who may resolve this card; the first terminal answer wins. */
  resolverUserIds?: string[];
  title?: string | null;
  summary?: string | null;
  status: IssueThreadInteractionStatus;
  continuationPolicy: IssueThreadInteractionContinuationPolicy;
  /** @deprecated Read requestedResolverPolicy. Kept for API compatibility. */
  resolverPolicy: IssueThreadInteractionCanonicalResolverPolicy;
  requestedResolverPolicy: IssueThreadInteractionCanonicalResolverPolicy;
  effectiveResolverPolicy: IssueThreadInteractionCanonicalResolverPolicy;
  resolverPolicyProvenance: IssueThreadInteractionResolverPolicyProvenance;
  effectiveResolverPolicySource: IssueThreadInteractionEffectiveResolverPolicySource;
  legacyResolverPolicyAliases: {
    requested: IssueThreadInteractionLegacyResolverPolicyAlias | null;
    effective: IssueThreadInteractionLegacyResolverPolicyAlias | null;
  };
  createdAt: Date | string;
  updatedAt: Date | string;
  resolvedAt?: Date | string | null;
}

export interface SuggestTasksInteraction extends IssueThreadInteractionBase {
  kind: "suggest_tasks";
  payload: SuggestTasksPayload;
  result?: SuggestTasksResult | null;
}

export interface AskUserQuestionsInteraction extends IssueThreadInteractionBase {
  kind: "ask_user_questions";
  payload: AskUserQuestionsPayload;
  result?: AskUserQuestionsResult | null;
}

export interface RequestConfirmationInteraction extends IssueThreadInteractionBase {
  kind: "request_confirmation";
  payload: RequestConfirmationPayload;
  result?: RequestConfirmationResult | null;
}

export interface RequestCheckboxConfirmationInteraction extends IssueThreadInteractionBase {
  kind: "request_checkbox_confirmation";
  payload: RequestCheckboxConfirmationPayload;
  result?: RequestCheckboxConfirmationResult | null;
}

export interface RequestItemVerdictsInteraction extends IssueThreadInteractionBase {
  kind: "request_item_verdicts";
  payload: RequestItemVerdictsPayload;
  result?: RequestItemVerdictsResult | null;
}

export interface RequestDraftReviewInteraction extends IssueThreadInteractionBase {
  kind: "request_draft_review";
  payload: RequestDraftReviewPayload;
  result?: RequestDraftReviewResult | null;
}

export interface RequestStepsInteraction extends IssueThreadInteractionBase {
  kind: "request_steps";
  payload: RequestStepsPayload;
  result?: RequestStepsResult | null;
}

export interface ConnectionIntentInteraction extends IssueThreadInteractionBase {
  kind: "connection_intent";
  payload: ConnectionIntentPayload;
  result?: ConnectionIntentResult | null;
}

export interface AskAgentInteraction extends IssueThreadInteractionBase {
  kind: "ask_agent";
  payload: AskAgentPayload;
  result?: AskAgentResult | null;
}

export type IssueThreadInteraction =
  | AskAgentInteraction
  | SuggestTasksInteraction
  | AskUserQuestionsInteraction
  | RequestConfirmationInteraction
  | RequestCheckboxConfirmationInteraction
  | RequestItemVerdictsInteraction
  | ConnectionIntentInteraction
  | RequestDraftReviewInteraction
  | RequestStepsInteraction;

/** Create response: the new card plus the creator's older pending cards it expired. */
export type CreatedIssueThreadInteraction = IssueThreadInteraction & {
  supersededInteractionIds: string[];
};

export type IssueThreadInteractionPayload =
  | AskAgentPayload
  | SuggestTasksPayload
  | AskUserQuestionsPayload
  | RequestConfirmationPayload
  | RequestCheckboxConfirmationPayload
  | RequestItemVerdictsPayload
  | ConnectionIntentPayload
  | RequestDraftReviewPayload
  | RequestStepsPayload;

export type IssueThreadInteractionResult =
  | AskAgentResult
  | SuggestTasksResult
  | AskUserQuestionsResult
  | RequestConfirmationResult
  | RequestCheckboxConfirmationResult
  | RequestItemVerdictsResult
  | ConnectionIntentResult
  | RequestDraftReviewResult
  | RequestStepsResult;

export interface IssueAttachment {
  id: string;
  companyId: string;
  issueId: string;
  issueCommentId: string | null;
  /** Immutable run attribution recorded when an agent uploads the attachment. */
  originatingRunId?: string | null;
  assetId: string;
  provider: string;
  objectKey: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  originalFilename: string | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  contentPath: string;
  openPath?: string;
  downloadPath?: string;
  /** Upload response only: problems the uploader should fix, e.g. a blank screenshot (GRE-2524). */
  warnings?: string[];
}
