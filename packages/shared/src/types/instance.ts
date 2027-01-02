import type { FeedbackDataSharingPreference } from "./feedback.js";
import type { AiAccessRoute } from "../ai-connections.js";

export const HOURLY_RETENTION_PRESETS = [2, 3, 7, 14, 30] as const;
export const DAILY_RETENTION_PRESETS = [3, 7, 14, 30] as const;
export const WEEKLY_RETENTION_PRESETS = [1, 2, 4] as const;
export const MONTHLY_RETENTION_PRESETS = [1, 3, 6] as const;
export interface BackupRetentionPolicy {
  /**
   * Days that keep every backup; after that, one a day up to `dailyDays`.
   * Absent in settings stored before this field existed: the server fills it
   * in on read (see `resolveBackupRetention`).
   */
  hourlyDays?: (typeof HOURLY_RETENTION_PRESETS)[number];
  dailyDays: (typeof DAILY_RETENTION_PRESETS)[number];
  weeklyWeeks: (typeof WEEKLY_RETENTION_PRESETS)[number];
  monthlyMonths: (typeof MONTHLY_RETENTION_PRESETS)[number];
}

export const DEFAULT_BACKUP_RETENTION: BackupRetentionPolicy = {
  dailyDays: 7,
  weeklyWeeks: 4,
  monthlyMonths: 1,
};
/** `hourlyDays` for an install on the default `dailyDays` that has not chosen its own. */
export const DEFAULT_HOURLY_RETENTION_DAYS = 2 satisfies BackupRetentionPolicy["hourlyDays"];

/**
 * Instance-wide execution policy.
 *
 * - `"any"` (default / absent): unrestricted — any environment driver (local,
 *   ssh, sandbox) may run agents. Preserves single-tenant / local-trusted
 *   behavior.
 * - `"kubernetes"`: force ALL agent execution onto the Kubernetes
 *   sandbox-provider environment and REFUSE local/in-process execution. Used by
 *   shared cloud (cloud_tenant) instances so untrusted tenant agents can never
 *   run in the server process or on an unsandboxed local/ssh adapter.
 */
export type InstanceExecutionMode = "kubernetes" | "any";

/** Which teams the Team Catalogue offers. `"greatstone"` = only teams tagged `greatstone`. */
export const TEAM_CATALOG_FILTERS = ["all", "greatstone"] as const;
export type TeamCatalogFilter = (typeof TEAM_CATALOG_FILTERS)[number];
/** What adding a team does. `"request"` = an approval card for the board, no install. */
export const TEAM_CATALOG_ADD_MODES = ["install", "request"] as const;
export type TeamCatalogAddMode = (typeof TEAM_CATALOG_ADD_MODES)[number];
/**
 * What a budget hard stop does with queued task work (GRE-1365). `"stop"`
 * (default) cancels it; `"hold"` keeps it and wakes each held task once when
 * the scope resumes after an approved raise.
 */
export const BUDGET_HARD_STOP_MODES = ["stop", "hold"] as const;
export type BudgetHardStopMode = (typeof BUDGET_HARD_STOP_MODES)[number];
/** The tag that marks a Greatstone team in the catalogue. */
export const GREATSTONE_TEAM_TAG = "greatstone";

export interface InstanceGeneralSettings {
  censorUsernameInLogs: boolean;
  /** @deprecated Legacy instance value. Use /auth/preferences for personal shortcuts. */
  keyboardShortcuts: boolean;
  feedbackDataSharingPreference: FeedbackDataSharingPreference;
  backupRetention: BackupRetentionPolicy;
  /**
   * Execution policy. Absent/`"any"` = unrestricted; `"kubernetes"` forces the
   * Kubernetes sandbox provider and denies local/ssh execution.
   */
  executionMode?: InstanceExecutionMode;
  /**
   * Instance-wide run admission guard. Absent fields use the server defaults
   * (6 concurrent runs, 2048 MB available-memory floor, 20 GB free-disk floor).
   */
  runAdmission?: RunAdmissionSettingsInput;
  /**
   * Install-wide AI access route (GRE-139). Absent/null = each agent's own
   * harness and AI connection. Set = every Claude/Codex agent uses this route.
   */
  aiAccessRoute?: AiAccessRoute | null;
  /** Team Catalogue filter (GRE-427). Default `"greatstone"`. */
  teamCatalogFilter: TeamCatalogFilter;
  /** Team Catalogue add button (GRE-434). Default `"request"`. */
  teamCatalogAddMode: TeamCatalogAddMode;
  /** Which board emails go out (GRE-1187). Default: all of them. */
  strategyBoardEmail: StrategyBoardEmailSettings;
  /** Budget hard stop: cancel or hold queued task work (GRE-1365). Absent = `"stop"`. */
  budgetHardStopMode?: BudgetHardStopMode;
  /**
   * Everyone who signs in with a password must use two-step sign-in. Absent =
   * off. While on, a session without two-step reaches only sign-in and setup.
   */
  requireTwoStepSignIn?: boolean;
  /** Voice calls with agents. Absent = local voice service, agent's own AI account. */
  voiceCalls?: VoiceCallSettings;
}

