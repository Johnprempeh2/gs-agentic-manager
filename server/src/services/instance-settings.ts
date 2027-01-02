import type { Db } from "@greatstone/db";
import { activityLog, companies, instanceSettings } from "@greatstone/db";

/**
 * A `Db` or an open transaction handle — the subset of query builders the
 * settings writes use. Lets `update` run inside a caller's transaction so
 * it commits atomically with a sibling write.
 */
type InstanceSettingsTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type InstanceSettingsWriteDb = Pick<
  Db | InstanceSettingsTransaction,
  "select" | "insert" | "update"
>;
import {
  DEFAULT_FEEDBACK_DATA_SHARING_PREFERENCE,
  DEFAULT_BACKUP_RETENTION,
  DEFAULT_HOURLY_RETENTION_DAYS,
  DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS,
  GSAM_CLOUD_MANAGED_BY,
  type BackupRetentionPolicy,
  instanceGeneralSettingsSchema,
  type InstanceGeneralSettings,
  instanceExperimentalSettingsSchema,
  type InstanceExperimentalSettings,
  type InstanceExperimentalSettingsWithManaged,
  type ManagedExperimentalFeatureKey,
  type ManagedSettingMetadata,
  type PatchInstanceGeneralSettings,
  type InstanceSettings,
  type PatchInstanceSettings,
  type PatchInstanceExperimentalSettings,
  type InstanceFeatureKey,
} from "@greatstone/shared";
import {
  INSTANCE_FEATURE_CATALOG,
  RETIRED_INSTANCE_FEATURE_KEYS,
  applyFeatureDependencies,
  applyOperatorGeneralDefaults,
  isRetiredInstanceFeatureKey,
  stripOperatorGeneralEchoes,
} from "@greatstone/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { logger } from "../middleware/logger.js";
import { getManagedInstanceConfig, type ManagedInstanceConfig } from "./managed-config.js";
import { applyClientInstallRules, applyEntitlementsToExperimental } from "./entitlement-runtime.js";
import { getOperatorSettingDefaults } from "./setting-defaults.js";

const DEFAULT_SINGLETON_KEY = "default";
const instanceGeneralSettingsStorageSchema = instanceGeneralSettingsSchema.strip();
const instanceExperimentalSettingsStorageSchema = instanceExperimentalSettingsSchema.strip();
const TRUTHY_RUNTIME_ENV_VALUES = new Set(["1", "true", "yes", "on"]);

interface InstanceSettingsServiceOptions {
  runtimeEnv?: Record<string, string | undefined>;
  now?: () => Date;
}

type WorktreeRunExecutionSuppressedReason =
  | "not_worktree_runtime"
  | "flag_disabled"
  | "missing_cutoff"
  | "missing_instance_id"
  | "instance_id_mismatch"
  | "settings_read_error";

export type WorktreeRunExecutionActivationState =
  | {
      armed: true;
      cutoff: string;
      activationInstanceId: string;
      reason: null;
    }
  | {
      armed: false;
      cutoff: null;
      activationInstanceId: string | null;
      reason: WorktreeRunExecutionSuppressedReason;
    };

export function isTruthyRuntimeEnvValue(value: string | undefined) {
  return typeof value === "string" && TRUTHY_RUNTIME_ENV_VALUES.has(value.trim().toLowerCase());
}

function getRuntimeInstanceId(env: Record<string, string | undefined>) {
  const instanceId = env.GSAM_INSTANCE_ID?.trim();
  return instanceId ? instanceId : null;
}

function stripServerManagedExperimentalPatchFields(
  patch: PatchInstanceExperimentalSettings | Record<string, unknown>,
): PatchInstanceExperimentalSettings {
  const {
    worktreeRunExecutionActivatedAt: _ignoredActivatedAt,
    worktreeRunExecutionActivationInstanceId: _ignoredActivationInstanceId,
    promptInjectionModelChecksEnabledAt: _ignoredPromptInjectionEnabledAt,
    ...patchable
  } = patch as Record<string, unknown>;
  return patchable as PatchInstanceExperimentalSettings;
}

export function applyExperimentalSettingsPatch(
  current: unknown,
  patch: PatchInstanceExperimentalSettings | Record<string, unknown>,
  options: InstanceSettingsServiceOptions = {},
): InstanceExperimentalSettings {
  const previousExperimental = normalizeExperimentalSettings(current);
  const patchable = stripServerManagedExperimentalPatchFields(patch);
  const nextExperimental = applyPromptInjectionModelChecksPatch(
    previousExperimental,
    normalizeExperimentalSettings({
      ...previousExperimental,
      ...patchable,
    }),
    patchable,
    options,
  );
  const hasWorktreeRunExecutionPatch = Object.prototype.hasOwnProperty.call(
    patchable,
    "enableWorktreeRunExecution",
  );

  if (!hasWorktreeRunExecutionPatch) {
    return nextExperimental;
  }

  if (nextExperimental.enableWorktreeRunExecution !== true) {
    return {
      ...nextExperimental,
      worktreeRunExecutionActivatedAt: null,
      worktreeRunExecutionActivationInstanceId: null,
    };
  }

  if (previousExperimental.enableWorktreeRunExecution === true) {
    return nextExperimental;
  }

  const runtimeEnv = options.runtimeEnv ?? process.env;
  if (!isTruthyRuntimeEnvValue(runtimeEnv.GSAM_IN_WORKTREE)) {
    return nextExperimental;
  }

  return {
    ...nextExperimental,
    worktreeRunExecutionActivatedAt: (options.now ?? (() => new Date()))().toISOString(),
    worktreeRunExecutionActivationInstanceId: getRuntimeInstanceId(runtimeEnv),
  };
}

