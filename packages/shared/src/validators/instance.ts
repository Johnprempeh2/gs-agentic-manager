import { z } from "zod";
import { DEFAULT_FEEDBACK_DATA_SHARING_PREFERENCE } from "../types/feedback.js";
import {
  HOURLY_RETENTION_PRESETS,
  DAILY_RETENTION_PRESETS,
  WEEKLY_RETENTION_PRESETS,
  MONTHLY_RETENTION_PRESETS,
  DEFAULT_BACKUP_RETENTION,
  TEAM_CATALOG_ADD_MODES,
  TEAM_CATALOG_FILTERS,
  DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS,
  BUDGET_HARD_STOP_MODES,
} from "../types/instance.js";
import { feedbackDataSharingPreferenceSchema } from "./feedback.js";
import { aiAccessRouteSchema } from "../ai-connections.js";
import { shapeWithoutDefaults } from "./partial.js";

function presetSchema<T extends readonly number[]>(presets: T, label: string) {
  return z.number().refine(
    (v): v is T[number] => (presets as readonly number[]).includes(v),
    { message: `${label} must be one of: ${presets.join(", ")}` },
  );
}

export const backupRetentionPolicySchema = z.object({
  // No default: the server must see that a stored policy lacks it.
  hourlyDays: presetSchema(HOURLY_RETENTION_PRESETS, "hourlyDays").optional(),
  dailyDays: presetSchema(DAILY_RETENTION_PRESETS, "dailyDays").default(DEFAULT_BACKUP_RETENTION.dailyDays),
  weeklyWeeks: presetSchema(WEEKLY_RETENTION_PRESETS, "weeklyWeeks").default(DEFAULT_BACKUP_RETENTION.weeklyWeeks),
  monthlyMonths: presetSchema(MONTHLY_RETENTION_PRESETS, "monthlyMonths").default(DEFAULT_BACKUP_RETENTION.monthlyMonths),
});

export const runAdmissionSettingsSchema = z.object({
  // Instance-wide cap on concurrently running agent runs (GRE-105).
  maxConcurrentRuns: z.number().int().min(1).max(1000).optional(),
  // Hold queued runs while available RAM is below this floor. 0 disables it.
  minAvailableMemoryMb: z.number().int().min(0).max(1_048_576).optional(),
  // Hold queued runs while free disk (data dir, worktrees) is below this. 0 disables it.
  minFreeDiskGb: z.number().int().min(0).max(100_000).optional(),
}).strict();

export const strategyBoardEmailSettingsSchema = z.object({
  meetingReminders: z.boolean().default(true),
  slippageAlerts: z.boolean().default(true),
  whyRequests: z.boolean().default(true),
}).strict();

export const VOICE_CALL_SPEECH_PROVIDERS = ["local", "openai", "off"] as const;

/**
 * Voice calls with agents. Absent => speak through the local voice service
 * when it is running, with the agent's own AI account as the brain.
 */
export const VOICE_CALL_TERM_MAX = 80;
export const VOICE_CALL_VOCABULARY_MAX = 500;
export const VOICE_CALL_CORRECTIONS_MAX = 300;

export const voiceCallSettingsSchema = z.object({
  // local: the voice service on this machine or next to it (GPU or CPU).
  // openai: hosted speech on GSAM_VOICE_OPENAI_API_KEY (metered). off: no calls.
  speech: z.enum(VOICE_CALL_SPEECH_PROVIDERS).optional(),
  // Claude model for the brain: haiku answers fastest, sonnet thinks deeper.
  brainModel: z.string().trim().min(1).max(64).regex(/^[a-z0-9.\-\[\]]+$/i).optional(),
  // Voice name for the chosen speech provider (local: Tilly, Imogen, Hugh... or Kokoro's bf_emma, bm_george...; openai: marin, cedar...).
  voice: z.string().trim().min(1).max(64).regex(/^[a-z0-9_\-]+$/i).optional(),
  maxMinutes: z.number().int().min(1).max(120).optional(),
  // After a call the agent goes through it in its chat and acts on it. Absent => on.
  followUp: z.boolean().optional(),
  // Names and terms speech-to-text should listen for (clients, products, jargon).
  vocabulary: z.array(z.string().trim().min(1).max(VOICE_CALL_TERM_MAX)).max(VOICE_CALL_VOCABULARY_MAX).optional(),
  // Mis-hearings learned on calls: "strata freak" was really "Strata Freight".
  corrections: z.array(z.object({
    heard: z.string().trim().min(1).max(VOICE_CALL_TERM_MAX),
    meant: z.string().trim().min(1).max(VOICE_CALL_TERM_MAX),
  }).strict()).max(VOICE_CALL_CORRECTIONS_MAX).optional(),
}).strict();

