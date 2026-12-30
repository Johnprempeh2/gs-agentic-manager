import { randomUUID } from "node:crypto";
import type {
  IssueExecutionDecision,
  IssueExecutionMonitorClearReason,
  IssueExecutionMonitorPolicy,
  IssueExecutionMonitorState,
  IssueExecutionPolicy,
  IssueExecutionStage,
  IssueExecutionStagePrincipal,
  IssueExecutionState,
  IssueMonitorScheduledBy,
} from "@greatstone/shared";
import {
  LIVE_RELEASE_MONITOR_SERVICE_NAME,
  LIVE_RELEASE_REF_PATTERN,
  PROVIDER_QUOTA_MONITOR_SERVICE_NAME,
  issueExecutionPolicySchema,
  issueExecutionStateSchema,
} from "@greatstone/shared";
import { forbidden, unprocessable } from "../errors.js";
import { REVIEW_WAIT_MONITOR_SERVICE_NAME } from "./recovery/review-wait.js";

export const PERSON_REVIEW_CLEAR_REFUSAL =
  "This task is waiting on a named person's review. Only they, the owner, or someone allowed to decide reviews for others (with a reason) can take it out of review.";

type AssigneeLike = {
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
};

type IssueLike = AssigneeLike & {
  status: string;
  responsibleUserId?: string | null;
  createdByUserId?: string | null;
  executionPolicy?: IssueExecutionPolicy | Record<string, unknown> | null;
  executionState?: IssueExecutionState | Record<string, unknown> | null;
  monitorNextCheckAt?: Date | null;
  monitorWakeRequestedAt?: Date | null;
  monitorLastTriggeredAt?: Date | null;
  monitorAttemptCount?: number | null;
  monitorNotes?: string | null;
  monitorScheduledBy?: string | null;
};

type ActorLike = {
  agentId?: string | null;
  userId?: string | null;
};

type RequestedAssigneePatch = {
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
};

type TransitionInput = {
  issue: IssueLike;
  policy: IssueExecutionPolicy | null;
  previousPolicy?: IssueExecutionPolicy | null;
  requestedStatus?: string;
  requestedAssigneePatch: RequestedAssigneePatch;
  actor: ActorLike;
  allowBoardOverride?: boolean;
  commentBody?: string | null;
  reviewRequest?: IssueExecutionState["reviewRequest"] | null;
  monitorExplicitlyUpdated?: boolean;
  forbidActorStageReselection?: boolean;
  /** Clock for monitor bounds; defaults to the current time. */
  now?: Date;
  /**
   * Other user ids a user actor answers for, already checked by the caller
   * (an owner standing in for `local-board`, see `board-identity.ts`).
   * Omitted: the actor matches only its own id.
   */
  actorUserIdAliases?: readonly string[];
  /**
   * The caller checked a review override (owner or `reviews:override`, see
   * `review-override.ts`): the actor decides the pending stage as if they
   * were its current participant.
   */
  reviewOverride?: boolean;
  /**
   * False when the board actor may not take the task out of a review that
   * waits on a named person: only that person, the owner, or a
   * `reviews:override` holder giving a reason may. Unset means allowed.
   */
  mayClearPersonReview?: boolean;
};

type TransitionResult = {
  patch: Record<string, unknown>;
  decision?: Pick<IssueExecutionDecision, "stageId" | "stageType" | "outcome" | "body">;
  workflowControlledAssignment?: boolean;
  /** Set when an approval skipped later stages that only the work owner could take. */
  skippedStageNote?: string;
  /** Set on the change request that makes an agent review loop (GRE-2164). */
  reviewLoopNotice?: ReviewLoopNotice;
  /**
   * Set when the board reassigned an issue away from its pending review and
   * the review stayed with its reviewer (GRE-3724). `workOwner` is the new
   * return assignee, or null when the board only unassigned.
   */
  reviewKeptOnReassignment?: { workOwner: IssueExecutionStagePrincipal | null };
};

/**
 * The agent changes-requested round on one stage that raises a review-loop
 * notice (GRE-2164). Only this round raises it: later rounds of the same loop
 * raise nothing more, and a human decision resets the count so a new loop
 * can. The notice routes nothing; the stage stays with its reviewer.
 */
export const REVIEW_LOOP_NOTICE_ROUND = 3;

export type ReviewLoopNotice = {
  stageId: string;
  rounds: number;
  reviewer: IssueExecutionStagePrincipal;
  author: IssueExecutionStagePrincipal;
};

const COMPLETED_STATUS: IssueExecutionState["status"] = "completed";
const PENDING_STATUS: IssueExecutionState["status"] = "pending";
const CHANGES_REQUESTED_STATUS: IssueExecutionState["status"] = "changes_requested";
const MONITOR_INVALID_MESSAGE = "Monitor can only be scheduled on issues assigned to an agent in in_progress or in_review";
const MONITOR_BOUNDS_EXHAUSTED_MESSAGE = "Monitor bounds are already exhausted";

/**
 * GRE-7294: the 422 names the fix, so an assignee that is refused can still
 * book the next check instead of ending the run with no wake. maxAttempts
 * counts wakes in one wait (GRE-9807) and the new monitor's cap is what is
 * checked, so a higher cap with the new nextCheckAt is accepted. Leaving the
 * bounds out gives the default bound (GRE-9910), not an unbounded wait.
 */
function monitorBoundsExhaustedMessage(
  reason: IssueExecutionMonitorClearReason,
  attemptCount: number,
  defaultBound = false,
) {
  if (defaultBound) {
    return `${MONITOR_BOUNDS_EXHAUSTED_MESSAGE}: this wait reached the default bound ` +
      `(${DEFAULT_MONITOR_MAX_ATTEMPTS} checks or ${DEFAULT_MONITOR_WINDOW_WEEKS} weeks) and was handed to the ` +
      "manager. To keep waiting, send the new nextCheckAt with an explicit maxAttempts or timeoutAt.";
  }
  if (reason === "max_attempts_exhausted") {
    return `${MONITOR_BOUNDS_EXHAUSTED_MESSAGE}: this wait's monitor has already woken the task ${attemptCount} ` +
      `time${attemptCount === 1 ? "" : "s"}, which meets maxAttempts. To book the next check, send the new ` +
      `nextCheckAt with maxAttempts higher than ${attemptCount}. ` +
      "A check on a different kind or serviceName is a new wait and starts its own count.";
  }
  return `${MONITOR_BOUNDS_EXHAUSTED_MESSAGE}: timeoutAt has passed. To book the next check, send the new ` +
    "nextCheckAt with a later timeoutAt.";
}

/**
 * GRE-9910: a monitor set with no maxAttempts and no timeoutAt used to run
 * forever. The server now bounds it at 8 checks or 6 weeks, whichever comes
 * first, and at that bound the assignee's manager is told (heartbeat's
 * monitor dispatch). Server-owned waits keep their own limits.
 */
export const DEFAULT_MONITOR_MAX_ATTEMPTS = 8;
export const DEFAULT_MONITOR_WINDOW_WEEKS = 6;
export const DEFAULT_MONITOR_WINDOW_MS = DEFAULT_MONITOR_WINDOW_WEEKS * 7 * 24 * 60 * 60 * 1000;
const SERVER_OWNED_MONITOR_SERVICE_NAMES = new Set([
  PROVIDER_QUOTA_MONITOR_SERVICE_NAME,
  REVIEW_WAIT_MONITOR_SERVICE_NAME,
]);

/**
 * Gives an unbounded monitor the default bound. A re-arm of the same wait
 * keeps the wait's first deadline, so re-arming cannot push it back. A
 * client-sent defaultBound is ignored: only the server sets it.
 */