/**
 * Greatstone (GRE-1743): a person turning model checks on through this patch
 * (Settings > Experimental shows the spend notice first) records the cutoff;
 * turning them off clears it. A managed-config "on" never reaches this path,
 * so it cannot start paid model calls by itself.
 */
function applyPromptInjectionModelChecksPatch(
  previous: InstanceExperimentalSettings,
  next: InstanceExperimentalSettings,
  patchable: PatchInstanceExperimentalSettings,
  options: InstanceSettingsServiceOptions,
): InstanceExperimentalSettings {
  if (!Object.prototype.hasOwnProperty.call(patchable, "enablePromptInjectionModelChecks")) return next;
  if (next.enablePromptInjectionModelChecks !== true) {
    return { ...next, promptInjectionModelChecksEnabledAt: null };
  }
  if (previous.enablePromptInjectionModelChecks === true && previous.promptInjectionModelChecksEnabledAt) {
    return next;
  }
  return {
    ...next,
    promptInjectionModelChecksEnabledAt: (options.now ?? (() => new Date()))().toISOString(),
  };
}

function suppressWorktreeRunExecution(
  reason: WorktreeRunExecutionSuppressedReason,
  activationInstanceId: string | null = null,
): WorktreeRunExecutionActivationState {
  return {
    armed: false,
    cutoff: null,
    activationInstanceId,
    reason,
  };
}

export function resolveWorktreeRunExecutionActivation(
  experimental: InstanceExperimentalSettings,
  currentInstanceId: string | null | undefined,
): WorktreeRunExecutionActivationState {
  if (experimental.enableWorktreeRunExecution !== true) {
    return suppressWorktreeRunExecution(
      "flag_disabled",
      experimental.worktreeRunExecutionActivationInstanceId,
    );
  }
  if (!experimental.worktreeRunExecutionActivatedAt) {
    return suppressWorktreeRunExecution(
      "missing_cutoff",
      experimental.worktreeRunExecutionActivationInstanceId,
    );
  }
  if (!currentInstanceId) {
    return suppressWorktreeRunExecution(
      "missing_instance_id",
      experimental.worktreeRunExecutionActivationInstanceId,
    );
  }
  if (experimental.worktreeRunExecutionActivationInstanceId !== currentInstanceId) {
    return suppressWorktreeRunExecution(
      "instance_id_mismatch",
      experimental.worktreeRunExecutionActivationInstanceId,
    );
  }
  return {
    armed: true,
    cutoff: experimental.worktreeRunExecutionActivatedAt,
    activationInstanceId: currentInstanceId,
    reason: null,
  };
}

export async function resolveWorktreeRunExecutionActivationState(options: {
  getExperimental: () => Promise<InstanceExperimentalSettings>;
  runtimeEnv?: Record<string, string | undefined>;
}): Promise<WorktreeRunExecutionActivationState> {
  const runtimeEnv = options.runtimeEnv ?? process.env;
  if (!isTruthyRuntimeEnvValue(runtimeEnv.GSAM_IN_WORKTREE)) {
    return suppressWorktreeRunExecution("not_worktree_runtime");
  }
  try {
    return resolveWorktreeRunExecutionActivation(
      await options.getExperimental(),
      getRuntimeInstanceId(runtimeEnv),
    );
  } catch {
    return suppressWorktreeRunExecution("settings_read_error");
  }
}

/**
 * Fills in `hourlyDays` for a policy stored before the field existed
 * (GRE-10701). The default 7 days thins to one backup a day after 2 days. A
 * client install, or any other number of days, keeps every backup as before.
 */
export function resolveBackupRetention(policy: BackupRetentionPolicy, clientInstall: boolean): BackupRetentionPolicy {
  if (policy.hourlyDays !== undefined) return policy;
  const thin = !clientInstall && policy.dailyDays === DEFAULT_BACKUP_RETENTION.dailyDays;
  return { ...policy, hourlyDays: thin ? DEFAULT_HOURLY_RETENTION_DAYS : policy.dailyDays };
}

