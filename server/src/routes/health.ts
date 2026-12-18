import { supportsLocalAiLogin } from "../services/local-ai-login-policy.js";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { localOperatorCredential } from "../middleware/local-operator-credential.js";
import { Router } from "express";
import type { Db } from "@greatstone/db";
import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { heartbeatRuns, instanceUserRoles, invites } from "@greatstone/db";
import type { DeploymentExposure, DeploymentMode } from "@greatstone/shared";
import {
  readPersistedDevServerStatus,
  removeDevServerRestartRequest,
  toDevServerHealthStatus,
  writeDevServerRestartRequest,
} from "../dev-server-status.js";
import { logger } from "../middleware/logger.js";
import {
  describeAgentSecretShieldWarning,
  resolveAgentSecretShield,
  type AgentSecretShieldStatus,
} from "@greatstone/adapter-utils/local-process-sandbox";
import { getServerInfoSnapshot, type ServerInfoSnapshot } from "../server-info.js";
import {
  getCloudStackContext,
  isCloudManagedInstance,
  type CloudInstanceEnv,
} from "../services/cloud-instance.js";
import { getCloudRuntimeIdentity } from "../services/cloud-runtime-identity.js";
import { getHiddenSettings } from "../services/settings-visibility.js";
import { getPartnerBranding } from "../services/partner-branding.js";
import { serviceHoldHealth } from "../services/service-hold.js";
import {
  inspectDatabaseBackupHealth,
  type DatabaseBackupHealthStatus,
  type DatabaseBackupHealthWarning,
  type InspectDatabaseBackupHealthOptions,
} from "../services/database-backup-health.js";
import {
  createCachedLiveBackupHealth,
  type InspectLiveBackupHealthOptions,
  type LiveBackupHealthStatus,
  type LiveBackupHealthWarning,
} from "../services/live-backup-health.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { inspectRuntimeExposurePortRange } from "../services/runtime-exposure-port-range-health.js";
import { isManagedWorkspaceInstance, resolveWorkspaceReadiness } from "../services/workspace-readiness.js";
import {
  resolveWorkspaceReadinessLocalToken,
  WORKSPACE_READINESS_TOKEN_HEADER,
  WORKSPACE_READINESS_USER_EMAIL_HEADER,
  WORKSPACE_READINESS_USER_ID_HEADER,
} from "../auth/workspace-login-handoff.js";
import { serverVersion } from "../version.js";
import { isReleaseRef, liveReleaseService } from "../services/live-release.js";
import { getStartupRecoveryState } from "../startup-recovery-state.js";
import { nativeRestartRecoverySummary } from "../services/native-runtime/native-restart-recovery.js";
import {
  removeHotRestartIntent,
  writeHotRestartIntent,
} from "../services/hot-restart.js";

function shouldExposeFullHealthDetails(
  actorType: "none" | "board" | "agent" | null | undefined,
  deploymentMode: DeploymentMode,
) {
  if (deploymentMode !== "authenticated") return true;
  return actorType === "board" || actorType === "agent";
}