export const instanceGeneralSettingsSchema = z.object({
  censorUsernameInLogs: z.boolean().default(false),
  keyboardShortcuts: z.boolean().default(false),
  feedbackDataSharingPreference: feedbackDataSharingPreferenceSchema.default(
    DEFAULT_FEEDBACK_DATA_SHARING_PREFERENCE,
  ),
  backupRetention: backupRetentionPolicySchema.default(DEFAULT_BACKUP_RETENTION),
  // Execution policy. Absent/"any" = unrestricted; "kubernetes" forces the
  // Kubernetes sandbox provider and denies local/ssh execution (cloud_tenant).
  executionMode: z.enum(["kubernetes", "any"]).optional(),
  // Run admission guard. Absent => built-in defaults (see run-admission.ts).
  runAdmission: runAdmissionSettingsSchema.optional(),
  // Install-wide AI access route (GRE-139). Absent/null => each agent's own setting.
  aiAccessRoute: aiAccessRouteSchema.nullable().optional(),
  // Which teams the Team Catalogue and the new-company flow offer (GRE-427).
  // "greatstone" (default) shows only teams tagged `greatstone`; "all" also
  // shows the upstream teams, for our own instance.
  teamCatalogFilter: z.enum(TEAM_CATALOG_FILTERS).default("greatstone"),
  // What the catalogue's add button does for a team not yet installed (GRE-434).
  // "request" (default) asks Greatstone through a board approval card instead
  // of installing; "install" installs directly, for our own instance.
  teamCatalogAddMode: z.enum(TEAM_CATALOG_ADD_MODES).default("request"),
  // Which board emails go out (GRE-1187). Nothing is sent while
  // enableStrategyBoard is off or a company has no secretary inbox.
  strategyBoardEmail: strategyBoardEmailSettingsSchema.default(DEFAULT_STRATEGY_BOARD_EMAIL_SETTINGS),
  // What a budget hard stop does with queued task work (GRE-1365). Absent =>
  // "stop" (cancel it); "hold" keeps it and wakes each held task once after
  // an approved raise. John decides the default (decision pack D-stop/queue).
  budgetHardStopMode: z.enum(BUDGET_HARD_STOP_MODES).optional(),
  // Everyone who signs in with a password must turn on two-step sign-in.
  // Absent => off. Enforced by the two-step guard in front of the API.
  requireTwoStepSignIn: z.boolean().optional(),
  // Voice calls with agents. Absent => defaults (see voiceCallSettingsSchema).
  voiceCalls: voiceCallSettingsSchema.optional(),
}).strict();

export const patchInstanceGeneralSettingsSchema = z
  .object(shapeWithoutDefaults(instanceGeneralSettingsSchema.shape))
  .partial()
  .strict();

