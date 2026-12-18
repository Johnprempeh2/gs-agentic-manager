import type { PartnerBranding, ServerInfoSnapshot } from "@greatstone/shared";
import { tenantSessionRecovery } from "@/lib/tenant-session-recovery";
import { takeEarlyResponse } from "@/lib/early-fetch";

export type DevServerHealthStatus = {
  enabled: true;
  restartRequired: boolean;
  reason: "backend_changes" | "pending_migrations" | "backend_changes_and_pending_migrations" | null;
  lastChangedAt: string | null;
  changedPathCount: number;
  changedPathsSample: string[];
  pendingMigrations: string[];
  autoRestartEnabled: boolean;
  activeRunCount: number;
  waitingForIdle: boolean;
  lastRestartAt: string | null;
};

export type CloudInstanceHealthStatus = {
  managed: true;
  managedBy: "paperclip-cloud";
  stackSlug: string | null;
  stackDisplayName?: string;
  cloudBaseUrl: string | null;
};

export type HealthStatus = {
  status: "ok";
  version?: string;
  deploymentMode?: "local_trusted" | "authenticated";
  deploymentExposure?: "private" | "public";
  localAiLoginSupported?: boolean;
  /** This local board opens only through a sign-in link from `gsam open`. */
  localOperatorSignInRequired?: boolean;
  authReady?: boolean;
  bootstrapStatus?: "ready" | "bootstrap_pending";
  bootstrapInviteActive?: boolean;
  features?: {
    companyDeletionEnabled?: boolean;
  };
  serverInfo?: ServerInfoSnapshot;
  devServer?: DevServerHealthStatus;
  cloud?: CloudInstanceHealthStatus;
  /**
   * Settings surfaces hidden by the hosting operator (keys from the shared
   * settings-visibility registry). Absent when nothing is hidden.
   */
  hiddenSettings?: string[];
  /**
   * Partner branding from the GSAM_BRAND_* env vars. Absent on an unbranded
   * instance. The UI reads the same object from the HTML head
   * (`lib/partner-branding`) so it is known on first paint.
   */
  branding?: PartnerBranding;
  /**
   * GSAM for Mac (P2): the service state of a licensed install. Absent on any
   * other instance. `stopped` (a signed order from Greatstone) and `ended`
   * (the paid period is over) show a full-page screen; `paused` a banner.
   */
  service?: ServiceHoldStatus;
};

export type ServiceHoldStatus = {
  state: "active" | "paused" | "stopped" | "ended";
  renewUrl: string;
  validUntil: string | null;
};

/**
 * Layout's health poll exists for the dev-server restart banner. Poll every 2 s
 * while a restart is pending (the banner is on screen and tracks it), every 30 s
 * otherwise so a new backend change still raises the banner, and never on a
 * server without the dev watcher.
 */
export function healthPollInterval(health: HealthStatus | undefined): number | false {
  const devServer = health?.devServer;
  if (!devServer?.enabled) return false;
  return devServer.restartRequired ? 2000 : 30_000;
}

export const healthApi = {
  get: async (): Promise<HealthStatus> => {
    // The page may have started this request before the app's code arrived (lib/early-fetch).
    const res = await (takeEarlyResponse("/api/health") ?? fetch("/api/health", {
      credentials: "include",
      headers: { Accept: "application/json" },
    }));
    if (!res.ok) {
      const payload = await res.json().catch(() => null) as { error?: string } | null;
      const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
      if (recovery) return recovery;
      throw new Error(payload?.error ?? `Failed to load health (${res.status})`);
    }
    return res.json();
  },
  requestDevServerRestart: async (): Promise<void> => {
    const res = await fetch("/api/health/dev-server/restart", {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null) as { error?: string } | null;
      const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
      if (recovery) return recovery;
      throw new Error(payload?.error ?? `Failed to request restart (${res.status})`);
    }
  },
};