export type VoiceCallSpeechProvider = "local" | "openai" | "off";

/** How this install runs voice calls with agents. */
export interface VoiceCallSettings {
  speech?: VoiceCallSpeechProvider;
  brainModel?: string;
  voice?: string;
  maxMinutes?: number;
  /** After a call the agent goes through it in its chat and acts on it (default on). */
  followUp?: boolean;
  /** Names and terms speech-to-text should listen for. */
  vocabulary?: string[];
  /** Mis-hearings learned on calls, applied to every later call. */
  corrections?: VoiceCallCorrection[];
}

export interface VoiceCallCorrection {
  heard: string;
  meant: string;
}

/** Board emails by kind (GRE-1187). Off = that kind stays in-app only. */
export interface StrategyBoardEmailSettings {
  /** Reminders to KPI owners before each board meeting. */
  meetingReminders: boolean;
  /** Slippage alerts to the chair when a KPI turns red. */
  slippageAlerts: boolean;
  /** "Why?" requests to the KPI owner. */
  whyRequests: boolean;
}

export const DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS: StrategyBoardEmailSettings = {
  meetingReminders: true,
  slippageAlerts: true,
  whyRequests: true,
};

export interface RunAdmissionSettingsInput {
  maxConcurrentRuns?: number;
  /** 0 disables the memory check. */
  minAvailableMemoryMb?: number;
  /** Free disk floor in GB for the data dir and worktrees (GRE-207). 0 disables it. */
  minFreeDiskGb?: number;
}

export const DEFAULT_RUN_ADMISSION_MAX_CONCURRENT_RUNS = 6;
export const DEFAULT_RUN_ADMISSION_MIN_AVAILABLE_MEMORY_MB = 2048;
export const DEFAULT_RUN_ADMISSION_MIN_FREE_DISK_GB = 20;

/** Host memory as seen by the run admission guard (GRE-114). */
export interface InstanceSystemMemory {
  totalBytes: number;
  /** Null when the server cannot read available memory. */
  availableBytes: number | null;
  pressure: "normal" | "warn" | "critical" | "unknown";
}