function normalizeGeneralSettings(raw: unknown, clientInstall: boolean): InstanceGeneralSettings {
  const parsed = instanceGeneralSettingsStorageSchema.safeParse(raw ?? {});
  if (parsed.success) {
    return {
      censorUsernameInLogs: parsed.data.censorUsernameInLogs ?? false,
      keyboardShortcuts: parsed.data.keyboardShortcuts ?? false,
      feedbackDataSharingPreference:
        parsed.data.feedbackDataSharingPreference ?? DEFAULT_FEEDBACK_DATA_SHARING_PREFERENCE,
      backupRetention: resolveBackupRetention(parsed.data.backupRetention ?? DEFAULT_BACKUP_RETENTION, clientInstall),
      // Absent => unrestricted; only carry through an explicit policy.
      ...(parsed.data.executionMode ? { executionMode: parsed.data.executionMode } : {}),
      // Absent => server defaults; only carry through explicit limits.
      ...(parsed.data.runAdmission ? { runAdmission: parsed.data.runAdmission } : {}),
      // Absent/null => each agent's own harness and AI connection (GRE-139).
      ...(parsed.data.aiAccessRoute ? { aiAccessRoute: parsed.data.aiAccessRoute } : {}),
      teamCatalogFilter: parsed.data.teamCatalogFilter ?? "greatstone",
      teamCatalogAddMode: parsed.data.teamCatalogAddMode ?? "request",
      strategyBoardEmail: parsed.data.strategyBoardEmail ?? DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS,
      // Absent => "stop" (GRE-1365); only carry through an explicit choice.
      ...(parsed.data.budgetHardStopMode ? { budgetHardStopMode: parsed.data.budgetHardStopMode } : {}),
      // Absent => off; only carry through when an owner turned it on.
      ...(parsed.data.requireTwoStepSignIn ? { requireTwoStepSignIn: true } : {}),
      ...(parsed.data.voiceCalls ? { voiceCalls: parsed.data.voiceCalls } : {}),
    };
  }
  return {
    censorUsernameInLogs: false,
    keyboardShortcuts: false,
    feedbackDataSharingPreference: DEFAULT_FEEDBACK_DATA_SHARING_PREFERENCE,
    backupRetention: resolveBackupRetention(DEFAULT_BACKUP_RETENTION, clientInstall),
    teamCatalogFilter: "greatstone",
    teamCatalogAddMode: "request",
    strategyBoardEmail: DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS,
  };
}

/**
 * Greatstone (GRE-196): retired flags always read as off, whatever the stored
 * row says. The feature code stays in place; only the switch is gone.
 */
function forceRetiredFlagsOff(experimental: InstanceExperimentalSettings): InstanceExperimentalSettings {
  const next: InstanceExperimentalSettings = { ...experimental };
  for (const key of RETIRED_INSTANCE_FEATURE_KEYS) next[key] = false;
  return next;
}

export function normalizeExperimentalSettings(raw: unknown): InstanceExperimentalSettings {
  return forceRetiredFlagsOff(normalizeStoredExperimentalSettings(raw));
}

