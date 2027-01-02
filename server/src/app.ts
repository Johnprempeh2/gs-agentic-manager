import { boardAuthService } from "./services/board-auth.js";
import { slackToolRoutes } from "./routes/slack-tools.js";
import { agentAvatarRoutes } from "./routes/agent-avatars.js";
import { aiConnectionRoutes } from "./routes/ai-connections.js";
import { memberTeamRoutes } from "./routes/member-teams.js";
import { projectToolRoutes } from "./routes/project-tools.js";
import { emailChannelService } from "./services/email-channels.js";
import { emailRoutes, emailWebhookRoutes } from "./routes/email.js";
import { mailboxRoutes } from "./routes/mailboxes.js";
import { inboundTaskHookRoutes } from "./routes/inbound-task-hooks.js";
import { outboundWebhookRoutes } from "./routes/outbound-webhooks.js";
import { alertRuleRoutes } from "./routes/alert-rules.js";
import { integrationKeyRoutes } from "./routes/integration-keys.js";
import { toolActionDeliveryService } from "./services/tool-action-delivery.js";
import { registerAssignedMcpGateway } from "./services/native-runtime/assigned-mcp-tools.js";
import express, { Router, type Request as ExpressRequest } from "express";
import {
  createServer as createHttpServer,
  type Server as HttpServer,
} from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { Db } from "@greatstone/db";
import {
  derivePaperclipViteHmrPort,
  type DeploymentExposure,
  type DeploymentMode,
} from "@greatstone/shared";
import type { InspectDatabaseBackupHealthOptions } from "./services/database-backup-health.js";
import type { InspectLiveBackupHealthOptions } from "./services/live-backup-health.js";
import type { StorageService } from "./storage/types.js";
import { httpLogger, errorHandler } from "./middleware/index.js";
import { qaLoginGuard } from "./middleware/qa-login-guard.js";
import { actorMiddleware } from "./middleware/auth.js";
import { projectAccessRequestHelper } from "./middleware/project-access.js";
import { localOperatorCredential } from "./middleware/local-operator-credential.js";
import { twoStepRequiredGuard } from "./auth/two-step-requirement.js";
import { boardMutationGuard } from "./middleware/board-mutation-guard.js";
import { boardQuestionRunGuard } from "./middleware/board-question-run-guard.js";
import {
  privateHostnameGuard,
  resolvePrivateHostnameAllowSet,
} from "./middleware/private-hostname-guard.js";
import { precompressedAssets } from "./middleware/precompressed-assets.js";
import { apiDefaultSecurityHeaders, securityHeaders } from "./middleware/security-headers.js";
import {
  applyTrustProxy,
  parseTrustProxyEnv,
} from "./middleware/trust-proxy.js";
import {
  IMPORT_TRANSFER_SPOOL_SWEEP_INTERVAL_MS,
  resolveDefaultImportTransferSpoolRoot,
  sweepAbandonedImportTransferSpools,
} from "./services/company-import-transfers.js";
import { companyTransferRunService } from "./services/company-transfer-runs.js";
import { healthRoutes } from "./routes/health.js";
import { fleetHubRoutes, fleetSpokeRoutes } from "./routes/fleet.js";
import { fleetBillingEventRoutes, fleetBillingHubRoutes } from "./routes/fleet-billing.js";
import {
  connectivityProbeUrlsFromEnv,
  connectivityWatcher,
  probeOutsideConnectivity,
  runAfterOutageChecks,
} from "./services/connectivity-watch.js";
import { cloudRuntimeIdentityMiddleware } from "./middleware/cloud-runtime-identity.js";
import { cloudControlMiddleware } from "./middleware/cloud-control.js";
import { memoryOnlyKeyGuard } from "./middleware/memory-only-key-guard.js";
import { memoryPublicGate } from "./middleware/memory-public-gate.js";
import { cloudRoutes } from "./routes/cloud.js";
import { companyRoutes } from "./routes/companies.js";
import { companySkillRoutes } from "./routes/company-skills.js";
import { companySkillPolicyRoutes } from "./routes/company-skill-policy.js";
import { inboxAgentPolicyRoutes } from "./routes/inbox-agent-policy.js";
import { builtInAgentRoutes } from "./routes/built-in-agents.js";
import { folderRoutes } from "./routes/folders.js";
import { summarySlotRoutes } from "./routes/summary-slots.js";
import { releaseRoutes } from "./routes/releases.js";
import { releasesFloorRoutes } from "./routes/releases-floor.js";
import { clientVersionRoutes } from "./routes/client-version.js";
import { statusCardRoutes } from "./routes/status-cards.js";
import { websiteRoutes } from "./routes/website.js";
import { gsamServedOrigins, websiteModuleRoutes } from "./routes/website-module.js";
import { websiteFeaturesRoutes } from "./routes/website-features.js";
import { websiteDataBridgeRoutes } from "./routes/website-data-bridge.js";
import { websiteBridgeInboundRoutes, websiteDeepDiveSyncRoutes } from "./routes/website-deep-dive-sync.js";
import { websiteDataBridgeService } from "./services/website/data-bridge.js";
import { startWebsiteEnquiryScheduler, type WebsiteEnquiryReader } from "./services/website/enquiries.js";
import { startWebsiteActivityScheduler } from "./services/website/activity.js";
import { interviewBridgeFromEnv } from "./services/website/interview-bridge.js";
import { startInterviewWithdrawalPromptScheduler } from "./services/deep-dive-interview-withdrawal-prompts.js";
import { websiteEnquiryPipedriveCopy } from "./services/website/enquiry-pipedrive.js";
import { registerWebsitePublishStarter } from "./services/website/publish-approval.js";
import { websitePublishStarter } from "./services/website/publish.js";
import { intelligenceRoutes } from "./routes/intelligence.js";
import { voiceCallRoutes } from "./routes/voice-calls.js";
import { instanceSettingsService } from "./services/instance-settings.js";
import { resolveVoiceCallSettings, speechClientFor } from "./services/voice-calls/calls.js";
import { synthesizeVoiceNote } from "./services/voice-calls/voice-notes.js";
import { claudeSpokenRewriteRunner, rewriteForSpeech } from "./services/voice-calls/spoken-rewrite.js";
import { teamChatRoutes } from "./routes/team-chats.js";
import { chatRoutes } from "./routes/chats.js";
import { agentMessageRoutes } from "./routes/agent-messages.js";
import { agentWatchRoutes } from "./routes/agent-watches.js";
import { agentDecisionRoutes } from "./routes/agent-decisions.js";
import { claudeWakeRoutes } from "./routes/claude-wake.js";
import { personCalendarRoutes } from "./routes/person-calendars.js";
import { agentChartRoutes } from "./routes/agent-charts.js";
import { missionRoutes } from "./routes/missions.js";
import { standingOrderRoutes } from "./routes/standing-orders.js";
import { teamsCatalogRoutes } from "./routes/teams-catalog.js";
import { agentRoutes } from "./routes/agents.js";
import type { SetupTokenSessionService } from "./services/setup-token-session.js";
import {
  buildSetupTokenLoginTransport,
  createProductionSetupTokenSandboxProvider,
  createProductionSetupTokenCleanupStore,
  createSetupTokenSecretWriter,
  createWorkerBoundLoginPtyOpener,
} from "./services/setup-token-transport-binding.js";
import { environmentService } from "./services/environments.js";
import { environmentRuntimeService } from "./services/environment-runtime.js";
import { projectRoutes } from "./routes/projects.js";
import { issueRoutes } from "./routes/issues.js";
import { issueTreeControlRoutes } from "./routes/issue-tree-control.js";
import { issueTablingRoutes } from "./routes/issue-tabling.js";
import { deliverableRoutes } from "./routes/deliverables.js";
import { caseRoutes } from "./routes/cases.js";
import { deepDiveFindingsRoutes } from "./routes/deep-dive-findings.js";
import { deepDiveSessionsRoutes } from "./routes/deep-dive-sessions.js";
import { deepDiveInterviewsRoutes } from "./routes/deep-dive-interviews.js";
import { deepDiveBoardsRoutes } from "./routes/deep-dive-boards.js";
import { deepDiveOpportunitiesRoutes } from "./routes/deep-dive-opportunities.js";
import { deepDiveTraceabilityRoutes } from "./routes/deep-dive-traceability.js";
import { deepDiveOverviewRoutes } from "./routes/deep-dive-overview.js";
import { deepDiveDraftsRoutes } from "./routes/deep-dive-drafts.js";
import { fileResourceRoutes } from "./routes/file-resources.js";
import { routineRoutes } from "./routes/routines.js";
import { pipelineRoutes } from "./routes/pipelines.js";
import { clientAcceptancePublicRoutes } from "./routes/client-acceptance-public.js";
import { clientDeliverablePublicRoutes, clientPublicationRoutes } from "./routes/client-publications.js";
import { crmSyncRoutes } from "./routes/crm-sync.js";
import { organisationRoutes } from "./routes/organisations.js";
import { startCrmSyncScheduler } from "./services/crm-sync-runner.js";
import { environmentRoutes } from "./routes/environments.js";
import { executionWorkspaceRoutes } from "./routes/execution-workspaces.js";
import { goalRoutes } from "./routes/goals.js";
import { strategyBoardRoutes } from "./routes/strategy-board.js";
import { workflowTemplateRoutes } from "./routes/workflow-templates.js";
import { agentTeamRoutes } from "./routes/agent-teams.js";
import { memoryRoutes } from "./routes/memory.js";
import { memoryToolRoutes } from "./routes/memory-tools.js";
import { memoryConnectionRoutes } from "./routes/memory-connections.js";
import { memoryMcpAuthChallenge, memoryOAuthConsentRoutes, memoryOAuthRoutes } from "./routes/memory-oauth.js";
import { memoryStewardRoutes } from "./routes/memory-steward.js";
import { memoryEngineFromGatewayConfig } from "./services/memory-gateway/hindsight.js";
import { onboardingSeedRoutes } from "./routes/onboarding-seed.js";
import { boardChatRoutes } from "./routes/board-chat.js";
import { approvalRoutes } from "./routes/approvals.js";
import { secretRoutes } from "./routes/secrets.js";
import { toolAccessRoutes } from "./routes/tool-access.js";
import {
  chatChannelRoutes,
  chatWebhookRoutes,
} from "./routes/chat-channels.js";
import { smokeLabRoutes } from "./routes/smoke-lab.js";
import { costRoutes } from "./routes/costs.js";
import { activityRoutes } from "./routes/activity.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { attentionRoutes } from "./routes/attention.js";
import { decisionsFeedRoutes } from "./routes/decisions-feed.js";
import { agentWorkDigestRoutes } from "./routes/agent-work-digest.js";
import { blockedWorkRoutes } from "./routes/blocked-work.js";
import { blockCheckRoutes } from "./routes/block-check.js";
import { calendarRoutes } from "./routes/calendar.js";
import { teamScorecardRoutes } from "./routes/team-scorecard.js";
import { weeklyReportRoutes } from "./routes/weekly-report.js";
import { agentDailyDigestRoutes } from "./routes/agent-daily-digests.js";
import { recoveryHoldRoutes } from "./routes/recovery-holds.js";
import { supportRoutes } from "./routes/support.js";
import { clientSupportRoutes } from "./routes/client-support.js";
import { pushRoutes } from "./routes/push.js";
import { decisionTrainingRoutes } from "./routes/decision-training.js";
import { decisionRoutes } from "./routes/decisions.js";
import { decisionQueueRoutes } from "./routes/decision-queues.js";
import type { DecisionServiceOptions } from "./services/decisions.js";
import { userProfileRoutes } from "./routes/user-profiles.js";
import { sidebarBadgeRoutes } from "./routes/sidebar-badges.js";
import { sidebarPreferenceRoutes } from "./routes/sidebar-preferences.js";
import { announcementRoutes } from "./routes/announcements.js";
import { tourDismissalRoutes } from "./routes/tour-dismissals.js";
import { onboardingQuestRoutes } from "./routes/onboarding-quest.js";
import { serverVersion } from "./version.js";
import { resourceMembershipRoutes } from "./routes/resource-memberships.js";
import { chatPinRoutes } from "./routes/chat-pins.js";
import { inboxDismissalRoutes } from "./routes/inbox-dismissals.js";
import { issueFollowRoutes } from "./routes/issue-follows.js";
import { agentQaLoginRoutes } from "./routes/agent-qa-logins.js";
import { issueTreeRoutes } from "./routes/issue-tree.js";
import { projectTreeRoutes } from "./routes/project-tree.js";
import { instanceSettingsRoutes } from "./routes/instance-settings.js";
import { billingAccountRoutes } from "./routes/billing-account.js";
import { runAdmissionRecommendationRoutes } from "./routes/run-admission-recommendation.js";
import { openApiRoutes } from "./routes/openapi.js";
import {
  instanceDatabaseBackupRoutes,
  type InstanceDatabaseBackupService,
} from "./routes/instance-database-backups.js";
import { llmRoutes } from "./routes/llms.js";
import { authRoutes } from "./routes/auth.js";
import { releaseReauthRoutes } from "./routes/release-reauth.js";
import { releasePauseNoteRoutes } from "./routes/release-pause-notes.js";
import { assetRoutes } from "./routes/assets.js";
import { referenceRoutes } from "./routes/references.js";
import { linkRoutes } from "./routes/links.js";
import { generatedImageRoutes } from "./routes/generated-images.js";
import { generatedVideoRoutes } from "./routes/generated-videos.js";
import { motionStudyRoutes } from "./routes/motion-studies.js";
import { studioLookRoutes } from "./routes/studio-looks.js";
import { accessRoutes } from "./routes/access.js";
import { legacyBoardRoutes } from "./routes/legacy-board.js";
import { memberHandoverRoutes } from "./routes/member-handover.js";
import { pluginRoutes } from "./routes/plugins.js";
import {
  mcpGatewayProtocolRoutes,
  toolGatewayRoutes,
} from "./routes/tool-gateway.js";
import {
  connectionIntentBoardRoutes,
  runtimeConnectionIntentRoutes,
} from "./routes/connection-intents.js";
import { adapterRoutes } from "./routes/adapters.js";
import { managedAgentProfileRoutes } from "./routes/managed-agent-profiles.js";
import { remoteAgentProfileRoutes } from "./routes/remote-agent-profiles.js";
import { pluginUiStaticRoutes } from "./routes/plugin-ui-static.js";
import { readBrandedStaticIndexHtml } from "./static-index-html.js";
import { staticUiCacheControl } from "./static-ui-cache.js";
import { applyUiBranding, renderPartnerWebManifest } from "./ui-branding.js";
import { getPartnerBranding } from "./services/partner-branding.js";
import { logger } from "./middleware/logger.js";
import {
  DEFAULT_LOCAL_PLUGIN_DIR,
  pluginLoader,
  type PluginLoader,
} from "./services/plugin-loader.js";
import {
  SELF_HOSTED_AUTO_INSTALL_KEYS,
  BUNDLED_PLUGIN_CATALOG,
  ensureBundledPlugins,
  resolveBundledCatalogRoot,
  resolveBundledPluginInstalls,
} from "./services/bundled-plugins.js";
import { readDistributionPluginCatalog, distributionPluginActivationGuard } from "./services/distribution-plugin-catalog.js";
import {
  createPluginWorkerManager,
  type PluginWorkerManager,
} from "./services/plugin-worker-manager.js";
import { createPluginJobScheduler } from "./services/plugin-job-scheduler.js";
import { pluginJobStore } from "./services/plugin-job-store.js";
import { createPluginToolDispatcher } from "./services/plugin-tool-dispatcher.js";
import { createToolGatewayService } from "./services/tool-gateway.js";
import { toolAccessService } from "./services/tool-access.js";
import { chatChannelService } from "./services/chat-channels.js";
import { deliverNativeQuestionResponse } from "./services/native-runtime/native-question-bridge.js";
import { enqueueChatRunMilestones } from "./services/chat-run-publications.js";
import {
  createCoalescedAsyncTrigger,
  isChatPublicationCommitSignal,
} from "./services/chat-publication-reconciliation.js";
import { subscribeAllCompanyLiveEvents } from "./services/live-events.js";
import { heartbeatService } from "./services/heartbeat.js";
import { whatsappGroupService, whatsappGroupsConfig } from "./services/whatsapp-groups.js";
import { startWhatsAppGroupSweeper, whatsappGroupRoutes, whatsappGroupWake } from "./routes/whatsapp-groups.js";
import { pluginLifecycleManager } from "./services/plugin-lifecycle.js";
import { createPluginJobCoordinator } from "./services/plugin-job-coordinator.js";
import {
  buildHostServices,
  flushPluginLogBuffer,
} from "./services/plugin-host-services.js";
import { createPluginEventBus } from "./services/plugin-event-bus.js";
import { addActivityListener, setPluginEventBus } from "./services/activity-log.js";
import { startOutboundWebhookDispatch } from "./services/outbound-webhooks.js";
import { startAlertRuleDispatch } from "./services/alert-rules.js";
import { createPluginDevWatcher } from "./services/plugin-dev-watcher.js";
import { createPluginHostServiceCleanup } from "./services/plugin-host-service-cleanup.js";
import { pluginRegistryService } from "./services/plugin-registry.js";
import { createHostClientHandlers } from "@greatstone/plugin-sdk";
import type { BetterAuthSessionResult } from "./auth/better-auth.js";
import { createCachedViteHtmlRenderer } from "./vite-html-renderer.js";
import {
  DEFAULT_JSON_BODY_LIMIT,
  PORTABLE_JSON_BODY_LIMIT,
} from "./http/body-limits.js";
import { COMPANY_IMPORT_API_PATH } from "./routes/company-import-paths.js";
import { apiCompression } from "./middleware/api-compression.js";
import { chatWebhookBodyParser } from "./middleware/chat-webhook-body.js";
import { websitePingRoutes } from "./routes/website-ping.js";
import { createChatWebhookDiagnostics } from "./services/chat-webhook-diagnostics.js";