export interface InstanceExperimentalSettings {
  /**
   * Compatibility key (GRE-1623): Environments graduated and reads as true.
   * A managed config or the entitlement document can still turn it off.
   */
  enableEnvironments: boolean;
  /**
   * @deprecated Compatibility-only (GRE-1436). The GS Agentic Manager Runner
   * is always enabled; this always reads as true and stored or managed values
   * are ignored.
   */
  enableNativeRunner: boolean;
  /**
   * Hide the local environment and run all agents in the platform-managed
   * sandbox environment. Run selection refuses local while this is on.
   */
  enableManagedSandboxOnly: boolean;
  /** Compatibility key (GRE-1437): isolated workspaces are always on; reads as true. */
  enableIsolatedWorkspaces: boolean;
  /**
   * Move the execution workspace default for a project that carries no policy
   * of its own from the shared project checkout to an isolated per-task
   * worktree. Never overrides a project that stores its own policy.
   */
  enableIsolatedWorkspacesByDefault: boolean;
  enableStreamlinedLeftNavigation: boolean;
  /**
   * Use the streamlined shell, navigation, and contextual-sidebar experience.
   * Missing legacy values default on; the retired left-navigation preference
   * remains separate so an old opt-out cannot disable the broader UI.
   */
  /** Compatibility key (GRE-1441): the streamlined UI is always on; the app ignores the value. */
  enableStreamlinedUi: boolean;
  /** @deprecated Compatibility key only. Apps is always enabled. */
  enableApps: boolean;
  /**
   * Compatibility key (GRE-1620): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn chat connectors off.
   */
  enableChatConnectors: boolean;
  /** @deprecated Compatibility key only. MCP aggregators are always enabled. */
  enableMcpAggregators: boolean;
  /**
   * Compatibility key (GRE-1620): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn memory connectors off.
   */
  enableMemoryConnectors: boolean;
  enablePipelines: boolean;
  /**
   * Compatibility key (GRE-1622): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Cases off.
   */
  enableCases: boolean;
  /**
   * Greatstone (GRE-7699): compatibility key. The Deep Dive page (Book V streams
   * and GIF, stored as Cases) graduated; a stored value is ignored. A managed
   * config or the entitlement document can still turn Deep Dive off.
   */
  enableDeepDive: boolean;
  /**
   * Greatstone (GRE-7700): compatibility key. The Strategy module (the KPI
   * cascade and KPI readings, GRE-1382) graduated; a stored value is ignored.
   * A managed config or the entitlement document can still turn Strategy off.
   */
  enableStrategy: boolean;
  /**
   * Greatstone (GRE-7701): compatibility key. The board control panel, slippage
   * alerts and board packs (GRE-1135) graduated; a stored value is ignored. A
   * managed config or the entitlement document can still turn it off. Requires
   * `enableStrategy`.
   */
  enableStrategyBoard: boolean;
  /**
   * Greatstone: the board secretary agent (GRE-1200), one per instance. It may
   * make draft board packs; a board member accepts them. Null = none.
   */
  strategyBoardSecretaryAgentId: string | null;
  /**
   * Greatstone (GRE-7702): compatibility key. The Website view graduated; a
   * stored value is ignored. In a client install the Website screens still
   * need the signed key (GRE-2346), and the entitlement document can still
   * turn them off (`403 not_entitled`).
   */
  enableWebsiteView: boolean;
  /**
   * Greatstone (GRE-7703): compatibility key. The Intelligence page graduated;
   * a stored value is ignored. A client install still reads it off (Greatstone
   * only), and the entitlement document can still turn it off (`403 not_entitled`).
   */
  enableIntelligence: boolean;
  /**
   * Compatibility key (GRE-1621): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Agent Chat off (GRE-1633).
   */
  enableAgentChat: boolean;
  /**
   * Compatibility key (GRE-7704): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Team Chat off
   * (`403 not_entitled`).
   */
  enableTeamChat: boolean;
  /** Compatibility key (GRE-1624): Conference Room Chat is always on; reads as true. */
  enableConferenceRoomChat: boolean;
  enableClassicTaskInterface: boolean;
  /**
   * Compatibility key (GRE-1621): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Task Plan Decomposition off (GRE-1633).
   */
  enableIssuePlanDecompositions: boolean;
  /** Compatibility key (GRE-1623): the task file viewer is always on; reads as true. */
  enableExperimentalFileViewer: boolean;
  /**
   * Compatibility key (GRE-1622): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn it off.
   */
  enableExternalObjects: boolean;
  enableSmokeLab: boolean;
  /**
   * Compatibility key (GRE-1621): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Built-in Agents off (GRE-1633).
   */
  enableBuiltInAgents: boolean;
  /**
   * Compatibility key (GRE-1621): a stored value is ignored. Reads true for
   * Greatstone and self-hosted; off in client installs (Cloud default, GRE-1633).
   */
  enableBetaSkills: boolean;
  /**
   * Compatibility key (GRE-1622): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Summaries off (GRE-1633).
   */
  enableSummaries: boolean;
  /**
   * Compatibility key (GRE-1622): a stored value is ignored and reads as true.
   * A managed config or the entitlement document can still turn Status Cards off (GRE-1633).
   */
  enableStatusCards: boolean;
  enableDecisions: boolean;
  enableGoalsSidebarLink: boolean;
  /** Compatibility key (GRE-1623): the account drawer Server section always shows; reads as true. */
  enableServerInfoDebugView: boolean;
  /** Shows internal GS Agentic Manager maintainer tools and observability links. */
  enablePaperclipDeveloperMode: boolean;
  /**
   * Compatibility key (GRE-1621): agents write user-interaction content in
   * ASD-STE100 Simplified Technical English. A stored value is ignored. Reads
   * true for Greatstone and self-hosted; off in client installs (Cloud default, GRE-1633).
   */
  enableSimplifiedEnglishInteractions: boolean;
  /**
   * When the user's first onboarding request is a single task, the chief of
   * staff proposes with a short plan document and a checkbox card instead of a
   * one-card confirmation. Read once, when the onboarding first task is created;
   * flipping it later does not change an existing first task.
   */
  enableFirstTaskPlanProposal: boolean;
  autoRestartDevServerWhenIdle: boolean;
  enableWorkspaceBranchReconcileForward: boolean;
  enableWorkspaceDirtyQuarantineRepair: boolean;
  /**
   * On cloud-managed instances, grant the stack owner instance-admin access
   * to their own dedicated instance. Elevation is computed per request at the
   * trusted-header auth boundary (owner stack role + this flag); no
   * `instance_user_roles` row is ever written. Inert on self-hosted
   * instances, which have no trusted cloud tenant path.
   */
  enableOwnerInstanceAdmin: boolean;
  /**
   * Kill switch for the sandbox duplex command-stream bridge. Default off. The
   * host reads this per run before it selects the callback bridge transport.
   * Off forces the file bridge for every run with no manifest change and no
   * redeploy.
   */
  enableSandboxDuplexBridge: boolean;
  /**
   * @deprecated Compatibility-only. Provider WebSocket ingress now follows
   * enableNativeRunner and this value has no runtime effect.
   */
  enableRunnerPreviewIngress: boolean;
  /**
   * Worktree preview instances (`GSAM_IN_WORKTREE=true`) suppress the
   * heartbeat run engine by default so previews never self-execute tasks. When
   * this is enabled the worktree-instance scheduling suppression is lifted so
   * runs actually execute inside the preview. Ignored outside a worktree.
   */
  enableWorktreeRunExecution: boolean;
  /**
   * Server-managed cutoff recorded when worktree run execution is enabled in
   * this instance. Client PATCH payloads must not control this value.
   */
  worktreeRunExecutionActivatedAt: string | null;
  /**
   * Server-managed instance id captured with the cutoff so copied settings rows
   * from another instance fail closed.
   */
  worktreeRunExecutionActivationInstanceId: string | null;
  /**
   * Greatstone (GRE-1743): check tool results for prompt injection with a
   * paid model call (the company's shared OpenRouter connection) before the
   * built-in regex. Off by default.
   */
  enablePromptInjectionModelChecks: boolean;
  /**
   * Server-managed: set when a person turns model checks on in Settings >
   * Experimental after the spend notice; cleared when they are turned off.
   * Without it no model call runs, even with the switch on.
   */
  promptInjectionModelChecksEnabledAt: string | null;
}