function normalizeStoredExperimentalSettings(raw: unknown): InstanceExperimentalSettings {
  const parsed = instanceExperimentalSettingsStorageSchema.safeParse(raw ?? {});
  if (parsed.success) {
    return {
      // Greatstone (GRE-1623): Environments graduated; a stored off value is
      // ignored. A managed config can still pin it off (client editions do).
      enableEnvironments: true,
      // Greatstone (GRE-1436): Runner graduated from Experimental. Ignore
      // stored off values but keep accepting the compatibility key.
      enableNativeRunner: true,
      enableManagedSandboxOnly: parsed.data.enableManagedSandboxOnly ?? false,
      // Greatstone (GRE-1437): Isolated Workspaces graduated from Experimental.
      // Ignore stored off values but keep accepting the compatibility key.
      enableIsolatedWorkspaces: true,
      enableIsolatedWorkspacesByDefault: parsed.data.enableIsolatedWorkspacesByDefault ?? false,
      enableStreamlinedLeftNavigation: parsed.data.enableStreamlinedLeftNavigation ?? true,
      enableStreamlinedUi: parsed.data.enableStreamlinedUi ?? true,
      // Apps graduated from Experimental. Ignore historical off values while
      // continuing to accept the compatibility key in stored settings.
      enableApps: true,
      enableMcpAggregators: true,
      // Greatstone (GRE-1620): Chat and Memory connectors graduated; a stored
      // off value is ignored. A managed config or the entitlement document can
      // still pin them off (client editions do, GRE-1633).
      enableChatConnectors: true,
      enableMemoryConnectors: true,
      enablePipelines: parsed.data.enablePipelines ?? false,
      // Greatstone (GRE-1622): Cases graduated; a stored off value is ignored.
      // A managed config or the entitlement document can still pin it off.
      enableCases: true,
      // Greatstone (GRE-7699): Deep Dive graduated; a stored off value is
      // ignored. A managed config or the entitlement document can still pin it
      // off (client editions do).
      enableDeepDive: true,
      // Greatstone (GRE-7700): Strategy graduated; a stored off value is
      // ignored. A managed config or the entitlement document can still pin
      // it off (client editions do), and Cloud reads it off with no pin.
      enableStrategy: true,
      // Greatstone (GRE-7701): the board control panel graduated; a stored off
      // value is ignored. A managed config or the entitlement document can
      // still pin it off, Cloud reads it off with no pin, and it reads off
      // while Strategy is off (applyFeatureDependencies).
      enableStrategyBoard: true,
      strategyBoardSecretaryAgentId: parsed.data.strategyBoardSecretaryAgentId ?? null,
      // Greatstone (GRE-7702): the Website view graduated; a stored off value
      // is ignored. A client install still needs the signed key (GRE-2346),
      // and the entitlement document can still turn it off.
      enableWebsiteView: true,
      // Greatstone (GRE-7703): Intelligence graduated; a stored off value is
      // ignored. A client install still reads it off (Greatstone only), and the
      // entitlement document can still turn it off.
      enableIntelligence: true,
      // Greatstone (GRE-1621): graduated; a stored off value is ignored. A
      // managed config or the entitlement document can still pin it off (GRE-1633).
      enableAgentChat: true,
      // Greatstone (GRE-7704): graduated; a stored off value is ignored. A
      // managed config or the entitlement document can still pin it off (GRE-1633).
      enableTeamChat: true,
      // Greatstone (GRE-1624): graduated; a stored off value is ignored.
      enableConferenceRoomChat: true,
      enableClassicTaskInterface: parsed.data.enableClassicTaskInterface ?? false,
      // Greatstone (GRE-1621): graduated; a stored off value is ignored. A
      // managed config or the entitlement document can still pin it off (GRE-1633).
      enableIssuePlanDecompositions: true,
      // Greatstone (GRE-1623): graduated; a stored off value is ignored.
      enableExperimentalFileViewer: true,
      // Greatstone (GRE-1622): graduated; a stored off value is ignored. A
      // managed config or the entitlement document can still pin it off.
      enableExternalObjects: true,
      enableSmokeLab: parsed.data.enableSmokeLab ?? false,
      // Greatstone (GRE-1621): graduated; stored off values are ignored. A
      // managed config or the entitlement document can still pin Built-in
      // Agents off; Beta skills reads off in client installs (GRE-1633, see
      // applyCloudCatalogDefaults).
      enableBuiltInAgents: true,
      enableBetaSkills: true,
      // Greatstone (GRE-1622): Summaries and Status Cards graduated; a stored
      // off value is ignored. A managed config or the entitlement document can
      // still pin them off (GRE-1633).
      enableSummaries: true,
      enableStatusCards: true,
      enableDecisions: parsed.data.enableDecisions ?? true,
      enableGoalsSidebarLink: parsed.data.enableGoalsSidebarLink ?? false,
      // Greatstone (GRE-1623): graduated; a stored off value is ignored.
      enableServerInfoDebugView: true,
      enablePaperclipDeveloperMode: parsed.data.enablePaperclipDeveloperMode ?? false,
      // Greatstone (GRE-1621): graduated; a stored off value is ignored. Reads
      // off in client installs (GRE-1633, see applyCloudCatalogDefaults).
      enableSimplifiedEnglishInteractions: true,
      enableFirstTaskPlanProposal: parsed.data.enableFirstTaskPlanProposal ?? false,
      autoRestartDevServerWhenIdle: parsed.data.autoRestartDevServerWhenIdle ?? false,
      // Greatstone (GRE-1438): graduated; a stored off value is ignored.
      enableWorkspaceBranchReconcileForward: true,
      // Greatstone (GRE-1439): graduated; a stored off value is ignored.
      enableWorkspaceDirtyQuarantineRepair: true,
      enableOwnerInstanceAdmin: parsed.data.enableOwnerInstanceAdmin ?? false,
      enableSandboxDuplexBridge: parsed.data.enableSandboxDuplexBridge ?? false,
      enableRunnerPreviewIngress: parsed.data.enableRunnerPreviewIngress ?? false,
      enableWorktreeRunExecution: parsed.data.enableWorktreeRunExecution ?? false,
      worktreeRunExecutionActivatedAt: parsed.data.worktreeRunExecutionActivatedAt ?? null,
      worktreeRunExecutionActivationInstanceId:
        parsed.data.worktreeRunExecutionActivationInstanceId ?? null,
      enablePromptInjectionModelChecks: parsed.data.enablePromptInjectionModelChecks ?? false,
      promptInjectionModelChecksEnabledAt: parsed.data.promptInjectionModelChecksEnabledAt ?? null,
    };
  }
  return {
    enableEnvironments: true,
    enableNativeRunner: true,
    enableManagedSandboxOnly: false,
    enableIsolatedWorkspaces: true,
    enableIsolatedWorkspacesByDefault: false,
    enableStreamlinedLeftNavigation: true,
    enableStreamlinedUi: true,
    enableApps: true,
    enableMcpAggregators: true,
    enableChatConnectors: true,
    enableMemoryConnectors: true,
    enablePipelines: false,
    enableCases: true,
    enableDeepDive: true,
    enableStrategy: true,
    enableStrategyBoard: true,
    strategyBoardSecretaryAgentId: null,
    enableWebsiteView: true,
    enableIntelligence: true,
    enableAgentChat: true,
    enableTeamChat: true,
    enableConferenceRoomChat: true,
    enableClassicTaskInterface: false,
    enableIssuePlanDecompositions: true,
    enableExperimentalFileViewer: true,
    enableExternalObjects: true,
    enableSmokeLab: false,
    enableBuiltInAgents: true,
    enableBetaSkills: true,
    enableSummaries: true,
    enableStatusCards: true,
    enableDecisions: true,
    enableGoalsSidebarLink: false,
    enableServerInfoDebugView: true,
    enablePaperclipDeveloperMode: false,
    enableSimplifiedEnglishInteractions: true,
    enableFirstTaskPlanProposal: false,
    autoRestartDevServerWhenIdle: false,
    enableWorkspaceBranchReconcileForward: true,
    enableWorkspaceDirtyQuarantineRepair: true,
    enableOwnerInstanceAdmin: false,
    enableSandboxDuplexBridge: false,
    enableRunnerPreviewIngress: false,
    enableWorktreeRunExecution: false,
    worktreeRunExecutionActivatedAt: null,
    worktreeRunExecutionActivationInstanceId: null,
    enablePromptInjectionModelChecks: false,
    promptInjectionModelChecksEnabledAt: null,
  };
}

