/// <reference path="./types/express.d.ts" />
// Adopt legacy env names (packages/shared/src/legacy-env.ts) before any module reads process.env.
import "@greatstone/shared/legacy-env-bootstrap";
// Kicks off the OTel bootstrap as early as possible (no-op unless
// OTEL_EXPORTER_OTLP_ENDPOINT is set). startServer() awaits
// instrumentationReady before opening DB connections or constructing the
// HTTP server, so trace coverage does not depend on incidental timing.
import { instrumentationReady, shutdownInstrumentation } from "./instrumentation.js";
import { createTrackedSingleFlight } from "./lib/single-flight.js";
import { sentryReady, shutdownSentry, captureException } from "./sentry.js";
import { waitForPendingRunFailureReports } from "./services/run-failure-report.js";
import { setBoardIdentityDeploymentMode } from "./services/board-identity.js";
import { verifyStoppedNativeSessionForReplacement } from "./services/native-runtime/native-session-executor.js";
import { embeddedPostgresOwnerPort } from "./embedded-postgres-owner.js";
import { findPortWithoutSocketLock, isPortInUseFailure, startOnFreePort } from "./embedded-postgres-port.js";
import { deliverExecutionStatuses } from "./services/execution-status-delivery.js";
import { deliverReconciledExecutions, settleUnrecoverableExecutions } from "./services/execution-recovery-resolution.js";
import { reconcileSafeNativeReplacements } from "./services/native-runtime/native-safe-replacement.js";
import { reconcileAbandonedExecutionControl } from "./services/execution-control-reconciliation.js";
import { EXECUTION_RECONCILIATION_INTERVAL_MS } from "./services/execution-control-deadline.js";
import { connectionIntentDeliveryService } from "./services/connection-intent-delivery.js";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { pathToFileURL } from "node:url";
import type { Request as ExpressRequest, RequestHandler } from "express";
import { warnIfUnsupportedNodeVersion } from "@greatstone/shared/node-version";
import { inspectRuntimeExposurePortRange } from "./services/runtime-exposure-port-range-health.js";
import { describeAgentRunEnvScrub, scrubAgentRunEnvForServer } from "@greatstone/shared/agent-run-env";
import { and, eq } from "drizzle-orm";
import {
  createDb,
  ensurePostgresDatabase,
  formatEmbeddedPostgresError,
  getPostgresDataDirectory,
  EMBEDDED_POSTGRES_USER,
  embeddedPostgresConnectionString,
  ensureEmbeddedPostgresPasswordFile,
  ensureEmbeddedPostgresRolePassword,
  resolveEmbeddedPostgresPasswordFile,
  inspectMigrations,
  applyPendingMigrations,
  createEmbeddedPostgresLogBuffer,
  isSharedMemoryBlockInUseFailure,
  startRetryingOnceWhenSharedMemoryInUse,
  prepareEmbeddedPostgresNativeRuntime,
  hasEmbeddedPostgresSocketLock,
  reconcilePendingMigrationHistory,
  formatDatabaseBackupResult,
  runDatabaseBackup,
  authUsers,
  companies,
  companyMemberships,
  instanceUserRoles,
} from "@greatstone/db";
import detectPort from "detect-port";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { logger } from "./middleware/logger.js";
import { setStartupRecoveryPhase } from "./startup-recovery-state.js";
import {
  StartupRefusalError,
  migrationRefusalError,
  shouldReportStartupFailure,
} from "./startup-refusals.js";
import {
  getManagedInstanceConfig,
  type ManagedInstanceConfig,
} from "./services/managed-config.js";
import { readEntitlementConfig } from "./services/entitlement-document.js";
import { startFleetSpoke } from "./services/fleet-spoke.js";
import { serverVersion } from "./version.js";
import { createEntitlementRuntime, setEntitlementRuntime } from "./services/entitlement-runtime.js";
import { entitlementActivityAuditSink } from "./services/entitlement-audit.js";
import { getOperatorSettingDefaults } from "./services/setting-defaults.js";
import { getInstallLimits } from "./services/install-limits.js";
import { setupEnvironmentCustomImageTerminalWebSocketServer } from "./realtime/environment-custom-image-terminal-ws.js";
import { setupLiveEventsWebSocketServer } from "./realtime/live-events-ws.js";
import { localOperatorCredential } from "./middleware/local-operator-credential.js";
import { initSandboxRunCredential } from "./middleware/sandbox-run-credential.js";
import { setupRunnerPrpWebSocketServer } from "./realtime/runner-prp-ws.js";
import { cloudActorHeaderSourceFromHeaders, resolveCloudTenantActor } from "./middleware/auth.js";
import { budgetTopUpService } from "./services/budget-top-ups.js";
import {
  feedbackService,
  applyManagedEnvironments,
  attentionService,
  backfillPrincipalAccessCompatibility,
  backfillLegacyToolOAuthTokens,
  bootstrapExecutionPolicyFromEnv,
  budgetService,
  environmentCustomImageService,
  decisionService,
  decisionRetentionService,
  externalObjectService,
  executionWorkspaceService,
  heartbeatService,
  issueThreadInteractionService,
  githubConnectionEventService,
  issueService,
  instanceSettingsService,
  reconcileBuiltInAgentsOnStartup,
  reconcileCodexLocalManagedHomesOnStartup,
  reconcilePersistedRuntimeServicesOnStartup,
  routineService,
  returnDueTabledIssues,
  looksFinishedService,
  LOOKS_FINISHED_SWEEP_INTERVAL_MS,
  projectTreeService,
  statusCardService,
  toolAccessService,
  workspaceOperationService,
} from "./services/index.js";
import { websiteService } from "./services/website/index.js";
import { stallRecoveryService } from "./services/stall-recovery.js";
import { websitePublishService } from "./services/website/publish.js";
import { raiseWebsitePendingAlerts } from "./services/website/pending-alert.js";
import { runStagingWatch } from "./services/website/staging-watch.js";
import { questionResponseDeliveryService } from "./services/question-response-delivery.js";
import { deliverNativeQuestionResponse } from "./services/native-runtime/native-question-bridge.js";
import { queueIssueAssignmentWakeup } from "./services/issue-assignment-wakeup.js";
import { createSecretProposalsService } from "./services/secret-proposals.js";
import { environmentRuntimeService } from "./services/environment-runtime.js";
import { createDbAdapterAuthSessionStore } from "./services/device-login-service.js";
import {
  createDeviceLoginReaper,
  createProductionLoginSessionReaperRuntime,
} from "./services/device-login-reaper.js";
import { createProductionSetupTokenReaper } from "./services/setup-token-reaper.js";
import { localAiLoginService } from "./services/local-ai-login.js";
import { agentQaLoginService } from "./services/agent-qa-logins.js";
import { remindStewardGrantRenewals } from "./services/memory-gateway/steward-grant-renewal.js";
import { runScheduledStrategyBoardAlerts } from "./services/strategy-board.js";
import { runScheduledStrategyBoardEmails } from "./services/strategy-board-email.js";
import { emailChannelService } from "./services/email-channels.js";
import { runScheduledMemoryLinkChecks } from "./services/memory-gateway/link-check.js";
import { memoryEngineFromGatewayConfig } from "./services/memory-gateway/hindsight.js";
import { runScheduledMemoryIngestDrain, runScheduledMemoryRetention } from "./services/memory-gateway/scheduled-work.js";
import { runScheduledMemoryPersonFeed } from "./services/memory-gateway/person-feed.js";
import { resolveWorktreeRunExecutionActivationState } from "./services/instance-settings.js";
import {
  parseAdapterRegistryEnv,
  reconcileAdapterAvailability,
} from "./services/adapter-registry-bootstrap.js";
import { createFeedbackTraceShareClientFromConfig } from "./services/feedback-share-client.js";
import { pushNotificationService } from "./services/push-notifications.js";
import { morningSummaryService } from "./services/morning-summary.js";
import { weeklyReportService } from "./services/weekly-report.js";
import { agentDailyDigestService } from "./services/agent-daily-digest.js";
import { ensureAgentMessageRoutines } from "./services/agent-message-routine.js";
import { agentMessageService } from "./services/agent-messages.js";
import { missionService } from "./services/missions.js";
import { ensureNightShiftRoutines } from "./services/night-shift-routine.js";
import { agentWatchService } from "./services/agent-watches.js";
import { startAttentionWatchListener } from "./services/attention-watch.js";
import { agentDecisionService } from "./services/agent-decisions.js";
import { meetingAutopilotService } from "./services/meeting-autopilot.js";
import { speedToLeadService } from "./services/speed-to-lead.js";
import { defaultConnectivityStateFile } from "./services/connectivity-watch.js";
import { buildRuntimeApiCandidateUrls, choosePrimaryRuntimeApiUrl } from "./runtime-api.js";
import { isLoopbackHost, rewriteLoopbackUrlPort } from "./url-utils.js";
import { createPluginWorkerManager } from "./services/plugin-worker-manager.js";
import { createStorageServiceFromConfig } from "./storage/index.js";
import { assetTextIndexService } from "./services/asset-text-index.js";
import { printStartupBanner } from "./startup-banner.js";
import { startTempFolderSweeper } from "./services/managed-ai-home-sweep.js";
import { supportQueueService } from "./services/support-queue.js";
import { deliverableService } from "./services/deliverables.js";
import { buildService } from "./services/builds.js";
import { captureSiteScreenshot, enqueueScreenshot } from "./services/deliverable-links.js";
import { scrubAcpSessionEnvironments } from "./services/acp-session-env-scrub.js";
import {
  LEFTOVER_PROCESS_SWEEP_INTERVAL_MS,
  sweepLeftoverRunProcesses,
} from "./services/run-process-cleanup.js";
import { resolvePaperclipInstanceRoot } from "./home-paths.js";
import { getBoardClaimWarningUrl, initializeBoardClaimChallenge } from "./board-claim.js";
import { maybePersistWorktreeRuntimePorts } from "./worktree-config.js";
import { initTelemetry, getTelemetryClient } from "./telemetry.js";
import { conflict } from "./errors.js";
import { ensureDecisionSigningSecret } from "./services/decision-signing.js";
import { ensureAgentJwtSecret } from "./agent-jwt-secret.js";
import { createDecisionRetentionNotifyOriginAgent, createDecisionWakeOriginAgent } from "./services/decision-wakeup.js";
import {
  closeHttpListenerForShutdown,
  coordinateHeartbeatSchedulerShutdown,
  drainRunExecutionFinalizersForShutdown,
  finalizeServerShutdown,
  loadWithoutCoordinatedShutdownSignalHooks,
} from "./shutdown.js";
import { initializeCloudRuntimeIdentity } from "./services/cloud-runtime-identity.js";
import { systemdNotify } from "./services/systemd-notify.js";
import { flushInFlightRunLogMirrors } from "./services/run-log-store.js";
import { startLiveReleaseTicker } from "./services/live-release.js";
import { startPreviewAutoUpdateTicker } from "./services/preview-update.js";
import { hostBlindTime } from "./services/host-blind-time.js";
import {
  createEmbeddedPostgresSupervisor,
  type EmbeddedPostgresSupervisor,
  type SupervisedEmbeddedPostgres,
} from "./embedded-postgres-supervisor.js";
import type {
  InstanceDatabaseBackupRunResult,
  InstanceDatabaseBackupTrigger,
} from "./routes/instance-database-backups.js";

type BetterAuthSessionUser = {
  id: string;
  email?: string | null;
  name?: string | null;
  twoFactorEnabled?: boolean;
};

type BetterAuthSessionResult = {
  session: { id: string; userId: string } | null;
  user: BetterAuthSessionUser | null;
};

type EmbeddedPostgresInstance = SupervisedEmbeddedPostgres & {
  initialise(): Promise<void>;
};

type EmbeddedPostgresCtor = new (opts: {
  databaseDir: string;
  user: string;
  password: string;
  port: number;
  persistent: boolean;
  initdbFlags?: string[];
  postgresFlags?: string[];
  onLog?: (message: unknown) => void;
  onError?: (message: unknown) => void;
}) => EmbeddedPostgresInstance;


// Keep dynamic shared memory in files under the data directory instead of
// POSIX shared memory in /dev/shm. systemd-logind deletes a user's /dev/shm
// objects when their last session ends (RemoveIPC=yes), which broke every
// query on live on 16 Oct 2026 while the postmaster kept running. Windows
// has no mmap implementation, so it keeps PostgreSQL's default.
export function embeddedPostgresFlags(platform: NodeJS.Platform = process.platform): string[] {
  return platform === "win32" ? [] : ["-c", "dynamic_shared_memory_type=mmap"];
}

export interface StartedServer {
  server: ReturnType<typeof createServer>;
  host: string;
  listenPort: number;
  apiUrl: string;
  databaseUrl: string;
  shutdown: (signal?: "SIGINT" | "SIGTERM") => Promise<void>;
}

// Set by the boot sequence once the primary pool exists. A boot that fails
// after that point (a bootstrap query that throws, for example) must end the
// pool before the caller exits: the driver keeps idle connections open until
// the process dies, and in a restart loop the leftover backends of every
// failed generation can exhaust `max_connections` before the next boot even
// gets a connection.
type StartupDatabaseTeardown = { close: (() => Promise<void>) | null };

// Ends the pool behind a drizzle client. Tolerates a client without `$client`
// (test doubles) and never throws, so it is safe on every exit path.
async function endDatabaseClient(client: unknown, timeoutSeconds: number): Promise<void> {
  const sql = (client as { $client?: { end?: (options?: { timeout?: number }) => Promise<void> } } | null)
    ?.$client;
  if (typeof sql?.end !== "function") return;
  await sql.end({ timeout: timeoutSeconds });
}

export async function startServer(): Promise<StartedServer> {
  const startupDatabase: StartupDatabaseTeardown = { close: null };
  try {
    return await startServerWithDatabaseTeardown(startupDatabase);
  } catch (error) {
    if (startupDatabase.close) {
      await startupDatabase.close().catch((closeError) => {
        logger.error({ err: closeError }, "failed to close database clients after startup failure");
      });
    }
    throw error;
  }
}