/**
 * Boolean feature-flag keys of the experimental settings — the only keys a
 * cloud managed-config overlay may target. Server-managed bookkeeping fields
 * (activation cutoffs, lookback hours) are excluded by construction.
 */
export type ManagedExperimentalFeatureKey = {
  [K in keyof InstanceExperimentalSettings]-?: InstanceExperimentalSettings[K] extends boolean
    ? K
    : never;
}[keyof InstanceExperimentalSettings];

export const GSAM_CLOUD_MANAGED_BY = "paperclip-cloud" as const;

/** Per-key metadata attached to settings responses for cloud-overlaid keys. */
export interface ManagedSettingMetadata {
  managed: true;
  managedBy: typeof GSAM_CLOUD_MANAGED_BY;
}

/**
 * Experimental settings as returned by the settings API. On cloud-managed
 * instances (`GSAM_MANAGED_CONFIG` present) `managedKeys` lists every key
 * whose value is overlaid by the harness; self-hosted responses omit it.
 */
export interface InstanceExperimentalSettingsWithManaged extends InstanceExperimentalSettings {
  managedKeys?: Partial<Record<ManagedExperimentalFeatureKey, ManagedSettingMetadata>>;
}

export interface InstanceSettings {
  id: string;
  defaultEnvironmentId: string | null;
  general: InstanceGeneralSettings;
  experimental: InstanceExperimentalSettingsWithManaged;
  createdAt: Date;
  updatedAt: Date;
}