export type ManagedExperimentalKeyMetadata = Partial<
  Record<ManagedExperimentalFeatureKey, ManagedSettingMetadata>
>;

/**
 * Overlay the cloud managed-config feature values over normalized settings.
 *
 * Read-time precedence: code floor (cloud) > managed overlay > tenant DB
 * value > schema default. (No code floors are expressed as flags today —
 * floors are enforced in code at the guarded routes, independent of any
 * flag value.) The overlay is deliberately never persisted: it re-asserts on
 * every read, so a DB restore or manual row edit cannot resurrect a
 * capability the harness has disabled.
 */
export function applyManagedExperimentalOverlay(
  experimental: InstanceExperimentalSettings,
  managedConfig: ManagedInstanceConfig | null,
): { experimental: InstanceExperimentalSettings; managedKeys: ManagedExperimentalKeyMetadata } {
  if (!managedConfig) return { experimental, managedKeys: {} };
  const next: InstanceExperimentalSettings = { ...experimental };
  const managedKeys: ManagedExperimentalKeyMetadata = {};
  for (const [key, value] of Object.entries(managedConfig.features) as Array<
    [ManagedExperimentalFeatureKey, boolean]
  >) {
    // Existing Cloud stack configs may still carry retired flags. Accept the
    // document during rollout, but never let retired flags disable Apps or MCP aggregators.
    if (key === "enableApps" || key === "enableMcpAggregators") continue;
    // Greatstone (GRE-1438): graduated; a managed config cannot turn it off.
    if (key === "enableWorkspaceBranchReconcileForward") continue;
    // Greatstone (GRE-1439): graduated; a managed config cannot turn it off.
    if (key === "enableWorkspaceDirtyQuarantineRepair") continue;
    // Greatstone (GRE-1436): Runner is always on; a managed "off" is ignored.
    if (key === "enableNativeRunner") continue;
    // Greatstone (GRE-1437): Isolated Workspaces is always on; a managed "off" is ignored.
    if (key === "enableIsolatedWorkspaces") continue;
    // Greatstone (GRE-1622, GRE-1621, GRE-7699): Cases, External Objects,
    // Summaries, Status Cards, Agent Chat, Task Plan Decomposition, Built-in
    // Agents and Deep Dive graduated but keep the managed value: client editions
    // pin them off (GRE-1633), so they fall through.
    // Greatstone (GRE-1624): Conference Room Chat is always on; a managed "off" is ignored.
    if (key === "enableConferenceRoomChat") continue;
    // Greatstone (GRE-196): retired flags stay off even if a managed config sets them.
    if (isRetiredInstanceFeatureKey(key)) continue;
    next[key] = value;
    managedKeys[key] = { managed: true, managedBy: GSAM_CLOUD_MANAGED_BY };
  }
  return { experimental: next, managedKeys };
}

export const MANAGED_OVERLAY_APPLIED_ACTION = "instance.settings.experimental_managed_overlay_applied";

export type ManagedOverlayChange = {
  key: ManagedExperimentalFeatureKey;
  oldValue: unknown;
  newValue: unknown;
};

/**
 * Greatstone (GRE-7145): managed keys whose effective value differs from what
 * it would be without the overlay. `withoutOverlay` and `withOverlay` are both
 * fully resolved views (entitlements and dependencies applied), so a managed
 * "on" that an entitlement still turns off is not a change.
 */