export const instanceExperimentalSettingsSchema = z.object({
  // Greatstone (GRE-1623): compatibility only. Environments are always on;
  // old stored values must still parse. A managed config can still pin it off.
  enableEnvironments: z.boolean().default(true),
  enableNativeRunner: z.boolean().default(true),
  enableManagedSandboxOnly: z.boolean().default(false),
  // Greatstone (GRE-1437): compatibility only. Isolated workspaces are always
  // on; old stored and managed values must still parse.
  enableIsolatedWorkspaces: z.boolean().default(true),
  enableIsolatedWorkspacesByDefault: z.boolean().default(false),
  enableStreamlinedLeftNavigation: z.boolean().default(true),
  // Greatstone (GRE-1441): compatibility only. The streamlined UI is always
  // on; old stored and managed values must still parse.
  enableStreamlinedUi: z.boolean().default(true),
  // Deprecated compatibility key. Apps is a standard product surface and is
  // always enabled; this remains accepted so older stored rows and managed
  // configs continue to load during upgrades.
  enableApps: z.boolean().default(true),
  // Greatstone (GRE-1620): compatibility only. Chat connectors are always
  // on; old stored and managed values must still parse.
  enableChatConnectors: z.boolean().default(true),
  // Compatibility only: old stored and managed values must still parse.
  enableMcpAggregators: z.boolean().default(true),
  // Greatstone (GRE-1620): compatibility only. Memory connectors are always
  // on; old stored and managed values must still parse.
  enableMemoryConnectors: z.boolean().default(true),
  enablePipelines: z.boolean().default(false),
  // Greatstone (GRE-1622): compatibility only. Cases are always on; old
  // stored and managed values must still parse.
  enableCases: z.boolean().default(true),
  // Greatstone (GRE-7699): compatibility only. Deep Dive is on by default; old
  // stored values must still parse. A managed value still applies.
  enableDeepDive: z.boolean().default(true),
  // Greatstone (GRE-7700): compatibility only. The Strategy module (GRE-1382)
  // is always on; old stored values must still parse. Client editions and the
  // signed entitlement document still turn it off unless it is sold.
  enableStrategy: z.boolean().default(true),
  // Greatstone (GRE-7701): compatibility only. The board control panel
  // (GRE-1135) is on by default; old stored values must still parse. A managed
  // value still applies. Needs enableStrategy: with Strategy off it reads off.
  enableStrategyBoard: z.boolean().default(true),
  // Greatstone: the board secretary agent (GRE-1200). It may make draft board
  // packs that a board member accepts. One per instance; null = none.
  strategyBoardSecretaryAgentId: z.string().uuid().nullable().default(null),
  // Greatstone (GRE-7702): compatibility only. The Website view (GRE-1085) is
  // on by default; old stored values must still parse. A client install still
  // needs the signed key (GRE-2346).
  enableWebsiteView: z.boolean().default(true),
  // Greatstone (GRE-7703): compatibility only. The Intelligence page (Daily
  // Pulse and AI Intelligence Hub) is on by default; old stored values must
  // still parse. A client install still reads it off (Greatstone only).
  enableIntelligence: z.boolean().default(true),
  // Greatstone (GRE-1621): compatibility only. Agent Chat is on by default; old
  // stored values must still parse. A managed value still applies (GRE-1633).
  enableAgentChat: z.boolean().default(true),
  // Greatstone (GRE-7704): compatibility only. Team Chat is on by default; old
  // stored values must still parse. A managed value still applies (GRE-1633).
  enableTeamChat: z.boolean().default(true),
  // Greatstone (GRE-1624): compatibility only. Conference Room Chat is always
  // on; old stored and managed values must still parse.
  enableConferenceRoomChat: z.boolean().default(true),
  enableClassicTaskInterface: z.boolean().default(false),
  // Greatstone (GRE-1621): compatibility only; Task Plan Decomposition is on by default.
  enableIssuePlanDecompositions: z.boolean().default(true),
  // Greatstone (GRE-1623): compatibility only; the file viewer is always on.
  enableExperimentalFileViewer: z.boolean().default(true),
  // Greatstone (GRE-1622): compatibility only; External Objects are always on.
  enableExternalObjects: z.boolean().default(true),
  enableSmokeLab: z.boolean().default(false),
  // Greatstone (GRE-1621): compatibility only; Built-in Agents and Beta skills are on by default.
  enableBuiltInAgents: z.boolean().default(true),
  enableBetaSkills: z.boolean().default(true),
  // Greatstone (GRE-1622): compatibility only; Summaries and Status Cards
  // are on by default.
  enableSummaries: z.boolean().default(true),
  enableStatusCards: z.boolean().default(true),
  enableDecisions: z.boolean().default(true),
  enableGoalsSidebarLink: z.boolean().default(false),
  // Greatstone (GRE-1623): compatibility only; the Server section always shows.
  enableServerInfoDebugView: z.boolean().default(true),
  enablePaperclipDeveloperMode: z.boolean().default(false),
  // Greatstone (GRE-1621): compatibility only; Simplified English Interactions is on by default.
  enableSimplifiedEnglishInteractions: z.boolean().default(true),
  enableFirstTaskPlanProposal: z.boolean().default(false),
  autoRestartDevServerWhenIdle: z.boolean().default(false),
  enableWorkspaceBranchReconcileForward: z.boolean().default(true),
  enableWorkspaceDirtyQuarantineRepair: z.boolean().default(true),
  enableOwnerInstanceAdmin: z.boolean().default(false),
  // Kill switch for the sandbox duplex command-stream bridge. Default off. When
  // off the host keeps the file bridge for every run with no manifest change and
  // no redeploy. The host reads this per run before it selects the transport.
  enableSandboxDuplexBridge: z.boolean().default(false),
  // Deprecated compatibility key. Runner ingress follows enableNativeRunner;
  // this remains accepted so older stored rows and managed configs keep loading.
  enableRunnerPreviewIngress: z.boolean().default(false),
  enableWorktreeRunExecution: z.boolean().default(false),
  worktreeRunExecutionActivatedAt: z.string().datetime().nullable().default(null),
  worktreeRunExecutionActivationInstanceId: z.string().min(1).nullable().default(null),
  // Greatstone (GRE-1743): model-backed prompt-injection checks on tool
  // results. Each check is a paid OpenRouter call, so the switch alone never
  // spends: the server also needs the cutoff below, which it records only when
  // a person turns the switch on through Settings > Experimental.
  enablePromptInjectionModelChecks: z.boolean().default(false),
  promptInjectionModelChecksEnabledAt: z.string().datetime().nullable().default(null),
}).strict();