function matchesSharedToken(expectedToken: string | undefined | null, providedToken: string | undefined) {
  const expectedValue = expectedToken?.trim();
  const token = providedToken?.trim();
  if (!expectedValue || !token) return false;

  const expected = Buffer.from(expectedValue);
  const provided = Buffer.from(token);
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

function hasDevServerStatusToken(providedToken: string | undefined) {
  return matchesSharedToken(process.env.GSAM_DEV_SERVER_STATUS_TOKEN, providedToken);
}

/**
 * Whether the caller may read this instance's workspace readiness.
 *
 * A managed workspace runs in `authenticated` mode, so its own control plane has
 * no board session against it. The runtime injects a derived probe token into the
 * guest and presents it here — the same shared-secret shape the dev-server
 * supervisor already uses, and never a browser-supplied identity header.
 */
function hasWorkspaceReadinessToken(providedToken: string | undefined) {
  return matchesSharedToken(resolveWorkspaceReadinessLocalToken(), providedToken);
}

function redactedDatabaseBackupWarning(warning: DatabaseBackupHealthWarning): DatabaseBackupHealthWarning {
  const messages: Record<DatabaseBackupHealthWarning["code"], string> = {
    database_backup_check_failed: "Database backup health check failed.",
    database_backup_last_failure: "Database backup failure marker is present.",
    database_backup_missing: "No recent database backup was found.",
    database_backup_stale: "Latest database backup is stale.",
  };
  return {
    code: warning.code,
    message: messages[warning.code],
  };
}

function redactedDatabaseBackupHealth(databaseBackup: DatabaseBackupHealthStatus) {
  return {
    enabled: databaseBackup.enabled,
    status: databaseBackup.status,
    warnings: databaseBackup.warnings.map(redactedDatabaseBackupWarning),
  };
}

function redactedLiveBackupWarning(warning: LiveBackupHealthWarning): LiveBackupHealthWarning {
  const messages: Record<LiveBackupHealthWarning["code"], string> = {
    live_backup_check_failed: "Nightly backup health check failed.",
    live_backup_last_run_failed: "Last nightly backup run had a failure.",
    live_backup_dump_missing: "No nightly database dump was found.",
    live_backup_dump_stale: "Newest nightly database dump is stale.",
    live_backup_files_missing: "No nightly uploaded files archive was found.",
    live_backup_files_stale: "Newest nightly uploaded files archive is stale.",
    live_backup_secrets_key_missing: "No nightly secrets key archive was found.",
    live_backup_secrets_key_stale: "Newest nightly secrets key archive is stale.",
    live_backup_offsite_missing: "No off-machine backup copy was found.",
    live_backup_offsite_stale: "Last off-machine backup copy is stale.",
  };
  return { code: warning.code, message: messages[warning.code] };
}

function redactedLiveBackupHealth(liveBackup: LiveBackupHealthStatus) {
  return {
    status: liveBackup.status,
    warnings: liveBackup.warnings.map(redactedLiveBackupWarning),
  };
}

// GRE-1094: local agent runs fall back to unwrapped when bwrap is missing or
// broken, so the instance health check is where an operator sees it.
async function inspectAgentSandboxHealth(): Promise<{
  status: AgentSecretShieldStatus | { state: "unknown"; reason: string };
  warnings: { code: "agent_sandbox_unavailable"; message: string }[];
}> {
  try {
    const status = await resolveAgentSecretShield();
    const message = describeAgentSecretShieldWarning(status);
    return { status, warnings: message ? [{ code: "agent_sandbox_unavailable", message }] : [] };
  } catch (error) {
    logger.warn({ err: error }, "agent sandbox health probe failed");
    return { status: { state: "unknown", reason: "probe failed" }, warnings: [] };
  }
}

function getCloudHealthStatus(env: CloudInstanceEnv) {
  const context = getCloudStackContext(env);
  if (!context) return undefined;
  const runtimeIdentity = env === process.env ? getCloudRuntimeIdentity() : null;

  return {
    managed: true as const,
    managedBy: "paperclip-cloud" as const,
    stackSlug: context.stackSlug,
    cloudBaseUrl: context.cloudOrigin,
    ...(runtimeIdentity ? {
      runtimeIdentity: {
        canonicalOrigin: runtimeIdentity.canonicalOrigin,
        stackSlug: runtimeIdentity.stackSlug,
      },
    } : {}),
  };
}


// PostgreSQL reports a removed shared memory segment as `could not open shared
// memory segment "/PostgreSQL.N": No such file or directory`. On Linux,
// systemd-logind removes a user's IPC objects when their last login session
// ends (RemoveIPC=yes), which took live down on 16 Oct 2026 while the
// postmaster itself kept accepting connections. Name it, because a restart
// alone does not stop it happening again.
export const SHARED_MEMORY_LOST_HINT =
  "PostgreSQL lost its shared memory, most likely because systemd-logind removed the user's IPC objects "
  + "when their last session ended (RemoveIPC). Restart GS Agentic Manager, and run "
  + "`sudo loginctl enable-linger <user>` (or set RemoveIPC=no in /etc/systemd/logind.conf) so it does not recur.";

export function isLostSharedMemoryError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const message = current instanceof Error ? current.message : typeof current === "string" ? current : "";
    if (/shared memory segment/i.test(message)) return true;
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  return false;
}