export function managedOverlayChanges(
  withoutOverlay: InstanceExperimentalSettings,
  withOverlay: InstanceExperimentalSettings,
  managedKeys: ManagedExperimentalKeyMetadata,
): ManagedOverlayChange[] {
  const changes: ManagedOverlayChange[] = [];
  for (const key of Object.keys(managedKeys).sort() as ManagedExperimentalFeatureKey[]) {
    const oldValue = withoutOverlay[key];
    const newValue = withOverlay[key];
    if (oldValue !== newValue) changes.push({ key, oldValue, newValue });
  }
  return changes;
}

// Per database: overlay changes already checked against the activity log in
// this process, keyed `key=value`, so later reads do no extra queries.
const recordedManagedOverlayChanges = new WeakMap<Db, Map<string, Promise<void>>>();

/**
 * The overlay is never persisted, so without this nothing records when a
 * managed config turned a switch on and `scripts/beta-switch-age.mjs` shows
 * "on since: unknown" for it. Write one activity row per company the first
 * time the overlay changes a key's effective value; skip companies whose
 * latest row for that key already carries the same value (so restarts do not
 * write again). Failures are logged, never thrown: a read must not fail
 * because its audit row could not be written.
 */
async function recordManagedOverlayChanges(db: Db, entityId: string, changes: ManagedOverlayChange[]) {
  if (changes.length === 0) return;
  let seen = recordedManagedOverlayChanges.get(db);
  if (!seen) {
    seen = new Map();
    recordedManagedOverlayChanges.set(db, seen);
  }
  const pending: Promise<void>[] = [];
  for (const change of changes) {
    const memoKey = `${change.key}=${JSON.stringify(change.newValue)}`;
    let recording = seen.get(memoKey);
    if (!recording) {
      recording = recordManagedOverlayChange(db, entityId, change).catch((err) => {
        seen.delete(memoKey);
        logger.warn({ err, key: change.key }, "could not record managed overlay change");
      });
      seen.set(memoKey, recording);
    }
    pending.push(recording);
  }
  await Promise.all(pending);
}

async function recordManagedOverlayChange(db: Db, entityId: string, change: ManagedOverlayChange) {
  // Imported here: activity-log imports this module.
  const { logActivity } = await import("./activity-log.js");
  const companyIds = await db
    .select({ id: companies.id })
    .from(companies)
    .then((rows) => rows.map((row) => row.id));
  if (companyIds.length === 0) return;
  const previous = await db
    .select({ companyId: activityLog.companyId, details: activityLog.details })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.action, MANAGED_OVERLAY_APPLIED_ACTION),
        sql`${activityLog.details}->>'key' = ${change.key}`,
      ),
    )
    .orderBy(desc(activityLog.createdAt));
  const latestByCompany = new Map<string, unknown>();
  for (const row of previous) {
    if (!latestByCompany.has(row.companyId)) latestByCompany.set(row.companyId, row.details?.newValue);
  }
  await Promise.all(
    companyIds
      .filter((companyId) => latestByCompany.get(companyId) !== change.newValue)
      .map((companyId) =>
        logActivity(db, {
          companyId,
          actorType: "system",
          actorId: "managed-config",
          action: MANAGED_OVERLAY_APPLIED_ACTION,
          entityType: "instance_settings",
          entityId,
          details: {
            key: change.key,
            oldValue: change.oldValue,
            newValue: change.newValue,
            managedBy: GSAM_CLOUD_MANAGED_BY,
          },
        }),
      ),
  );
}

/**
 * Graduated keys whose stored value is ignored (GRE-1621, GRE-7700, GRE-7701).
 * In a client install the Cloud default (off) wins unless the managed config
 * pins the key, so an old stored "on" cannot turn them on (GRE-1633).
 */
const CLOUD_DEFAULT_PINNED_KEYS: ReadonlySet<string> = new Set<InstanceFeatureKey>([
  "enableBetaSkills",
  "enableSimplifiedEnglishInteractions",
  "enableStrategy",
  "enableStrategyBoard",
]);

/**
 * Keep self-hosted-only defaults out of Cloud.
 *
 * The experimental schema carries one default per flag, and the feature
 * catalog pins it to `selfHostedDefault`. A flag that is on by default for
 * self-hosted but off by default for Cloud (`selfHostedDefault: true`,
 * `cloudDefault: false`) would therefore normalize to "on" for a managed
 * instance whose tenant row and managed overlay both leave it unset. Re-assert
 * the declared Cloud default for exactly those flags. An explicit tenant value
 * or a managed feature value still wins (the overlay is applied afterwards).
 */