export const patchInstanceExperimentalSettingsSchema = z
  .object(
    shapeWithoutDefaults(
      instanceExperimentalSettingsSchema
        .omit({
          worktreeRunExecutionActivatedAt: true,
          worktreeRunExecutionActivationInstanceId: true,
          promptInjectionModelChecksEnabledAt: true,
        })
        .shape,
    ),
  )
  .partial()
  .strip();

export const managedSettingMetadataSchema = z.object({
  managed: z.literal(true),
  managedBy: z.literal("paperclip-cloud"),
}).strict();

// Response shape of the experimental settings endpoints: on cloud-managed
// instances every overlaid key is listed in `managedKeys`; self-hosted
// responses omit the field entirely.
export const instanceExperimentalSettingsWithManagedSchema = instanceExperimentalSettingsSchema.extend({
  managedKeys: z.record(z.string(), managedSettingMetadataSchema).optional(),
}).strict();

export const patchInstanceSettingsSchema = z.object({
  defaultEnvironmentId: z.string().guid().nullable().optional(),
}).strict();

// The longest time a task drain can run before it expires on its own. A
// caller can send a shorter `ttlMs`, but not a longer one — the request must
// fail instead of the server silently clamping the value.
export const MAX_TASK_DRAIN_TTL_MS = 24 * 60 * 60 * 1000;

export const startTaskDrainRequestSchema = z.object({
  ttlMs: z.number().int().positive().max(MAX_TASK_DRAIN_TTL_MS).nullable().optional(),
}).strict();

export type InstanceGeneralSettings = z.infer<typeof instanceGeneralSettingsSchema>;
// The patch schema removes each default so an absent key stays absent. Declare
// the type from the full settings type, so every field keeps its precise type.
export type PatchInstanceGeneralSettings = Partial<InstanceGeneralSettings>;
export type InstanceExperimentalSettings = z.infer<typeof instanceExperimentalSettingsSchema>;
export type PatchInstanceExperimentalSettings = Partial<
  Omit<
    InstanceExperimentalSettings,
    | "worktreeRunExecutionActivatedAt"
    | "worktreeRunExecutionActivationInstanceId"
    | "promptInjectionModelChecksEnabledAt"
  >
>;
export type PatchInstanceSettings = z.infer<typeof patchInstanceSettingsSchema>;
export type StartTaskDrainRequest = z.infer<typeof startTaskDrainRequestSchema>;

export const instanceSettingsSchema = z.object({
  id: z.string().guid(),
  defaultEnvironmentId: z.string().guid().nullable(),
  general: instanceGeneralSettingsSchema,
  experimental: instanceExperimentalSettingsWithManagedSchema,
  createdAt: z.union([z.date(), z.string().datetime()]),
  updatedAt: z.union([z.date(), z.string().datetime()]),
}).strict();