export function withDefaultMonitorBound(
  monitor: IssueExecutionMonitorPolicy,
  input: { previous: IssueExecutionMonitorState | null; sameWait: boolean; now: Date },
): IssueExecutionMonitorPolicy {
  const { defaultBound: _clientFlag, ...requested } = monitor;
  const keptDeadline = input.sameWait && input.previous?.defaultBound ? input.previous.timeoutAt ?? null : null;
  // Sending back the server's own default is the same as leaving it out.
  const echoesDefault = keptDeadline !== null &&
    requested.maxAttempts === DEFAULT_MONITOR_MAX_ATTEMPTS && requested.timeoutAt === keptDeadline;
  if (
    !echoesDefault &&
    (requested.maxAttempts != null ||
      requested.timeoutAt ||
      SERVER_OWNED_MONITOR_SERVICE_NAMES.has(normalizeMonitorText(requested.serviceName) ?? ""))
  ) {
    return _clientFlag === undefined ? monitor : requested;
  }
  // A new wait always gets its first check, even one booked past 6 weeks.
  const newDeadline = Math.max(input.now.getTime() + DEFAULT_MONITOR_WINDOW_MS, Date.parse(requested.nextCheckAt));
  return {
    ...requested,
    maxAttempts: DEFAULT_MONITOR_MAX_ATTEMPTS,
    timeoutAt: keptDeadline ?? new Date(newDeadline).toISOString(),
    defaultBound: true,
  };
}

/**
 * The bound a due check is held to. A stored monitor that was set before
 * GRE-9910 with no bound takes the default from its next check.
 */
export function effectiveMonitorBound(
  monitor: IssueExecutionMonitorPolicy,
  previous: IssueExecutionMonitorState | null,
  now: Date,
): IssueExecutionMonitorPolicy {
  return monitor.defaultBound ? monitor : withDefaultMonitorBound(monitor, { previous, sameWait: true, now });
}

/** The line a reply carries when the server set the bound. */
export function describeDefaultMonitorBound(monitor: Pick<IssueExecutionMonitorPolicy, "defaultBound" | "timeoutAt"> | null | undefined) {
  if (!monitor?.defaultBound) return null;
  return `No maxAttempts or timeoutAt was given, so the server set the default bound: ` +
    `${DEFAULT_MONITOR_MAX_ATTEMPTS} checks or until ${monitor.timeoutAt ?? `${DEFAULT_MONITOR_WINDOW_WEEKS} weeks`}, ` +
    "whichever comes first. At the bound the monitor stops and your manager gets a task with the count and the last result. " +
    "Send maxAttempts or timeoutAt to choose a different bound.";
}
const STAGE_DECISION_COMMENT_HINT = "Include the decision comment in the same PATCH request; prior comments are not considered.";
export const REDACTED_ISSUE_MONITOR_EXTERNAL_REF = "[redacted]";