async function startServerWithDatabaseTeardown(
  startupDatabase: StartupDatabaseTeardown,
): Promise<StartedServer> {
  setStartupRecoveryPhase("starting");
  warnIfUnsupportedNodeVersion(process.versions.node, (message) => logger.warn(message));
  for (const warning of inspectRuntimeExposurePortRange()) logger.warn(warning.message);

  // Tracing must be active (or have failed and logged) before the first DB
  // connection or the HTTP server exists — see instrumentation.ts.
  await instrumentationReady;
  // Error monitoring must be ready before the first request can fail — see
  // sentry.ts.
  await sentryReady;
  ensureDecisionSigningSecret();
  // Materialize the agent run-token signing key before any heartbeat spawns an
  // adapter, so local installs that configure no auth secret still inject
  // GSAM_API_KEY and attribute agent writes to the agent (GRE-4).
  ensureAgentJwtSecret();
  let config = loadConfig();
  initTelemetry({ enabled: config.telemetryEnabled });
  if (process.env.GSAM_SECRETS_PROVIDER === undefined) {
    process.env.GSAM_SECRETS_PROVIDER = config.secretsProvider;
  }
  if (process.env.GSAM_SECRETS_STRICT_MODE === undefined) {
    process.env.GSAM_SECRETS_STRICT_MODE = config.secretsStrictMode ? "true" : "false";
  }
  if (process.env.GSAM_SECRETS_MASTER_KEY_FILE === undefined) {
    process.env.GSAM_SECRETS_MASTER_KEY_FILE = config.secretsMasterKeyFilePath;
  }
  
  type MigrationSummary =
    | "skipped"
    | "already applied"
    | "applied (empty database)"
    | "applied (pending migrations)";
  
  function formatPendingMigrationSummary(migrations: string[]): string {
    if (migrations.length === 0) return "none";
    return migrations.length > 3
      ? `${migrations.slice(0, 3).join(", ")} (+${migrations.length - 3} more)`
      : migrations.join(", ");
  }
  
  async function promptApplyMigrations(migrations: string[]): Promise<boolean> {
    if (process.env.GSAM_MIGRATION_AUTO_APPLY === "true") return true;
    if (process.env.GSAM_MIGRATION_PROMPT === "never") return false;
    if (!stdin.isTTY || !stdout.isTTY) return true;
  
    const prompt = createInterface({ input: stdin, output: stdout });
    try {
      const answer = (await prompt.question(
        `Apply pending migrations (${formatPendingMigrationSummary(migrations)}) now? (y/N): `,
      )).trim().toLowerCase();
      return answer === "y" || answer === "yes";
    } finally {
      prompt.close();
    }
  }
  
  type EnsureMigrationsOptions = {
    autoApply?: boolean;
  };
  
  async function ensureMigrations(
    connectionString: string,
    label: string,
    opts?: EnsureMigrationsOptions,
  ): Promise<MigrationSummary> {
    const autoApply = opts?.autoApply === true;
    let state = await inspectMigrations(connectionString);
    if (state.status === "needsMigrations" && state.reason === "pending-migrations") {
      const repair = await reconcilePendingMigrationHistory(connectionString);
      if (repair.repairedMigrations.length > 0) {
        logger.warn(
          { repairedMigrations: repair.repairedMigrations },
          `${label} had drifted migration history; repaired migration journal entries from existing schema state.`,
        );
        state = await inspectMigrations(connectionString);
        if (state.status === "upToDate") return "already applied";
      }
    }
    if (state.status === "upToDate") return "already applied";
    if (state.status === "needsMigrations" && state.reason === "no-migration-journal-non-empty-db") {
      logger.warn(
        { tableCount: state.tableCount },
        `${label} has existing tables but no migration journal. Run migrations manually to sync schema.`,
      );
      const apply = autoApply ? true : await promptApplyMigrations(state.pendingMigrations);
      if (!apply) {
        throw new Error(
          `${label} has pending migrations (${formatPendingMigrationSummary(state.pendingMigrations)}). ` +
            "Refusing to start against a stale schema. Run pnpm db:migrate or set GSAM_MIGRATION_AUTO_APPLY=true.",
        );
      }
  
      logger.info({ pendingMigrations: state.pendingMigrations }, `Applying ${state.pendingMigrations.length} pending migrations for ${label}`);
      await applyPendingMigrations(connectionString);
      return "applied (pending migrations)";
    }
  
    const apply = autoApply ? true : await promptApplyMigrations(state.pendingMigrations);
    if (!apply) {
      // A database with zero applied migrations and zero tables has
      // never been migrated: under a managed-cloud supervisor that is
      // the expected first-boot race (the harness migrates and
      // restarts), so the refusal carries the supervised-transient
      // class. Applied history — or pre-existing tables beside an empty
      // journal — means drift and keeps the plain, always-reported
      // Error.
      throw migrationRefusalError(
        state,
        `${label} has pending migrations (${formatPendingMigrationSummary(state.pendingMigrations)}). ` +
          "Refusing to start against a stale schema. Run pnpm db:migrate or set GSAM_MIGRATION_AUTO_APPLY=true.",
      );
    }

    logger.info({ pendingMigrations: state.pendingMigrations }, `Applying ${state.pendingMigrations.length} pending migrations for ${label}`);
    await applyPendingMigrations(connectionString);
    return "applied (pending migrations)";
  }
  
  function isPostgresConnectionString(connectionString: string): boolean {
    try {
      const parsed = new URL(connectionString);
      return parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
    } catch {
      return false;
    }
  }

  function assertCloudDatabaseContract(): void {
    if (config.deploymentMode !== "authenticated" || config.deploymentExposure !== "public") {
      return;
    }
    if (!config.databaseUrl) {
      // Under a managed-cloud supervisor a missing DATABASE_URL on boot
      // is the config-application race (the container can start before
      // the staged variables land), not operator error — the supervisor
      // restarts once the config holds. A malformed value below is a
      // real misconfiguration and stays an always-reported Error.
      throw new StartupRefusalError(
        "database-contract-unmet",
        "authenticated public deployments require DATABASE_URL or config.database.connectionString; refusing embedded PostgreSQL fallback",
      );
    }
    if (!isPostgresConnectionString(config.databaseUrl)) {
      throw new Error(
        "authenticated public deployments require DATABASE_URL to be a postgres/postgresql connection string",
      );
    }
  }

  const LOCAL_BOARD_USER_ID = "local-board";
  const LOCAL_BOARD_USER_EMAIL = "local@paperclip.local";
  const LOCAL_BOARD_USER_NAME = "Board";
  
  async function ensureLocalTrustedBoardPrincipal(db: any): Promise<void> {
    const now = new Date();
    const existingUser = await db
      .select({ id: authUsers.id })
      .from(authUsers)
      .where(eq(authUsers.id, LOCAL_BOARD_USER_ID))
      .then((rows: Array<{ id: string }>) => rows[0] ?? null);
  
    if (!existingUser) {
      await db.insert(authUsers).values({
        id: LOCAL_BOARD_USER_ID,
        name: LOCAL_BOARD_USER_NAME,
        email: LOCAL_BOARD_USER_EMAIL,
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
      });
    }
  
    const role = await db
      .select({ id: instanceUserRoles.id })
      .from(instanceUserRoles)
      .where(and(eq(instanceUserRoles.userId, LOCAL_BOARD_USER_ID), eq(instanceUserRoles.role, "instance_admin")))
      .then((rows: Array<{ id: string }>) => rows[0] ?? null);
    if (!role) {
      await db.insert(instanceUserRoles).values({
        userId: LOCAL_BOARD_USER_ID,
        role: "instance_admin",
      });
    }
  
    const companyRows = await db.select({ id: companies.id }).from(companies);
    for (const company of companyRows) {
      const membership = await db
        .select({ id: companyMemberships.id })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, company.id),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.principalId, LOCAL_BOARD_USER_ID),
          ),
        )
        .then((rows: Array<{ id: string }>) => rows[0] ?? null);
      if (membership) continue;
      await db.insert(companyMemberships).values({
        companyId: company.id,
        principalType: "user",
        principalId: LOCAL_BOARD_USER_ID,
        status: "active",
        membershipRole: "owner",
      });
    }
  }
  
  let db;
  let pluginMigrationDb;
  let embeddedPostgres: EmbeddedPostgresInstance | null = null;
  let embeddedPostgresSupervisor: EmbeddedPostgresSupervisor | null = null;
  let embeddedPostgresStartedByThisProcess = false;
  let migrationSummary: MigrationSummary = "skipped";
  let activeDatabaseConnectionString: string;
  let resolvedEmbeddedPostgresPort: number | null = null;
  let startupDbInfo:
    | { mode: "external-postgres"; connectionString: string }
    | { mode: "embedded-postgres"; dataDir: string; port: number };
  assertCloudDatabaseContract();
  if (config.databaseUrl) {
    const migrationUrl = config.databaseMigrationUrl ?? config.databaseUrl;
    migrationSummary = await ensureMigrations(migrationUrl, "PostgreSQL");
  
    db = createDb(config.databaseUrl);
    pluginMigrationDb = config.databaseMigrationUrl ? createDb(config.databaseMigrationUrl) : db;
    logger.info("Using external PostgreSQL via DATABASE_URL/config");
    activeDatabaseConnectionString = config.databaseUrl;
    startupDbInfo = { mode: "external-postgres", connectionString: config.databaseUrl };
  } else {
    const moduleName = "embedded-postgres";
    let EmbeddedPostgres: EmbeddedPostgresCtor;
    try {
      // embedded-postgres registers async-exit-hook handlers as an import side
      // effect. Those handlers stop PostgreSQL immediately on SIGINT/SIGTERM,
      // racing GS Agentic Manager's later heartbeat snapshot query. GS Agentic Manager explicitly
      // stops the managed cluster in its own ordered shutdown path instead.
      const mod = await loadWithoutCoordinatedShutdownSignalHooks(
        () => import(moduleName),
      );
      EmbeddedPostgres = mod.default as EmbeddedPostgresCtor;
    } catch {
      throw new Error(
        "Embedded PostgreSQL mode requires dependency `embedded-postgres`. Reinstall dependencies (without omitting required packages), or set DATABASE_URL for external Postgres.",
      );
    }
    await prepareEmbeddedPostgresNativeRuntime();
  
    const dataDir = resolve(config.embeddedPostgresDataDir);
    const configuredPort = config.embeddedPostgresPort;
    // Random per-instance password (GRE-930). Written before any role change
    // so an interrupted move off the old fixed password resumes next start.
    const embeddedPostgresPasswordFile = ensureEmbeddedPostgresPasswordFile(dataDir);
    const embeddedPostgresPassword = embeddedPostgresPasswordFile.password;
    if (embeddedPostgresPasswordFile.created) {
      logger.info(
        { passwordFile: resolveEmbeddedPostgresPasswordFile(dataDir) },
        "Created embedded PostgreSQL password file",
      );
    }
    const ensureEmbeddedRolePassword = async (rolePort: number) => {
      const status = await ensureEmbeddedPostgresRolePassword({ dataDir, port: rolePort, password: embeddedPostgresPassword });
      if (status === "migrated") {
        logger.info("Embedded PostgreSQL role moved from the old fixed password to the stored random password");
      }
    };
    const embeddedUrl = (urlPort: number, database: string) =>
      embeddedPostgresConnectionString({ password: embeddedPostgresPassword, port: urlPort, database });
    let port = configuredPort;
    const logBuffer = createEmbeddedPostgresLogBuffer(120);
    const verboseEmbeddedPostgresLogs = process.env.GSAM_EMBEDDED_POSTGRES_VERBOSE === "true";
    // Logs of the current start attempt only; null once Postgres is up.
    let embeddedPostgresStartLogs: string[] | null = null;
    const appendEmbeddedPostgresLog = (message: unknown) => {
      logBuffer.append(message);
      embeddedPostgresStartLogs?.push(String(message ?? ""));
      if (!verboseEmbeddedPostgresLogs) {
        return;
      }
      const lines = typeof message === "string"
        ? message.split(/\r?\n/)
        : message instanceof Error
          ? [message.message]
          : [String(message ?? "")];
      for (const lineRaw of lines) {
        const line = lineRaw.trim();
        if (!line) continue;
        logger.info({ embeddedPostgresLog: line }, "embedded-postgres");
      }
    };
    const logEmbeddedPostgresFailure = (phase: "initialise" | "start", err: unknown) => {
      const recentLogs = logBuffer.getRecentLogs();
      if (recentLogs.length > 0) {
        logger.error(
          {
            phase,
            recentLogs,
            err,
          },
          "Embedded PostgreSQL failed; showing buffered startup logs",
        );
      }
    };
  
    if (config.databaseMode === "postgres") {
      logger.warn("Database mode is postgres but no connection string was set; falling back to embedded PostgreSQL");
    }
  
    const clusterVersionFile = resolve(dataDir, "PG_VERSION");
    const clusterAlreadyInitialized = existsSync(clusterVersionFile);
    const postmasterPidFile = resolve(dataDir, "postmaster.pid");
    const isPidRunning = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
  
    const getRunningPid = (): number | null => {
      if (!existsSync(postmasterPidFile)) return null;
      try {
        const pidLine = readFileSync(postmasterPidFile, "utf8").split("\n")[0]?.trim();
        const pid = Number(pidLine);
        if (!Number.isInteger(pid) || pid <= 0) return null;
        if (!isPidRunning(pid)) return null;
        return pid;
      } catch {
        return null;
      }
    };
  
    const runningPid = getRunningPid();
    if (runningPid) {
      port = embeddedPostgresOwnerPort(readFileSync(postmasterPidFile, "utf8"), dataDir, runningPid);
      await ensureEmbeddedRolePassword(port);
      const actualDataDir = await getPostgresDataDirectory(embeddedUrl(port, "postgres"));
      if (typeof actualDataDir !== "string" || resolve(actualDataDir) !== resolve(dataDir)) {
        throw new Error("Refusing to reuse PostgreSQL: its data directory belongs to another instance.");
      }
      logger.warn(`Embedded PostgreSQL already running; reusing existing process (pid=${runningPid}, port=${port})`);
    } else {
      const configuredAdminConnectionString = embeddedUrl(configuredPort, "postgres");
      try {
        await ensureEmbeddedRolePassword(configuredPort);
        const actualDataDir = await getPostgresDataDirectory(configuredAdminConnectionString);
        if (
          typeof actualDataDir !== "string" ||
          resolve(actualDataDir) !== resolve(dataDir)
        ) {
          throw new Error("reachable postgres does not use the expected embedded data directory");
        }
        await ensurePostgresDatabase(configuredAdminConnectionString, "paperclip");
        logger.warn(
          `Embedded PostgreSQL appears to already be reachable without a pid file; reusing existing server on configured port ${configuredPort}`,
        );
      } catch {
        logger.info(`Using embedded PostgreSQL because no DATABASE_URL set (dataDir=${dataDir}, requestedPort=${configuredPort})`);
        const createEmbeddedPostgres = () => new EmbeddedPostgres({
          databaseDir: dataDir,
          user: EMBEDDED_POSTGRES_USER,
          password: embeddedPostgresPassword,
          port,
          persistent: true,
          initdbFlags: ["--encoding=UTF8", "--locale=C", "--lc-messages=C"],
          postgresFlags: embeddedPostgresFlags(),
          onLog: appendEmbeddedPostgresLog,
          onError: appendEmbeddedPostgresLog,
        });
        embeddedPostgres = createEmbeddedPostgres();

        if (!clusterAlreadyInitialized) {
          try {
            await embeddedPostgres.initialise();
          } catch (err) {
            logEmbeddedPostgresFailure("initialise", err);
            throw formatEmbeddedPostgresError(err, {
              fallbackMessage: `Failed to initialize embedded PostgreSQL cluster in ${dataDir} on port ${port}`,
              recentLogs: logBuffer.getRecentLogs(),
            });
          }
        } else {
          logger.info(`Embedded PostgreSQL cluster already exists (${clusterVersionFile}); skipping init`);
        }

        if (existsSync(postmasterPidFile)) {
          logger.warn("Removing stale embedded PostgreSQL lock file");
          rmSync(postmasterPidFile, { force: true });
        }
        try {
          port = await startOnFreePort({
            requestedPort: configuredPort,
            findFreePort: async (from) => {
              const detectedPort = await findPortWithoutSocketLock({
                from,
                detectFreePort: (candidate) => detectPort(candidate),
                hasSocketLock: (candidate) => hasEmbeddedPostgresSocketLock(candidate),
              });
              if (detectedPort !== from) {
                logger.warn(`Embedded PostgreSQL port is in use; using next free port (requestedPort=${from}, selectedPort=${detectedPort})`);
              }
              return detectedPort;
            },
            start: async (candidatePort) => {
              port = candidatePort;
              await startRetryingOnceWhenSharedMemoryInUse({
                start: async () => {
                  embeddedPostgres = createEmbeddedPostgres();
                  embeddedPostgresStartLogs = [];
                  await embeddedPostgres.start();
                },
                isSharedMemoryInUse: (err) => isSharedMemoryBlockInUseFailure(err, embeddedPostgresStartLogs ?? []),
                onRetry: (_err, delayMs) => logger.warn(
                  { port: candidatePort, delayMs },
                  "Embedded PostgreSQL found a shared memory block still in use by the previous postgres; waiting and retrying once",
                ),
              });
            },
            lostBindRace: () => isPortInUseFailure(embeddedPostgresStartLogs ?? []),
            onRetry: (lostPort, attempt) => logger.warn(
              { lostPort, attempt },
              "Embedded PostgreSQL port was taken before it could bind; retrying on the next free port",
            ),
          });
          embeddedPostgresStartLogs = null;
        } catch (err) {
          logEmbeddedPostgresFailure("start", err);
          throw formatEmbeddedPostgresError(err, {
            fallbackMessage: `Failed to start embedded PostgreSQL on port ${port}`,
            recentLogs: logBuffer.getRecentLogs(),
          });
        }
        embeddedPostgresStartedByThisProcess = true;
        embeddedPostgresSupervisor = createEmbeddedPostgresSupervisor({
          initialInstance: embeddedPostgres,
          createInstance: createEmbeddedPostgres,
          beforeRestart: () => {
            const runningPostgresPid = getRunningPid();
            if (runningPostgresPid) {
              throw new Error(`Refusing embedded PostgreSQL recovery because the data directory reports a live process (pid=${runningPostgresPid})`);
            }
            if (existsSync(postmasterPidFile)) rmSync(postmasterPidFile, { force: true });
          },
          onUnexpectedExit: (code, signal) => logger.error(
            { code, signal, recentLogs: logBuffer.getRecentLogs() },
            "Embedded PostgreSQL exited unexpectedly; attempting recovery",
          ),
          onRestartAttemptFailed: (err, attempt) => logger.error(
            { err, attempt, recentLogs: logBuffer.getRecentLogs() },
            "Embedded PostgreSQL recovery attempt failed",
          ),
          onRestarted: (attempt) => logger.info(
            { attempt, port },
            "Embedded PostgreSQL recovered after unexpected exit",
          ),
          onRecoveryExhausted: (err) => {
            logger.fatal(
              { err, recentLogs: logBuffer.getRecentLogs() },
              "Embedded PostgreSQL recovery exhausted; stopping the unhealthy server",
            );
            process.kill(process.pid, "SIGTERM");
          },
        });
      }
    }
  
    await ensureEmbeddedRolePassword(port);
    const embeddedAdminConnectionString = embeddedUrl(port, "postgres");
    const dbStatus = await ensurePostgresDatabase(embeddedAdminConnectionString, "paperclip");
    if (dbStatus === "created") {
      logger.info("Created embedded PostgreSQL database: paperclip");
    }
  
    const embeddedConnectionString = embeddedUrl(port, "paperclip");
    const shouldAutoApplyFirstRunMigrations = !clusterAlreadyInitialized || dbStatus === "created";
    if (shouldAutoApplyFirstRunMigrations) {
      logger.info("Detected first-run embedded PostgreSQL setup; applying pending migrations automatically");
    }
    migrationSummary = await ensureMigrations(embeddedConnectionString, "Embedded PostgreSQL", {
      autoApply: shouldAutoApplyFirstRunMigrations,
    });
  
    db = createDb(embeddedConnectionString);
    pluginMigrationDb = db;
    logger.info("Embedded PostgreSQL ready");
    activeDatabaseConnectionString = embeddedConnectionString;
    resolvedEmbeddedPostgresPort = port;
    startupDbInfo = { mode: "embedded-postgres", dataDir, port };
  }

  // Ends every pool this process opened. Used by the orderly shutdown path
  // (after the application services, before the embedded provider stops) and
  // by the fail-loud startup path, so no exit leaves pooled backends behind.
  const closeDatabaseClients = async () => {
    const clients = pluginMigrationDb === db ? [db] : [db, pluginMigrationDb];
    await Promise.all(clients.map((client) => endDatabaseClient(client, 5)));
  };
  startupDatabase.close = closeDatabaseClients;
  
  // A claimed warm-pool stack may restart while its provider environment still
  // names the pool host. Restore the signed, durable identity before Better
  // Auth, routes, or child-runtime configuration capture any public URL.
  const restoredCloudRuntimeIdentity = await initializeCloudRuntimeIdentity(db as any);
  if (restoredCloudRuntimeIdentity) config = loadConfig();
  // New default "board" work goes to a real owner once sign-in is on.
  setBoardIdentityDeploymentMode(config.deploymentMode);

  if (config.deploymentMode === "local_trusted" && !isLoopbackHost(config.host)) {
    throw new Error(
      `local_trusted mode requires loopback host binding (received: ${config.host}). ` +
        "Use authenticated mode for non-loopback deployments.",
    );
  }
  
  if (config.deploymentMode === "local_trusted" && config.deploymentExposure !== "private") {
    throw new Error("local_trusted mode only supports private exposure");
  }
  
  if (config.deploymentMode === "authenticated") {
    if (config.authBaseUrlMode === "explicit" && !config.authPublicBaseUrl) {
      throw new Error("auth.baseUrlMode=explicit requires auth.publicBaseUrl");
    }
    if (config.deploymentExposure === "public") {
      if (config.authBaseUrlMode !== "explicit") {
        throw new Error("authenticated public exposure requires auth.baseUrlMode=explicit");
      }
      if (!config.authPublicBaseUrl) {
        throw new Error("authenticated public exposure requires auth.publicBaseUrl");
      }
    }
  }

  const requestedListenPort = config.port;
  const listenPort = await detectPort({
    port: requestedListenPort,
    hostname: config.host,
  });
  if (config.authBaseUrlMode === "explicit" && config.authPublicBaseUrl) {
    config.authPublicBaseUrl = rewriteLoopbackUrlPort(config.authPublicBaseUrl, listenPort);
  }
  
  let authReady = config.deploymentMode === "local_trusted";
  let betterAuthHandler: RequestHandler | undefined;
  let resolveSession:
    | ((req: ExpressRequest) => Promise<BetterAuthSessionResult | null>)
    | undefined;
  let resolveSessionFromHeaders:
    | ((headers: Headers) => Promise<BetterAuthSessionResult | null>)
    | undefined;
  if (config.deploymentMode === "local_trusted") {
    await ensureLocalTrustedBoardPrincipal(db as any);
  }
  const accessBackfill = await backfillPrincipalAccessCompatibility(db as any);
  if (accessBackfill.agentMembershipsInserted > 0 || accessBackfill.humanGrantsInserted > 0) {
    logger.info(accessBackfill, "Backfilled principal access compatibility records");
  }
  const toolOAuthBackfill = await backfillLegacyToolOAuthTokens(db as any);
  if (toolOAuthBackfill.sanitizedConnections > 0 || toolOAuthBackfill.migratedConnections > 0) {
    logger.info(toolOAuthBackfill, "Backfilled legacy tool OAuth credentials into company secrets");
  }
  const confirmationSweep = await issueThreadInteractionService(db as any)
    .sweepSupersededPendingRequestConfirmations();
  if (confirmationSweep.expired > 0) {
    logger.info(confirmationSweep, "Expired pending confirmations superseded by newer agent requests");
  }
  if (config.deploymentMode === "authenticated") {
    const {
      createBetterAuthHandler,
      createBetterAuthInstance,
      deriveAuthTrustedOrigins,
      resolveBetterAuthSession,
      resolveBetterAuthSessionFromHeaders,
    } = await import("./auth/better-auth.js");
    const derivedTrustedOrigins = deriveAuthTrustedOrigins(config, { listenPort });
    const envTrustedOrigins = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    const effectiveTrustedOrigins = Array.from(new Set([...derivedTrustedOrigins, ...envTrustedOrigins]));
    logger.info(
      {
        authBaseUrlMode: config.authBaseUrlMode,
        authPublicBaseUrl: config.authPublicBaseUrl ?? null,
        trustedOrigins: effectiveTrustedOrigins,
        trustedOriginsSource: {
          derived: derivedTrustedOrigins.length,
          env: envTrustedOrigins.length,
        },
      },
      "Authenticated mode auth origin configuration",
    );
    const auth = createBetterAuthInstance(db as any, config, effectiveTrustedOrigins);
    betterAuthHandler = createBetterAuthHandler(auth);
    resolveSession = (req) => resolveBetterAuthSession(auth, req);
    resolveSessionFromHeaders = (headers) => resolveBetterAuthSessionFromHeaders(auth, headers);
    await initializeBoardClaimChallenge(db as any, { deploymentMode: config.deploymentMode });
    authReady = true;
  }

  if (resolvedEmbeddedPostgresPort !== null && resolvedEmbeddedPostgresPort !== config.embeddedPostgresPort) {
    config.embeddedPostgresPort = resolvedEmbeddedPostgresPort;
  }
  maybePersistWorktreeRuntimePorts({
    serverPort: listenPort,
    databasePort: resolvedEmbeddedPostgresPort,
  });
  // Cloud managed-config contract (harness → app). Parse GSAM_MANAGED_CONFIG
  // once so a malformed document (blank value, bad JSON, unknown feature key,
  // unsupported v, missing section) refuses startup with a precise error instead
  // of silently running without the feature overlay. Absent env = self-hosted:
  // nothing changes. The parsed document is never persisted; instanceSettingsService
  // overlays it per read. This MUST run before any instanceSettingsService(db)
  // construction — that constructor parses the same env, and it would otherwise
  // throw first, bypassing this fail-closed log path.
  let managedConfig: ManagedInstanceConfig | null;
  try {
    managedConfig = getManagedInstanceConfig();
    if (managedConfig) {
      logger.warn(
        {
          catalogVersion: managedConfig.catalogVersion,
          managedFeatureKeys: Object.keys(managedConfig.features).sort(),
          autoInstallPlugins: [...managedConfig.plugins.autoInstall],
        },
        "cloud managed configuration active",
      );
    }
  } catch (err) {
    logger.error({ err }, "invalid GSAM_MANAGED_CONFIG; refusing to start (fail closed)");
    throw err;
  }

  // Operator setting defaults (GSAM_SETTING_DEFAULTS). Same fail-closed
  // posture as the managed-config parse above: malformed JSON or an invalid
  // value for a known field refuses startup; unknown field names only warn.
  try {
    const operatorDefaults = getOperatorSettingDefaults();
    if (operatorDefaults && Object.keys(operatorDefaults).length > 0) {
      logger.warn(
        { defaultedSettings: Object.keys(operatorDefaults).sort() },
        "operator setting defaults active",
      );
    }
  } catch (err) {
    logger.error({ err }, "invalid GSAM_SETTING_DEFAULTS; refusing to start (fail closed)");
    throw err;
  }

  // Client install limits (GSAM_INSTALL_LIMITS, GRE-141): fail closed like the two above.
  try {
    const installLimits = getInstallLimits();
    if (installLimits) logger.warn({ installLimits }, "client install limits active");
  } catch (err) {
    logger.error({ err }, "invalid GSAM_INSTALL_LIMITS; refusing to start (fail closed)");
    throw err;
  }

  // Signed entitlement document (GRE-1078). Off unless GSAM_ENTITLEMENT_PUBLIC_KEY
  // is set; a malformed key refuses startup (fail closed). The document is read
  // before routes serve, then re-read every minute and on "sync now".
  let entitlementRuntime: ReturnType<typeof createEntitlementRuntime> | null = null;
  try {
    const entitlementConfig = readEntitlementConfig();
    if (entitlementConfig) {
      entitlementRuntime = createEntitlementRuntime({
        ...entitlementConfig,
        onAudit: entitlementActivityAuditSink(db as any),
        onError: (err, context) => logger.error({ err }, context),
      });
      const started = await entitlementRuntime.start();
      setEntitlementRuntime(entitlementRuntime);
      entitlementRuntime.startPolling();
      logger.warn(
        {
          filePath: entitlementConfig.filePath,
          state: started.entitlements.state,
          version: started.entitlements.document?.version ?? null,
          error: started.error,
        },
        "signed entitlements active",
      );
    }
  } catch (err) {
    logger.error({ err }, "invalid entitlement configuration; refusing to start (fail closed)");
    throw err;
  }

  const uiMode = config.uiDevMiddleware ? "vite-dev" : config.serveUi ? "static" : "none";
  const storageService = createStorageServiceFromConfig(config);
  const feedback = feedbackService(db as any, {
    shareClient: createFeedbackTraceShareClientFromConfig(config) ?? undefined,
  });
  const backupSettingsSvc = instanceSettingsService(db);
  const databaseBackupMaxAgeHours = Math.max(
    1,
    Number(process.env.GSAM_DB_BACKUP_MAX_AGE_HOURS) ||
      Math.max(26, Math.ceil((config.databaseBackupIntervalMinutes / 60) * 2)),
  );
  // Only a marker an external job is configured to write. There is no S3 job, so the old
  // db-backup-to-s3.failure defaults could only ever report nothing (GRE-1930).
  const databaseBackupAlertFile = process.env.GSAM_DB_BACKUP_ALERT_FILE || undefined;
  // The nightly live backup (scripts/live-backup/live-backup.sh) writes this state file each run.
  const liveBackupHealth = {
    stateFile:
      process.env.GSAM_LIVE_BACKUP_STATE_FILE ||
      resolve(resolvePaperclipInstanceRoot(), "data", "health", "live-backup.json"),
    maxAgeHours: Math.max(1, Number(process.env.GSAM_LIVE_BACKUP_MAX_AGE_HOURS) || 30),
    // The USB drive copy (GRE-1950): warn after two nights without a good one.
    offsiteMaxAgeHours: Math.max(1, Number(process.env.GSAM_LIVE_BACKUP_OFFSITE_MAX_AGE_HOURS) || 48),
  };
  let databaseBackupInFlight = false;
  const runServerDatabaseBackup = async (
    trigger: InstanceDatabaseBackupTrigger,
  ): Promise<InstanceDatabaseBackupRunResult | null> => {
    if (databaseBackupInFlight) {
      const message = "Database backup already in progress";
      if (trigger === "scheduled") {
        logger.warn("Skipping scheduled database backup because a previous backup is still running");
        return null;
      }
      throw conflict(message);
    }

    databaseBackupInFlight = true;
    const startedAt = new Date();
    const startedAtMs = Date.now();
    const label = trigger === "scheduled" ? "Automatic" : "Manual";
    try {
      logger.info({ backupDir: config.databaseBackupDir, trigger }, `${label} database backup starting`);
      // Read retention from Instance Settings (DB) so changes take effect without restart.
      const generalSettings = await backupSettingsSvc.getGeneral();
      const retention = generalSettings.backupRetention;

      const result = await runDatabaseBackup({
        connectionString: activeDatabaseConnectionString,
        backupDir: config.databaseBackupDir,
        retention,
        filenamePrefix: "paperclip",
      });
      const finishedAt = new Date();
      const response: InstanceDatabaseBackupRunResult = {
        ...result,
        trigger,
        backupDir: config.databaseBackupDir,
        retention,
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        durationMs: Date.now() - startedAtMs,
      };
      logger.info(
        {
          backupFile: result.backupFile,
          sizeBytes: result.sizeBytes,
          prunedCount: result.prunedCount,
          backupDir: config.databaseBackupDir,
          retention,
          trigger,
          durationMs: response.durationMs,
        },
        `${label} database backup complete: ${formatDatabaseBackupResult(result)}`,
      );
      return response;
    } catch (err) {
      logger.error({ err, backupDir: config.databaseBackupDir, trigger }, `${label} database backup failed`);
      throw err;
    } finally {
      databaseBackupInFlight = false;
    }
  };
  const pluginWorkerManager = createPluginWorkerManager();
  const heartbeat = config.heartbeatSchedulerEnabled
    ? heartbeatService(db as any, { pluginWorkerManager })
    : null;
  const decisionServiceOptions = {
    wakeOriginAgent: createDecisionWakeOriginAgent(heartbeat?.wakeup ?? null),
  };
  // Managed instances drive bundled plugin auto-install from the managed-config
  // document parsed fail-closed above (`plugins.autoInstall`). Absent env means
  // self-hosted: createApp falls back to its built-in kubernetes-only default.
  const managedPluginAutoInstall = managedConfig?.plugins.autoInstall ?? null;
  const app = await createApp(db as any, {
    uiMode,
    serverPort: listenPort,
    storageService,
    feedbackExportService: feedback,
    databaseBackupService: {
      runManualBackup: async () => {
        const result = await runServerDatabaseBackup("manual");
        if (!result) {
          throw conflict("Database backup already in progress");
        }
        return result;
      },
    },
    databaseBackupHealth: config.databaseBackupEnabled
      ? {
          enabled: config.databaseBackupEnabled,
          backupDir: config.databaseBackupDir,
          maxAgeHours: databaseBackupMaxAgeHours,
          alertFile: databaseBackupAlertFile,
        }
      : undefined,
    liveBackupHealth,
    deploymentMode: config.deploymentMode,
    deploymentExposure: config.deploymentExposure,
    allowedHostnames: config.allowedHostnames,
    bindHost: config.host,
    authPublicBaseUrl: config.authPublicBaseUrl,
    chatWebhookPublicBaseUrl: config.chatWebhookPublicBaseUrl,
    connectivityWatch: process.env.GSAM_CONNECTIVITY_WATCH?.trim().toLowerCase() === "false"
      ? undefined
      : { stateFile: defaultConnectivityStateFile() },
    authReady,
    companyDeletionEnabled: config.companyDeletionEnabled,
    announcements: { enabled: config.announcementsEnabled, feedUrl: config.announcementsFeedUrl },
    pluginMigrationDb: pluginMigrationDb as any,
    betterAuthHandler,
    resolveSession,
    pluginWorkerManager,
    decisionServiceOptions,
    managedPluginAutoInstall,
  });
  const server = createServer(app as unknown as Parameters<typeof createServer>[0]);

  // Increase keep-alive timeouts to safely outlive default idle timeouts
  // of common reverse proxies and load balancers (like AWS ALB, Nginx, or Traefik).
  // This prevents intermittent 502/ECONNRESET errors caused by Node's 5s default.
  server.keepAliveTimeout = 185000;
  server.headersTimeout = 186000;
  
  if (listenPort !== requestedListenPort) {
    logger.warn(`Requested port is busy; using next free port (requestedPort=${requestedListenPort}, selectedPort=${listenPort})`);
  }
  
  const runtimeListenHost = config.host;
  const runtimeApiUrl = choosePrimaryRuntimeApiUrl({
    authPublicBaseUrl: config.authPublicBaseUrl ?? null,
    allowedHostnames: config.allowedHostnames,
    bindHost: runtimeListenHost,
    port: listenPort,
  });
  const configuredApiUrl = process.env.GSAM_API_URL?.trim() || runtimeApiUrl;
  const runtimeApiCandidates = buildRuntimeApiCandidateUrls({
    preferredApiUrl: configuredApiUrl,
    authPublicBaseUrl: config.authPublicBaseUrl ?? null,
    allowedHostnames: config.allowedHostnames,
    bindHost: runtimeListenHost,
    port: listenPort,
  });
  process.env.GSAM_LISTEN_HOST = runtimeListenHost;
  process.env.GSAM_LISTEN_PORT = String(listenPort);
  process.env.GSAM_RUNTIME_API_URL = runtimeApiUrl;
  process.env.GSAM_RUNTIME_API_CANDIDATES_JSON = JSON.stringify(runtimeApiCandidates);
  process.env.GSAM_API_URL = configuredApiUrl;

  // Remove run credentials from ACP session records saved before #290
  // (GRE-510). Runs before the listener binds so no session saves race it.
  // Never fails startup.
  await scrubAcpSessionEnvironments(resolvePaperclipInstanceRoot())
    .then((result) => {
      if (result.alreadyDone) return;
      const skipped = result.unparseable + result.failed;
      (skipped > 0 ? logger.warn.bind(logger) : logger.info.bind(logger))(
        {
          scanned: result.scanned,
          cleaned: result.cleaned,
          skipped,
          unparseable: result.unparseable,
          failed: result.failed,
          skippedPaths: result.skippedPaths,
        },
        "scrubbed run environment from saved ACP session records",
      );
    })
    .catch((err) => {
      logger.error({ err }, "startup scrub of ACP session records failed");
    });

  let startupListenerBound = false;
  try {
  setupRunnerPrpWebSocketServer(server, { apiUrl: configuredApiUrl });
  setupEnvironmentCustomImageTerminalWebSocketServer(server, db as any, {
    pluginWorkerManager,
  });
  setupLiveEventsWebSocketServer(server, db as any, {
    deploymentMode: config.deploymentMode,
    resolveSessionFromHeaders,
    // Cloud-proxied browsers carry trusted x-paperclip-cloud-* headers instead
    // of a local Better Auth session; without this lane every live-events
    // upgrade behind the Cloud front door 403s forever. The resolver is
    // self-gating: it returns null unless GSAM_CLOUD_TENANT_SERVER_TOKEN
    // is configured and the request presents the matching trust token, so
    // self-hosted deployments never take this path.
    resolveCloudActor: async (req) => {
      const actor = await resolveCloudTenantActor(
        db as any,
        cloudActorHeaderSourceFromHeaders(req.headers),
      );
      if (!actor?.userId || !actor.companyIds) return null;
      return { userId: actor.userId, companyIds: actor.companyIds };
    },
  });

  setStartupRecoveryPhase("recovering");
  if (config.deploymentMode === "local_trusted") initSandboxRunCredential(resolvePaperclipInstanceRoot());

  // Bind the shared HTTP/PRP listener before native startup recovery. A
  // runnerd process that survived a controller crash is already reconnecting
  // to this address; delaying listen until after orphan reconciliation makes
  // authenticated adoption impossible and turns a healthy process into a
  // duplicate-provider risk.
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (err: Error) => {
      server.off("error", onError);
      rejectListen(err);
    };
    server.once("error", onError);
    server.listen(listenPort, config.host, () => {
      server.off("error", onError);
      logger.info(
        `Server listener bound on ${config.host}:${listenPort}; startup recovery in progress`,
      );
      resolveListen();
    });
  });
  startupListenerBound = true;

  try {
    const result = await workspaceOperationService(db as any)
      .reconcileStaleRuntimeControlOperations();
    if (result.reconciled > 0) {
      logger.warn(
        { reconciled: result.reconciled, operationIds: result.operationIds },
        "reconciled stale managed runtime control operations from a previous server process",
      );
    }
  } catch (err) {
    logger.error({ err }, "startup reconciliation of managed runtime control operations failed");
  }

  void reconcilePersistedRuntimeServicesOnStartup(db as any)
    .then((result) => {
      if (
        result.reconciled > 0
        || result.restarted > 0
        || result.restartFailed > 0
        || result.backfilled > 0
      ) {
        logger.warn(
          {
            reconciled: result.reconciled,
            adopted: result.adopted,
            stopped: result.stopped,
            // Managed HTTP-only services taken down so they come back on a
            // verified HTTPS origin (PAP-17158).
            httpsBackfilled: result.backfilled,
            restarted: result.restarted,
            restartFailed: result.restartFailed,
          },
          "reconciled persisted runtime services from a previous server process",
        );
      }
    })
    .catch((err) => {
      logger.error({ err }, "startup reconciliation of persisted runtime services failed");
    });

  // Backfill auth.json into any already-isolated codex_local managed home that
  // was created by the #8272 isolation guard before the Phase 1 seeding fix.
  // Idempotent; the Phase 1 execute-time seeding covers new strandings.
  void reconcileCodexLocalManagedHomesOnStartup(db)
    .then((result) => {
      if (result.seeded > 0 || result.failed > 0) {
        logger.warn(
          { seeded: result.seeded, failed: result.failed, scanned: result.scanned },
          "reconciled codex_local managed homes (backfilled missing auth)",
        );
      }
      if (result.sourceAuthMissing > 0) {
        logger.warn(
          { sourceAuthMissing: result.sourceAuthMissing, scanned: result.scanned },
          "could not backfill codex_local managed homes because shared Codex auth is missing",
        );
      }
    })
    .catch((err) => {
      logger.error({ err }, "startup reconciliation of codex_local managed homes failed");
    });

  // Remove per-run AI homes with no live run and day-old test temp folders,
  // now and daily, so the temp folder cannot fill the disk (GRE-209).
  startTempFolderSweeper(logger);

  // Website publish jobs cut off by the restart (ADR GRE-1914 4.2, GRE-2108):
  // half-built releases fail, switched ones go Pending for a person's Retry.
  // Nothing is rebuilt, restored or checked here.
  void websitePublishService(db as any)
    .recoverOnStartup()
    .then((result) => {
      if (result.failed > 0 || result.pending > 0) logger.warn(result, "website publish jobs recovered after restart");
    })
    .catch((err) => {
      logger.error({ err }, "website publish startup recovery failed");
    });

  void reconcileBuiltInAgentsOnStartup(db as any)
    .then((result) => {
      if (
        result.reconciled > 0
        || result.unknown > 0
        || result.duplicates > 0
        || result.autoEnsured > 0
        || result.companyFailures > 0
      ) {
        logger.warn(
          result,
          "startup reconciliation of built-in agents complete",
        );
      }
    })
    .catch((err) => {
      logger.error({ err }, "startup reconciliation of built-in agents failed");
    });

  // Force the instance onto the Kubernetes sandbox provider when configured via
  // env (GSAM_EXECUTION_MODE=kubernetes). Runs BEFORE the heartbeat resumes
  // queued runs so the policy + managed k8s environments are in place. A bad
  // GSAM_EXECUTION_MODE / GSAM_K8S_* value throws and fails startup
  // (fail-loud) rather than silently allowing local execution.
  try {
    const policyResult = await bootstrapExecutionPolicyFromEnv(db as any);
    if (policyResult) {
      logger.warn(
        {
          executionMode: policyResult.executionMode,
          companiesConfigured: policyResult.companiesConfigured,
        },
        "forced execution policy applied at startup",
      );
    }
  } catch (err) {
    logger.error({ err }, "failed to apply forced execution policy from environment");
    throw err;
  }

  // Ensure sandbox environments declared in the managed-config document
  // (`environments` section) before the heartbeat resumes queued runs. The
  // document already parsed fail-closed above; the ensure step itself is
  // fail-safe per entry (a degraded boot beats a fleet-wide crash loop), but
  // a contradictory deployment that also forces GSAM_EXECUTION_MODE
  // throws here and fails startup. `pluginsReady` sequences the ensure after
  // the bundled-plugin install/load pass so a declared environment never
  // activates before its provider driver is registered; the worker manager
  // additionally gates each entry on a live plugin worker (and archives the
  // row of a provider that did not come up).
  try {
    const bundledPluginsStartup = (app as { locals?: { bundledPluginsStartup?: Promise<unknown> } })
      .locals?.bundledPluginsStartup;
    const managedEnvironmentsResult = await applyManagedEnvironments(db as any, managedConfig, {
      pluginsReady: bundledPluginsStartup,
      workerManager: pluginWorkerManager,
    });
    if (managedEnvironmentsResult) {
      logger.warn(managedEnvironmentsResult, "managed sandbox environments ensured from managed config");
    }
  } catch (err) {
    logger.error({ err }, "failed to apply managed environments from managed config");
    throw err;
  }

  let drainHeartbeatRunsForShutdown: ((
    signal: "SIGINT" | "SIGTERM",
    runIds?: readonly string[] | null,
  ) => Promise<unknown>) | null = null;
  let drainHeartbeatExecutionFinalizers: (() => Promise<void>) | null = null;
  let prepareHotRestartShutdown: ((signal: "SIGINT" | "SIGTERM") => Promise<{
    skipDrain: boolean;
    drainRunIds?: string[];
  }>) | null = null;
  let heartbeatSchedulerStopped = false;
  let heartbeatSchedulerInterval: ReturnType<typeof setInterval> | null = null;
  const heartbeatSchedulerInFlight = new Set<Promise<void>>();
  const trackHeartbeatSchedulerWork = (work: Promise<unknown>) => {
    let tracked: Promise<void>;
    tracked = Promise.resolve(work)
      .then(() => undefined, () => undefined)
      .finally(() => {
        heartbeatSchedulerInFlight.delete(tracked);
      });
    heartbeatSchedulerInFlight.add(tracked);
  };
  const runPeriodicRecovery = createTrackedSingleFlight({
    trackWork: trackHeartbeatSchedulerWork,
    onSkipped: (inFlightForMs) => {
      if (inFlightForMs >= 3 * config.heartbeatSchedulerIntervalMs) {
        logger.error({ inFlightForMs }, "periodic heartbeat recovery remains in flight; duplicate pass suppressed");
      } else {
        logger.warn({ inFlightForMs }, "skipped periodic heartbeat recovery tick; previous chain still in flight");
      }
    },
  });
  const runGatewayTokenCleanup = createTrackedSingleFlight({
    trackWork: trackHeartbeatSchedulerWork,
    onSkipped: (inFlightForMs) => {
      logger.warn({ inFlightForMs }, "skipped gateway token cleanup tick; previous pass still in flight");
    },
  });
  const waitForHeartbeatSchedulerIdle = async () => {
    while (heartbeatSchedulerInFlight.size > 0) {
      await Promise.allSettled([...heartbeatSchedulerInFlight]);
    }
  };
  const executionControlSweepsInFlight = new Set<string>();
  // GRE-1187: board emails are only queued here; the app's email service
  // (started in app.ts) delivers them on its own tick.
  const boardEmailSender = emailChannelService(db, { heartbeat: { wakeup: async () => null } });
  const budgets = budgetService(db, heartbeat
    ? {
        cancelWorkForScope: heartbeat.cancelBudgetScopeWork,
        noticeHardStop: heartbeat.noticeBudgetHardStop,
        // A dated raise (GRE-1363) releases held work (GRE-1365) when it applies.
        releaseHeldWorkForScope: (scope: { companyId: string }) =>
          heartbeat.releaseBudgetHeldWork({ companyId: scope.companyId }).then(() => undefined),
      }
    : {});
  const budgetTopUps = budgetTopUpService(db, heartbeat
    ? {
        cancelWorkForScope: heartbeat.cancelBudgetScopeWork,
        noticeHardStop: heartbeat.noticeBudgetHardStop,
        releaseHeldWorkForScope: (scope: { companyId: string }) =>
          heartbeat.releaseBudgetHeldWork({ companyId: scope.companyId }).then(() => undefined),
      }
    : {});
  // The drain's engine reads the owner-only gateway config on first use, like the routes' engine.
  const memoryIngestEngine = memoryEngineFromGatewayConfig();
  const executionControlSweeps = [
    ["finalization", () => reconcileAbandonedExecutionControl(db)],
    ["replacement", () => heartbeat ? reconcileSafeNativeReplacements(db, new Date(), { verifyStoppedSession: run => verifyStoppedNativeSessionForReplacement(db, run) }) : undefined],
    ["reconciliation_delivery", () => heartbeat ? deliverReconciledExecutions(db, heartbeat.wakeup) : undefined],
    ["status_delivery", () => deliverExecutionStatuses(db)],
    ["automatic_disposition", () => settleUnrecoverableExecutions(db)],
    ["local_ai_login_cleanup", () => localAiLoginService(db).reapExpired()],
    ["agent_qa_login_expiry", () => agentQaLoginService(db).reapExpired()],
    // GRE-1363: a dated budget change takes effect on its date, with no restart.
    ["budget_scheduled_changes", () => budgets.applyDueChanges(new Date())],
    // GRE-1371: a top-up whose card was decided but not applied (stop between the two writes).
    ["budget_top_up_settlement", () => budgetTopUps.settleDecidedApprovals()],
    // GRE-933: Everest's renew reminder 3 days before a live steward grant ends.
    ["memory_steward_grant_renewal", () => remindStewardGrantRenewals(db)],
    // Memory linking: the link check, at most every 6 hours per company with memory on.
    ["memory_link_check", () => runScheduledMemoryLinkChecks(db)],
    // GRE-1079: the 90/180/365-day retention rules, once a day per company with memory on.
    ["memory_retention", () => runScheduledMemoryRetention(db)],
    // GRE-1079: deliver the memory ingest outbox (the retry queue) and report what fails.
    ["memory_ingest_drain", () => runScheduledMemoryIngestDrain(db, memoryIngestEngine)],
    // GRE-2668: John's and Ben's comments, card answers and closed tasks into the owner's shared memory, every 2 hours.
    ["memory_person_feed", () => runScheduledMemoryPersonFeed(db, { engine: memoryIngestEngine })],
    // GRE-1135: hourly KPI slippage check (a deadline can pass with no new reading).
    ["strategy_board_alerts", () => runScheduledStrategyBoardAlerts(db)],
    // GRE-1187: meeting reminders, slippage alerts and "Why?" requests by email.
    ["strategy_board_emails", () => runScheduledStrategyBoardEmails(db, { sender: boardEmailSender, publicBaseUrl: config.authPublicBaseUrl ?? null })],
    // GRE-2132: one alert task per website release still Pending 30 minutes after its switch. Never retries or calls Netlify.
    ["website_pending_alert", () => raiseWebsitePendingAlerts(db)],
    // Staging holds the edits (John, 7 Nov): hand a moved website main to the team to put on staging.
    ["website_staging_watch", () => runStagingWatch(db)],
    // John, 8 Nov: a release whose deploy request has no deploy 5 minutes on never spins forever. Never calls Netlify.
    ["website_stuck_releases", () => websitePublishService(db as any).expireStuckReleases()],
  ] as const;
  const sweepExecutionControl = () => {
    if (heartbeatSchedulerStopped) return;
    // Independent durable queues must not block one another. Each queue remains
    // single-flight; a later sweep observes committed transitions from its peers.
    for (const [queue, work] of executionControlSweeps) {
      if (executionControlSweepsInFlight.has(queue)) continue;
      executionControlSweepsInFlight.add(queue);
      trackHeartbeatSchedulerWork(Promise.resolve().then(async () => { await work(); })
        .catch(err => logger.error({ err, queue }, "execution control reconciliation failed"))
        .finally(() => { executionControlSweepsInFlight.delete(queue); }));
    }
  };
  const executionControlInterval = setInterval(sweepExecutionControl, EXECUTION_RECONCILIATION_INTERVAL_MS);
  executionControlInterval.unref?.();
  sweepExecutionControl();
  // GRE-9094: attention watches hear company events as they happen. Started
  // before the release ticker, so a release announced at startup is heard too.
  startAttentionWatchListener(db as any);
  // Before queued runs resume: a one-click release that restarted this server
  // keeps holding new runs until its outcome is reported.
  startLiveReleaseTicker(db);
  // GRE-1004: pull new commits into running live previews whose auto-update switch is on.
  startPreviewAutoUpdateTicker(db, Number(process.env.GSAM_PREVIEW_AUTO_UPDATE_INTERVAL_MS) || undefined);
  // GRE-181: sleep and event-loop stalls are not run silence.
  hostBlindTime.start();
  let silentRunStopInFlight = false;
  const startHeartbeatSchedulerInterval = (callback: () => void) => {
    heartbeatSchedulerInterval = setInterval(callback, config.heartbeatSchedulerIntervalMs);
    heartbeatSchedulerInterval?.unref?.();
  };
  const externalObjects = externalObjectService(db as any, {
    pluginWorkerManager,
    // GRE-1622: the stored switch is ignored, but a managed config or the
    // entitlement document can still turn External Objects off.
    enabled: async () => (await instanceSettingsService(db).getExperimental()).enableExternalObjects === true,
  });
  const scheduleExternalObjectRefreshSweep = (now = new Date()) => {
    if (heartbeatSchedulerStopped) return;
    trackHeartbeatSchedulerWork(externalObjects
      .refreshDueObjectsForActiveCompanies(50, now)
      .then((result) => {
        if (result.checked > 0 || result.refreshed > 0) {
          logger.info({ ...result }, "external-object scheduler tick refreshed due objects");
        }
      })
      .catch((err) => {
        logger.error({ err }, "external-object scheduler tick failed");
      }));
  };

  // The retry backstop for orphan sandboxes. An acquire that rejects a
  // foreign-company insert tears the provisioned sandbox down. If that teardown
  // also fails, the acquire records a lease-less `pending_cleanup` lease row. No
  // other path releases that sandbox, so the master pending-cleanup sweep retries
  // the provider teardown and releases the orphan. The sweep runs on startup and
  // on the scheduler interval.
  //
  // This backstop is independent of the heartbeat scheduler toggle. A leaked
  // provider sandbox costs money whether or not the instance schedules
  // heartbeats, so both the enabled and the disabled path run the sweep. A
  // disabled heartbeat scheduler must not strand a paid sandbox forever.
  //
  // The master pending-cleanup sweep is the single owner of these rows. Its
  // atomic per-attempt claim makes two overlapping sweeps safe, so the enabled
  // path can also run the sweep from the orphaned-run reaper without a second
  // teardown. The heartbeat scheduler owns the sweep when it is enabled; the
  // disabled path creates its own runtime to own the same sweep.
  // The interval sweep waits this long after a lease's last write before it
  // retries the teardown. The window matches the orphaned-run reaper staleness,
  // so a just-failed lease does not draw a retry on every tick. The startup
  // sweep passes zero, so a restart retries a stranded orphan at once.
  const ENVIRONMENT_LEASE_CLEANUP_SWEEP_BACKOFF_MS = 5 * 60 * 1000;
  const environmentLeaseCleanupHeartbeat =
    heartbeat ?? heartbeatService(db as any, { pluginWorkerManager });
  const connectionDeliveries = connectionIntentDeliveryService(db as any, environmentLeaseCleanupHeartbeat);
  const questionResponseDeliveries = questionResponseDeliveryService(db as any, {
    heartbeat: environmentLeaseCleanupHeartbeat,
    resolveNativeQuestion: (interaction) => deliverNativeQuestionResponse(db as any, interaction),
  });
  const runEnvironmentLeaseCleanupSweep = (backoffMs: number) =>
    environmentLeaseCleanupHeartbeat
      .sweepPendingCleanupLeases({ backoffMs })
      .then((result) => {
        if (result.destroyed > 0 || result.capped > 0) {
          logger.info(result, "environment lease cleanup sweep retried orphan sandbox teardowns");
        }
      })
      .catch((err) => {
        logger.error({ err }, "environment lease cleanup sweep failed");
      });
  const scheduleEnvironmentLeaseCleanupSweep = () => {
    if (heartbeatSchedulerStopped) return;
    trackHeartbeatSchedulerWork(runEnvironmentLeaseCleanupSweep(ENVIRONMENT_LEASE_CLEANUP_SWEEP_BACKOFF_MS));
  };
  const githubConnectionEvents = githubConnectionEventService(db as any, {
    wakeup: environmentLeaseCleanupHeartbeat.wakeup,
  });
  const tools = toolAccessService(db as any, {
    deploymentMode: config.deploymentMode,
    deploymentExposure: config.deploymentExposure,
    trustedLocalStdioRuntimeHost: process.env.GSAM_TRUSTED_MCP_RUNTIME_HOST
      ?? process.env.GSAM_TOOL_RUNTIME_TRUSTED_HOST
      ?? null,
  });
  const scheduleGitHubConnectionEventPoll = () => {
    if (heartbeatSchedulerStopped) return;
    trackHeartbeatSchedulerWork(githubConnectionEvents.pollOnce()
      .then((result) => {
        if (result.leased > 0 || result.failed > 0) {
          logger.info(result, "GitHub connection event poll completed");
        }
      })
      .catch((err) => {
        logger.error({ err }, "GitHub connection event poll failed");
      }));
  };
  const scheduleGitHubConnectionContinuitySweep = () => {
    if (heartbeatSchedulerStopped) return;
    trackHeartbeatSchedulerWork(tools.sweepGitHubConnectionContinuity()
      .then((result) => {
        if (result.due > 0 || result.failed > 0) {
          logger.info(result, "GitHub connection continuity sweep completed");
        }
      })
      .catch((err) => {
        logger.error({ err }, "GitHub connection continuity sweep failed");
      }));
  };

  await connectionDeliveries.sweepPending();
  await app.locals.toolGateway.sweepActionReviews().catch((err: unknown) => logger.error({ err }, "startup tool review recovery failed"));
  await app.locals.toolGateway.cleanupExpiredSessions().catch((err: unknown) => logger.error({ err }, "startup gateway token cleanup failed"));
  await app.locals.toolActionDeliveries.sweepPending().catch((err: unknown) => logger.error({ err }, "startup tool review delivery sweep failed"));
  await questionResponseDeliveries.sweepPending().then((result) => {
    if (result.scanned > 0) {
      logger.info(result, "startup question-response delivery sweep completed");
    }
  }).catch((err) => {
    logger.error({ err }, "startup question-response delivery sweep failed");
  });
  scheduleGitHubConnectionEventPoll();
  scheduleGitHubConnectionContinuitySweep();

  if (heartbeat) {
    const secretProposals = createSecretProposalsService(db as any);
    const decisionExecutor = decisionService(db as any, decisionServiceOptions);
    const retentionExecutor = decisionRetentionService(db as any, {
      notifyOriginAgent: createDecisionRetentionNotifyOriginAgent(heartbeat.wakeup),
    });
    drainHeartbeatRunsForShutdown = (signal, runIds) => (
      heartbeat.drainRunningRunsForShutdown(signal, new Date(), runIds)
    );
    drainHeartbeatExecutionFinalizers = () =>
      heartbeat.drainActiveRunExecutions();
    prepareHotRestartShutdown = heartbeat.prepareHotRestartShutdown;
    const environmentCustomImages = environmentCustomImageService(db as any, { pluginWorkerManager });
    const routines = routineService(db as any, { pluginWorkerManager });
    const statusCards = statusCardService(db as any);
    const website = websiteService(db as any);
    const issues = issueService(db as any);
    const mergedPullRequestConfirmations = issueThreadInteractionService(db as any, {
      wakeup: heartbeat.wakeup,
    });
    const terminalWorkspaces = executionWorkspaceService(db as any, {
      workspaceReaperCooldownDays: config.workspaceReaperCooldownDays,
    });
    const supportQueue = supportQueueService(db as any, { wakeup: heartbeat.wakeup });
    // Daily check of link deliverables (live sites): a few per tick, never-checked first.
    const deliverableLinks = deliverableService(db as any);
    let deliverableLinkCheckInFlight = false;
    const scheduleDeliverableLinkCheck = () => {
      if (heartbeatSchedulerStopped || deliverableLinkCheckInFlight) return;
      deliverableLinkCheckInFlight = true;
      trackHeartbeatSchedulerWork(deliverableLinks
        .checkDueLinks()
        .then((result) => {
          if (result.broken > 0) logger.info(result, "deliverable link check found broken links");
        })
        .catch((err) => {
          logger.error({ err }, "deliverable link check failed");
        })
        .finally(() => { deliverableLinkCheckInFlight = false; }));
    };
    // Build previews (John, 2 Dec): GSAM screenshots each build's live link
    // itself and retakes it after a redeploy or new work, a couple per tick.
    const buildPreviews = buildService(db as any);
    const buildPreviewDeliverables = deliverableService(db as any, storageService);
    let buildScreenshotSweepInFlight = false;
    const scheduleBuildScreenshotSweep = () => {
      if (heartbeatSchedulerStopped || buildScreenshotSweepInFlight) return;
      buildScreenshotSweepInFlight = true;
      trackHeartbeatSchedulerWork(buildPreviews
        .refreshDueScreenshots({
          capture: (url) => enqueueScreenshot(() => captureSiteScreenshot(url)),
          save: (companyId, workProductId, image) => buildPreviewDeliverables.saveScreenshot(companyId, workProductId, image),
        })
        .then((result) => {
          if (result.captured + result.failed > 0) logger.info(result, "build screenshot sweep");
        })
        .catch((err) => {
          logger.error({ err }, "build screenshot sweep failed");
        })
        .finally(() => { buildScreenshotSweepInFlight = false; }));
    };
    // Hold at a budget hard stop (GRE-1365): wake each held task once its
    // scope resumes. The resume itself releases at once; this catches a
    // resume path without the release hook, a crash or a failed wake.
    let budgetHoldReleaseInFlight = false;
    const scheduleBudgetHoldReleaseSweep = () => {
      if (heartbeatSchedulerStopped || budgetHoldReleaseInFlight) return;
      budgetHoldReleaseInFlight = true;
      trackHeartbeatSchedulerWork(heartbeat
        .releaseBudgetHeldWork()
        .then((result) => {
          if (result.released + result.dropped + result.failed > 0) {
            logger.info(result, "budget hold sweep released held tasks");
          }
        })
        .catch((err) => {
          logger.error({ err }, "budget hold sweep failed");
        })
        .finally(() => { budgetHoldReleaseInFlight = false; }));
    };
    const scheduleSupportClockSweep = () => {
      if (heartbeatSchedulerStopped) return;
      trackHeartbeatSchedulerWork(supportQueue
        .sweep()
        .then((result) => {
          if (result.repaired + result.responded + result.warned + result.breached > 0) {
            logger.info(result, "support clock sweep changed tickets");
          }
        })
        .catch((err) => {
          logger.error({ err }, "support clock sweep failed");
        }));
    };
    const scheduleMergedPullRequestConfirmationSweep = () => {
      if (heartbeatSchedulerStopped) return;
      trackHeartbeatSchedulerWork(mergedPullRequestConfirmations
        .sweepMergedPullRequestConfirmations()
        .then((result) => {
          if (result.accepted > 0) {
            logger.info(result, "accepted merge confirmations for merged pull requests");
          }
        })
        .catch((err) => {
          logger.error({ err }, "merged pull-request confirmation sweep failed");
        }));
    };
    // Emit a periodic signal when the reaper inspects candidates but archives
    // none, so an inert reaper that skips every candidate is never fully silent.
    // The throttle keeps the 30s cadence from flooding the log.
    let lastTerminalWorkspaceSkipLogAt = 0;
    const terminalWorkspaceSkipLogIntervalMs = 10 * 60 * 1000;
    const scheduleTerminalWorkspaceSweep = () => {
      if (heartbeatSchedulerStopped) return;
      trackHeartbeatSchedulerWork(terminalWorkspaces
        .sweepTerminalWorkspaces()
        .then((result) => {
          if (result.archived > 0 || result.cleanupFailed > 0) {
            logger.info(result, "terminal issue workspace reaper changed workspace state");
            return;
          }
          const skipped =
            result.skippedActiveRun
            + result.skippedNonTerminalTree
            + result.skippedOpenLinkedIssue
            + result.skippedUndelivered
            + result.skippedRace
            + result.skippedCooldown;
          const nowMs = Date.now();
          if (skipped > 0 && nowMs - lastTerminalWorkspaceSkipLogAt >= terminalWorkspaceSkipLogIntervalMs) {
            lastTerminalWorkspaceSkipLogAt = nowMs;
            logger.info(result, "terminal issue workspace reaper skipped all candidates");
          }
        })
        .catch((err) => {
          logger.error({ err }, "terminal issue workspace reaper failed");
        }));
    };
    // Tidy desk, at most once an hour: flag open work that looks finished and
    // give the lead agent one review task a day. It never changes a status.
    let lastLooksFinishedSweepAt = 0;
    const scheduleLooksFinishedSweep = () => {
      if (heartbeatSchedulerStopped) return;
      if (Date.now() - lastLooksFinishedSweepAt < LOOKS_FINISHED_SWEEP_INTERVAL_MS) return;
      lastLooksFinishedSweepAt = Date.now();
      trackHeartbeatSchedulerWork(looksFinishedService(db, { heartbeat })
        .sweep()
        .then(async (result) => {
          if (result.flagged > 0 || result.cleared > 0 || result.reviews > 0) {
            logger.info(result, "looks finished check changed flags");
          }
          // Projects with no lead: the company lead gets one task, once, to
          // propose a lead for each.
          const proposals = await projectTreeService(db, { heartbeat }).ensureLeadProposalTasks();
          if (proposals > 0) logger.info({ proposals }, "asked the company lead to propose project leads");
        })
        .catch((err) => {
          logger.error({ err }, "looks finished check failed");
        }));
      // Decisions: agent-side stalls go to the lead agent before a person.
      trackHeartbeatSchedulerWork(stallRecoveryService(db, { heartbeat })
        .sweep()
        .then((result) => {
          if (result.routed > 0) logger.info(result, "stalled work handed to the lead agent");
        })
        .catch((err) => {
          logger.error({ err }, "stall recovery routing failed");
        }));
    };
    // Opt-in (GSAM_UNRECORDED_WORKTREE_IDLE_DAYS), at most once an hour: remove
    // idle git worktrees that agents made by hand and nothing records.
    let lastUnrecordedWorktreeSweepAt = 0;
    const scheduleUnrecordedWorktreeSweep = () => {
      if (heartbeatSchedulerStopped || !(config.unrecordedWorktreeIdleDays > 0)) return;
      if (Date.now() - lastUnrecordedWorktreeSweepAt < 60 * 60 * 1000) return;
      lastUnrecordedWorktreeSweepAt = Date.now();
      trackHeartbeatSchedulerWork(terminalWorkspaces
        .sweepUnrecordedWorktrees(config.unrecordedWorktreeIdleDays)
        .then((result) => {
          if (result.removed.length > 0) {
            logger.info(result, "removed idle git worktrees that no execution workspace records");
          }
        })
        .catch((err) => {
          logger.error({ err }, "unrecorded worktree sweep failed");
        }));
    };
    // Processes agent runs left behind (a dev server started in the background
    // outlives the run): once at start, then at most every five minutes. The
    // end of each run stops its own; this catches runs that ended before a
    // restart. GSAM_RUN_PROCESS_CLEANUP=false turns both off.
    let lastRunProcessSweepAt = 0;
    let runProcessSweepInFlight = false;
    const scheduleRunProcessSweep = () => {
      if (heartbeatSchedulerStopped || runProcessSweepInFlight) return;
      if (Date.now() - lastRunProcessSweepAt < LEFTOVER_PROCESS_SWEEP_INTERVAL_MS) return;
      lastRunProcessSweepAt = Date.now();
      runProcessSweepInFlight = true;
      trackHeartbeatSchedulerWork(sweepLeftoverRunProcesses({ db: db as any, apiPort: listenPort })
        .catch((err) => {
          logger.error({ err }, "leftover run process sweep failed");
        })
        .finally(() => {
          runProcessSweepInFlight = false;
        }));
    };

    // The restart-safe cleanup backstop for adapter login sessions. The
    // in-process five-minute timer stays the primary control. This reaper runs
    // on startup and on the scheduler interval. It deletes the login sandbox for
    // any expired non-terminal session, retries the delete for any terminal
    // session left in `cleanup_pending`, and deletes a tagged lease that no live
    // session references.
    const adapterLoginReaper = createDeviceLoginReaper({
      store: createDbAdapterAuthSessionStore(db as any),
      runtime: createProductionLoginSessionReaperRuntime({
        db: db as any,
        environmentRuntime: environmentRuntimeService(db as any, { pluginWorkerManager }),
      }),
    });
    const logAdapterLoginReaperResult = (
      result: Awaited<ReturnType<typeof adapterLoginReaper.sweep>>,
    ) => {
      if (
        result.expiredTimedOut > 0 ||
        result.cleanupCleared > 0 ||
        result.orphanLeasesDeleted > 0 ||
        result.cleanupPendingRemaining > 0
      ) {
        logger.info(result, "adapter login reaper swept login sessions");
      }
    };
    const scheduleAdapterLoginReaperSweep = () => {
      if (heartbeatSchedulerStopped) return;
      trackHeartbeatSchedulerWork(adapterLoginReaper
        .sweep()
        .then(logAdapterLoginReaperResult)
        .catch((err) => {
          logger.error({ err }, "adapter login reaper sweep failed");
        }));
    };

    // The restart-safe cleanup backstop for the Claude setup-token login flow. It
    // runs on startup and on the scheduler interval, so a sandbox lease survives a
    // server restart and a release failure. It releases any lease whose login
    // session is terminal, past its deadline, or already consumed.
    const setupTokenReaper = createProductionSetupTokenReaper({
      db: db as any,
      environmentRuntime: environmentRuntimeService(db as any, { pluginWorkerManager }),
      log: (line) => logger.info(line),
    });
    const logSetupTokenReaperResult = (
      result: Awaited<ReturnType<typeof setupTokenReaper.sweep>>,
    ) => {
      if (result.released > 0 || result.failed > 0) {
        logger.info(result, "setup-token login reaper released leases");
      }
    };
    const scheduleSetupTokenReaperSweep = () => {
      if (heartbeatSchedulerStopped) return;
      trackHeartbeatSchedulerWork(setupTokenReaper
        .sweep()
        .then(logSetupTokenReaperResult)
        .catch((err) => {
          logger.error({ err }, "setup-token login reaper sweep failed");
        }));
    };

    const worktreeRunExecutionActivation = await resolveWorktreeRunExecutionActivationState({
      getExperimental: () => instanceSettingsService(db).getExperimental(),
    });
    logger.info(
      {
        state: worktreeRunExecutionActivation.armed ? "armed" : "disarmed",
        cutoff: worktreeRunExecutionActivation.cutoff,
      },
      "worktree run-execution cutoff state",
    );
    const heartbeatSchedulingSuppression = await heartbeat.resolveSchedulingSuppression();
    // A release hold (task drain) holds new run admission only (GRE-242). The
    // restart recovery re-attaches runs that lived through the hot restart and
    // writes hot-restart-report.json, so it runs under the hold too. Admission
    // work waits: the periodic recovery runs it once the hold lifts, and the
    // session-goal recovery below is deferred to that first tick.
    const startupRestartRecoveryAllowed =
      !heartbeatSchedulingSuppression.suppressed ||
      heartbeatSchedulingSuppression.reason === "task_drain" ||
      heartbeatSchedulingSuppression.reason === "service_hold";
    let sessionGoalRecoveryDeferred = false;
    const recoverSessionGoals = async (phase: "startup" | "deferred") => {
      const recoveredGoalActions = await heartbeat.recoverPendingSessionGoalActions();
      if (
        recoveredGoalActions.enqueued > 0 ||
        recoveredGoalActions.invalid > 0
      ) {
        logger.warn(
          { ...recoveredGoalActions, phase },
          "startup session-goal action outbox recovery reconciled pending controls",
        );
      }
      const recoveredGoals = await heartbeat.recoverActiveSessionGoals();
      if (recoveredGoals.enqueued > 0) {
        logger.warn(
          { ...recoveredGoals, phase },
          "startup session-goal recovery resumed durable agent goals",
        );
      }
    };

    if (heartbeatSchedulingSuppression.suppressed) {
      logger.warn(
        { reason: heartbeatSchedulingSuppression.reason },
        "heartbeat scheduling suppressed for this runtime instance",
      );
    }
    // Reap orphaned runs before timer ticks start so wakeups cannot coalesce
    // into a dead "running" row during startup recovery.
    if (startupRestartRecoveryAllowed) {
      const startupHeartbeatRecovery = (async () => {
        // Legacy remote recovery releases sandbox leases. Wait for provider
        // workers before cleanup or retry admission, including unmanaged installs.
        await app.locals.bundledPluginsStartup;
        try {
          const nativeRecovery =
            await heartbeat.recoverNativeRunsAfterRestart();
          if (nativeRecovery.dispositions.length > 0) {
            logger.info(
              {
                restartKind: nativeRecovery.restartKind,
                claims: nativeRecovery.claims.map((claim) => ({
                  runId: claim.runId,
                  disposition: claim.kind,
                  controllerGeneration: claim.controllerGeneration,
                })),
                awaitingEvidenceRunIds:
                  nativeRecovery.awaitingEvidenceRunIds,
                blockedRunIds: nativeRecovery.blockedRunIds,
              },
              "startup native runner restart recovery classified",
            );
          }
        } catch (err) {
          logger.error(
            { err },
            "startup native runner restart recovery failed closed",
          );
          throw err;
        }
        try {
          const hotRestart = await heartbeat.reconcileHotRestartAdoption();
          if (hotRestart.mode === "reported") {
            logger.info(
              hotRestart,
              "startup hot-restart adoption reconciliation complete",
            );
          }
        } catch (err) {
          logger.error(
            { err },
            "startup hot-restart adoption reconciliation failed - orphan reaper will serve as degraded backstop",
          );
        }
        await heartbeat.sweepStaleRunOutputFiles().catch((err) => {
          logger.warn({ err }, "startup sweep of stale run output files failed");
        });

        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            const result = await heartbeat.reapOrphanedRuns();
            logger.info(
              { reaped: result.reaped, runIds: result.runIds },
              "startup reap of orphaned heartbeat runs complete",
            );
            break;
          } catch (err) {
            if (attempt < 2) {
              logger.warn({ err, attempt }, "startup reap failed, retrying");
            } else {
              logger.error(
                { err },
                "startup reap of orphaned heartbeat runs failed after retry - periodic reaper will serve as degraded backstop",
              );
            }
          }
        }

        if (heartbeatSchedulingSuppression.suppressed) {
          sessionGoalRecoveryDeferred = true;
          return;
        }

        // Each recovery step stands alone: one that fails is logged and the
        // rest still run, and the server keeps starting. The periodic recovery
        // retries them on its next tick. A failure here once stopped live from
        // starting at all (16 Oct 2026).
        const recoveryStep = async <T>(step: string, run: () => Promise<T>): Promise<T | null> => {
          try {
            return await run();
          } catch (err) {
            logger.error({ err, step }, "startup heartbeat recovery step failed; continuing startup");
            return null;
          }
        };

        const promotion = (await recoveryStep("promoteDueScheduledRetries", () =>
          heartbeat.promoteDueScheduledRetries(),
        )) ?? { promoted: 0, runIds: [] };
        await recoveryStep("resumeQueuedRuns", () => heartbeat.resumeQueuedRuns());
        await recoveryStep("recoverSessionGoals", () => recoverSessionGoals("startup"));
        const reconciled = await recoveryStep("reconcileStrandedAssignedIssues", () =>
          heartbeat.reconcileStrandedAssignedIssues(),
        );
        if (
          promotion.promoted > 0 ||
          (reconciled !== null &&
            (reconciled.assignmentDispatched > 0 ||
              reconciled.dispatchRequeued > 0 ||
              reconciled.continuationRequeued > 0 ||
              reconciled.successfulRunHandoffEscalated > 0 ||
              reconciled.successfulRunHandoffRetried > 0 ||
              reconciled.escalated > 0))
        ) {
          logger.warn(
            { promotedScheduledRetries: promotion.promoted, promotedScheduledRetryRunIds: promotion.runIds, ...reconciled },
            "startup heartbeat recovery changed assigned issue state",
          );
        }

        const dependencyWakesReconciled = await recoveryStep("reconcileResolvedDependencyWakes", () =>
          heartbeat.reconcileResolvedDependencyWakes(),
        );
        if (dependencyWakesReconciled && dependencyWakesReconciled.healed > 0) {
          logger.warn(
            { ...dependencyWakesReconciled },
            "startup dependency-wake reconciliation restored task execution paths",
          );
        }

        const answeredCardBlocksReconciled = await recoveryStep("reconcileAnsweredCardBlocks", () =>
          heartbeat.reconcileAnsweredCardBlocks(),
        );
        if (answeredCardBlocksReconciled && answeredCardBlocksReconciled.issueIds.length > 0) {
          logger.warn(
            { ...answeredCardBlocksReconciled },
            "startup answered-card reconciliation freed tasks still blocked on an answered card",
          );
        }

        const taskWatchdogsReconciled = await recoveryStep("reconcileTaskWatchdogs", () =>
          heartbeat.reconcileTaskWatchdogs(),
        );
        if (taskWatchdogsReconciled && taskWatchdogsReconciled.triggered > 0) {
          logger.warn(
            { ...taskWatchdogsReconciled },
            "startup task-watchdog reconciliation triggered watchdog work",
          );
        }

        const scanned = await recoveryStep("scanSilentActiveRuns", () => heartbeat.scanSilentActiveRuns());
        if (scanned && (scanned.created > 0 || scanned.escalated > 0 || (scanned.silentStops?.stopped ?? 0) > 0)) {
          logger.warn({ ...scanned }, "startup active-run output watchdog created review work");
        }

        const swept = await recoveryStep("sweepStaleIssueLocks", () => heartbeat.sweepStaleIssueLocks());
        if (swept && swept.cleared > 0) {
          logger.warn({ ...swept }, "startup stale-lock sweeper cleared issue locks");
        }
      })().catch((err) => {
        logger.error({ err }, "startup heartbeat recovery failed");
        throw err;
      });
      trackHeartbeatSchedulerWork(startupHeartbeatRecovery);
      await startupHeartbeatRecovery;
    }

    const setupCleanup = await environmentCustomImages.cleanupExpiredSetupSessions();
    if (setupCleanup.timedOut > 0 || setupCleanup.failed > 0) {
      logger.warn({ ...setupCleanup }, "startup environment customImage setup cleanup changed sessions");
    }

    const toolHealthSweep = await tools.sweepConnectionHealth();
    if (toolHealthSweep.failed > 0) {
      logger.warn({ ...toolHealthSweep }, "startup tool connection health sweep found failing connections");
    }
    await decisionExecutor.sweepExpired();

    // Run the adapter login reaper once at startup, so a login sandbox that
    // outlived a server restart is deleted before timer ticks start.
    await adapterLoginReaper
      .sweep()
      .then(logAdapterLoginReaperResult)
      .catch((err) => {
        logger.error({ err }, "startup adapter login reaper sweep failed");
      });

    // Run the setup-token login reaper once at startup, so a login sandbox lease
    // that outlived a server restart releases before timer ticks start.
    await setupTokenReaper
      .sweep()
      .then(logSetupTokenReaperResult)
      .catch((err) => {
        logger.error({ err }, "startup setup-token login reaper sweep failed");
      });

    // Retry any orphan sandbox teardown left by a failed acquire before a server
    // restart, so a leaked sandbox does not stay allocated across the restart.
    await runEnvironmentLeaseCleanupSweep(0);

    const runRetentionSweep = async () => {
      const activeCompanies = await db.select({ id: companies.id }).from(companies).where(eq(companies.status, "active"));
      let archived = 0;
      for (const company of activeCompanies) {
        // Cursor pagination rebuilds the whole feed for every page; one
        // unscoped all-items build keeps this sweep at a single feed build
        // per company per tick.
        const page = await attentionService(db as any).list(company.id, {
          includeDismissed: true,
          all: true,
          allowUnscopedAll: true,
        });
        archived += await retentionExecutor.autoArchive({ companyId: company.id, items: page.items });
      }
      const notifications = await retentionExecutor.deliverNotifications();
      return { archived, ...notifications };
    };
    await runRetentionSweep();
    scheduleRunProcessSweep();

    startHeartbeatSchedulerInterval(() => {
      // Track the outer async callback as well as the work it starts. Shutdown
      // can then wait through an already-running suppression check before it
      // captures the authoritative set of running heartbeat rows.
      trackHeartbeatSchedulerWork((async () => {
        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork(decisionExecutor.sweepExpired().catch((err: unknown) => {
          logger.error({ err }, "decision expiry sweep failed");
        }));
        trackHeartbeatSchedulerWork(runRetentionSweep().catch((err: unknown) => {
          logger.error({ err }, "decision retention sweep failed");
        }));
        const sweptRuntimeStatuses = heartbeat.sweepExpiredRuntimeStatuses();
        if (sweptRuntimeStatuses > 0) {
          logger.info(
            { swept: sweptRuntimeStatuses },
            "heartbeat runtime-status sweeper cleared expired entries",
          );
        }

        if (!(await heartbeat.resolveSchedulingSuppression()).suppressed) {
          trackHeartbeatSchedulerWork(heartbeat
            .tickTimers(new Date())
            .then((result) => {
              if (result.enqueued > 0) {
                logger.info({ ...result }, "heartbeat timer tick enqueued runs");
              }
            })
            .catch((err) => {
              logger.error({ err }, "heartbeat timer tick failed");
            }));
        }

        if (heartbeatSchedulerStopped) return;
        scheduleExternalObjectRefreshSweep(new Date());

        if (heartbeatSchedulerStopped) return;
        scheduleMergedPullRequestConfirmationSweep();
        scheduleGitHubConnectionEventPoll();
        scheduleGitHubConnectionContinuitySweep();
        scheduleTerminalWorkspaceSweep();
        scheduleSupportClockSweep();
        scheduleBudgetHoldReleaseSweep();
        scheduleDeliverableLinkCheck();
        scheduleBuildScreenshotSweep();
        scheduleUnrecordedWorktreeSweep();
        scheduleLooksFinishedSweep();
        scheduleRunProcessSweep();
        scheduleAdapterLoginReaperSweep();
        scheduleSetupTokenReaperSweep();
        scheduleEnvironmentLeaseCleanupSweep();

        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork(routines
          .tickScheduledTriggers(new Date())
          .then((result) => {
            if (result.triggered > 0) {
              logger.info({ ...result }, "routine scheduler tick enqueued runs");
            }
          })
          .catch((err) => {
            logger.error({ err }, "routine scheduler tick failed");
          }));

        if (heartbeatSchedulerStopped) return;
        // Missions (John, 11 Dec 2026): tell people as steps finish, and wake
        // the owning agent for each due check-in.
        trackHeartbeatSchedulerWork((async () => {
          const missions = missionService(db as any);
          const progress = await missions.notifyStepProgress(heartbeat);
          if (progress.sent > 0) logger.info({ ...progress }, "sent mission progress messages");
          return missions.wakeDueCheckIns(heartbeat);
        })()
          .then((result) => {
            if (result.woken > 0) logger.info({ ...result }, "woke agents for mission check-ins");
          })
          .catch((err) => {
            logger.error({ err }, "mission check-in sweep failed");
          }));

        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork(returnDueTabledIssues(db, { heartbeat })
          .then((result) => {
            if (result.returned > 0) {
              logger.info({ ...result }, "brought back tabled issues on their return date");
            }
          })
          .catch((err) => {
            logger.error({ err }, "tabled issue return sweep failed");
          }));

        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork((async () => {
          // GRE-1633: a managed config or the entitlement document can turn Status Cards off.
          const experimental = await instanceSettingsService(db).getExperimental();
          if (experimental.enableStatusCards !== true) return;
          const result = await statusCards.tickDueStatusCards(new Date());
          await Promise.all(result.enqueued.map(async ({ cardId, generatingIssue }) => {
            try {
              await queueIssueAssignmentWakeup({
                heartbeat,
                issue: generatingIssue,
                reason: "status_card_update_assigned",
                mutation: "status_card.scheduler_update_requested",
                contextSource: "status_card_scheduler",
                requestedByActorType: "system",
                taskKey: `status-card:${cardId}`,
                rethrowOnError: true,
              });
            } catch (err) {
              await issues.update(generatingIssue.id, { status: "cancelled" });
              throw err;
            }
          }));
          if (result.evaluated > 0 || result.enqueued.length > 0) {
            logger.info({ evaluated: result.evaluated, enqueued: result.enqueued.length }, "status-card scheduler tick complete");
          }
        })().catch((err) => {
          logger.error({ err }, "status-card scheduler tick failed");
        }));

        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork((async () => {
          const experimental = await instanceSettingsService(db).getExperimental();
          if (experimental.enableWebsiteView !== true) return;
          const result = await website.tickDuePulls(new Date());
          const failed = result.results.filter((entry) => entry.status === "failed" || entry.status === "error");
          if (failed.length > 0) {
            logger.warn({ failed }, "website daily pull failed for some properties; errors are on each property");
          } else if (result.results.length > 0) {
            logger.info({ pulled: result.results.length }, "website daily pull complete");
          }
        })().catch((err) => {
          logger.error({ err }, "website daily pull tick failed");
        }));

        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork(environmentCustomImages
          .cleanupExpiredSetupSessions()
          .then((result) => {
            if (result.timedOut > 0 || result.failed > 0) {
              logger.warn({ ...result }, "environment customImage setup cleanup changed sessions");
            }
          })
          .catch((err) => {
            logger.error({ err }, "environment customImage setup cleanup failed");
          }));

        if (heartbeatSchedulerStopped) return;
        trackHeartbeatSchedulerWork(tools
          .sweepConnectionHealth()
          .then((swept) => {
            if (swept.failed > 0) {
              logger.warn({ ...swept }, "periodic tool connection health sweep found failing connections");
            }
          })
          .catch((err) => {
            logger.error({ err }, "periodic tool connection health sweep failed");
          }));

        trackHeartbeatSchedulerWork(secretProposals.sweepExpired()
          .then((expired) => {
            if (expired > 0) logger.warn({ expired }, "periodic secret proposal expiry scrubbed proposals");
          })
          .catch((err) => {
            logger.error({ err }, "periodic secret proposal expiry sweep failed");
          }));

        trackHeartbeatSchedulerWork(connectionDeliveries.sweepPending().catch((err) => logger.error({ err }, "connection continuation delivery failed")));
        trackHeartbeatSchedulerWork(app.locals.toolGateway.sweepActionReviews().catch((err: unknown) => logger.error({ err }, "tool review recovery failed")));
        runGatewayTokenCleanup(() => app.locals.toolGateway.cleanupExpiredSessions().catch((err: unknown) => logger.error({ err }, "gateway token cleanup failed")));
        trackHeartbeatSchedulerWork(app.locals.toolActionDeliveries.sweepPending().catch((err: unknown) => logger.error({ err }, "tool review delivery sweep failed")));
        trackHeartbeatSchedulerWork(questionResponseDeliveries.sweepPending()
          .then((result) => {
            if (result.scanned > 0) {
              logger.info(result, "periodic question-response delivery sweep completed");
            }
          })
          .catch((err) => {
            logger.error({ err }, "periodic question-response delivery sweep failed");
          }));

        if (heartbeatSchedulerStopped) return;
        if (!(await heartbeat.resolveSchedulingSuppression()).suppressed) {
          // GRE-181: the silent-run stop runs on its own every tick, so a slow
          // recovery chain below cannot delay it. Single-flight: a sweep that
          // outlasts a tick is not started twice.
          if (!silentRunStopInFlight) {
            silentRunStopInFlight = true;
            trackHeartbeatSchedulerWork(heartbeat
              .stopSilentRuns()
              .then((stops) => {
                if (stops.stopped > 0 || stops.heldRetries.released > 0 || stops.heldRetries.escalated > 0) {
                  logger.warn({ ...stops }, "periodic silent-run watchdog stopped runs or released held retries");
                }
              })
              .catch((err) => {
                logger.error({ err }, "periodic silent-run watchdog failed");
              })
              .finally(() => {
                silentRunStopInFlight = false;
              }));
          }
          // Periodically reap orphaned runs (5-min staleness threshold) and make sure
          // persisted queued work is still being driven forward.
          runPeriodicRecovery(() => heartbeat
            .reapOrphanedRuns({ staleThresholdMs: 5 * 60 * 1000 })
            .then(() => heartbeat.promoteDueScheduledRetries())
            .then(async (promotion) => {
              await heartbeat.resumeQueuedRuns();
              if (sessionGoalRecoveryDeferred) {
                await recoverSessionGoals("deferred");
                sessionGoalRecoveryDeferred = false;
              }
              const reconciled = await heartbeat.reconcileStrandedAssignedIssues();
              if (
                promotion.promoted > 0 ||
                reconciled.assignmentDispatched > 0 ||
                reconciled.dispatchRequeued > 0 ||
                reconciled.continuationRequeued > 0 ||
                reconciled.successfulRunHandoffEscalated > 0 ||
                reconciled.successfulRunHandoffRetried > 0 ||
                reconciled.escalated > 0
              ) {
                logger.warn(
                  { promotedScheduledRetries: promotion.promoted, promotedScheduledRetryRunIds: promotion.runIds, ...reconciled },
                  "periodic heartbeat recovery changed assigned issue state",
                );
              }
            })
            .then(async () => {
              const reconciled = await heartbeat.reconcileResolvedDependencyWakes();
              if (reconciled.healed > 0) {
                logger.warn({ ...reconciled }, "periodic dependency-wake reconciliation restored task execution paths");
              }
            })
            .then(async () => {
              const reconciled = await heartbeat.reconcileTaskWatchdogs();
              if (reconciled.triggered > 0) {
                logger.warn({ ...reconciled }, "periodic task-watchdog reconciliation triggered watchdog work");
              }
            })
            .then(async () => {
              const reconciled = await heartbeat.reconcileOverdueHumanWaits();
              if (reconciled.issueIds.length > 0) {
                logger.info({ ...reconciled }, "periodic 24h human-wait sweep woke assignees to re-check");
              }
            })
            .then(async () => {
              const reconciled = await heartbeat.reconcileWaitingDatesPassed();
              if (reconciled.issueIds.length > 0) {
                logger.info({ ...reconciled }, "periodic waiting-date sweep woke assignees whose expected date passed");
              }
            })
            .then(async () => {
              const reconciled = await heartbeat.reconcileStaleAgentQuestions();
              if (reconciled.issueIds.length > 0) {
                logger.info({ ...reconciled }, "periodic unanswered agent-question sweep woke askers or their managers");
              }
            })
            .then(async () => {
              // A failure here must not skip the run-output watchdog and stale-lock sweep below.
              try {
                const reconciled = await heartbeat.reconcileAnsweredCardBlocks();
                if (reconciled.issueIds.length > 0) {
                  logger.warn({ ...reconciled }, "periodic answered-card sweep freed tasks still blocked on an answered card");
                }
              } catch (err) {
                logger.error({ err }, "periodic answered-card sweep failed; continuing recovery");
              }
            })
            .then(async () => {
              const scanned = await heartbeat.scanSilentActiveRuns({ skipSilentStops: true });
              if (scanned.created > 0 || scanned.escalated > 0) {
                logger.warn({ ...scanned }, "periodic active-run output watchdog created review work");
              }
            })
            .then(async () => {
              const swept = await heartbeat.sweepStaleIssueLocks();
              if (swept.cleared > 0) {
                logger.warn({ ...swept }, "periodic stale-lock sweeper cleared issue locks");
              }
            })
            .catch((err) => {
              logger.error({ err }, "periodic heartbeat recovery failed");
            }));
        }
      })().catch((err) => {
        logger.error({ err }, "heartbeat scheduler tick failed");
      }));
    });
  } else {
    // The heartbeat scheduler is disabled, but the orphan-sandbox cleanup sweep
    // is still required. A failed acquire can leak a paid provider sandbox, so
    // this path retries the teardown at startup and on the interval, exactly as
    // the enabled path does.
    await runEnvironmentLeaseCleanupSweep(0);
    startHeartbeatSchedulerInterval(() => {
      scheduleExternalObjectRefreshSweep(new Date());
      scheduleEnvironmentLeaseCleanupSweep();
      scheduleGitHubConnectionEventPoll();
      scheduleGitHubConnectionContinuitySweep();
    });
  }
  
  /** How often new decisions are checked for phone notifications. */
  const DECISION_PUSH_INTERVAL_MS = 60_000;
  // Phone notifications for new decisions (Web Push). Each round only acts for
  // users who turned notifications on, so it costs nothing until someone does.
  // A self-rescheduling timer: a slow round never overlaps the next.
  const decisionPushes = pushNotificationService(db as any);
  const morningSummaries = morningSummaryService(db as any);
  const weeklyReports = weeklyReportService(db as any);
  let decisionPushTimer: ReturnType<typeof setTimeout> | null = null;
  let decisionPushStopped = false;
  const scheduleDecisionPushRound = () => {
    if (decisionPushStopped) return;
    decisionPushTimer = setTimeout(() => {
      void decisionPushes
        .notifyNewDecisions()
        .catch((err) => logger.warn({ err }, "decision push round failed"))
        // The morning summary rides the same round: each person's chosen hour, once a day.
        .then(() => morningSummaries.sendDue(decisionPushes.deliver))
        .catch((err) => logger.warn({ err }, "morning summary round failed"))
        // The evening wrap-up, for people who chose it, at their evening hour.
        .then(() => morningSummaries.sendEveningDue(decisionPushes.deliver))
        .catch((err) => logger.warn({ err }, "evening wrap-up round failed"))
        // The weekly report goes on Monday at the same hour, for people who chose it.
        .then(() => weeklyReports.sendDue(decisionPushes.deliver))
        .catch((err) => logger.warn({ err }, "weekly report round failed"))
        .finally(scheduleDecisionPushRound);
    }, DECISION_PUSH_INTERVAL_MS);
    decisionPushTimer.unref?.();
  };
  scheduleDecisionPushRound();

  /** How often newly uploaded files are read so search can find their words. */
  const FILE_TEXT_INTERVAL_MS = 60_000;
  // Reads a few unread files per round (PDF, Word, text); no outside service.
  const fileTexts = assetTextIndexService(db as any, storageService);
  const scheduleFileTextRound = () => {
    const timer = setTimeout(() => {
      void fileTexts
        .sweep()
        .catch((err) => logger.warn({ err }, "file text round failed"))
        .finally(scheduleFileTextRound);
    }, FILE_TEXT_INTERVAL_MS);
    timer.unref?.();
  };
  scheduleFileTextRound();

  /** How often the nightly digest checks whether yesterday (UTC) still needs one. */
  const AGENT_DAILY_DIGEST_INTERVAL_MS = 10 * 60_000;
  // The nightly digest of what each agent did, with cost, for the lead agent.
  // Each round stores yesterday's digest for every company that has none yet,
  // so it goes out shortly after midnight UTC, once: the stored row per company
  // and day is the marker, so a restart never sends it twice. It writes a
  // document and wakes no one.
  const agentDailyDigests = agentDailyDigestService(db as any);
  let agentDailyDigestTimer: ReturnType<typeof setTimeout> | null = null;
  let agentDailyDigestStopped = false;
  const scheduleAgentDailyDigestRound = (delayMs = AGENT_DAILY_DIGEST_INTERVAL_MS) => {
    if (agentDailyDigestStopped) return;
    agentDailyDigestTimer = setTimeout(() => {
      void agentDailyDigests
        .runDue()
        .then((result) => {
          if (result.delivered > 0 || result.skipped > 0) logger.info(result, "nightly agent digests stored");
        })
        .catch((err) => logger.warn({ err }, "nightly agent digest round failed"))
        .finally(() => scheduleAgentDailyDigestRound());
    }, delayMs);
    agentDailyDigestTimer.unref?.();
  };
  scheduleAgentDailyDigestRound(60_000);

  // The lead agent's "Keep people posted" routine (John, 6 Dec 2026): made
  // once per company, shortly after start. Archiving it turns it off for good.
  const agentMessageRoutineTimer = setTimeout(() => {
    void ensureAgentMessageRoutines(db as any)
      .then((created) => {
        if (created > 0) logger.info({ created }, "created Keep people posted routines");
      })
      .catch((err) => logger.warn({ err }, "could not create Keep people posted routines"))
      // Night shift (ideas lab, 11 Dec 2026): Everest preps the day before people wake.
      .then(() => ensureNightShiftRoutines(db as any))
      .then((created) => {
        if (created) logger.info({ created }, "created Night shift routines");
      })
      .catch((err) => logger.warn({ err }, "could not create Night shift routines"));
  }, 90_000);
  agentMessageRoutineTimer.unref?.();

  // Reminders and follow-ups agents scheduled (John, 11 Dec 2026): sent when due.
  // A self-scheduling timer, so startup's own intervals are left as they were.
  let scheduledAgentMessages: ReturnType<typeof agentMessageService> | null = null;
  const sendScheduledAgentMessages = () => {
    const timer = setTimeout(() => {
      void Promise.resolve()
        .then(() => (scheduledAgentMessages ??= agentMessageService(db as any)).sendDueScheduled())
        .then((sent) => {
          if (sent > 0) logger.info({ sent }, "sent scheduled agent messages");
        })
        // New approvals go to the approver's phone straight away (John, 12 Dec 2026).
        .then(() => scheduledAgentMessages!.sendNewApprovalsToPhones())
        .then((sent) => {
          if (sent > 0) logger.info({ sent }, "sent new approvals to phones");
        })
        .catch((err) => logger.warn({ err }, "could not send scheduled agent messages"))
        .finally(sendScheduledAgentMessages);
    }, 30_000);
    timer.unref?.();
  };
  sendScheduledAgentMessages();

  // Watches (ideas lab, 11 Dec 2026): cheap checks agents set ("tell me when
  // Ben replies"); an agent is woken, or a person messaged, only on a change.
  if (heartbeat) {
    const watches = agentWatchService(db as any, { heartbeat });
    // Speed to lead: a fresh website enquiry wakes the lead agent within a minute.
    const speedToLead = speedToLeadService(db as any, { heartbeat });
    const decisions = agentDecisionService(db as any);
    const meetings = meetingAutopilotService(db as any, { heartbeat });
    // A self-scheduling timeout, not setInterval: each pass waits for the last
    // to finish, and the startup tests keep their hold on the scheduler interval.
    const scheduleWatchSweep = () => {
      const timer = setTimeout(runWatchSweep, 60_000);
      timer.unref?.();
    };
    const runWatchSweep = () => {
      void watches
        .sweep()
        .then((tally) => {
          if (tally.fired) logger.info({ tally }, "watches fired");
        })
        .then(() => speedToLead.sweep())
        .then((woken) => {
          if (woken) logger.info({ woken }, "speed to lead: lead agent woken for new enquiries");
        })
        // Decision journal: "a month ago you decided X; how did it turn out?"
        .then(() => decisions.sweep())
        .then((tally) => {
          if (tally.asked || tally.failed) logger.info({ tally }, "decision check-ins sent");
        })
        // Meeting autopilot: a brief before each meeting, the follow-up after it.
        .then(() => meetings.sweep())
        .then((tally) => {
          if (tally.briefs || tally.followUps || tally.failed) logger.info({ tally }, "meeting autopilot");
        })
        .catch((err) => logger.warn({ err }, "watch sweep failed"))
        .finally(scheduleWatchSweep);
    };
    scheduleWatchSweep();
  }

  if (config.databaseBackupEnabled) {
    const backupIntervalMs = config.databaseBackupIntervalMinutes * 60 * 1000;

    logger.info(
      {
        intervalMinutes: config.databaseBackupIntervalMinutes,
        retentionSource: "instance-settings-db",
        backupDir: config.databaseBackupDir,
      },
      "Automatic database backups enabled",
    );
    setInterval(() => {
      void runServerDatabaseBackup("scheduled").catch(() => {
        // runServerDatabaseBackup already logs the failure with context.
      });
    }, backupIntervalMs);
  }
  
  // Wait for external adapters to finish loading before accepting requests.
  // Without this, adapter type validation (assertKnownAdapterType) would
  // reject valid external adapter types during the startup loading window.
  const { waitForExternalAdapters } = await import("./adapters/registry.js");
  await waitForExternalAdapters();

  // Reconcile the agent-creation picker to the declaratively-configured adapter
  // set (GSAM_ADAPTERS). Must run after external adapters are loaded so the
  // known-adapter list is complete. Fail loud on misconfig (a declared adapter
  // with no implementation), consistent with the execution-policy bootstrap:
  // log the structured error, then rethrow to fail startup.
  try {
    reconcileAdapterAvailability(parseAdapterRegistryEnv());
  } catch (err) {
    logger.error({ err }, "failed to reconcile adapter availability from GSAM_ADAPTERS");
    throw err;
  }

  // GSAM for Mac (P1): owner and operator set-up, and check-ins to the hub. Only when the app activated a licence.
  const stopFleetSpoke = startFleetSpoke({
    db: db as any,
    instanceRoot: resolvePaperclipInstanceRoot(),
    port: listenPort,
    backupDir: config.databaseBackupDir,
    appVersion: serverVersion,
  });

  setStartupRecoveryPhase("ready");
  logger.info(`Server startup recovery complete on ${config.host}:${listenPort}`);
  void systemdNotify(["--ready", `--status=Listening on ${config.host}:${listenPort}`]).then((notified) => {
    if (notified) logger.info("Notified systemd that GS Agentic Manager is ready");
  });
  if (process.env.GSAM_OPEN_ON_LISTEN === "true") {
    const openHost = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
    const boardUrl = `http://${openHost.includes(":") ? `[${openHost}]` : openHost}:${listenPort}`;
    const operator = config.deploymentMode === "local_trusted" ? localOperatorCredential() : null;
    let url = boardUrl;
    try {
      if (operator?.required) url = operator.signInUrl(boardUrl);
    } catch (err) {
      logger.warn({ err }, "Could not make a board sign-in link; run `gsam open` to sign in");
    }
    void import("open")
      .then((mod) => mod.default(url))
      .then(() => {
        logger.info(`Opened browser at ${boardUrl}`);
      })
      .catch((err) => {
        logger.warn({ err, url: boardUrl }, "Failed to open browser on startup");
      });
  }
  printStartupBanner({
    bind: config.bind,
    host: config.host,
    deploymentMode: config.deploymentMode,
        deploymentExposure: config.deploymentExposure,
        authReady,
        requestedPort: requestedListenPort,
        listenPort,
        uiMode,
        db: startupDbInfo,
        migrationSummary,
        heartbeatSchedulerEnabled: config.heartbeatSchedulerEnabled,
        heartbeatSchedulerIntervalMs: config.heartbeatSchedulerIntervalMs,
        databaseBackupEnabled: config.databaseBackupEnabled,
        databaseBackupIntervalMinutes: config.databaseBackupIntervalMinutes,
        databaseBackupRetentionDays: config.databaseBackupRetentionDays,
        databaseBackupDir: config.databaseBackupDir,
  });
  if (config.deploymentMode === "local_trusted" && localOperatorCredential().required
    && process.env.GSAM_OPEN_ON_LISTEN !== "true") {
    console.log("  Open the board from this computer with `gsam open`.");
  }
  const boardClaimUrl = getBoardClaimWarningUrl(config.host, listenPort);
  if (boardClaimUrl) {
    const red = "\x1b[41m\x1b[30m";
    const yellow = "\x1b[33m";
    const reset = "\x1b[0m";
    console.log(
      [
        `${red}  BOARD CLAIM REQUIRED  ${reset}`,
        `${yellow}This instance was previously local_trusted and still has local-board as the only admin.${reset}`,
        `${yellow}Sign in with a real user and open this one-time URL to claim ownership:${reset}`,
        `${yellow}${boardClaimUrl}${reset}`,
        `${yellow}If you are connecting over Tailscale, replace the host in this URL with your Tailscale IP/MagicDNS name.${reset}`,
      ].join("\n"),
    );
  }
  
  const shutdown = async (
    signal: "SIGINT" | "SIGTERM",
    exitProcess: boolean,
  ) => {
    await systemdNotify(["--stopping", `--status=Stopping after ${signal}`]);
    heartbeatSchedulerStopped = true;
    clearInterval(executionControlInterval);
    entitlementRuntime?.stop();
    stopFleetSpoke?.();
    decisionPushStopped = true;
    if (decisionPushTimer) clearTimeout(decisionPushTimer);
    agentDailyDigestStopped = true;
    if (agentDailyDigestTimer) clearTimeout(agentDailyDigestTimer);
    if (heartbeatSchedulerInterval) {
      clearInterval(heartbeatSchedulerInterval);
      heartbeatSchedulerInterval = null;
    }

    const heartbeatShutdown = await coordinateHeartbeatSchedulerShutdown({
      signal,
      prepareHotRestartShutdown,
      waitForHeartbeatSchedulerIdle,
    });
    const skipHeartbeatDrain = heartbeatShutdown.hotRestart?.skipDrain === true;
    const selectiveDrainRunIds = heartbeatShutdown.hotRestart?.drainRunIds ?? null;
    if (skipHeartbeatDrain) {
      logger.info(
        { signal, hotRestart: heartbeatShutdown.hotRestart },
        "hot-restart shutdown prepared after scheduler quiescence; skipping graceful run drain",
      );
    } else if (heartbeatShutdown.preparationError) {
      logger.error(
        { err: heartbeatShutdown.preparationError, signal },
        "hot-restart shutdown preparation failed; falling back to graceful heartbeat run drain",
      );
    }

    const telemetryClient = getTelemetryClient();
    if (telemetryClient) {
      telemetryClient.stop();
      await telemetryClient.flush();
    }

    if (!skipHeartbeatDrain && drainHeartbeatRunsForShutdown) {
      try {
        const drain = await drainHeartbeatRunsForShutdown(signal, selectiveDrainRunIds);
        logger.info({ signal, drain }, "graceful heartbeat run drain complete");
      } catch (err) {
        logger.error({ err, signal }, "graceful heartbeat run drain failed");
      }
    }

    if (!skipHeartbeatDrain) {
      await drainRunExecutionFinalizersForShutdown({
        signal,
        drain: drainHeartbeatExecutionFinalizers,
        log: logger,
      });
    }

    // Whatever the drain did not finalize (timed-out runs, the hot-restart
    // skip path) still has a local-only tail when the in-flight run-log
    // mirror is enabled; upload those tails now so an orderly restart
    // never loses run output. No-op when the mirror is off.
    try {
      await flushInFlightRunLogMirrors();
    } catch (err) {
      logger.error({ err, signal }, "run-log in-flight mirror flush failed");
    }

    const appShutdown = (app as { locals?: { paperclipShutdown?: () => Promise<void> } }).locals
      ?.paperclipShutdown;
    const stopEmbeddedPostgres = embeddedPostgres && embeddedPostgresStartedByThisProcess
      ? () => embeddedPostgresSupervisor?.shutdown() ?? embeddedPostgres!.stop()
      : null;

    // Await the ordered application teardown before the process exits. A live
    // setup-token login session must stop and release its sandbox lease before
    // the database and the provider stop, so an orderly shutdown never leaves a
    // sandbox lease or confidential login state alive past the process exit.
    // The HTTP listener closes first, while every service is still up, so a
    // request in flight is drained against a working server and none reaches
    // a route once the pool is gone; the programmatic close below then finds
    // the listener already closed and skips.
    await finalizeServerShutdown({
      signal,
      shutdownAppServices: appShutdown,
      closeHttpListener: () =>
        closeHttpListenerForShutdown({ server, signal, log: logger }),
      drainPendingRunFailureReports: waitForPendingRunFailureReports,
      closeDatabase: closeDatabaseClients,
      stopEmbeddedPostgres,
      shutdownInstrumentation,
      shutdownSentry,
      log: logger,
    });

    if (!exitProcess && server.listening) {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      });
    }

    if (exitProcess) process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT", true);
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM", true);
  });

  return {
    server,
    host: config.host,
    listenPort,
    apiUrl: configuredApiUrl,
    databaseUrl: activeDatabaseConnectionString,
    shutdown: (signal = "SIGTERM") => shutdown(signal, false),
  };
  } catch (error) {
    if (startupListenerBound) {
      await new Promise<void>((resolveClose) => {
        try {
          server.close((closeError?: Error) => {
            if (
              closeError &&
              (closeError as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING"
            ) {
              logger.error(
                { err: closeError },
                "failed to close HTTP listener after startup failure",
              );
            }
            resolveClose();
          });
        } catch (closeError) {
          logger.error(
            { err: closeError },
            "failed to close HTTP listener after startup failure",
          );
          resolveClose();
        }
      });
    }
    throw error;
  }
}

function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(resolve(entry)).href === metaUrl;
  } catch {
    return false;
  }
}

if (isMainModule(import.meta.url)) {
  // Run directly from an agent's shell (`pnpm dev:server`), not through the dev
  // runner or `gsam run`, which already did this: drop the run's identity,
  // credentials and context, keep its run id, apply GSAM_SANDBOX_* overrides
  // (packages/shared/src/agent-run-env.ts). After the dev runner it only keeps
  // what the runner set on purpose, and logs nothing.
  const agentRunScrubLine = describeAgentRunEnvScrub(scrubAgentRunEnvForServer(process.env));
  if (agentRunScrubLine) logger.info(agentRunScrubLine);
  void startServer().catch(async (err) => {
    logger.error({ err }, "GS Agentic Manager server failed to start");
    // Supervised-transient refusals in managed-cloud deployments are an
    // expected provisioning phase (see startup-refusals.ts) — they log
    // and exit nonzero but do not page Sentry.
    if (shouldReportStartupFailure(err)) {
      captureException(err);
    }
    await shutdownSentry();
    process.exit(1);
  });
}