type UiMode = "none" | "static" | "vite-dev";
const FEEDBACK_EXPORT_FLUSH_INTERVAL_MS = 5_000;
const CHAT_PUBLICATION_FLUSH_INTERVAL_MS = 1_000;
const VITE_DEV_ASSET_PREFIXES = [
  "/@fs/",
  "/@id/",
  "/@react-refresh",
  "/@vite/",
  "/assets/",
  "/node_modules/",
  "/src/",
];
const VITE_DEV_STATIC_PATHS = new Set([
  "/apple-touch-icon.png",
  "/favicon-16x16.png",
  "/favicon-32x32.png",
  "/favicon.ico",
  "/favicon.svg",
  "/site.webmanifest",
  "/sw.js",
]);

export function isDatabaseConnectionUnavailableError(err: unknown): boolean {
  const error = err as { code?: unknown; message?: unknown; cause?: unknown };
  if (error?.code === "ECONNREFUSED") return true;
  return Boolean(
    error?.cause && isDatabaseConnectionUnavailableError(error.cause),
  );
}

export function resolveViteHmrPort(serverPort: number): number {
  return derivePaperclipViteHmrPort(serverPort);
}

export function resolveViteHmrHost(bindHost: string): string | undefined {
  const normalized = bindHost.trim().toLowerCase();
  if (
    normalized === "0.0.0.0" ||
    normalized === "::" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "localhost"
  )
    return undefined;
  return bindHost;
}

export function resolveViteHmrProtocol(
  value: string | undefined,
): "ws" | "wss" | undefined {
  if (!value) return undefined;
  if (value === "ws" || value === "wss") return value;
  throw new Error("GSAM_VITE_HMR_PROTOCOL must be ws or wss");
}