export function applyCloudCatalogDefaults(
  experimental: InstanceExperimentalSettings,
  rawStored: unknown,
  managedConfig: ManagedInstanceConfig | null,
): InstanceExperimentalSettings {
  if (!managedConfig) return experimental;
  const stored =
    rawStored && typeof rawStored === "object" && !Array.isArray(rawStored)
      ? (rawStored as Record<string, unknown>)
      : {};
  const next: InstanceExperimentalSettings = { ...experimental };
  for (const [key, entry] of Object.entries(INSTANCE_FEATURE_CATALOG)) {
    if (entry.cloudDefault !== false || entry.selfHostedDefault !== true) continue;
    if (typeof stored[key] === "boolean" && !CLOUD_DEFAULT_PINNED_KEYS.has(key)) continue;
    if (typeof managedConfig.features[key as ManagedExperimentalFeatureKey] === "boolean") continue;
    (next as unknown as Record<string, unknown>)[key] = false;
  }
  return next;
}

/**
 * Keep the write path from freezing a self-hosted default into a Cloud row.
 *
 * `updateExperimental` persists the whole normalized object, and the schema
 * normalizes an omitted flag to its self-hosted default. Without this step an
 * unrelated experimental write (say, turning on pipelines) would store
 * `enableStrategy: true` on a managed instance whose tenant row had never
 * mentioned the flag; every later read would then treat the stored boolean as
 * an explicit tenant choice and stop re-asserting the Cloud default.
 *
 * For each guarded flag (see `applyCloudCatalogDefaults`), the stored key is
 * left absent unless the tenant already stored a boolean or this patch sets
 * the flag to something other than the Cloud default. A patch value equal to
 * the Cloud default is a full-GET echo of the read-time overlay, not a
 * choice, and is stripped the same way `stripOperatorGeneralEchoes` treats
 * operator defaults. Self-hosted rows are returned untouched.
 */
export function stripCloudCatalogDefaultEchoes(
  rawStored: unknown,
  patch: PatchInstanceExperimentalSettings | Record<string, unknown>,
  next: InstanceExperimentalSettings,
  managedConfig: ManagedInstanceConfig | null,
): Partial<InstanceExperimentalSettings> {
  if (!managedConfig) return next;
  const stored =
    rawStored && typeof rawStored === "object" && !Array.isArray(rawStored)
      ? (rawStored as Record<string, unknown>)
      : {};
  const patchRecord = patch as Record<string, unknown>;
  const result: Record<string, unknown> = { ...next };
  for (const [key, entry] of Object.entries(INSTANCE_FEATURE_CATALOG)) {
    if (entry.cloudDefault !== false || entry.selfHostedDefault !== true) continue;
    if (typeof stored[key] === "boolean") continue;
    if (
      Object.prototype.hasOwnProperty.call(patchRecord, key) &&
      typeof patchRecord[key] === "boolean" &&
      patchRecord[key] !== entry.cloudDefault
    ) {
      continue;
    }
    delete result[key];
  }
  return result as Partial<InstanceExperimentalSettings>;
}