function normalizeMonitorNotes(notes: string | null | undefined) {
  if (typeof notes !== "string") return null;
  const trimmed = notes.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeMonitorText(value: string | null | undefined) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function redactIssueMonitorExternalRef(value: string | null | undefined) {
  return normalizeMonitorText(value) ? REDACTED_ISSUE_MONITOR_EXTERNAL_REF : null;
}

/**
 * A live-release monitor keeps its commit SHA or rc-* tag, so the release can
 * tell whether live contains it (GRE-50). Every other ref is redacted.
 */
function storedIssueMonitorExternalRef(serviceName: string | null | undefined, value: string | null | undefined) {
  const ref = normalizeMonitorText(value);
  if (normalizeMonitorText(serviceName) === LIVE_RELEASE_MONITOR_SERVICE_NAME && ref && LIVE_RELEASE_REF_PATTERN.test(ref)) {
    return ref;
  }
  return redactIssueMonitorExternalRef(ref);
}

function monitorMetadataFromPolicy(monitor: IssueExecutionMonitorPolicy) {
  return {
    kind: monitor.kind ?? null,
    serviceName: normalizeMonitorText(monitor.serviceName),
    externalRef: redactIssueMonitorExternalRef(monitor.externalRef),
    timeoutAt: monitor.timeoutAt ?? null,
    maxAttempts: monitor.maxAttempts ?? null,
    recoveryPolicy: monitor.recoveryPolicy ?? null,
    ...(monitor.defaultBound ? { defaultBound: true } : {}),
  };
}

function monitorMetadataFromState(state: IssueExecutionMonitorState | null | undefined) {
  return {
    kind: state?.kind ?? null,
    serviceName: normalizeMonitorText(state?.serviceName),
    externalRef: redactIssueMonitorExternalRef(state?.externalRef),
    timeoutAt: state?.timeoutAt ?? null,
    maxAttempts: state?.maxAttempts ?? null,
    recoveryPolicy: state?.recoveryPolicy ?? null,
    ...(state?.defaultBound ? { defaultBound: true } : {}),
  };
}

function blankExecutionState(): IssueExecutionState {
  return {
    status: "idle",
    currentStageId: null,
    currentStageIndex: null,
    currentStageType: null,
    currentParticipant: null,
    returnAssignee: null,
    reviewRequest: null,
    completedStageIds: [],
    lastDecisionId: null,
    lastDecisionOutcome: null,
    monitor: null,
  };
}

function isoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function monitorStatesEqual(left: IssueExecutionMonitorState | null, right: IssueExecutionMonitorState | null): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function executionStateWithMonitor(
  stageState: IssueExecutionState | null,
  monitorState: IssueExecutionMonitorState | null,
): IssueExecutionState | null {
  if (!stageState && !monitorState) return null;
  const base = stageState ? { ...stageState } : blankExecutionState();
  return {
    ...base,
    monitor: monitorState,
  };
}

function derivePersistedMonitorState(input: {
  issue: IssueLike;
  state: IssueExecutionState | null;
  policy: IssueExecutionPolicy | null;
}): IssueExecutionMonitorState | null {
  const fromState = input.state?.monitor ?? null;
  const scheduledMonitor = input.policy?.monitor ?? null;
  const nextCheckAt = isoString(input.issue.monitorNextCheckAt) ?? scheduledMonitor?.nextCheckAt ?? fromState?.nextCheckAt ?? null;
  const lastTriggeredAt = isoString(input.issue.monitorLastTriggeredAt) ?? fromState?.lastTriggeredAt ?? null;
  const attemptCount = input.issue.monitorAttemptCount ?? fromState?.attemptCount ?? 0;
  const notes = scheduledMonitor?.notes ?? normalizeMonitorNotes(input.issue.monitorNotes) ?? fromState?.notes ?? null;
  const scheduledByRaw = input.issue.monitorScheduledBy ?? scheduledMonitor?.scheduledBy ?? fromState?.scheduledBy ?? null;
  const scheduledBy =
    scheduledByRaw === "assignee" || scheduledByRaw === "board" ? scheduledByRaw : null;
  const metadata = scheduledMonitor ? monitorMetadataFromPolicy(scheduledMonitor) : monitorMetadataFromState(fromState);

  if (nextCheckAt) {
    return {
      status: "scheduled",
      nextCheckAt,
      lastTriggeredAt,
      attemptCount,
      notes,
      scheduledBy,
      ...metadata,
      clearedAt: null,
      clearReason: null,
    };
  }

  if (fromState?.status === "cleared") {
    return {
      ...fromState,
      notes,
      scheduledBy,
      attemptCount,
      lastTriggeredAt,
      ...metadata,
    };
  }

  if (fromState?.status === "triggered" || lastTriggeredAt || attemptCount > 0) {
    return {
      status: "triggered",
      nextCheckAt: null,
      lastTriggeredAt,
      attemptCount,
      notes,
      scheduledBy,
      ...metadata,
      clearedAt: null,
      clearReason: null,
    };
  }

  return null;
}

function buildScheduledMonitorState(
  previous: IssueExecutionMonitorState | null,
  monitor: IssueExecutionMonitorPolicy,
): IssueExecutionMonitorState {
  return {
    status: "scheduled",
    nextCheckAt: monitor.nextCheckAt,
    lastTriggeredAt: previous?.lastTriggeredAt ?? null,
    attemptCount: previous?.attemptCount ?? 0,
    notes: monitor.notes ?? null,
    scheduledBy: monitor.scheduledBy,
    ...monitorMetadataFromPolicy(monitor),
    clearedAt: null,
    clearReason: null,
  };
}

function buildTriggeredMonitorState(input: {
  previous: IssueExecutionMonitorState | null;
  triggeredAt: Date;
}): IssueExecutionMonitorState {
  return {
    status: "triggered",
    nextCheckAt: null,
    lastTriggeredAt: input.triggeredAt.toISOString(),
    attemptCount: (input.previous?.attemptCount ?? 0) + 1,
    notes: input.previous?.notes ?? null,
    scheduledBy: input.previous?.scheduledBy ?? null,
    ...monitorMetadataFromState(input.previous),
    clearedAt: null,
    clearReason: null,
  };
}

function buildClearedMonitorState(input: {
  previous: IssueExecutionMonitorState | null;
  clearReason: IssueExecutionMonitorClearReason;
  clearedAt: Date;
}): IssueExecutionMonitorState {
  return {
    status: "cleared",
    nextCheckAt: null,
    lastTriggeredAt: input.previous?.lastTriggeredAt ?? null,
    attemptCount: input.previous?.attemptCount ?? 0,
    notes: input.previous?.notes ?? null,
    scheduledBy: input.previous?.scheduledBy ?? null,
    ...monitorMetadataFromState(input.previous),
    clearedAt: input.clearedAt.toISOString(),
    clearReason: input.clearReason,
  };
}

function issueAllowsMonitor(status: string, assigneeAgentId: string | null, assigneeUserId: string | null) {
  return Boolean(assigneeAgentId) && !assigneeUserId && (status === "in_progress" || status === "in_review");
}

function monitorClearReasonForIssue(
  status: string,
  assigneeAgentId: string | null,
  assigneeUserId: string | null,
): IssueExecutionMonitorClearReason | null {
  if (status === "done") return "done";
  if (status === "cancelled") return "cancelled";
  if (!issueAllowsMonitor(status, assigneeAgentId, assigneeUserId)) {
    if (assigneeUserId || !assigneeAgentId) return "invalid_assignee";
    return "invalid_status";
  }
  return null;
}

function parseMonitorDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * GRE-9807: maxAttempts bounds one wait, not the task's life. Monitors are
 * one-shot, so a woken run that re-arms the same check is the same wait and
 * keeps its count; that is what stops one wait looping forever. A new wait
 * starts at 0: it watches something else (kind or serviceName differs), or
 * the last wait ended without running out (done, cancelled, reassigned,
 * cleared by hand, dispatch skipped). A wait cleared for running out keeps
 * its count, so clearing on exhaustion cannot reset it. externalRef is stored
 * redacted, so it cannot tell two waits apart.
 */
function monitorStartsNewWait(
  previous: IssueExecutionMonitorState | null,
  monitor: IssueExecutionMonitorPolicy,
) {
  if (!previous) return false;
  if (previous.status === "cleared") {
    return previous.clearReason !== "max_attempts_exhausted" && previous.clearReason !== "timeout_exceeded";
  }
  return (previous.kind ?? null) !== (monitor.kind ?? null) ||
    normalizeMonitorText(previous.serviceName) !== normalizeMonitorText(monitor.serviceName);
}

function exhaustedMonitorClearReason(input: {
  monitor: IssueExecutionMonitorPolicy;
  attemptCount: number;
  now: Date;
}): IssueExecutionMonitorClearReason | null {
  const timeoutAt = parseMonitorDate(input.monitor.timeoutAt ?? null);
  if (timeoutAt && input.now.getTime() >= timeoutAt.getTime()) {
    return "timeout_exceeded";
  }
  const maxAttempts = input.monitor.maxAttempts ?? null;
  if (maxAttempts !== null && input.attemptCount >= maxAttempts) {
    return "max_attempts_exhausted";
  }
  return null;
}

function nextAssigneeIds(input: {
  issue: IssueLike;
  requestedAssigneePatch: RequestedAssigneePatch;
  stagePatch: Record<string, unknown>;
}) {
  const assigneeAgentId =
    input.stagePatch.assigneeAgentId !== undefined
      ? (input.stagePatch.assigneeAgentId as string | null)
      : input.requestedAssigneePatch.assigneeAgentId !== undefined
        ? input.requestedAssigneePatch.assigneeAgentId ?? null
        : input.issue.assigneeAgentId ?? null;
  const assigneeUserId =
    input.stagePatch.assigneeUserId !== undefined
      ? (input.stagePatch.assigneeUserId as string | null)
      : input.requestedAssigneePatch.assigneeUserId !== undefined
        ? input.requestedAssigneePatch.assigneeUserId ?? null
        : input.issue.assigneeUserId ?? null;
  return { assigneeAgentId, assigneeUserId };
}

export function stripMonitorFromExecutionPolicy(policy: IssueExecutionPolicy | null): IssueExecutionPolicy | null {
  if (!policy) return null;
  if (!policy.monitor) return policy;
  if (policy.stages.length === 0) return null;
  return {
    mode: policy.mode,
    commentRequired: policy.commentRequired,
    stages: policy.stages,
  };
}

export function setIssueExecutionPolicyMonitorScheduledBy(
  policy: IssueExecutionPolicy | null,
  scheduledBy: IssueMonitorScheduledBy,
): IssueExecutionPolicy | null {
  if (!policy?.monitor) return policy;
  return {
    ...policy,
    monitor: {
      ...policy.monitor,
      scheduledBy,
    },
  };
}

export function normalizeIssueExecutionPolicy(input: unknown): IssueExecutionPolicy | null {
  if (input == null) return null;
  const parsed = issueExecutionPolicySchema.safeParse(input);
  if (!parsed.success) {
    throw unprocessable("Invalid execution policy", parsed.error.flatten());
  }

  const stages = parsed.data.stages
    .map((stage) => {
      const participants: IssueExecutionStage["participants"] = stage.participants
        .map((participant) => ({
          id: participant.id ?? randomUUID(),
          type: participant.type,
          agentId: participant.type === "agent" ? participant.agentId ?? null : null,
          userId: participant.type === "user" ? participant.userId ?? null : null,
        }))
        .filter((participant) => (participant.type === "agent" ? Boolean(participant.agentId) : Boolean(participant.userId)));

      const dedupedParticipants: IssueExecutionStage["participants"] = [];
      const seen = new Set<string>();
      for (const participant of participants) {
        const key = participant.type === "agent" ? `agent:${participant.agentId}` : `user:${participant.userId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        dedupedParticipants.push(participant);
      }

      if (dedupedParticipants.length === 0) return null;
      return {
        id: stage.id ?? randomUUID(),
        type: stage.type,
        approvalsNeeded: 1 as const,
        participants: dedupedParticipants,
      };
    })
    .filter((stage): stage is NonNullable<typeof stage> => stage !== null);

  const monitor = parsed.data.monitor
    ? {
      nextCheckAt: parsed.data.monitor.nextCheckAt,
      notes: normalizeMonitorNotes(parsed.data.monitor.notes),
      scheduledBy: parsed.data.monitor.scheduledBy,
      kind: parsed.data.monitor.kind ?? null,
      serviceName: normalizeMonitorText(parsed.data.monitor.serviceName),
      externalRef: storedIssueMonitorExternalRef(parsed.data.monitor.serviceName, parsed.data.monitor.externalRef),
      timeoutAt: parsed.data.monitor.timeoutAt ?? null,
      maxAttempts: parsed.data.monitor.maxAttempts ?? null,
      recoveryPolicy: parsed.data.monitor.recoveryPolicy ?? null,
      ...(parsed.data.monitor.defaultBound ? { defaultBound: true } : {}),
    }
    : null;

  const reviewPreset = parsed.data.reviewPreset;
  const authorizationPolicy = parsed.data.authorizationPolicy;

  if (stages.length === 0 && !monitor && !reviewPreset && !authorizationPolicy) return null;

  return {
    mode: parsed.data.mode ?? "normal",
    commentRequired: true,
    stages,
    ...(monitor ? { monitor } : {}),
    ...(reviewPreset ? { reviewPreset } : {}),
    ...(authorizationPolicy ? { authorizationPolicy } : {}),
    ...(parsed.data.maxReviewRounds != null ? { maxReviewRounds: parsed.data.maxReviewRounds } : {}),
  };
}

export function parseIssueExecutionState(input: unknown): IssueExecutionState | null {
  if (input == null) return null;
  const parsed = issueExecutionStateSchema.safeParse(input);
  if (!parsed.success) return null;
  return parsed.data;
}

export function assigneePrincipal(input: AssigneeLike): IssueExecutionStagePrincipal | null {
  if (input.assigneeAgentId) {
    return { type: "agent", agentId: input.assigneeAgentId, userId: null };
  }
  if (input.assigneeUserId) {
    return { type: "user", userId: input.assigneeUserId, agentId: null };
  }
  return null;
}

function actorPrincipal(actor: ActorLike): IssueExecutionStagePrincipal | null {
  if (actor.agentId) return { type: "agent", agentId: actor.agentId, userId: null };
  if (actor.userId) return { type: "user", userId: actor.userId, agentId: null };
  return null;
}

function principalsEqual(a: IssueExecutionStagePrincipal | null, b: IssueExecutionStagePrincipal | null): boolean {
  if (!a || !b) return false;
  if (a.type !== b.type) return false;
  return a.type === "agent" ? a.agentId === b.agentId : a.userId === b.userId;
}

/** The actor is the stage's current participant, by id or by a checked alias. */
function actorIsParticipant(
  participant: IssueExecutionStagePrincipal | null,
  actor: IssueExecutionStagePrincipal | null,
  actorUserIdAliases: readonly string[] | undefined,
): boolean {
  if (principalsEqual(participant, actor)) return true;
  return Boolean(
    participant?.type === "user" &&
      actor?.type === "user" &&
      participant.userId &&
      actorUserIdAliases?.includes(participant.userId),
  );
}

function findStageById(policy: IssueExecutionPolicy, stageId: string | null | undefined) {
  if (!stageId) return null;
  return policy.stages.find((stage) => stage.id === stageId) ?? null;
}

function nextPendingStage(policy: IssueExecutionPolicy, state: IssueExecutionState | null) {
  const completed = new Set(state?.completedStageIds ?? []);
  return policy.stages.find((stage) => !completed.has(stage.id)) ?? null;
}

function nextPendingStageAfter(
  policy: IssueExecutionPolicy,
  completedStage: IssueExecutionStage,
  state: IssueExecutionState | null,
) {
  const completed = new Set(state?.completedStageIds ?? []);
  const completedIndex = policy.stages.findIndex((stage) => stage.id === completedStage.id);
  return policy.stages.find((stage, index) => index > completedIndex && !completed.has(stage.id)) ?? null;
}

function selectStageParticipant(
  stage: IssueExecutionStage,
  opts?: {
    preferred?: IssueExecutionStagePrincipal | null;
    exclude?: IssueExecutionStagePrincipal | null;
  },
): IssueExecutionStagePrincipal | null {
  const participants = stage.participants.filter((participant) => !principalsEqual(participant, opts?.exclude ?? null));
  if (participants.length === 0) return null;
  if (opts?.preferred) {
    const preferred = participants.find((participant) => principalsEqual(participant, opts.preferred ?? null));
    if (preferred) return preferred;
  }
  const first = participants[0];
  return first ? { type: first.type, agentId: first.agentId ?? null, userId: first.userId ?? null } : null;
}

function stageHasParticipant(stage: IssueExecutionStage, participant: IssueExecutionStagePrincipal | null): boolean {
  if (!participant) return false;
  return stage.participants.some((candidate) => principalsEqual(candidate, participant));
}

export function stagesNewlyNamingAgent(
  previous: IssueExecutionPolicy | null,
  next: IssueExecutionPolicy | null,
  agentId: string,
): IssueExecutionStage[] {
  if (!next) return [];
  const self: IssueExecutionStagePrincipal = { type: "agent", agentId, userId: null };
  return next.stages.filter((stage) => {
    if (!stageHasParticipant(stage, self)) return false;
    const before = previous ? findStageById(previous, stage.id) : null;
    return !before || !stageHasParticipant(before, self);
  });
}

/**
 * Issue statuses a pending stage may sit in. `blocked` lets the participant
 * wait on a dependency without giving up the stage (GRE-1179); the drift
 * repair must not pull it back to `in_review`.
 */
function statusHoldsPendingStage(status: string): boolean {
  return status === "in_review" || status === "blocked";
}

function patchForPrincipal(principal: IssueExecutionStagePrincipal | null) {
  if (!principal) {
    return { assigneeAgentId: null, assigneeUserId: null };
  }
  return principal.type === "agent"
    ? { assigneeAgentId: principal.agentId ?? null, assigneeUserId: null }
    : { assigneeAgentId: null, assigneeUserId: principal.userId ?? null };
}

function buildCompletedState(previous: IssueExecutionState | null, currentStage: IssueExecutionStage): IssueExecutionState {
  const completedStageIds = Array.from(new Set([...(previous?.completedStageIds ?? []), currentStage.id]));
  return {
    status: COMPLETED_STATUS,
    currentStageId: null,
    currentStageIndex: null,
    currentStageType: null,
    currentParticipant: null,
    returnAssignee: previous?.returnAssignee ?? null,
    reviewRequest: null,
    completedStageIds,
    lastDecisionId: previous?.lastDecisionId ?? null,
    lastDecisionOutcome: "approved",
    monitor: previous?.monitor ?? null,
    changesRequestedCount: 0,
  };
}

function buildStateWithCompletedStages(input: {
  previous: IssueExecutionState | null;
  completedStageIds: string[];
  returnAssignee: IssueExecutionStagePrincipal | null;
}): IssueExecutionState {
  return {
    status: input.previous?.status ?? PENDING_STATUS,
    currentStageId: input.previous?.currentStageId ?? null,
    currentStageIndex: input.previous?.currentStageIndex ?? null,
    currentStageType: input.previous?.currentStageType ?? null,
    currentParticipant: input.previous?.currentParticipant ?? null,
    returnAssignee: input.previous?.returnAssignee ?? input.returnAssignee,
    reviewRequest: input.previous?.reviewRequest ?? null,
    completedStageIds: input.completedStageIds,
    lastDecisionId: input.previous?.lastDecisionId ?? null,
    lastDecisionOutcome: input.previous?.lastDecisionOutcome ?? null,
    monitor: input.previous?.monitor ?? null,
  };
}

function buildSkippedStageCompletedState(input: {
  previous: IssueExecutionState | null;
  completedStageIds: string[];
  returnAssignee: IssueExecutionStagePrincipal | null;
}): IssueExecutionState {
  return {
    status: COMPLETED_STATUS,
    currentStageId: null,
    currentStageIndex: null,
    currentStageType: null,
    currentParticipant: null,
    returnAssignee: input.previous?.returnAssignee ?? input.returnAssignee,
    reviewRequest: null,
    completedStageIds: input.completedStageIds,
    lastDecisionId: input.previous?.lastDecisionId ?? null,
    lastDecisionOutcome: input.previous?.lastDecisionOutcome ?? null,
    monitor: input.previous?.monitor ?? null,
  };
}

function buildPendingState(input: {
  previous: IssueExecutionState | null;
  stage: IssueExecutionStage;
  stageIndex: number;
  participant: IssueExecutionStagePrincipal;
  returnAssignee: IssueExecutionStagePrincipal | null;
  reviewRequest?: IssueExecutionState["reviewRequest"] | null;
  changesRequestedCount?: number;
}): IssueExecutionState {
  return {
    status: PENDING_STATUS,
    currentStageId: input.stage.id,
    currentStageIndex: input.stageIndex,
    currentStageType: input.stage.type,
    currentParticipant: input.participant,
    returnAssignee: input.returnAssignee,
    reviewRequest: input.reviewRequest ?? null,
    completedStageIds: input.previous?.completedStageIds ?? [],
    lastDecisionId: input.previous?.lastDecisionId ?? null,
    lastDecisionOutcome: input.previous?.lastDecisionOutcome ?? null,
    monitor: input.previous?.monitor ?? null,
    changesRequestedCount: input.changesRequestedCount ?? input.previous?.changesRequestedCount ?? 0,
  };
}

function buildChangesRequestedState(
  previous: IssueExecutionState,
  currentStage: IssueExecutionStage,
  changesRequestedCount: number,
): IssueExecutionState {
  return {
    ...previous,
    status: CHANGES_REQUESTED_STATUS,
    currentStageId: currentStage.id,
    currentStageType: currentStage.type,
    reviewRequest: null,
    lastDecisionOutcome: "changes_requested",
    changesRequestedCount,
  };
}

function buildPendingStagePatch(input: {
  patch: Record<string, unknown>;
  previous: IssueExecutionState | null;
  policy: IssueExecutionPolicy;
  stage: IssueExecutionStage;
  participant: IssueExecutionStagePrincipal;
  returnAssignee: IssueExecutionStagePrincipal | null;
  reviewRequest?: IssueExecutionState["reviewRequest"] | null;
  changesRequestedCount?: number;
}) {
  input.patch.status = "in_review";
  Object.assign(input.patch, patchForPrincipal(input.participant));
  input.patch.executionState = buildPendingState({
    previous: input.previous,
    stage: input.stage,
    stageIndex: input.policy.stages.findIndex((candidate) => candidate.id === input.stage.id),
    participant: input.participant,
    returnAssignee: input.returnAssignee,
    reviewRequest: input.reviewRequest,
    changesRequestedCount: input.changesRequestedCount,
  });
}

function clearExecutionStatePatch(input: {
  patch: Record<string, unknown>;
  issueStatus: string;
  requestedStatus?: string;
  returnAssignee: IssueExecutionStagePrincipal | null;
}) {
  input.patch.executionState = null;
  if (input.requestedStatus === undefined && input.issueStatus === "in_review" && input.returnAssignee) {
    input.patch.status = "in_progress";
    Object.assign(input.patch, patchForPrincipal(input.returnAssignee));
  }
}

function canAutoSkipPendingStage(input: {
  stage: IssueExecutionStage;
  returnAssignee: IssueExecutionStagePrincipal | null;
  requestedStatus?: string;
}) {
  if (input.requestedStatus !== "done" || input.stage.type !== "review" || !input.returnAssignee) {
    return false;
  }
  return input.stage.participants.length > 0 &&
    input.stage.participants.every((participant) => principalsEqual(participant, input.returnAssignee));
}

function stageLabel(policy: IssueExecutionPolicy, stage: IssueExecutionStage) {
  return `stage ${policy.stages.findIndex((candidate) => candidate.id === stage.id) + 1} (${stage.type})`;
}

/** Names the stage that has nobody to hand to, and why (GRE-1903). */
function noEligibleParticipantError(
  policy: IssueExecutionPolicy,
  stage: IssueExecutionStage,
  returnAssignee: IssueExecutionStagePrincipal | null,
) {
  const reason = stage.participants.length === 0
    ? "it has no participants"
    : "its only participant is the work owner, who cannot review their own work";
  return unprocessable(`No eligible participant for ${stageLabel(policy, stage)}: ${reason}`, {
    code: "no_eligible_stage_participant",
    stageId: stage.id,
    stageType: stage.type,
    returnAssignee,
  });
}

function applyIssueExecutionStageTransition(input: TransitionInput): TransitionResult {
  const patch: Record<string, unknown> = {};
  const existingState = parseIssueExecutionState(input.issue.executionState);
  const currentAssignee = assigneePrincipal(input.issue);
  const actor = actorPrincipal(input.actor);
  const requestedAssigneePatchProvided =
    input.requestedAssigneePatch.assigneeAgentId !== undefined || input.requestedAssigneePatch.assigneeUserId !== undefined;
  const explicitAssignee = assigneePrincipal(input.requestedAssigneePatch);
  const currentStage = input.policy ? findStageById(input.policy, existingState?.currentStageId) : null;
  const requestedStatus = input.requestedStatus;
  const activeStage = currentStage && existingState?.status === PENDING_STATUS ? currentStage : null;
  const effectiveReviewRequest = input.reviewRequest === undefined
    ? existingState?.reviewRequest ?? null
    : input.reviewRequest;

  if (!input.policy) {
    if (existingState) {
      patch.executionState = null;
      if (input.issue.status === "in_review" && existingState.returnAssignee) {
        patch.status = "in_progress";
        Object.assign(patch, patchForPrincipal(existingState.returnAssignee));
      }
    }
    return { patch };
  }

  if (
    (input.issue.status === "done" || input.issue.status === "cancelled") &&
    requestedStatus &&
    requestedStatus !== "done" &&
    requestedStatus !== "cancelled"
  ) {
    patch.executionState = null;
    return { patch };
  }

  if (existingState?.currentStageId && !currentStage) {
    // A replacement policy can orphan a live review stage. Do not let the
    // same request claim completion without that review taking place.
    const hasLiveReviewCycle =
      existingState.status === PENDING_STATUS || existingState.status === CHANGES_REQUESTED_STATUS;
    if (hasLiveReviewCycle && requestedStatus === "done") {
      throw unprocessable(
        "This issue has an unexecuted review stage from a live review cycle. Resolve the review before marking it done.",
        { code: "unexecuted_review_stage" },
      );
    }
    clearExecutionStatePatch({
      patch,
      issueStatus: input.issue.status,
      requestedStatus,
      returnAssignee: existingState.returnAssignee,
    });
    return { patch };
  }

  if (activeStage) {
    const currentParticipant =
      existingState?.currentParticipant ??
      selectStageParticipant(activeStage, {
        exclude: existingState?.returnAssignee ?? null,
      });
    if (!currentParticipant) {
      throw noEligibleParticipantError(input.policy, activeStage, existingState?.returnAssignee ?? null);
    }

    const actorIsCurrentParticipant =
      Boolean(input.reviewOverride) || actorIsParticipant(currentParticipant, actor, input.actorUserIdAliases);
    // A stage is held only by its listed participants (GRE-2161). One left on
    // anyone else, such as a review the old round cap parked on the
    // responsible human, is handed back to a listed participant by the next
    // transition, whoever sends it: the repair can only land on the stage's
    // own list. An explicit review override still decides it as it stands.
    if (!input.reviewOverride && !stageHasParticipant(activeStage, currentParticipant)) {
      const participant = selectStageParticipant(activeStage, {
        preferred: explicitAssignee ?? existingState?.currentParticipant ?? null,
        exclude: existingState?.returnAssignee ?? null,
      });
      if (!participant) {
        clearExecutionStatePatch({
          patch,
          issueStatus: input.issue.status,
          requestedStatus,
          returnAssignee: existingState?.returnAssignee ?? null,
        });
        return { patch };
      }
      // Only a request that removes the current participant is refused; a
      // stage already left on someone outside its list is still repaired.
      const previousStage = input.previousPolicy ? findStageById(input.previousPolicy, activeStage.id) : null;
      if (
        input.forbidActorStageReselection &&
        actor?.type === "agent" &&
        principalsEqual(participant, actor) &&
        previousStage !== null &&
        stageHasParticipant(previousStage, currentParticipant)
      ) {
        throw unprocessable(
          `An agent cannot take over a pending ${activeStage.type} stage. ` +
            "Keep the current participant in the stage, or ask the board to reassign it.",
        );
      }

      buildPendingStagePatch({
        patch,
        previous: existingState,
        policy: input.policy,
        stage: activeStage,
        participant,
        returnAssignee: existingState?.returnAssignee ?? currentAssignee ?? actor,
        reviewRequest: effectiveReviewRequest,
      });
      return {
        patch,
        workflowControlledAssignment: true,
      };
    }

    if (actorIsCurrentParticipant) {
      if (requestedStatus === "done") {
        if (!input.commentBody?.trim()) {
          throw unprocessable(`Approving a review or approval stage requires a comment. ${STAGE_DECISION_COMMENT_HINT}`);
        }
        const decision = {
          stageId: activeStage.id,
          stageType: activeStage.type,
          outcome: "approved" as const,
          body: input.commentBody.trim(),
        };
        const returnAssignee = existingState?.returnAssignee ?? null;
        let approvedState = buildCompletedState(existingState, activeStage);
        // Only stages after the stage being approved are advance candidates.
        // Scanning the whole policy could wrap back to the first stage when
        // earlier completedStageIds no longer match the policy (e.g. stage ids
        // were regenerated by a mid-flow policy edit), turning a final-stage
        // approval into an endless re-review loop (#7893).
        let nextStage = nextPendingStageAfter(input.policy, activeStage, approvedState);
        let participant = nextStage
          ? selectStageParticipant(nextStage, { preferred: explicitAssignee, exclude: returnAssignee })
          : null;
        // A later review stage whose only reviewer is the work owner can never
        // be handed off. Skip it, as entering review already does, instead of
        // rejecting the approval and stranding the issue (GRE-1903).
        const skippedStages: IssueExecutionStage[] = [];
        while (nextStage && !participant && canAutoSkipPendingStage({ stage: nextStage, returnAssignee, requestedStatus })) {
          const skippedStage: IssueExecutionStage = nextStage;
          skippedStages.push(skippedStage);
          approvedState = buildCompletedState(approvedState, skippedStage);
          nextStage = nextPendingStageAfter(input.policy, skippedStage, approvedState);
          participant = nextStage
            ? selectStageParticipant(nextStage, { preferred: explicitAssignee, exclude: returnAssignee })
            : null;
        }
        const skippedStageNote = skippedStages.length > 0
          ? `Skipped ${skippedStages.map((stage) => stageLabel(input.policy!, stage)).join(", ")}: ` +
            "the only participant is the work owner, who cannot review their own work."
          : undefined;

        if (!nextStage) {
          patch.executionState = approvedState;
          return { patch, decision, ...(skippedStageNote ? { skippedStageNote } : {}) };
        }

        if (!participant) {
          throw noEligibleParticipantError(input.policy, nextStage, returnAssignee);
        }

        buildPendingStagePatch({
          patch,
          previous: approvedState,
          policy: input.policy,
          stage: nextStage,
          participant,
          returnAssignee: existingState?.returnAssignee ?? currentAssignee ?? actor,
          reviewRequest: input.reviewRequest ?? null,
        });
        return {
          patch,
          decision,
          workflowControlledAssignment: true,
          ...(skippedStageNote ? { skippedStageNote } : {}),
        };
      }

      if (
        input.allowBoardOverride &&
        requestedStatus &&
        requestedStatus !== "in_review" &&
        requestedStatus !== "in_progress"
      ) {
        patch.executionState = null;
        return { patch };
      }

      // Blocking on a dependency is not a verdict: no decision, no round, and
      // the participant keeps the stage so the blockers-resolved wake reaches
      // them. Counting it as changes-requested escalated GRE-1087 to the
      // human at the round cap (GRE-1179).
      if (requestedStatus === "blocked") {
        if (!principalsEqual(currentAssignee, currentParticipant) || requestedAssigneePatchProvided) {
          Object.assign(patch, patchForPrincipal(currentParticipant));
        }
        return { patch };
      }

      if (requestedStatus && requestedStatus !== "in_review") {
        if (!input.commentBody?.trim()) {
          throw unprocessable(`Requesting changes requires a comment. ${STAGE_DECISION_COMMENT_HINT}`);
        }
        if (!existingState?.returnAssignee) {
          throw unprocessable("This execution stage has no return assignee");
        }
        const decision = {
          stageId: activeStage.id,
          stageType: activeStage.type,
          outcome: "changes_requested" as const,
          body: input.commentBody.trim(),
        };
        // The verdict always goes back to the author, so the fix is never
        // parked on a human with nothing to decide (GRE-2049). The count of
        // agent rounds is a record only; human decisions reset it.
        const actorIsHuman = actor?.type === "user";
        const nextRounds = actorIsHuman ? 0 : (existingState.changesRequestedCount ?? 0) + 1;
        patch.status = "in_progress";
        Object.assign(patch, patchForPrincipal(existingState.returnAssignee));
        patch.executionState = buildChangesRequestedState(existingState, activeStage, nextRounds);
        return {
          patch,
          decision,
          workflowControlledAssignment: true,
          ...(nextRounds === REVIEW_LOOP_NOTICE_ROUND
            ? {
                reviewLoopNotice: {
                  stageId: activeStage.id,
                  rounds: nextRounds,
                  reviewer: currentParticipant,
                  author: existingState.returnAssignee,
                },
              }
            : {}),
        };
      }
    }

    const attemptedStageAdvance =
      (requestedStatus !== undefined && requestedStatus !== "in_review") ||
      (requestedAssigneePatchProvided && !principalsEqual(explicitAssignee, currentParticipant));
    const stageStateDrifted =
      !statusHoldsPendingStage(input.issue.status) ||
      !principalsEqual(currentAssignee, currentParticipant) ||
      !principalsEqual(existingState?.currentParticipant ?? null, currentParticipant);

    if (input.allowBoardOverride && attemptedStageAdvance) {
      // A status the issue already has is not a move out of review: the
      // route sends one back with a reassignment comment.
      if (
        requestedStatus !== undefined &&
        requestedStatus !== "in_review" &&
        requestedStatus !== input.issue.status
      ) {
        if (input.mayClearPersonReview === false && currentParticipant?.type === "user") {
          throw forbidden(PERSON_REVIEW_CLEAR_REFUSAL);
        }
        patch.executionState = null;
        return { patch };
      }
      const reassigned = requestedAssigneePatchProvided && !principalsEqual(explicitAssignee, currentParticipant);
      // Reassigning to another of the stage's participants hands them the review.
      if (reassigned && explicitAssignee && stageHasParticipant(activeStage, explicitAssignee)) {
        buildPendingStagePatch({
          patch,
          previous: existingState,
          policy: input.policy,
          stage: activeStage,
          participant: explicitAssignee,
          returnAssignee: existingState?.returnAssignee ?? currentAssignee ?? actor,
          reviewRequest: effectiveReviewRequest,
        });
        return { patch };
      }
      // Reassigning to anyone else keeps the review step with its reviewer
      // (GRE-3724). Clearing it dropped two open pull requests out of
      // Keystone's review. The new assignee becomes the work owner, who gets
      // the task back on a change request. Taking the task out of review
      // needs a status change too.
      if (reassigned) {
        buildPendingStagePatch({
          patch,
          previous: existingState,
          policy: input.policy,
          stage: activeStage,
          participant: currentParticipant,
          returnAssignee: explicitAssignee ?? existingState?.returnAssignee ?? currentAssignee ?? actor,
          reviewRequest: effectiveReviewRequest,
        });
        return {
          patch,
          workflowControlledAssignment: true,
          reviewKeptOnReassignment: { workOwner: explicitAssignee },
        };
      }
    }

    if (attemptedStageAdvance && !stageStateDrifted && !input.allowBoardOverride) {
      throw unprocessable("Only the active reviewer or approver can advance the current execution stage");
    }

    if (stageStateDrifted) {
      buildPendingStagePatch({
        patch,
        previous: existingState,
        policy: input.policy,
        stage: activeStage,
        participant: currentParticipant,
        returnAssignee: existingState?.returnAssignee ?? currentAssignee ?? actor,
        reviewRequest: effectiveReviewRequest,
      });
      return {
        patch,
        workflowControlledAssignment: true,
      };
    }

    return { patch };
  }

  const shouldStartWorkflow =
    requestedStatus === "done" ||
    requestedStatus === "in_review";

  if (!shouldStartWorkflow) {
    return { patch };
  }

  // A workflow whose execution already completed is terminal for approve/done:
  // closing the issue must not restart the chain at the first stage (#7893).
  if (requestedStatus === "done" && existingState?.status === COMPLETED_STATUS) {
    return { patch };
  }

  let pendingStage =
    existingState?.status === CHANGES_REQUESTED_STATUS && currentStage
      ? currentStage
      : nextPendingStage(input.policy, existingState);
  if (!pendingStage) return { patch };

  const returnAssignee = existingState?.returnAssignee ?? currentAssignee;

  // The author's resubmission goes back to one of the stage's own
  // participants, however many rounds it took. Handing it to the responsible
  // human at a round cap parked PR reviews on someone who does not merge them
  // and whom nobody else could move (GRE-2118, GRE-2161).
  const skippedStageIds = [...(existingState?.completedStageIds ?? [])];
  let participant = selectStageParticipant(pendingStage, {
    preferred:
      existingState?.status === CHANGES_REQUESTED_STATUS
        ? explicitAssignee ?? existingState.currentParticipant ?? null
        : explicitAssignee,
    exclude: returnAssignee,
  });
  while (!participant && canAutoSkipPendingStage({ stage: pendingStage, returnAssignee, requestedStatus })) {
    skippedStageIds.push(pendingStage.id);
    pendingStage = nextPendingStage(
      input.policy,
      buildStateWithCompletedStages({
        previous: existingState,
        completedStageIds: skippedStageIds,
        returnAssignee,
      }),
    );
    if (!pendingStage) {
      patch.executionState = buildSkippedStageCompletedState({
        previous: existingState,
        completedStageIds: skippedStageIds,
        returnAssignee,
      });
      return { patch };
    }
    participant = selectStageParticipant(pendingStage, {
      preferred:
        existingState?.status === CHANGES_REQUESTED_STATUS
          ? explicitAssignee ?? existingState.currentParticipant ?? null
          : explicitAssignee,
      exclude: returnAssignee,
    });
  }
  if (!participant) {
    throw noEligibleParticipantError(input.policy, pendingStage, returnAssignee);
  }

  buildPendingStagePatch({
    patch,
    previous:
      skippedStageIds.length === (existingState?.completedStageIds ?? []).length
        ? existingState
        : buildStateWithCompletedStages({
            previous: existingState,
            completedStageIds: skippedStageIds,
            returnAssignee,
          }),
    policy: input.policy,
    stage: pendingStage,
    participant,
    returnAssignee,
    reviewRequest: input.reviewRequest ?? null,
  });
  return {
    patch,
    workflowControlledAssignment: true,
  };
}

function applyMonitorTransition(input: TransitionInput, stagePatch: Record<string, unknown>) {
  const patch: Record<string, unknown> = {};
  const previousPolicy = input.previousPolicy ?? normalizeIssueExecutionPolicy(input.issue.executionPolicy ?? null);
  const existingState = parseIssueExecutionState(input.issue.executionState);
  const currentMonitorState = derivePersistedMonitorState({
    issue: input.issue,
    state: existingState,
    policy: previousPolicy,
  });
  const nextStatus =
    typeof stagePatch.status === "string"
      ? (stagePatch.status as string)
      : input.requestedStatus ?? input.issue.status;
  const { assigneeAgentId, assigneeUserId } = nextAssigneeIds({
    issue: input.issue,
    requestedAssigneePatch: input.requestedAssigneePatch,
    stagePatch,
  });
  const stageState =
    stagePatch.executionState !== undefined
      ? parseIssueExecutionState(stagePatch.executionState)
      : existingState;
  const invalidReason = input.policy?.monitor
    ? monitorClearReasonForIssue(nextStatus, assigneeAgentId, assigneeUserId)
    : null;

  let targetMonitorState = currentMonitorState;

  if (input.policy?.monitor) {
    if (invalidReason) {
      if (input.monitorExplicitlyUpdated) {
        throw unprocessable(MONITOR_INVALID_MESSAGE);
      }
      patch.executionPolicy = stripMonitorFromExecutionPolicy(input.policy);
      patch.monitorNextCheckAt = null;
      patch.monitorWakeRequestedAt = null;
      targetMonitorState = buildClearedMonitorState({
        previous: currentMonitorState,
        clearReason: invalidReason,
        clearedAt: new Date(),
      });
    } else {
      const now = input.now ?? new Date();
      const newWait = monitorStartsNewWait(currentMonitorState, input.policy.monitor);
      const attemptCount = newWait ? 0 : currentMonitorState?.attemptCount ?? 0;
      // Only a monitor set in this request takes the default; a stored
      // unbounded monitor takes it at its next check (heartbeat dispatch).
      const monitor = input.monitorExplicitlyUpdated
        ? withDefaultMonitorBound(input.policy.monitor, { previous: currentMonitorState, sameWait: !newWait, now })
        : input.policy.monitor;
      if (monitor !== input.policy.monitor) {
        patch.executionPolicy = { ...input.policy, monitor };
      }
      // A default bound is enforced where the check is due, so reaching it
      // hands the wait to the manager instead of refusing the re-arm. Once a
      // wait was cleared at its bound, the bound is spent.
      const exhaustedReason = monitor.defaultBound && currentMonitorState?.status !== "cleared"
        ? null
        : exhaustedMonitorClearReason({ monitor, attemptCount, now });
      if (exhaustedReason) {
        if (input.monitorExplicitlyUpdated) {
          throw unprocessable(
            monitorBoundsExhaustedMessage(exhaustedReason, attemptCount, currentMonitorState?.defaultBound === true),
            { clearReason: exhaustedReason },
          );
        }
        patch.executionPolicy = stripMonitorFromExecutionPolicy(input.policy);
        patch.monitorNextCheckAt = null;
        patch.monitorWakeRequestedAt = null;
        targetMonitorState = buildClearedMonitorState({
          previous: currentMonitorState,
          clearReason: exhaustedReason,
          clearedAt: new Date(),
        });
      } else {
        patch.monitorNextCheckAt = new Date(monitor.nextCheckAt);
        patch.monitorWakeRequestedAt = null;
        patch.monitorNotes = monitor.notes ?? null;
        patch.monitorScheduledBy = monitor.scheduledBy;
        if (newWait) patch.monitorAttemptCount = 0;
        targetMonitorState = {
          ...buildScheduledMonitorState(currentMonitorState, monitor),
          attemptCount,
        };
      }
    }
  } else if (previousPolicy?.monitor) {
    patch.monitorNextCheckAt = null;
    patch.monitorWakeRequestedAt = null;
    targetMonitorState = buildClearedMonitorState({
      previous: currentMonitorState,
      clearReason:
        input.monitorExplicitlyUpdated
          ? "manual"
          : monitorClearReasonForIssue(nextStatus, assigneeAgentId, assigneeUserId) ?? "manual",
      clearedAt: new Date(),
    });
  }

  if (stagePatch.executionState !== undefined || !monitorStatesEqual(currentMonitorState, targetMonitorState)) {
    patch.executionState = executionStateWithMonitor(stageState, targetMonitorState);
  }

  return patch;
}

export function buildInitialIssueMonitorFields(input: {
  policy: IssueExecutionPolicy | null;
  status: string;
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
}) {
  if (!input.policy?.monitor) return {};
  if (!issueAllowsMonitor(input.status, input.assigneeAgentId ?? null, input.assigneeUserId ?? null)) {
    throw unprocessable(MONITOR_INVALID_MESSAGE);
  }
  const exhaustedReason = exhaustedMonitorClearReason({
    monitor: input.policy.monitor,
    attemptCount: 0,
    now: new Date(),
  });
  if (exhaustedReason) {
    throw unprocessable(monitorBoundsExhaustedMessage(exhaustedReason, 0), { clearReason: exhaustedReason });
  }

  const monitorState = buildScheduledMonitorState(null, input.policy.monitor);
  return {
    monitorNextCheckAt: new Date(input.policy.monitor.nextCheckAt),
    monitorWakeRequestedAt: null,
    monitorNotes: input.policy.monitor.notes ?? null,
    monitorScheduledBy: input.policy.monitor.scheduledBy,
    executionState: executionStateWithMonitor(null, monitorState) as Record<string, unknown> | null,
  };
}

export function buildIssueMonitorTriggeredPatch(input: {
  issue: IssueLike;
  policy: IssueExecutionPolicy | null;
  triggeredAt: Date;
}) {
  const existingState = parseIssueExecutionState(input.issue.executionState);
  const currentMonitorState = derivePersistedMonitorState({
    issue: input.issue,
    state: existingState,
    policy: input.policy,
  });
  const nextMonitorState = buildTriggeredMonitorState({
    previous: currentMonitorState,
    triggeredAt: input.triggeredAt,
  });

  return {
    executionPolicy: stripMonitorFromExecutionPolicy(input.policy) as Record<string, unknown> | null,
    executionState: executionStateWithMonitor(existingState, nextMonitorState) as Record<string, unknown> | null,
    monitorNextCheckAt: null,
    monitorWakeRequestedAt: null,
    monitorLastTriggeredAt: input.triggeredAt,
    monitorAttemptCount: nextMonitorState.attemptCount,
    monitorNotes: nextMonitorState.notes,
    monitorScheduledBy: nextMonitorState.scheduledBy,
  };
}

export function buildIssueMonitorClearedPatch(input: {
  issue: IssueLike;
  policy: IssueExecutionPolicy | null;
  clearReason: IssueExecutionMonitorClearReason;
  clearedAt?: Date;
}) {
  const existingState = parseIssueExecutionState(input.issue.executionState);
  const currentMonitorState = derivePersistedMonitorState({
    issue: input.issue,
    state: existingState,
    policy: input.policy,
  });
  const nextMonitorState = buildClearedMonitorState({
    previous: currentMonitorState,
    clearReason: input.clearReason,
    clearedAt: input.clearedAt ?? new Date(),
  });

  return {
    executionPolicy: stripMonitorFromExecutionPolicy(input.policy) as Record<string, unknown> | null,
    executionState: executionStateWithMonitor(existingState, nextMonitorState) as Record<string, unknown> | null,
    monitorNextCheckAt: null,
    monitorWakeRequestedAt: null,
  };
}

/**
 * GRE-100: gives a one-shot monitor back after the run it started was
 * cancelled. Re-arms it at `nextCheckAt` and restores the attempt count from
 * before that dispatch. Returns null when the monitor is no longer in the
 * triggered state (re-armed or cleared since), so a repeat call is a no-op.
 * The stored externalRef was redacted at dispatch and cannot be restored.
 */
export function buildIssueMonitorRestoredPatch(input: {
  issue: IssueLike;
  policy: IssueExecutionPolicy | null;
  nextCheckAt: Date;
  attemptCount: number;
}) {
  const existingState = parseIssueExecutionState(input.issue.executionState);
  const previous = existingState?.monitor ?? null;
  if (!previous || previous.status !== "triggered") return null;

  const monitor: IssueExecutionMonitorPolicy = {
    nextCheckAt: input.nextCheckAt.toISOString(),
    notes: previous.notes ?? null,
    scheduledBy: previous.scheduledBy ?? "assignee",
    kind: previous.kind ?? null,
    serviceName: normalizeMonitorText(previous.serviceName),
    externalRef: null,
    timeoutAt: previous.timeoutAt ?? null,
    maxAttempts: previous.maxAttempts ?? null,
    recoveryPolicy: previous.recoveryPolicy ?? null,
  };
  const basePolicy: IssueExecutionPolicy = input.policy ?? { mode: "normal", commentRequired: true, stages: [] };
  const nextMonitorState: IssueExecutionMonitorState = {
    ...buildScheduledMonitorState(previous, monitor),
    attemptCount: input.attemptCount,
  };

  return {
    executionPolicy: { ...basePolicy, monitor } as Record<string, unknown>,
    executionState: executionStateWithMonitor(existingState, nextMonitorState) as Record<string, unknown> | null,
    monitorNextCheckAt: input.nextCheckAt,
    monitorWakeRequestedAt: null,
    monitorAttemptCount: input.attemptCount,
    monitorNotes: monitor.notes ?? null,
    monitorScheduledBy: monitor.scheduledBy,
  };
}

/**
 * GRE-589: moves a scheduled monitor's next check to `nextCheckAt` without
 * dispatching it. The attempt count is unchanged, because no run was started.
 * Reads the stored policy, not the normalized one, so externalRef is kept.
 * Returns null when the stored policy has no monitor.
 */
export function buildIssueMonitorDeferredPatch(input: {
  issue: IssueLike;
  executionPolicy: unknown;
  nextCheckAt: Date;
}) {
  const storedPolicy =
    input.executionPolicy && typeof input.executionPolicy === "object" && !Array.isArray(input.executionPolicy)
      ? (input.executionPolicy as Record<string, unknown>)
      : null;
  const storedMonitor =
    storedPolicy?.monitor && typeof storedPolicy.monitor === "object" && !Array.isArray(storedPolicy.monitor)
      ? (storedPolicy.monitor as Record<string, unknown>)
      : null;
  if (!storedPolicy || !storedMonitor) return null;

  const nextCheckAt = input.nextCheckAt.toISOString();
  const existingState = parseIssueExecutionState(input.issue.executionState);
  const previous = existingState?.monitor ?? null;
  return {
    executionPolicy: { ...storedPolicy, monitor: { ...storedMonitor, nextCheckAt } },
    executionState: executionStateWithMonitor(
      existingState,
      previous ? { ...previous, status: "scheduled", nextCheckAt } : null,
    ) as Record<string, unknown> | null,
    monitorNextCheckAt: input.nextCheckAt,
    monitorWakeRequestedAt: null,
  };
}

export function applyIssueExecutionPolicyTransition(input: TransitionInput): TransitionResult {
  const stageResult = applyIssueExecutionStageTransition(input);
  const monitorPatch = applyMonitorTransition(input, stageResult.patch);
  Object.assign(stageResult.patch, monitorPatch);
  return stageResult;
}

export function applyIssueMonitorPolicyTransition(input: TransitionInput): TransitionResult {
  return { patch: applyMonitorTransition(input, {}) };
}