export function listenViteHmrServer(
  server: HttpServer,
  port: number,
  bindHost: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, bindHost);
  });
}

export function shouldServeViteDevHtml(req: ExpressRequest): boolean {
  const pathname = req.path;
  if (VITE_DEV_STATIC_PATHS.has(pathname)) return false;
  if (VITE_DEV_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix)))
    return false;
  return req.accepts(["html"]) === "html";
}

const NON_API_WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Agents that join $GSAM_API_URL (no /api suffix) to an API path used to get
// Express's HTML "Cannot POST /issues/..." page and could not tell what went
// wrong (GRE-9000). Writes outside /api that no route served get a JSON hint
// instead. GETs fall through untouched: the UI owns those paths.
export const nonApiWriteNotFound: express.RequestHandler = (req, res, next) => {
  if (!NON_API_WRITE_METHODS.has(req.method)) {
    next();
    return;
  }
  res.status(404).json({
    error: `Not found. API paths start with /api/ (try /api${req.path}).`,
  });
};

export function shouldEnablePrivateHostnameGuard(opts: {
  deploymentMode: DeploymentMode;
  deploymentExposure: DeploymentExposure;
}): boolean {
  return (
    opts.deploymentExposure === "private" &&
    (opts.deploymentMode === "local_trusted" ||
      opts.deploymentMode === "authenticated")
  );
}

type ChatReconciliationLane =
  | "provider runtimes"
  | "deliveries"
  | "GitHub webhook recovery"
  | "run milestones"
  | "publications"
  | "Slack file receipts"
  | "Slack session status";

/**
 * Provider recovery can wait on slow external I/O. Keep each existing durable
 * lane single-flight without making an optional provider effect suppress the
 * next publication sweep for every endpoint.
 */
export function createChatReconciliationCoordinator(input: {
  reconcileProviderRuntimes: () => Promise<unknown>;
  processPendingDeliveries: () => Promise<unknown>;
  processFailedGitHubWebhookDeliveries?: () => Promise<unknown>;
  projectRunMilestones: () => Promise<number>;
  flushPublications: () => Promise<unknown>;
  processPendingSlackFileUploadReceipts: () => Promise<unknown>;
  processPendingSlackSessionSyncs: () => Promise<unknown>;
  onError: (lane: ChatReconciliationLane, error: unknown) => void;
}) {
  let stopped = false;
  const inFlight = new Map<ChatReconciliationLane, Promise<void>>();
  const publicationReconciliation = createCoalescedAsyncTrigger({
    run: input.flushPublications,
    onError: (error) => input.onError("publications", error),
  });
  const milestoneReconciliation = createCoalescedAsyncTrigger({
    run: async () => {
      const inserted = await input.projectRunMilestones();
      // Existing final/question publications never wait on this optional
      // projection. Newly committed milestones get a bounded dispatch wake;
      // an empty/contended pass does not create a self-sustaining loop.
      if (inserted > 0) publicationReconciliation.notify();
    },
    onError: (error) => input.onError("run milestones", error),
  });
  const start = (
    lane: ChatReconciliationLane,
    task: () => Promise<unknown>,
  ) => {
    if (stopped || inFlight.has(lane)) return;
    const pending = Promise.resolve()
      .then(task)
      .then(() => undefined)
      .catch((error) => input.onError(lane, error))
      .finally(() => {
        if (inFlight.get(lane) === pending) inFlight.delete(lane);
      });
    inFlight.set(lane, pending);
  };
  return {
    reconcile() {
      if (stopped) return;
      start("provider runtimes", input.reconcileProviderRuntimes);
      start("deliveries", input.processPendingDeliveries);
      if (input.processFailedGitHubWebhookDeliveries) {
        start(
          "GitHub webhook recovery",
          input.processFailedGitHubWebhookDeliveries,
        );
      }
      milestoneReconciliation.poll();
      publicationReconciliation.poll();
      start("Slack file receipts", input.processPendingSlackFileUploadReceipts);
      start("Slack session status", input.processPendingSlackSessionSyncs);
    },
    notifyPublications() {
      milestoneReconciliation.notify();
      publicationReconciliation.notify();
    },
    stop() {
      stopped = true;
      milestoneReconciliation.stop();
      publicationReconciliation.stop();
    },
    async drain() {
      await Promise.allSettled([
        ...inFlight.values(),
        milestoneReconciliation.drain(),
      ]);
      // Projecting the final batch can notify dispatch after an earlier drain
      // would have returned. Join dispatch only after its producer has drained.
      await publicationReconciliation.drain();
    },
  };
}

export function createManagedBundledPluginWorkerRecovery(input: {
  managedBundledPluginKeys: readonly string[];
  workerManager: Pick<
    PluginWorkerManager,
    "getWorker" | "isRunning" | "stopWorker"
  >;
  getLoader: () => Pick<PluginLoader, "loadSingle"> | null;
}): (plugin: { id: string; pluginKey: string }) => Promise<boolean> {
  const recoverablePluginKeys = new Set(input.managedBundledPluginKeys);
  const inFlightStarts = new Map<string, Promise<boolean>>();

  // A failed attempt can leave behind the dead handle it registered (e.g. the
  // worker process died during initialize, which kills the process without
  // scheduling a restart). No pre-existing handle survives to a recovery
  // attempt — recovery only starts when getWorker() was empty — so discarding
  // the dead handle lets a later capability request retry instead of being
  // blocked by the handle-presence gate until the process restarts. Handles
  // in starting/running/backoff states belong to the worker manager's own
  // lifecycle and are left alone.
  const discardDeadRecoveryHandle = async (plugin: {
    id: string;
    pluginKey: string;
  }) => {
    const handle = input.workerManager.getWorker(plugin.id);
    if (!handle || (handle.status !== "crashed" && handle.status !== "stopped"))
      return;
    try {
      await input.workerManager.stopWorker(plugin.id);
    } catch (err) {
      logger.warn(
        {
          pluginId: plugin.id,
          pluginKey: plugin.pluginKey,
          err: err instanceof Error ? err.message : String(err),
        },
        "failed to discard dead plugin worker handle after recovery failure",
      );
    }
  };

  return async (plugin) => {
    if (!recoverablePluginKeys.has(plugin.pluginKey)) return false;

    const inFlight = inFlightStarts.get(plugin.id);
    if (inFlight) return inFlight;

    const startPromise = (async () => {
      if (input.workerManager.getWorker(plugin.id)) {
        return input.workerManager.isRunning(plugin.id);
      }

      const loader = input.getLoader();
      if (!loader) return false;

      try {
        const result = await loader.loadSingle(plugin.id, {
          markErrorOnFailure: false,
        });
        if (
          result.success === true ||
          input.workerManager.isRunning(plugin.id)
        ) {
          return true;
        }
        await discardDeadRecoveryHandle(plugin);
        return false;
      } catch (err) {
        logger.warn(
          {
            pluginId: plugin.id,
            pluginKey: plugin.pluginKey,
            err: err instanceof Error ? err.message : String(err),
          },
          "managed bundled plugin lazy worker recovery failed",
        );
        await discardDeadRecoveryHandle(plugin);
        throw err;
      }
    })();

    inFlightStarts.set(plugin.id, startPromise);
    try {
      return await startPromise;
    } finally {
      if (inFlightStarts.get(plugin.id) === startPromise) {
        inFlightStarts.delete(plugin.id);
      }
    }
  };
}