export function instanceSettingsService(db: Db, options: InstanceSettingsServiceOptions = {}) {
  // Fail closed: a malformed GSAM_MANAGED_CONFIG throws here (and at
  // boot in index.ts) rather than silently running without the overlay.
  const managedConfig = getManagedInstanceConfig(options.runtimeEnv ?? process.env);
  const clientInstall = managedConfig !== null;
  // Same posture for GSAM_SETTING_DEFAULTS: parsed once, applied per
  // read, never persisted (see applyOperatorGeneralDefaults) — including on
  // the write path, where a full-GET echo of the overlaid value is stripped
  // back to the schema default (see stripOperatorGeneralEchoes).
  const operatorDefaults = getOperatorSettingDefaults(options.runtimeEnv ?? process.env);

  function toGeneralView(raw: unknown): InstanceGeneralSettings {
    return applyOperatorGeneralDefaults(normalizeGeneralSettings(raw, clientInstall), operatorDefaults);
  }

  // GRE-1078: the signed entitlement document narrows managed product
  // features last, so neither a stored nor a managed "on" passes it.
  // GRE-1382: a dependent switch (Board on Strategy) reads off without what
  // it needs, whichever layer turned that off.
  // GRE-2346: in a client install the Website screens need the signed key,
  // and Greatstone-only switches read off whatever any layer says.
  const resolveExperimental = (experimental: InstanceExperimentalSettings) => {
    const narrowed = applyEntitlementsToExperimental(experimental);
    return applyFeatureDependencies(managedConfig ? applyClientInstallRules(narrowed) : narrowed);
  };

  async function toExperimentalView(
    row: Pick<typeof instanceSettings.$inferSelect, "id" | "experimental">,
  ): Promise<InstanceExperimentalSettingsWithManaged> {
    const raw = row.experimental;
    const base = applyCloudCatalogDefaults(normalizeExperimentalSettings(raw), raw, managedConfig);
    const overlaid = applyManagedExperimentalOverlay(base, managedConfig);
    const managedKeys = overlaid.managedKeys;
    const experimental = resolveExperimental(overlaid.experimental);
    if (!managedConfig) return experimental;
    await recordManagedOverlayChanges(
      db,
      row.id,
      managedOverlayChanges(resolveExperimental(base), experimental, managedKeys),
    );
    // Self-hosted responses stay byte-identical: no managedKeys field at all.
    return { ...experimental, managedKeys };
  }

  async function toInstanceSettings(row: typeof instanceSettings.$inferSelect): Promise<InstanceSettings> {
    return {
      id: row.id,
      defaultEnvironmentId: row.defaultEnvironmentId ?? null,
      general: toGeneralView(row.general),
      experimental: await toExperimentalView(row),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    } as InstanceSettings;
  }
  async function getOrCreateRow(runner: InstanceSettingsWriteDb = db) {
    const existing = await runner
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.singletonKey, DEFAULT_SINGLETON_KEY))
      .then((rows) => rows[0] ?? null);
    if (existing) return existing;

    const now = new Date();
    const [created] = await runner
      .insert(instanceSettings)
      .values({
        singletonKey: DEFAULT_SINGLETON_KEY,
        general: {},
        experimental: {},
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [instanceSettings.singletonKey],
        set: {
          updatedAt: now,
        },
      })
      .returning();

    if (created) return created;

    const raced = await runner
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.singletonKey, DEFAULT_SINGLETON_KEY))
      .then((rows) => rows[0] ?? null);
    if (raced) return raced;

    throw new Error("Failed to initialize instance settings row");
  }

  return {
    get: async (): Promise<InstanceSettings> => toInstanceSettings(await getOrCreateRow()),

    update: async (
      patch: PatchInstanceSettings,
      writeOptions?: { db?: InstanceSettingsWriteDb },
    ): Promise<InstanceSettings> => {
      // The write may run inside a caller-supplied transaction so it commits
      // atomically with a sibling write (e.g. clearing the managed-default
      // stamp on the environment row alongside a defaultEnvironmentId
      // change). Reads use the same runner so the row is visible to the tx.
      const runner = writeOptions?.db ?? db;
      const current = await getOrCreateRow(runner);
      const now = new Date();
      const [updated] = await runner
        .update(instanceSettings)
        .set({
          ...(Object.prototype.hasOwnProperty.call(patch, "defaultEnvironmentId")
            ? { defaultEnvironmentId: patch.defaultEnvironmentId ?? null }
            : {}),
          updatedAt: now,
        })
        .where(eq(instanceSettings.id, current.id))
        .returning();
      return toInstanceSettings(updated ?? current);
    },

    getGeneral: async (
      readOptions?: { db?: InstanceSettingsWriteDb },
    ): Promise<InstanceGeneralSettings> => {
      const row = await getOrCreateRow(readOptions?.db);
      return toGeneralView(row.general);
    },

    getExperimental: async (
      readOptions?: { db?: InstanceSettingsWriteDb },
    ): Promise<InstanceExperimentalSettingsWithManaged> => {
      const row = await getOrCreateRow(readOptions?.db);
      return toExperimentalView(row);
    },

    updateGeneral: async (patch: PatchInstanceGeneralSettings): Promise<InstanceSettings> => {
      const current = await getOrCreateRow();
      const storedGeneral = normalizeGeneralSettings(current.general, clientInstall);
      // A full-GET echo carries the overlaid operator value for a field the
      // user never chose; stripping it keeps the overlay strictly read-time,
      // so changing or unsetting the variable later still takes effect.
      const nextGeneral = stripOperatorGeneralEchoes(
        storedGeneral,
        normalizeGeneralSettings({ ...storedGeneral, ...patch }, clientInstall),
        operatorDefaults,
      );
      const now = new Date();
      const [updated] = await db
        .update(instanceSettings)
        .set({
          general: { ...nextGeneral },
          updatedAt: now,
        })
        .where(eq(instanceSettings.id, current.id))
        .returning();
      return toInstanceSettings(updated ?? current);
    },

    updateExperimental: async (patch: PatchInstanceExperimentalSettings): Promise<InstanceSettings> => {
      const current = await getOrCreateRow();
      // Guarded Cloud flags stay absent from the row unless chosen, so the
      // read-time catalog default keeps applying (see stripCloudCatalogDefaultEchoes).
      const nextExperimental = stripCloudCatalogDefaultEchoes(
        current.experimental,
        patch,
        applyExperimentalSettingsPatch(current.experimental, patch, options),
        managedConfig,
      );
      const now = new Date();
      const [updated] = await db
        .update(instanceSettings)
        .set({
          experimental: { ...nextExperimental },
          updatedAt: now,
        })
        .where(eq(instanceSettings.id, current.id))
        .returning();
      return toInstanceSettings(updated ?? current);
    },

    listCompanyIds: async (): Promise<string[]> =>
      db
        .select({ id: companies.id })
        .from(companies)
        .then((rows) => rows.map((row) => row.id)),
  };
}