export function healthRoutes(
  db?: Db,
  opts: {
    deploymentMode: DeploymentMode;
    deploymentExposure: DeploymentExposure;
    authReady: boolean;
    companyDeletionEnabled: boolean;
    serverInfo?: ServerInfoSnapshot;
    databaseBackupHealth?: InspectDatabaseBackupHealthOptions;
    liveBackupHealth?: Omit<InspectLiveBackupHealthOptions, "now">;
    runtimeEnv?: CloudInstanceEnv;
  } = {
    deploymentMode: "local_trusted",
    deploymentExposure: "private",
    authReady: true,
    companyDeletionEnabled: true,
  },
) {
  const router = Router();
  const inspectLiveBackup = opts.liveBackupHealth ? createCachedLiveBackupHealth(opts.liveBackupHealth) : null;

  // "Is commit X live?" (GRE-50): the commit and live-* tag this server runs,
  // the last live start it recorded, and whether ?ref= (a commit SHA or an
  // rc-*/live-* tag) is contained in the running commit (null: git cannot tell).
  router.get("/live-release", (req, res) => {
    const actorType = "actor" in req ? req.actor?.type : null;
    if (!actorType || actorType === "none") {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    if (!db) {
      res.status(404).json({ error: "live_release_unavailable" });
      return;
    }
    const ref = typeof req.query.ref === "string" ? req.query.ref.trim() : "";
    if (ref && !isReleaseRef(ref)) {
      res.status(400).json({ error: "ref must be a commit SHA (7-40 hex characters) or an rc-* / live-* tag" });
      return;
    }
    res.json(liveReleaseService(db).isLive(ref || null));
  });

  router.post("/dev-server/restart", async (req, res) => {
    const actorType = "actor" in req ? req.actor?.type : null;
    if (opts.deploymentMode === "authenticated" && actorType !== "board") {
      res.status(403).json({ error: "board_access_required" });
      return;
    }

    const persistedDevServerStatus = readPersistedDevServerStatus();
    if (!persistedDevServerStatus) {
      res.status(404).json({ error: "dev_server_supervisor_unavailable" });
      return;
    }

    const restartRequired =
      persistedDevServerStatus.dirty ||
      persistedDevServerStatus.changedPathCount > 0 ||
      persistedDevServerStatus.pendingMigrations.length > 0;
    if (!restartRequired) {
      res.status(409).json({ error: "restart_not_required" });
      return;
    }

    if (!db) {
      res.status(503).json({ error: "database_unavailable" });
      return;
    }

    const requestId = randomUUID();
    const requestedAt = new Date();
    const serverInfo = opts.serverInfo ?? getServerInfoSnapshot();
    const preflightActiveRunIds = await db
      .select({ id: heartbeatRuns.id })
      .from(heartbeatRuns)
      .where(eq(heartbeatRuns.status, "running"))
      .then((rows) => rows.map((row) => row.id));
    let intent: Awaited<ReturnType<typeof writeHotRestartIntent>> | null = null;
    try {
      intent = await writeHotRestartIntent({
        previousServerPid: process.pid,
        previousServerIdentity: serverInfo.processStartedAt,
        previousServerVersion: serverVersion,
        preflightActiveRunIds,
        recoveryRequestId: requestId,
        requestedAt,
      });
      const written = writeDevServerRestartRequest({
        requestedAt: requestedAt.toISOString(),
        reason: "manual_restart_now",
        requestId,
        mode: "hot",
        previousServerIdentity: serverInfo.processStartedAt,
      });
      if (!written) {
        throw new Error("dev_server_supervisor_unavailable");
      }
    } catch (error) {
      try {
        removeDevServerRestartRequest({ requestId });
      } catch (rollbackError) {
        logger.error(
          { err: rollbackError, requestId },
          "failed to roll back dev-server restart request",
        );
      }
      if (intent) {
        await removeHotRestartIntent(undefined, intent).catch(
          (rollbackError) => {
            logger.error(
              { err: rollbackError, requestId },
              "failed to roll back hot-restart intent",
            );
          },
        );
      }
      if (
        error instanceof Error &&
        error.message === "dev_server_supervisor_unavailable"
      ) {
        res.status(404).json({ error: "dev_server_supervisor_unavailable" });
        return;
      }
      logger.error({ err: error, requestId }, "failed to coordinate hot restart request");
      res.status(500).json({ error: "hot_restart_intent_failed" });
      return;
    }

    res.status(202).json({
      status: "restart_requested",
      requestId,
      mode: "hot",
    });
  });

  router.get("/", async (req, res) => {
    const actorType = "actor" in req ? req.actor?.type : null;
    const exposeFullDetails = shouldExposeFullHealthDetails(
      actorType,
      opts.deploymentMode,
    );
    const runtimeEnv = opts.runtimeEnv ?? process.env;
    const startupRecovery = getStartupRecoveryState();
    const healthStatus =
      startupRecovery.phase === "ready" ? "ok" : "starting";
    const cloud = getCloudHealthStatus(runtimeEnv);
    // Operator-hidden settings ride every response (like `cloud`): the list
    // holds UI surface names only, and the settings nav needs it before any
    // fuller-detail fetch. Omitted entirely when nothing is hidden, so
    // deployments without the env var keep today's byte-identical responses.
    const hiddenSettings = [...getHiddenSettings(runtimeEnv)];
    // A local board that requires the operator credential tells a browser
    // without it how to sign in, instead of failing every request.
    const operatorSignIn = opts.deploymentMode === "local_trusted" && actorType !== "board"
      && localOperatorCredential().required ? { localOperatorSignInRequired: true } : {};
    // Partner branding rides every response too, the redacted one included:
    // the sign-in page shows it before anyone is logged in. Omitted when unset.
    const branding = getPartnerBranding(runtimeEnv);
    // GSAM for Mac (P2): active, paused, stopped or subscription ended. Rides
    // every response (the redacted one too) so the full-page screen shows
    // before sign-in. Omitted on any instance that is not a Mac spoke.
    const service = serviceHoldHealth();
    // serverInfo (git SHA + process start) rides on the full-details responses
    // only, so it reaches board/agent actors in authenticated mode or any caller
    // in local_trusted dev — never anonymous authenticated callers. The
    // account drawer Server section (graduated, GRE-1623) reads it.
    const serverInfo = opts.serverInfo ?? getServerInfoSnapshot();
    // The build commit is a plain git SHA of a public repository — not a
    // secret — so it is surfaced on every response, including the redacted
    // one, unlike the fuller `serverInfo` block. Deploy tooling (and anyone)
    // can read which commit this server is running without authenticating.
    const commit = serverInfo.git.available ? serverInfo.git.fullSha : null;
    const exposeDevServerDetails =
      exposeFullDetails || hasDevServerStatusToken(req.get("x-paperclip-dev-server-status-token"));
    // Workspace readiness names the instance and execution workspace that
    // answered, so it rides the protected responses only. Public health stays
    // redacted: an anonymous caller still learns liveness and nothing else.
    const exposeWorkspaceReadiness =
      isManagedWorkspaceInstance()
      && (exposeFullDetails || hasWorkspaceReadinessToken(req.get(WORKSPACE_READINESS_TOKEN_HEADER)));
    const requestedHandoffUserId = req.get(WORKSPACE_READINESS_USER_ID_HEADER)?.trim();
    const requestedHandoffUserEmail = req.get(WORKSPACE_READINESS_USER_EMAIL_HEADER)?.trim();
    const handoffSubject = requestedHandoffUserId && requestedHandoffUserEmail
      ? { userId: requestedHandoffUserId, email: requestedHandoffUserEmail }
      : null;

    if (!db) {
      res.json(
        exposeFullDetails
          ? {
              status: healthStatus,
              version: serverVersion,
              serverVersion: serverVersion,
              commit,
              serverInfo,
              ...(cloud ? { cloud } : {}),
              ...(hiddenSettings.length ? { hiddenSettings } : {}),
              ...operatorSignIn,
              ...(branding ? { branding } : {}),
              ...(service ? { service } : {}),
            }
          : {
              status: healthStatus,
              deploymentMode: opts.deploymentMode,
              commit,
              ...(cloud ? { cloud } : {}),
              ...(hiddenSettings.length ? { hiddenSettings } : {}),
              ...operatorSignIn,
              ...(branding ? { branding } : {}),
              ...(service ? { service } : {}),
            },
      );
      return;
    }

    try {
      await db.execute(sql`SELECT 1`);
    } catch (error) {
      const sharedMemoryLost = isLostSharedMemoryError(error);
      if (sharedMemoryLost) {
        logger.error({ err: error }, SHARED_MEMORY_LOST_HINT);
      } else {
        logger.warn({ err: error }, "Health check database probe failed");
      }
      // Carry readiness on the unhealthy response too: the seed phase recorded on
      // disk is exactly what tells an operator whether this is a half-finished
      // restore or a database that died after being verified.
      const workspace = exposeWorkspaceReadiness
        ? await resolveWorkspaceReadiness({ db, handoffSubject }).catch(() => null)
        : null;
      res.status(503).json({
        status: "unhealthy",
        ...(exposeFullDetails ? { version: serverVersion, serverVersion } : {}),
        commit,
        error: "database_unreachable",
        ...(sharedMemoryLost ? { reason: "shared_memory_lost", hint: SHARED_MEMORY_LOST_HINT } : {}),
        ...(exposeFullDetails ? { serverInfo } : {}),
        ...(workspace ? { workspace } : {}),
        ...(cloud ? { cloud } : {}),
      });
      return;
    }

    let bootstrapStatus: "ready" | "bootstrap_pending" = "ready";
    let bootstrapInviteActive = false;
    // Cloud-managed instances have no first-admin concept: the control
    // plane owns identity and its trusted-header users are deliberately
    // never instance_admin, so the role-count gate below would report
    // bootstrap_pending forever and lock every managed tenant out at the
    // claim screen. Self-hosted deployments (neither canonical managed signal)
    // are unaffected.
    if (opts.deploymentMode === "authenticated" && !isCloudManagedInstance(runtimeEnv)) {
      const roleCount = await db
        .select({ count: count() })
        .from(instanceUserRoles)
        .where(sql`${instanceUserRoles.role} = 'instance_admin'`)
        .then((rows) => Number(rows[0]?.count ?? 0));
      bootstrapStatus = roleCount > 0 ? "ready" : "bootstrap_pending";

      if (bootstrapStatus === "bootstrap_pending") {
        const now = new Date();
        const inviteCount = await db
          .select({ count: count() })
          .from(invites)
          .where(
            and(
              eq(invites.inviteType, "bootstrap_ceo"),
              isNull(invites.revokedAt),
              isNull(invites.acceptedAt),
              gt(invites.expiresAt, now),
            ),
          )
          .then((rows) => Number(rows[0]?.count ?? 0));
        bootstrapInviteActive = inviteCount > 0;
      }
    }

    const persistedDevServerStatus = readPersistedDevServerStatus();
    let devServer: ReturnType<typeof toDevServerHealthStatus> | undefined;
    if (exposeDevServerDetails && persistedDevServerStatus && typeof (db as { select?: unknown }).select === "function") {
      const instanceSettings = instanceSettingsService(db);
      const experimentalSettings = await instanceSettings.getExperimental();
      const activeRunCount = await db
        .select({ count: count() })
        .from(heartbeatRuns)
        .where(inArray(heartbeatRuns.status, ["queued", "running"]))
        .then((rows) => Number(rows[0]?.count ?? 0));

      devServer = toDevServerHealthStatus(persistedDevServerStatus, {
        autoRestartEnabled: experimentalSettings.autoRestartDevServerWhenIdle ?? false,
        activeRunCount,
      });
    }

    const workspaceReadiness = exposeWorkspaceReadiness
      ? await resolveWorkspaceReadiness({ db, handoffSubject }).catch((error) => {
          logger.warn({ err: error }, "workspace readiness probe failed");
          return null;
        })
      : null;

    const databaseBackup = opts.databaseBackupHealth
      ? inspectDatabaseBackupHealth(opts.databaseBackupHealth)
      : undefined;
    const liveBackup = inspectLiveBackup?.();
    const agentSandbox = exposeFullDetails ? await inspectAgentSandboxHealth() : null;
    const runtimeExposurePorts = exposeFullDetails ? inspectRuntimeExposurePortRange() : [];
    const allWarnings = [
      ...(databaseBackup?.warnings ?? []),
      ...(liveBackup?.warnings ?? []),
      ...(agentSandbox?.warnings ?? []),
      ...runtimeExposurePorts,
    ];
    const warnings = allWarnings.length ? allWarnings : undefined;
    const nativeRecovery = exposeFullDetails
      ? await nativeRestartRecoverySummary(db).catch((error) => {
          logger.warn({ err: error }, "native recovery health summary failed");
          return {};
        })
      : undefined;

    if (!exposeFullDetails) {
      const redactedDatabaseBackup = databaseBackup ? redactedDatabaseBackupHealth(databaseBackup) : undefined;
      const redactedLiveBackup = liveBackup ? redactedLiveBackupHealth(liveBackup) : undefined;
      const redactedAllWarnings = [
        ...(redactedDatabaseBackup?.warnings ?? []),
        ...(redactedLiveBackup?.warnings ?? []),
      ];
      const redactedWarnings = redactedAllWarnings.length ? redactedAllWarnings : undefined;
      res.json({
        status: healthStatus,
        deploymentMode: opts.deploymentMode,
        deploymentExposure: opts.deploymentExposure,
        localAiLoginSupported: supportsLocalAiLogin(opts),
        commit,
        bootstrapStatus,
        bootstrapInviteActive,
        ...(redactedDatabaseBackup ? { databaseBackup: redactedDatabaseBackup } : {}),
        ...(redactedLiveBackup ? { liveBackup: redactedLiveBackup } : {}),
        ...(redactedWarnings ? { warnings: redactedWarnings } : {}),
        ...(devServer ? { devServer } : {}),
        // The local supervisor (dev-server status token) checks that a restart
        // request came from the server it is about to restart. In login mode it
        // has no board session, so without this every hot restart was dropped.
        ...(exposeDevServerDetails ? { serverInfo } : {}),
        // Token-authorized probe on an otherwise redacted response: the control
        // plane needs readiness without a board session, and nothing else about
        // this instance becomes visible.
        ...(workspaceReadiness ? { workspace: workspaceReadiness } : {}),
        ...(cloud ? { cloud } : {}),
        ...(hiddenSettings.length ? { hiddenSettings } : {}),
        ...operatorSignIn,
        ...(branding ? { branding } : {}),
        ...(service ? { service } : {}),
      });
      return;
    }

    res.json({
      status: healthStatus,
      version: serverVersion,
      serverVersion,
      commit,
      deploymentMode: opts.deploymentMode,
      deploymentExposure: opts.deploymentExposure,
        localAiLoginSupported: supportsLocalAiLogin(opts),
      authReady: opts.authReady,
      bootstrapStatus,
      bootstrapInviteActive,
      features: {
        companyDeletionEnabled: opts.companyDeletionEnabled,
      },
      serverInfo,
      startupRecovery,
      nativeRecovery,
      ...(databaseBackup ? { databaseBackup } : {}),
      ...(liveBackup ? { liveBackup } : {}),
      ...(agentSandbox ? { agentSandbox: agentSandbox.status } : {}),
      ...(warnings ? { warnings } : {}),
      ...(devServer ? { devServer } : {}),
      ...(workspaceReadiness ? { workspace: workspaceReadiness } : {}),
      ...(cloud ? { cloud } : {}),
      ...(hiddenSettings.length ? { hiddenSettings } : {}),
      ...operatorSignIn,
      ...(branding ? { branding } : {}),
      ...(service ? { service } : {}),
    });
  });

  return router;
}