export async function createApp(
  db: Db,
  opts: {
    uiMode: UiMode;
    serverPort: number;
    storageService: StorageService;
    feedbackExportService?: {
      flushPendingFeedbackTraces(input?: {
        companyId?: string;
        traceId?: string;
        limit?: number;
        now?: Date;
      }): Promise<unknown>;
    };
    databaseBackupService?: InstanceDatabaseBackupService;
    databaseBackupHealth?: InspectDatabaseBackupHealthOptions;
    liveBackupHealth?: Omit<InspectLiveBackupHealthOptions, "now">;
    /** Read-only website admin bridge reader. Connected by GRE-2323. */
    websiteEnquiryReader?: WebsiteEnquiryReader;
    deploymentMode: DeploymentMode;
    deploymentExposure: DeploymentExposure;
    allowedHostnames: string[];
    bindHost: string;
    authPublicBaseUrl?: string;
    chatWebhookPublicBaseUrl?: string;
    /** Watch outside connectivity and record outages for the Inbox (GRE-999). */
    connectivityWatch?: { stateFile: string };
    authReady: boolean;
    companyDeletionEnabled: boolean;
    announcements?: { enabled: boolean; feedUrl: string };
    instanceId?: string;
    hostVersion?: string;
    localPluginDir?: string;
    pluginMigrationDb?: Db;
    pluginWorkerManager?: PluginWorkerManager;
    decisionServiceOptions: DecisionServiceOptions;
    betterAuthHandler?: express.RequestHandler;
    resolveSession?: (
      req: ExpressRequest,
    ) => Promise<BetterAuthSessionResult | null>;
    /**
     * `plugins.autoInstall` from the managed config (GSAM_MANAGED_CONFIG).
     * `null`/absent ⇒ self-hosted: only the built-in kubernetes bundle is
     * ensured, exactly as before. A managed list is resolved against the
     * bundled catalog fail-to-start (see services/bundled-plugins.ts).
     */
    managedPluginAutoInstall?: readonly string[] | null;
    /** Test override for the bundled plugin catalog root. */
    bundledPluginCatalogRoot?: string;
  },
) {
  const app = express();
  app.disable("x-powered-by");
  app.locals.paperclipDb = db;
  const captureRawBody = (
    req: express.Request,
    _res: express.Response,
    buf: Buffer,
  ) => {
    (req as unknown as { rawBody: Buffer }).rawBody = buf;
  };

  // Respect the operator's `TRUST_PROXY` env var (see middleware/trust-proxy.ts).
  // Default is unset → Express trusts nothing, which is the only safe choice
  // when the server may be reachable without a known reverse proxy in front.
  applyTrustProxy(app, parseTrustProxyEnv(process.env.TRUST_PROXY));
  app.use(securityHeaders({ publicBaseUrl: opts.authPublicBaseUrl }));
  // Budgets on the public memory address, before any key is looked up (1 Jan 2027).
  app.use(memoryPublicGate());
  app.use("/api", apiDefaultSecurityHeaders());

  app.use(
    COMPANY_IMPORT_API_PATH,
    express.json({
      limit: PORTABLE_JSON_BODY_LIMIT,
      verify: captureRawBody,
    }),
  );
  // Chat providers sign the exact request bytes. Capture every webhook media
  // type before the global JSON parser so JSON events and form-encoded action
  // callbacks are verified against the provider's original body.
  app.use(
    "/api/chat-webhooks",
    createChatWebhookDiagnostics(),
    chatWebhookBodyParser,
  );
  app.use("/api/private-chat/whatsapp-web", express.json({ limit: "24kb", verify: captureRawBody }));
  app.use(
    express.json({
      limit: DEFAULT_JSON_BODY_LIMIT,
      verify: captureRawBody,
    }),
  );
  app.use("/api", apiCompression());
  app.use(httpLogger);
  const privateHostnameGateEnabled = shouldEnablePrivateHostnameGuard({
    deploymentMode: opts.deploymentMode,
    deploymentExposure: opts.deploymentExposure,
  });
  const privateHostnameAllowSet = resolvePrivateHostnameAllowSet({
    allowedHostnames: opts.allowedHostnames,
    bindHost: opts.bindHost,
  });
  app.use(
    privateHostnameGuard({
      enabled: privateHostnameGateEnabled,
      allowedHostnames: opts.allowedHostnames,
      bindHost: opts.bindHost,
    }),
  );
  app.use(cloudRuntimeIdentityMiddleware(db));
  // Connection-intent tools carry their own short-lived, run-bound bearer and
  // must be reachable by remote adapters that intentionally do not receive an
  // agent API key. Every request revalidates the active heartbeat row.
  app.use(runtimeConnectionIntentRoutes(db));
  if (opts.deploymentMode === "local_trusted") app.use("/api", localOperatorCredential().signInRoutes());
  app.use(
    actorMiddleware(db, {
      deploymentMode: opts.deploymentMode,
      resolveSession: opts.resolveSession,
    }),
  );
  // After the actor middleware on purpose: a valid Cloud control assertion
  // REPLACES whatever actor the request otherwise resolved to, and only on
  // the one endpoint it authorizes (see the middleware for the contract).
  app.use(cloudControlMiddleware());
  // An agent's browser QA log-in never approves, publishes or moves money (GRE-2387).
  app.use("/api", qaLoginGuard());
  // A memory_only key reaches organization memory and nothing else (GRE-958),
  // and only while it belongs to an active person's app link (GRE-1081).
  app.use(memoryOnlyKeyGuard(db));
  // While an admin requires two-step sign-in, a password-only session reaches
  // sign-in and two-step setup only (see two-step-requirement.ts).
  app.use(twoStepRequiredGuard(db));
  // Restricted projects (John, 2 Jan 2027): lets shared route helpers check
  // a project's access list; memoized per request.
  app.use(projectAccessRequestHelper(db));
  app.use("/api/auth", authRoutes(db));
  if (opts.betterAuthHandler) {
    app.all("/api/auth/{*authPath}", opts.betterAuthHandler);
  }
  app.use(llmRoutes(db));

  const hostServicesDisposers = new Map<string, () => void>();
  const workerManager = opts.pluginWorkerManager ?? createPluginWorkerManager();
  const connectionIntentHeartbeat = heartbeatService(db, {
    pluginWorkerManager: workerManager,
  });
  // Voice notes from a phone chat or on a task comment are written out with
  // the voice call speech settings, so agents can read what was said.
  const transcribeVoiceNote = async (audio: Buffer, contentType: string) => {
    const settings = resolveVoiceCallSettings(process.env, (await instanceSettingsService(db).getGeneral()).voiceCalls);
    const speech = speechClientFor(settings);
    if (!speech) return null;
    const transcript = await speech.transcribe(audio, contentType, { signal: AbortSignal.timeout(60_000) });
    return transcript.text || null;
  };
  const chatChannels = chatChannelService(db, {
    deferWebhookProcessing: true,
    heartbeat: connectionIntentHeartbeat,
    publicBaseUrl: opts.authPublicBaseUrl,
    webhookPublicBaseUrl: opts.chatWebhookPublicBaseUrl,
    resolveNativeQuestion: (interaction) =>
      deliverNativeQuestionResponse(db, interaction),
    storage: opts.storageService,
    // APPROVE/REJECT replies from a linked phone go through the approve and
    // reject routes as that person, with a one-minute key revoked at once.
    decideApprovalAsPerson: async ({ userId, approvalId, decision }) => {
      const boardAuth = boardAuthService(db);
      const key = await boardAuth.createNamedBoardApiKey({
        userId,
        name: "Approval reply from phone",
        expiresAt: new Date(Date.now() + 60_000),
      });
      try {
        const base = (process.env.GSAM_API_URL?.trim() || `http://127.0.0.1:${opts.serverPort}`).replace(/\/+$/, "");
        const response = await fetch(`${base}/api/approvals/${encodeURIComponent(approvalId)}/${decision}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ decisionNote: "Decided by text reply from a linked phone." }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) {
          const text = await response.text();
          let message = text.slice(0, 200);
          try { message = (JSON.parse(text) as { error?: string }).error ?? message; } catch { /* keep raw */ }
          throw new Error(message || `GSAM said ${response.status}`);
        }
      } finally {
        await boardAuth.revokeBoardApiKey(key.id, { userId, revokedVia: "board_api_key_lifecycle" }).catch(() => undefined);
      }
    },
    transcribeVoiceNote,
    // A reply to a voice note goes back as one too (John, 11 Dec 2026).
    speakVoiceReply: async (text) => {
      const settings = resolveVoiceCallSettings(process.env, (await instanceSettingsService(db).getGeneral()).voiceCalls);
      const speech = speechClientFor(settings);
      if (!speech || !(await speech.health()).ok) return null;
      // Said the way a person would say it, not the text read out (GRE-8692).
      const spoken = await rewriteForSpeech(text, {
        run: process.env.GSAM_PHONE_VOICE_REWRITE === "off"
          ? null
          : claudeSpokenRewriteRunner({ command: settings.brainCommand, model: "haiku", allowApiKey: settings.allowHostApiKey }),
        signal: AbortSignal.timeout(45_000),
        onError: (error) => logger.warn({ error: error instanceof Error ? error.message : String(error) }, "spoken rewrite failed; speaking the tidied reply"),
      });
      return synthesizeVoiceNote(speech, spoken.text, AbortSignal.timeout(120_000));
    },
  });
  if (opts.connectivityWatch) {
    const webhookPublicBaseUrl = opts.chatWebhookPublicBaseUrl ?? null;
    connectivityWatcher({
      stateFile: opts.connectivityWatch.stateFile,
      probe: () => probeOutsideConnectivity({ urls: connectivityProbeUrlsFromEnv() }),
      afterChecks: (outageStartedAt) => runAfterOutageChecks({
        webhookPublicBaseUrl,
        telegramWebhooks: () => chatChannels.telegramWebhookReports(),
        outageStartedAt,
      }),
    }).start();
  }
  // Provider-authenticated ingress is intentionally outside the board
  // mutation guard. The Chat SDK adapter verifies the provider signature
  // before GS Agentic Manager persists or acts on any event.
  const emailChannels = emailChannelService(db, { heartbeat: connectionIntentHeartbeat, storage: opts.storageService, publicBaseUrl: opts.chatWebhookPublicBaseUrl ?? opts.authPublicBaseUrl });
  app.use(emailWebhookRoutes(emailChannels));
  // Fleet spokes sign each message with their own key (GRE-1082); no session.
  app.use(fleetSpokeRoutes(db, { storage: opts.storageService, heartbeat: connectionIntentHeartbeat }));
  // Stripe events for GSAM for Mac (P3), signed with the shared billing secret; no session.
  app.use(fleetBillingEventRoutes(db));
  app.use(chatWebhookRoutes(chatChannels, { enablePrivateWhatsAppWeb: opts.deploymentExposure === "private" }));
  // Everest in real WhatsApp groups (John, 12 Dec 2026): only on private deployments with the owner's config file.
  const whatsappGroups = opts.deploymentExposure === "private" ? whatsappGroupsConfig() : null;
  if (whatsappGroups) {
    const groups = whatsappGroupService(db, whatsappGroups, { wake: whatsappGroupWake(connectionIntentHeartbeat as never) });
    app.use(whatsappGroupRoutes(groups, whatsappGroups));
    startWhatsAppGroupSweeper(groups);
  }
  // The website pings when an enquiry arrives (no data, no key); the pull itself uses GSAM's signed bridge.
  let websitePing = (_siteId: string) => {};
  app.use("/api", websitePingRoutes((siteId) => websitePing(siteId)));
  // The instance validates single-use registration state and its trusted
  // current origin. This exact GET is the only public setup return.
  app.get("/api/chat-github/manifest/callback", async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    const redirect = await chatChannels.completeGitHubRegistration(String(req.query.state ?? ""), String(req.query.code ?? ""));
    res.redirect(303, redirect);
  });
  const managedAutoInstallKeys = opts.managedPluginAutoInstall ?? null;
  const bundledCatalogRoot =
    opts.bundledPluginCatalogRoot ?? resolveBundledCatalogRoot(process.env);
  const distributionPlugins = readDistributionPluginCatalog(bundledCatalogRoot, BUNDLED_PLUGIN_CATALOG);
  const bundledPluginInstalls = resolveBundledPluginInstalls(
    managedAutoInstallKeys ?? SELF_HOSTED_AUTO_INSTALL_KEYS,
    {
      catalogRoot: bundledCatalogRoot,
      env: process.env,
      enforceCatalogRoot: managedAutoInstallKeys !== null,
      distributionPlugins,
    },
  );
  const managedBundledPluginKeys =
    managedAutoInstallKeys !== null
      ? bundledPluginInstalls.map((install) => install.pluginKey)
      : [];
  let runtimePluginLoader: Pick<PluginLoader, "loadSingle"> | null = null;
  // A sibling process can install a managed bundled plugin while this process
  // skips the mid-install row, then finish the row after this process's
  // loadAll() pass. The capabilities route may recover only those managed
  // bundles by starting their ready-but-unstarted worker lazily.
  const recoverManagedBundledPluginWorker =
    managedAutoInstallKeys !== null
      ? createManagedBundledPluginWorkerRecovery({
          managedBundledPluginKeys,
          workerManager,
          getLoader: () => runtimePluginLoader,
        })
      : undefined;

  // Mount API routes
  const api = Router();
  const agentAvatars = agentAvatarRoutes();
  api.use(agentAvatars.router);
  api.use(boardMutationGuard());
  // Board question chats are questions only (GRE-1186).
  api.use(boardQuestionRunGuard(db));
  // Password re-check for release, rollback and promote (GRE-133). After the
  // mutation guard so a cross-site page cannot post a password.
  api.use(releaseReauthRoutes(db));
  // The release queue's pause note, as a system note (GRE-9402).
  api.use(releasePauseNoteRoutes(db));
  api.use(
    "/health",
    healthRoutes(db, {
      deploymentMode: opts.deploymentMode,
      deploymentExposure: opts.deploymentExposure,
      authReady: opts.authReady,
      companyDeletionEnabled: opts.companyDeletionEnabled,
      databaseBackupHealth: opts.databaseBackupHealth,
      liveBackupHealth: opts.liveBackupHealth,
    }),
  );
  api.use(openApiRoutes({ deploymentMode: opts.deploymentMode }));
  api.use("/cloud", cloudRoutes());
  api.use(releasesFloorRoutes());
  api.use(fleetHubRoutes(db));
  api.use(fleetBillingHubRoutes(db));
  api.use("/companies", companyRoutes(db, opts.storageService, {
    companyDeletionEnabled: opts.companyDeletionEnabled,
  }));
  api.use(llmRoutes(db));
  api.use(folderRoutes(db));
  api.use(companySkillRoutes(db));
  api.use(companySkillPolicyRoutes(db));
  api.use(inboxAgentPolicyRoutes(db));
  api.use(builtInAgentRoutes(db));
  api.use(summarySlotRoutes(db));
  api.use(releaseRoutes(db));
  api.use(clientVersionRoutes());
  api.use(statusCardRoutes(db));
  api.use(websiteRoutes(db));
  const websiteEnquiryReader = opts.websiteEnquiryReader ?? websiteDataBridgeService(db).enquiryReader;
  api.use(
    websiteModuleRoutes(db, {
      gsamOrigins: gsamServedOrigins(opts.authPublicBaseUrl, opts.allowedHostnames),
      allowLocalhostEditor: process.env.NODE_ENV !== "production",
      heartbeat: connectionIntentHeartbeat,
      enquiryReader: websiteEnquiryReader,
      storage: opts.storageService,
    }),
  );
  api.use(websiteFeaturesRoutes(db));
  api.use(websiteDataBridgeRoutes(db));
  api.use(websiteDeepDiveSyncRoutes(db));
  // The site's signed call back (GRE-2439): no sign-in, the gs-bridge-v1 signature is the key.
  api.use(websiteBridgeInboundRoutes(db));
  // "Approve and Publish" on a website_publish card starts the Publish (GRE-2139).
  registerWebsitePublishStarter(websitePublishStarter(db));
  api.use(intelligenceRoutes(db));
  api.use(voiceCallRoutes(db, { serverPort: opts.serverPort }).router);
  api.use(teamChatRoutes(db));
  // A chat by its own id (GRE-8959).
  api.use(chatRoutes(db));
  // Everest and the executive agents message people first (John, 6 Dec 2026).
  api.use(agentMessageRoutes(db));
  api.use(agentWatchRoutes(db));
  api.use(agentDecisionRoutes(db));
  api.use(claudeWakeRoutes(db));
  api.use(personCalendarRoutes(db));
  api.use(agentChartRoutes());
  api.use(missionRoutes(db));
  api.use(standingOrderRoutes(db));
  api.use(teamsCatalogRoutes(db));
  // The setup-token login session service. The router builds it and hands it
  // back through the callback below, so the shutdown hook can cancel every live
  // session (SR-4).
  let setupTokenLoginService: SetupTokenSessionService | null = null;
  // The dedicated proxy IP or CIDR allowlist for the confidential setup-token
  // login responses (SR-7). The global `TRUST_PROXY` setting does not satisfy
  // the guard; an operator sets this allowlist to the real TLS-terminating
  // proxy addresses. An empty value keeps the confidential responses on direct
  // TLS (or a `local_trusted` loopback peer) only.
  const setupTokenLoginProxyAllowlist = (
    process.env.CLAUDE_LOGIN_TRUSTED_PROXIES ?? ""
  )
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  // The explicit operator declaration that a platform edge terminates TLS for
  // every client request (SR-7). This complements the allowlist for managed
  // platforms (Railway, Render, Fly, and the like) where the app socket is
  // always plain HTTP and the edge-proxy peer addresses are not stable or
  // documented, so `CLAUDE_LOGIN_TRUSTED_PROXIES` cannot express them. It is a
  // dedicated, single-purpose setting; the guard still never reads the global
  // `TRUST_PROXY` value.
  const setupTokenLoginEdgeTlsTerminated = /^(1|true|yes|on)$/i.test(
    (process.env.CLAUDE_LOGIN_EDGE_TLS_TERMINATED ?? "").trim(),
  );
  // Bind the production setup-token login transport. It carries the live lease
  // manager, the login-process factory over the sandbox pseudo-terminal, and the
  // durable cleanup store. The factory passes only the fixed command
  // `CLAUDE_SETUP_TOKEN_COMMAND`; it never reads a command from a
  // route, a request body, or an adapter configuration. The durable store and the
  // startup reaper are live now, so a restart reaps a leftover lease.
  //
  // The live sandbox pseudo-terminal opener binds inside the sandbox provider
  // worker, so the server process does not hold the raw sandbox process. The
  // opener drives the worker through the plugin worker manager route gate.
  // The manager mints a host-owned route identifier, permits one
  // active credential pseudo-terminal per worker, binds the worker session
  // identifier one time for output only, and terminalizes the route on every open
  // failure path. With the opener supplied, the provider acquires a lease and the
  // start route drives a live login instead of the fixed 503.
  const setupTokenLoginTransport = buildSetupTokenLoginTransport({
    sandbox: createProductionSetupTokenSandboxProvider({
      environments: environmentService(db),
      environmentRuntime: environmentRuntimeService(db, {
        pluginWorkerManager: workerManager,
      }),
      openLivePtySession: createWorkerBoundLoginPtyOpener({
        workerManager,
        environments: environmentService(db),
        log: (line) => logger.info(line),
      }),
      log: (line) => logger.info(line),
    }),
    store: createProductionSetupTokenCleanupStore(db),
    // Bind the atomic credential-claim writer, so a completed login transitions
    // the durable row to `stored` and stores the minted token in one control-plane
    // transaction. The writer reads the company and the owner only from the
    // immutable session scope. The confirm-replacement flow owns rotation. Without
    // this writer the router falls back to the deferred, fail-closed 503 and never
    // stores the token.
    completeCredential: createSetupTokenSecretWriter({ db }),
    // Forward the login runner diagnostic lines to the server logger. The
    // runner is the sole producer, and every line is a fixed, non-secret
    // literal. Without this sink the diagnostics fall back to a no-op in
    // production, so a failed login leaves no log trail.
    log: (line) => logger.info(line),
  });
  api.use(
    agentRoutes(db, {
      chatRunRetries: chatChannels,
      pluginWorkerManager: workerManager,
      deploymentMode: opts.deploymentMode,
      confidentialProxyAllowlist: setupTokenLoginProxyAllowlist,
      confidentialEdgeTlsTerminated: setupTokenLoginEdgeTlsTerminated,
      setupTokenLogin: setupTokenLoginTransport,
      onSetupTokenLoginService: (service) => {
        // Capture the service, so the graceful-shutdown hook cancels every live
        // session and releases each lease. The standalone scheduled reaper owns
        // the startup and interval lease cleanup now (SR-4).
        setupTokenLoginService = service;
      },
    }),
  );
  api.use(assetRoutes(db, opts.storageService));
  api.use(referenceRoutes(db));
  api.use(linkRoutes(db));
  api.use(generatedImageRoutes(db, opts.storageService));
  api.use(generatedVideoRoutes(db, opts.storageService));
  api.use(motionStudyRoutes(db, opts.storageService));
  api.use(studioLookRoutes(db));
  api.use(deliverableRoutes(db, opts.storageService, { publicBaseUrl: opts.authPublicBaseUrl }));
  api.use(projectToolRoutes(db));
  api.use(projectRoutes(db));
  api.use(caseRoutes(db, opts.storageService));
  api.use(deepDiveFindingsRoutes(db));
  api.use(deepDiveSessionsRoutes(db));
  // One bridge for the routes and the withdrawal poller, so the sandbox's in-memory fake is shared.
  const interviewBridge = interviewBridgeFromEnv(db);
  api.use(deepDiveInterviewsRoutes(db, { interviewBridge }));
  api.use(deepDiveBoardsRoutes(db));
  api.use(deepDiveOpportunitiesRoutes(db));
  api.use(deepDiveTraceabilityRoutes(db));
  api.use(deepDiveOverviewRoutes(db));
  api.use(deepDiveDraftsRoutes(db));
  api.use(issueTreeControlRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(issueTablingRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(fileResourceRoutes(db));
  api.use(routineRoutes(db, { pluginWorkerManager: workerManager }));
  const memoryEngine = memoryEngineFromGatewayConfig();
  api.use(pipelineRoutes(db, { storage: opts.storageService, memoryEngine, publicBaseUrl: opts.authPublicBaseUrl }));
  api.use(clientAcceptancePublicRoutes(db, opts.storageService));
  api.use(clientPublicationRoutes(db, { publicBaseUrl: opts.authPublicBaseUrl }));
  api.use(clientDeliverablePublicRoutes(db, opts.storageService));
  api.use(crmSyncRoutes(db));
  api.use(organisationRoutes(db, { storage: opts.storageService }));
  api.use(
    environmentRoutes(db, {
      pluginWorkerManager: workerManager,
      recoverMissingPluginWorker: recoverManagedBundledPluginWorker
        ? {
            pluginKeys: managedBundledPluginKeys,
            startWorker: recoverManagedBundledPluginWorker,
          }
        : undefined,
    }),
  );
  api.use(executionWorkspaceRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(emailRoutes(db, emailChannels));
  api.use(mailboxRoutes(db, opts.storageService, { authPublicBaseUrl: opts.authPublicBaseUrl }));
  api.use(inboundTaskHookRoutes(db, { storage: opts.storageService, heartbeat: connectionIntentHeartbeat }));
  api.use(outboundWebhookRoutes(db, { publicBaseUrl: opts.authPublicBaseUrl }));
  api.use(integrationKeyRoutes(db));
  startOutboundWebhookDispatch(db, addActivityListener, { publicBaseUrl: opts.authPublicBaseUrl });
  api.use(alertRuleRoutes(db));
  startAlertRuleDispatch(db, addActivityListener, { publicBaseUrl: opts.authPublicBaseUrl });
  api.use(goalRoutes(db));
  api.use(strategyBoardRoutes(db));
  api.use(workflowTemplateRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(agentTeamRoutes(db));
  api.use(memoryRoutes(db, { engine: memoryEngine }));
  // Memory sign-in for ChatGPT and Claude.ai: only with real sign-in, and still
  // off for each company until an owner turns on app sign-in.
  const memoryOAuth =
    opts.deploymentMode === "authenticated"
      ? {
          engine: memoryEngine,
          publicBaseUrl: process.env.GSAM_MEMORY_PUBLIC_URL ?? opts.authPublicBaseUrl ?? null,
          consentBaseUrl: process.env.GSAM_MEMORY_CONSENT_URL ?? null,
        }
      : null;
  api.use(
    memoryToolRoutes(db, {
      engine: memoryEngine,
      signInChallenge: memoryOAuth?.publicBaseUrl
        ? (req, res) => memoryMcpAuthChallenge(req, res, memoryOAuth.publicBaseUrl!)
        : undefined,
    }),
  );
  api.use(memoryConnectionRoutes(db, { engine: memoryEngine }));
  if (memoryOAuth) api.use(memoryOAuthConsentRoutes(db, memoryOAuth));
  api.use(memoryStewardRoutes(db));
  api.use(onboardingSeedRoutes(db));
  api.use(boardChatRoutes(db, { deploymentMode: opts.deploymentMode, storage: opts.storageService }));
  api.use(approvalRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(secretRoutes(db));
  api.use(managedAgentProfileRoutes(db));
  api.use(remoteAgentProfileRoutes(db));
  api.use(
    chatChannelRoutes(db, {
      heartbeat: connectionIntentHeartbeat,
      publicBaseUrl: opts.authPublicBaseUrl,
      storage: opts.storageService,
      service: chatChannels,
    }),
  );
  const trustedLocalStdioRuntimeHost =
    process.env.GSAM_TRUSTED_MCP_RUNTIME_HOST ??
    process.env.GSAM_TOOL_RUNTIME_TRUSTED_HOST ??
    null;
  api.use(costRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(activityRoutes(db));
  api.use(dashboardRoutes(db));
  api.use(attentionRoutes(db));
  api.use(decisionsFeedRoutes(db, { heartbeat: connectionIntentHeartbeat }));
  api.use(agentWorkDigestRoutes(db));
  api.use(blockedWorkRoutes(db));
  api.use(blockCheckRoutes(db));
  api.use(calendarRoutes(db));
  api.use(teamScorecardRoutes(db));
  api.use(weeklyReportRoutes(db));
  api.use(agentDailyDigestRoutes(db));
  api.use(recoveryHoldRoutes(db));
  api.use(supportRoutes(db, { heartbeat: connectionIntentHeartbeat }));
  api.use(clientSupportRoutes(db, { storage: opts.storageService }));
  api.use(pushRoutes(db));
  api.use(decisionTrainingRoutes(db));
  api.use(decisionRoutes(db, opts.decisionServiceOptions));
  api.use(decisionQueueRoutes(db));
  api.use(userProfileRoutes(db));
  api.use(sidebarBadgeRoutes(db));
  api.use(sidebarPreferenceRoutes(db));
  api.use(announcementRoutes(db, { ...opts.announcements, version: opts.hostVersion ?? serverVersion }));
  api.use(tourDismissalRoutes(db));
  api.use(onboardingQuestRoutes(db));
  api.use(resourceMembershipRoutes(db));
  api.use(chatPinRoutes(db));
  api.use(inboxDismissalRoutes(db));
  api.use(issueFollowRoutes(db));
  api.use(agentQaLoginRoutes(db, { authPublicBaseUrl: opts.authPublicBaseUrl }));
  api.use(issueTreeRoutes(db));
  api.use(projectTreeRoutes(db, { pluginWorkerManager: workerManager }));
  api.use(instanceSettingsRoutes(db));
  api.use(billingAccountRoutes(db));
  api.use(runAdmissionRecommendationRoutes(db));
  if (opts.databaseBackupService) {
    api.use(instanceDatabaseBackupRoutes(opts.databaseBackupService));
  }
  const pluginRegistry = pluginRegistryService(db);
  const eventBus = createPluginEventBus();
  setPluginEventBus(eventBus);
  const jobStore = pluginJobStore(db);
  const lifecycle = pluginLifecycleManager(db, { workerManager });
  const scheduler = createPluginJobScheduler({
    db,
    jobStore,
    workerManager,
  });
  const toolDispatcher = createPluginToolDispatcher({
    workerManager,
    lifecycleManager: lifecycle,
    db,
  });
  const gatewayOAuthAccess = toolAccessService(db, {
    deploymentMode: opts.deploymentMode,
    deploymentExposure: opts.deploymentExposure,
    trustedLocalStdioRuntimeHost,
  });
  const toolActionDeliveries = toolActionDeliveryService(db, heartbeatService(db, { pluginWorkerManager: workerManager }));
  const toolGateway = createToolGatewayService(db, {
    onToolActionSettled: (id) => toolActionDeliveries.deliver(id),
    pluginToolDispatcher: toolDispatcher,
    deploymentMode: opts.deploymentMode,
    deploymentExposure: opts.deploymentExposure,
    trustedLocalStdioRuntimeHost,
    oauthGrantRefresher: (input) =>
      gatewayOAuthAccess.refreshOAuthGrantCredentials(input),
  });
  // Issue routes are intentionally mounted after the gateway is constructed because
  // issue approval endpoints delegate to it. The intervening routers use distinct
  // route prefixes, so this dependency does not change issue-route precedence.
  api.use(issueRoutes(db, opts.storageService, {
    chatRunRetries: chatChannels,
    feedbackExportService: opts.feedbackExportService,
    pluginWorkerManager: workerManager,
    approveToolActionRequest: (input) => toolGateway.approveActionRequest(input),
    declineToolActionRequest: (input) => toolGateway.declineActionRequest(input),
    transcribeVoiceNote,
  }));
  api.use(slackToolRoutes(db, opts.authPublicBaseUrl));
  app.locals.toolGateway = toolGateway;
  registerAssignedMcpGateway(db, toolGateway);
  app.locals.toolActionDeliveries = toolActionDeliveries;
  app.use(mcpGatewayProtocolRoutes(toolGateway));
  api.use(aiConnectionRoutes(db, { deploymentMode: opts.deploymentMode, deploymentExposure: opts.deploymentExposure, trustedLocalStdioRuntimeHost }));
  api.use(memberTeamRoutes(db));
  api.use(
    toolAccessRoutes(db, {
      deploymentMode: opts.deploymentMode,
      deploymentExposure: opts.deploymentExposure,
      authPublicBaseUrl: opts.authPublicBaseUrl,
      trustedLocalStdioRuntimeHost,
      toolGateway,
      connectionIntentHeartbeat,
    }),
  );
  api.use(connectionIntentBoardRoutes(db, connectionIntentHeartbeat));
  api.use(
    smokeLabRoutes(db, {
      deploymentMode: opts.deploymentMode,
      deploymentExposure: opts.deploymentExposure,
    }),
  );
  const jobCoordinator = createPluginJobCoordinator({
    db,
    lifecycle,
    scheduler,
    jobStore,
  });
  const hostServiceCleanup = createPluginHostServiceCleanup(
    lifecycle,
    hostServicesDisposers,
  );
  let viteHtmlRenderer: ReturnType<typeof createCachedViteHtmlRenderer> | null =
    null;
  let viteDevServer: { close(): Promise<void> } | null = null;
  let viteHmrServer: HttpServer | null = null;
  const loader = pluginLoader(
    db,
    {
      localPluginDir: opts.localPluginDir ?? DEFAULT_LOCAL_PLUGIN_DIR,
      migrationDb: opts.pluginMigrationDb,
      assertPackageActivation: distributionPluginActivationGuard(bundledCatalogRoot, distributionPlugins, managedAutoInstallKeys),
    },
    {
      workerManager,
      eventBus,
      jobScheduler: scheduler,
      jobStore,
      toolDispatcher,
      lifecycleManager: lifecycle,
      instanceInfo: {
        instanceId: opts.instanceId ?? "default",
        hostVersion: opts.hostVersion ?? "0.0.0",
        deploymentMode: opts.deploymentMode,
        deploymentExposure: opts.deploymentExposure,
      },
      buildHostHandlers: (pluginId, manifest) => {
        const notifyWorker = (method: string, params: unknown) => {
          const handle = workerManager.getWorker(pluginId);
          if (handle) handle.notify(method, params);
        };
        const services = buildHostServices(
          db,
          pluginId,
          manifest.id,
          eventBus,
          notifyWorker,
          {
            pluginWorkerManager: workerManager,
            manifest,
          },
        );
        hostServicesDisposers.set(pluginId, () => services.dispose());
        return createHostClientHandlers({
          pluginId,
          capabilities: manifest.capabilities,
          services,
        });
      },
    },
  );
  runtimePluginLoader = loader;
  api.use(toolGatewayRoutes(db, toolGateway));
  api.use(
    pluginRoutes(
      db,
      loader,
      { scheduler, jobStore },
      { workerManager },
      { toolDispatcher },
      { workerManager },
      { toolGateway },
    ),
  );
  api.use(adapterRoutes());
  api.use(
    accessRoutes(db, {
      deploymentMode: opts.deploymentMode,
      deploymentExposure: opts.deploymentExposure,
      bindHost: opts.bindHost,
      allowedHostnames: opts.allowedHostnames,
      authPublicBaseUrl: opts.authPublicBaseUrl,
    }),
  );
  api.use(legacyBoardRoutes(db, { deploymentMode: opts.deploymentMode }));
  api.use(memberHandoverRoutes(db, { deploymentMode: opts.deploymentMode }));
  if (memoryOAuth) app.use(memoryOAuthRoutes(db, memoryOAuth));
  app.use("/api", api);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });
  app.use(
    pluginUiStaticRoutes(db, {
      localPluginDir: opts.localPluginDir ?? DEFAULT_LOCAL_PLUGIN_DIR,
      allowDevFeatures: opts.uiMode === "vite-dev",
    }),
  );

  // Partner branding: parsed here at startup so a rejected value (a bad logo
  // URL, a colour that fails contrast) is warned about at boot, not on the
  // first page view. A branded instance serves its own phone manifest; an
  // unbranded one falls through to the static file.
  const partnerManifest = renderPartnerWebManifest(getPartnerBranding());
  if (partnerManifest) {
    app.get("/site.webmanifest", (_req, res) => {
      res.type("application/manifest+json").set("Cache-Control", "no-cache").send(partnerManifest);
    });
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  if (opts.uiMode === "static") {
    // Try published location first (server/ui-dist/), then monorepo dev location (../../ui/dist)
    const candidates = [
      path.resolve(__dirname, "../ui-dist"),
      path.resolve(__dirname, "../../ui/dist"),
    ];
    const uiDist = candidates.find((p) =>
      fs.existsSync(path.join(p, "index.html")),
    );
    if (uiDist) {
      // Hashed asset files (Vite emits them under /assets/<name>.<hash>.<ext>)
      // never change once built, so they can be cached aggressively.
      app.use(
        "/assets",
        precompressedAssets(path.join(uiDist, "assets")),
        express.static(path.join(uiDist, "assets"), {
          maxAge: "1y",
          immutable: true,
        }),
      );
      // Serve root/index through the same runtime HTML transform as SPA routes.
      app.get(["/", "/index.html"], (_req, res) => {
        res.type("html").set("Cache-Control", "no-cache").send(readBrandedStaticIndexHtml(uiDist));
      });
      // Non-hashed static files (favicon.ico, manifest, robots.txt, etc.):
      // short cache so operators who swap them out see the new version
      // reasonably fast, with must-revalidate overrides for index.html and
      // sw.js (see staticUiCacheControl for why those two).
      app.use(
        express.static(uiDist, {
          maxAge: "1h",
          setHeaders(res, filePath) {
            const override = staticUiCacheControl(filePath);
            if (override) {
              res.set("Cache-Control", override);
            }
          },
        }),
      );
      // SPA fallback. Only for non-asset routes — if the browser asks for
      // /assets/something.js that doesn't exist, we must NOT serve the HTML
      // shell: the browser would try to load it as a JavaScript module, fail
      // with a MIME-type error, and cache that broken response. Return 404
      // instead. The index.html response itself is no-cache so a subsequent
      // deploy's updated asset hashes are picked up on next load.
      app.get(/.*/, (req, res) => {
        if (req.path.startsWith("/assets/")) {
          res.status(404).end();
          return;
        }
        res
          .status(200)
          .set("Content-Type", "text/html")
          .set("Cache-Control", "no-cache")
          .end(readBrandedStaticIndexHtml(uiDist));
      });
    } else {
      console.warn("[gsam] UI dist not found; running in API-only mode");
    }
    if (process.env.GSAM_MANAGED_RUNTIME_EXPOSURE === "tailscale_https") {
      // The managed-runtime supervisor waits for the app port AND its derived
      // Vite HMR companion port to bind before publishing the service. Static
      // mode has no Vite, so bind the same placeholder listener dev mode uses
      // or the supervisor kills a healthy server at the readiness deadline
      // (PAP-18043).
      const hmrServer = createHttpServer((_req, res) => {
        res.writeHead(426, { "Content-Type": "text/plain" });
        res.end("Upgrade Required");
      });
      await listenViteHmrServer(
        hmrServer,
        resolveViteHmrPort(opts.serverPort),
        opts.bindHost,
      );
      viteHmrServer = hmrServer;
    }
  }

  if (opts.uiMode === "vite-dev") {
    const uiRoot = path.resolve(__dirname, "../../ui");
    const publicUiRoot = path.resolve(uiRoot, "public");
    const hmrPort = resolveViteHmrPort(opts.serverPort);
    const hmrHost = resolveViteHmrHost(opts.bindHost);
    const hmrProtocol = resolveViteHmrProtocol(
      process.env.GSAM_VITE_HMR_PROTOCOL,
    );
    const hmrServer = createHttpServer((_req, res) => {
      res.writeHead(426, { "Content-Type": "text/plain" });
      res.end("Upgrade Required");
    });
    const { createServer: createViteServer } = await import("vite");
    const configuredViteCacheDir = process.env.GSAM_VITE_CACHE_DIR?.trim();
    const vite = await createViteServer({
      root: uiRoot,
      ...(configuredViteCacheDir
        ? { cacheDir: path.resolve(configuredViteCacheDir) }
        : {}),
      appType: "custom",
      // Vite otherwise discovers every HTML entry below the UI root. Generated
      // Storybook output can reference dependencies that are intentionally not
      // part of the application install, poisoning a clean embedded dev-server
      // cache before the browser opens. The embedded UI has one real entry.
      optimizeDeps: { entries: [path.resolve(uiRoot, "index.html")] },
      server: {
        // Listener binding and browser HMR hostname are deliberately separate:
        // exposed branch runtimes stay loopback-only while the browser uses the
        // current MagicDNS hostname through the broker's HTTPS listener.
        host: opts.bindHost,
        middlewareMode: true,
        hmr: {
          server: hmrServer,
          ...(hmrHost ? { host: hmrHost } : {}),
          ...(hmrProtocol ? { protocol: hmrProtocol } : {}),
          port: hmrPort,
          clientPort: hmrPort,
        },
        allowedHosts: privateHostnameGateEnabled
          ? Array.from(privateHostnameAllowSet)
          : undefined,
      },
    });
    try {
      await listenViteHmrServer(hmrServer, hmrPort, opts.bindHost);
    } catch (error) {
      await vite.close();
      throw error;
    }
    viteDevServer = vite;
    viteHmrServer = hmrServer;
    viteHtmlRenderer = createCachedViteHtmlRenderer({
      vite,
      uiRoot,
      brandHtml: applyUiBranding,
    });
    const renderViteHtml = viteHtmlRenderer;

    if (fs.existsSync(publicUiRoot)) {
      app.use(express.static(publicUiRoot, { index: false }));
    }
    app.get(/.*/, async (req, res, next) => {
      if (!shouldServeViteDevHtml(req)) {
        next();
        return;
      }
      try {
        const html = await renderViteHtml.render(req.originalUrl);
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  }

  app.use(nonApiWriteNotFound);
  app.use(errorHandler);

  jobCoordinator.start();
  scheduler.start();
  let feedbackExportShuttingDown = false;
  let feedbackExportTimer: ReturnType<typeof setInterval> | null = null;
  const disableFeedbackExportFlushes = () => {
    feedbackExportShuttingDown = true;
    if (feedbackExportTimer) {
      clearInterval(feedbackExportTimer);
      feedbackExportTimer = null;
    }
  };
  const flushPendingFeedbackExports = async () => {
    if (feedbackExportShuttingDown) return;
    try {
      await opts.feedbackExportService?.flushPendingFeedbackTraces();
    } catch (err) {
      if (isDatabaseConnectionUnavailableError(err)) {
        disableFeedbackExportFlushes();
        logger.warn(
          { err },
          "Disabling pending feedback export flushes because the database is unavailable",
        );
        return;
      }
      logger.error({ err }, "Failed to flush pending feedback exports");
    }
  };

  feedbackExportTimer = opts.feedbackExportService
    ? setInterval(() => {
        void flushPendingFeedbackExports();
      }, FEEDBACK_EXPORT_FLUSH_INTERVAL_MS)
    : null;
  feedbackExportTimer?.unref?.();
  if (opts.feedbackExportService) {
    void flushPendingFeedbackExports();
  }
  emailChannels.start();
  const flushChatPublications = async () => {
    await chatChannels.schedulePendingPublications();
  };
  const chatReconciliation = createChatReconciliationCoordinator({
    reconcileProviderRuntimes: () => chatChannels.reconcileProviderRuntimes(),
    processPendingDeliveries: () => chatChannels.processPendingDeliveries(),
    processFailedGitHubWebhookDeliveries: () =>
      chatChannels.processFailedGitHubWebhookDeliveries(),
    projectRunMilestones: () =>
      enqueueChatRunMilestones(db, {
        publicBaseUrl: opts.authPublicBaseUrl,
      }),
    flushPublications: () => flushChatPublications(),
    processPendingSlackFileUploadReceipts: () =>
      chatChannels.processPendingSlackFileUploadReceipts(),
    processPendingSlackSessionSyncs: () =>
      chatChannels.processPendingSlackSessionSyncs(),
    onError: (lane, err) => {
      logger.error({ err, lane }, `Failed to reconcile chat ${lane}`);
    },
  });
  const unsubscribeChatPublicationSignals = subscribeAllCompanyLiveEvents(
    (event) => {
      if (isChatPublicationCommitSignal(event))
        chatReconciliation.notifyPublications();
    },
  );
  let chatPublicationTimer: ReturnType<typeof setInterval> | null = setInterval(
    () => {
      chatReconciliation.reconcile();
    },
    CHAT_PUBLICATION_FLUSH_INTERVAL_MS,
  );
  chatPublicationTimer.unref?.();
  chatReconciliation.reconcile();
  // Abandoned chunked-import spool sweep: hourly (plus once at startup),
  // deleting spool dirs whose transfer saw no activity for 24h and cancelling
  // their still-open ledger runs. Same setInterval + unref + shutdown-clear
  // shape as the feedback export flush above.
  const importTransferSpoolRoot = resolveDefaultImportTransferSpoolRoot();
  const sweepImportTransferSpools = () => {
    sweepAbandonedImportTransferSpools(db, importTransferSpoolRoot)
      .then((result) => {
        if (result.swept > 0) {
          logger.info(result, "swept abandoned company import transfer spools");
        }
      })
      .catch((err) => {
        logger.error(
          { err },
          "abandoned company import transfer spool sweep failed",
        );
      });
  };
  let importTransferSweepTimer: ReturnType<typeof setInterval> | null =
    setInterval(
      sweepImportTransferSpools,
      IMPORT_TRANSFER_SPOOL_SWEEP_INTERVAL_MS,
    );
  importTransferSweepTimer.unref?.();
  // CRM sync (GRE-1100): polls due Pipedrive bindings once a minute. Read only.
  const stopCrmSyncScheduler = startCrmSyncScheduler(db);
  const stopWebsiteEnquiryScheduler = startWebsiteEnquiryScheduler(
    db, websiteEnquiryReader, websiteEnquiryPipedriveCopy(db), (err, siteId) => {
      logger.warn({ err, siteId }, "website enquiry pull failed");
    },
  );
  const stopWebsiteActivityScheduler = startWebsiteActivityScheduler(db, (err, siteId) => {
    logger.warn({ err, siteId }, "website activity pull failed");
  });
  // GRE-4304: a participant's withdrawal gives the round's owner one task to re-run and re-release the synthesis.
  const stopInterviewWithdrawalPromptScheduler = startInterviewWithdrawalPromptScheduler(
    db, interviewBridge, { heartbeat: heartbeatService(db, { pluginWorkerManager: workerManager }) }, (err, roundId) => {
      logger.warn({ err, roundId }, "interview withdrawal read failed");
    },
  );
  websitePing = (siteId) => {
    void stopWebsiteEnquiryScheduler.pull(siteId);
    void stopWebsiteActivityScheduler.pull(siteId);
  };
  // Startup only (never on the hourly interval — that would kill live
  // applies): apply jobs are in-memory in this single process, so any run
  // still "applying" now was interrupted by the previous shutdown and would
  // otherwise 409 every retry forever. Fail those stranded runs — their
  // spooled parts stay reusable — then run the normal sweep once.
  void companyTransferRunService
    .recoverStrandedApplyingRuns(db)
    .then((recovered) => {
      if (recovered.length > 0) {
        logger.warn(
          { count: recovered.length, runIds: recovered },
          "failed company transfer runs stranded in applying by a restart",
        );
      }
    })
    .catch((err) => {
      logger.error({ err }, "stranded company transfer apply recovery failed");
    })
    .finally(() => {
      sweepImportTransferSpools();
    });
  void toolDispatcher.initialize().catch((err) => {
    logger.error({ err }, "Failed to initialize plugin tool dispatcher");
  });
  const devWatcher = createPluginDevWatcher(
    lifecycle,
    async (pluginId) =>
      (await pluginRegistry.getById(pluginId))?.packagePath ?? null,
  );
  // Auto-provision bundled plugins so their providers are registered for
  // agent runs. Bundles are excluded from the pnpm
  // workspace and built standalone into the image (see Dockerfile), then
  // installed here from their local paths. This runs BEFORE loadAll() so
  // loadAll() can activate them in the same startup pass.
  //
  // Workers are started exactly once, by loadAll(): the `lifecycle` manager
  // above is constructed without a runtime-capable loader
  // (pluginLifecycleManager(db, { workerManager }) — no `loader` option), so
  // the lifecycle.load() that ensureBundledPlugins performs per newly
  // installed bundle only records the `ready` status and does not spawn a
  // worker (see activateReadyPlugin in services/plugin-lifecycle.ts).
  //
  // Managed instances (`plugins.autoInstall` from GSAM_MANAGED_CONFIG)
  // drive the key list from the control plane; self-hosted instances keep
  // the pre-existing behavior of ensuring only the kubernetes bundle.
  //
  // Resolution is deliberately synchronous and NOT fail-safe: an
  // unknown key or a path escaping the bundled catalog root throws out of
  // createApp so a managed instance refuses to start (positive allowlist,
  // fail closed).
  // SAFETY: installation is fully fail-safe. Any failure
  // (missing bundle, install error, load error) is caught, logged, and
  // swallowed per plugin so the server ALWAYS finishes booting. A degraded
  // boot (a provider unavailable, some agents cannot run) is strictly
  // preferable to a crash loop.
  //
  // The chain is not awaited here (createApp stays fast), but the settled
  // promise is exposed via `app.locals.bundledPluginsStartup` so boot steps
  // that must not outrun plugin availability — managed sandbox environments
  // (`applyManagedEnvironments`) run before the heartbeat resumes queued
  // runs — can sequence on it. It never rejects.
  const bundledPluginsStartup = ensureBundledPlugins(
    bundledPluginInstalls,
    { registry: pluginRegistry, loader, lifecycle, logger },
    // Managed mode reinstalls soft-uninstalled bundles (the control plane
    // owns provisioning); self-hosted leaves an operator's uninstall alone.
    // Disabled plugins never start automatically. Added distribution permissions
    // still enter upgrade_pending so enabling them requires an operator decision.
    { reinstallUninstalled: managedAutoInstallKeys !== null },
  )
    .then(() => loader.loadAll())
    .then((result) => {
      if (!result) return;
      for (const loaded of result.results) {
        if (devWatcher && loaded.success && loaded.plugin.packagePath) {
          devWatcher.watch(loaded.plugin.id, loaded.plugin.packagePath);
        }
      }
    })
    .catch((err) => {
      logger.error({ err }, "Failed to load ready plugins on startup");
    });
  app.locals.bundledPluginsStartup = bundledPluginsStartup;
  // The shutdown hook runs at most once. It caches the in-flight promise, so a
  // second caller (for example the `exit` handler) awaits the same completion
  // instead of starting a second teardown.
  let appServicesShutdown: Promise<void> | null = null;
  const shutdownAppServices = (): Promise<void> => {
    if (appServicesShutdown) return appServicesShutdown;
    appServicesShutdown = (async () => {
      // The scheduler tick queries the database. Stop it here, inside the
      // awaited teardown, so no tick runs after the caller ends the pool.
      scheduler.stop();
      jobCoordinator.stop();
      disableFeedbackExportFlushes();
      unsubscribeChatPublicationSignals();
      chatReconciliation.stop();
      if (chatPublicationTimer) {
        clearInterval(chatPublicationTimer);
        chatPublicationTimer = null;
      }
      await chatReconciliation.drain();
      if (importTransferSweepTimer) {
        clearInterval(importTransferSweepTimer);
        importTransferSweepTimer = null;
      }
      stopCrmSyncScheduler();
      stopWebsiteEnquiryScheduler();
      stopWebsiteActivityScheduler();
      stopInterviewWithdrawalPromptScheduler();
      devWatcher?.close();
      viteHtmlRenderer?.dispose();
      void viteDevServer?.close().catch(() => undefined);
      viteHmrServer?.close();
      hostServiceCleanup.disposeAll();
      hostServiceCleanup.teardown();
      await emailChannels.shutdown();
      await chatChannels.shutdown();
      // End the avatar worker pool, if a request ever started one, so no
      // render outlives the HTTP teardown.
      await agentAvatars.close();
      // Cancel every live setup-token login session and AWAIT the cancellation,
      // so each direct child stops and the server releases each lease before the
      // caller stops the database and the provider. A lease release that
      // fails stays a durable record for the startup reaper.
      await setupTokenLoginService?.shutdown();
    })();
    return appServicesShutdown;
  };
  app.locals.paperclipShutdown = shutdownAppServices;

  // The `exit` event is synchronous. It cannot await the teardown, so it runs
  // the best-effort cleanup and drops the returned promise. The orderly signal
  // path awaits `shutdownAppServices` in full before the process exits.
  process.once("exit", () => {
    void shutdownAppServices();
  });
  process.once("beforeExit", () => {
    void flushPluginLogBuffer();
  });

  return app;
}
