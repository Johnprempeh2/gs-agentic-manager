import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { Db } from "@greatstone/db";
import { healthRoutes } from "../routes/health.js";
import * as devServerStatus from "../dev-server-status.js";
import { serverVersion } from "../version.js";

const mockReadPersistedDevServerStatus = vi.hoisted(() => vi.fn());
const testServerInfo = {
  processStartedAt: "2026-06-26T00:00:00.000Z",
  git: {
    available: true,
    fullSha: "0123456789abcdef0123456789abcdef01234567",
    shortSha: "0123456",
    branchName: "master",
    subject: "Add server info debug view",
    committedAt: "2026-06-25T23:00:00.000Z",
    localChanges: {
      available: true,
      hasLocalChanges: false,
      stagedFileCount: 0,
      unstagedFileCount: 0,
      untrackedFileCount: 0,
    },
  },
} as const;

function createHealthyDb(): Db {
  return {
    execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
  } as unknown as Db;
}

vi.mock("../dev-server-status.js", () => ({
  readPersistedDevServerStatus: mockReadPersistedDevServerStatus,
  toDevServerHealthStatus: vi.fn(),
}));

// Reads the host's /proc port settings; a default Linux host warns.
const mockInspectRuntimeExposurePortRange = vi.hoisted(() => vi.fn());
vi.mock("../services/runtime-exposure-port-range-health.js", () => ({
  inspectRuntimeExposurePortRange: mockInspectRuntimeExposurePortRange,
}));

function createApp(
  db?: Db,
  serverInfo = testServerInfo,
  databaseBackupHealth?: Parameters<typeof healthRoutes>[1]["databaseBackupHealth"],
  runtimeEnv?: Parameters<typeof healthRoutes>[1]["runtimeEnv"],
  liveBackupHealth?: Parameters<typeof healthRoutes>[1]["liveBackupHealth"],
) {
  const app = express();
  app.use(
    "/health",
    healthRoutes(db, {
      deploymentMode: "local_trusted",
      deploymentExposure: "private",
      authReady: true,
      companyDeletionEnabled: true,
      serverInfo,
      databaseBackupHealth,
      runtimeEnv,
      liveBackupHealth,
    }),
  );
  return app;
}

describe("GET /health", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadPersistedDevServerStatus.mockReturnValue(undefined);
    mockInspectRuntimeExposurePortRange.mockReturnValue([]);
    // Keep these responses independent of whether this host has bwrap.
    vi.stubEnv("GSAM_AGENT_SECRET_SHIELD", "off");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("returns 200 with status ok", async () => {
    const app = createApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", version: serverVersion, serverVersion: serverVersion, commit: testServerInfo.git.fullSha, serverInfo: testServerInfo });
  }, 15_000);

  it("keeps the self-hosted health response byte-identical and omits cloud", async () => {
    const app = createApp(undefined, testServerInfo, undefined, {});

    const res = await request(app).get("/health");

    const baseline = {
      status: "ok",
      version: serverVersion,
      serverVersion,
      commit: testServerInfo.git.fullSha,
      serverInfo: testServerInfo,
    };
    expect(res.text).toBe(JSON.stringify(baseline));
    expect(Object.prototype.hasOwnProperty.call(res.body, "cloud")).toBe(false);
  });

  it("exposes public stack metadata on cloud-simulated health", async () => {
    const app = createApp(undefined, testServerInfo, undefined, {
      GSAM_CLOUD_TENANT_SERVER_TOKEN: "tenant-token",
      GSAM_CLOUD_STACK_ID: "stack-1",
      GSAM_STACK_SLUG: "acme",
      GSAM_CLOUD_ACCOUNT_GROUP_ID: "account-group-1",
      GSAM_PRIMARY_HOST: "acme.paperclip.app",
      GSAM_CLOUD_API_ORIGIN: "https://app.paperclip.app",
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.cloud).toEqual({
      managed: true,
      managedBy: "paperclip-cloud",
      stackSlug: "acme",
      cloudBaseUrl: "https://app.paperclip.app",
    });
  });

  it("lists operator-hidden settings and drops unknown keys", async () => {
    const app = createApp(undefined, testServerInfo, undefined, {
      GSAM_HIDDEN_SETTINGS: "instance.plugins,instance.adapters,instance.bogus",
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.hiddenSettings).toEqual(["instance.plugins", "instance.adapters"]);
  });

  it("omits hiddenSettings entirely when nothing is hidden", async () => {
    const app = createApp(undefined, testServerInfo, undefined, {});

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(Object.prototype.hasOwnProperty.call(res.body, "hiddenSettings")).toBe(false);
  });

  it("publishes concrete wildcard restrictions to the UI and refreshes changed exceptions", async () => {
    const env = { GSAM_HIDDEN_SETTINGS: "instance.plugins,instance.experimental.*,!instance.experimental.enableEnvironments" };
    const app = createApp(undefined, testServerInfo, undefined, env);
    const first = await request(app).get("/health");
    expect(first.status).toBe(200);
    expect(first.body.hiddenSettings).toContain("instance.plugins");
    expect(first.body.hiddenSettings).toContain("instance.experimental.enableMemoryConnectors");
    expect(first.body.hiddenSettings).not.toContain("instance.experimental.enableEnvironments");
    expect(first.body.hiddenSettings.some((key: string) => key.includes("*") || key.startsWith("!"))).toBe(false);

    env.GSAM_HIDDEN_SETTINGS = "instance.experimental.*,!instance.experimental.enableMemoryConnectors";
    const second = await request(app).get("/health");
    expect(second.body.hiddenSettings).toContain("instance.experimental.enableEnvironments");
    expect(second.body.hiddenSettings).not.toContain("instance.experimental.enableMemoryConnectors");
  });

  it("returns 200 when the database probe succeeds", async () => {
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    } as unknown as Db;
    const app = createApp(db);

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(res.body).toMatchObject({
      status: "ok",
      version: serverVersion,
      serverInfo: testServerInfo,
    });
  });

  it("warns on full health details when local agent runs cannot be sandboxed (GRE-1094)", async () => {
    const { resetAgentSecretShieldCacheForTests } = await import("@greatstone/adapter-utils/local-process-sandbox");
    vi.stubEnv("GSAM_AGENT_SECRET_SHIELD", "");
    vi.stubEnv("GSAM_AGENT_SECRET_SHIELD_BWRAP", path.join(os.tmpdir(), "gsam-missing-bwrap-for-health-test"));
    resetAgentSecretShieldCacheForTests();
    try {
      const res = await request(createApp(createHealthyDb())).get("/health");

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
      if (process.platform === "linux") {
        expect(res.body.agentSandbox).toMatchObject({ state: "unavailable", command: null });
        expect(res.body.warnings).toEqual(expect.arrayContaining([
          expect.objectContaining({
            code: "agent_sandbox_unavailable",
            message: expect.stringContaining("install bubblewrap"),
          }),
        ]));
      } else {
        expect(res.body.agentSandbox).toMatchObject({ state: "disabled" });
      }
    } finally {
      resetAgentSecretShieldCacheForTests();
    }
  });

  it("returns 503 when the database probe fails", async () => {
    const db = {
      execute: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")),
    } as unknown as Db;
    const app = createApp(db);

    const res = await request(app).get("/health");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: "unhealthy",
      version: serverVersion,
      serverVersion,
      commit: testServerInfo.git.fullSha,
      error: "database_unreachable",
      serverInfo: testServerInfo,
    });
  });

  it("names lost PostgreSQL shared memory on the 503", async () => {
    const lost = new Error('could not open shared memory segment "/PostgreSQL.1450751626": No such file or directory');
    const db = {
      execute: vi.fn().mockRejectedValue(new Error("Failed query: SELECT 1", { cause: lost })),
    } as unknown as Db;
    const app = createApp(db);

    const res = await request(app).get("/health");

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: "unhealthy",
      error: "database_unreachable",
      reason: "shared_memory_lost",
    });
    expect(res.body.hint).toContain("enable-linger");
  });

  it("returns safe server info fallbacks when git metadata is unavailable", async () => {
    const app = createApp(undefined, {
      processStartedAt: "2026-06-26T00:00:00.000Z",
      git: {
        available: false,
        unavailableReason: "git_unavailable",
      },
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.serverInfo).toEqual({
      processStartedAt: "2026-06-26T00:00:00.000Z",
      git: {
        available: false,
        unavailableReason: "git_unavailable",
      },
    });
    // With no git metadata baked in, the exposed commit is null (not omitted).
    expect(res.body.commit).toBeNull();
  });

  it("surfaces a stale database backup warning in full health details", async () => {
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-health-backups-"));
    const backupFile = path.join(backupDir, "paperclip-20260705-031702.sql.gz");
    fs.writeFileSync(backupFile, "backup");
    fs.utimesSync(
      backupFile,
      new Date("2026-07-05T03:17:02.000Z"),
      new Date("2026-07-05T03:17:02.000Z"),
    );
    const app = createApp(createHealthyDb(), testServerInfo, {
      enabled: true,
      backupDir,
      maxAgeHours: 26,
      now: new Date("2026-07-06T13:00:00.000Z"),
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.databaseBackup).toMatchObject({
      status: "warning",
      backupDir,
      maxAgeHours: 26,
      latestBackup: {
        name: "paperclip-20260705-031702.sql.gz",
        ageHours: 33.7,
      },
      warnings: [
        {
          code: "database_backup_stale",
        },
      ],
    });
    expect(res.body.warnings).toEqual(res.body.databaseBackup.warnings);
  });

  it("surfaces database backup failure markers in full health details", async () => {
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-health-backups-"));
    const backupFile = path.join(backupDir, "paperclip-20260706-031702.sql.gz");
    const alertFile = path.join(backupDir, "db-backup-to-s3.failure");
    fs.writeFileSync(backupFile, "backup");
    fs.writeFileSync(alertFile, "db-backup-to-s3 failed at 2026-07-06T03:17:00.000Z exit=1\n");
    const app = createApp(createHealthyDb(), testServerInfo, {
      enabled: true,
      backupDir,
      maxAgeHours: 26,
      alertFile,
      now: new Date("2026-07-06T04:00:00.000Z"),
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.databaseBackup).toMatchObject({
      status: "warning",
      lastFailure: {
        path: alertFile,
        message: "db-backup-to-s3 failed at 2026-07-06T03:17:00.000Z exit=1",
      },
      warnings: [
        {
          code: "database_backup_last_failure",
          message: "db-backup-to-s3 failed at 2026-07-06T03:17:00.000Z exit=1",
        },
      ],
    });
  });

  // GRE-1930: no job writes db-backup-to-s3.failure, so a stray file of that name is not backup state.
  it("ignores a db-backup-to-s3.failure file when no alert file is configured", async () => {
    const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-health-backups-root-"));
    const backupDir = path.join(backupRoot, "backups");
    fs.mkdirSync(backupDir);
    const backupFile = path.join(backupDir, "paperclip-20260706-031702.sql.gz");
    fs.writeFileSync(backupFile, "backup");
    fs.writeFileSync(path.join(backupRoot, "db-backup-to-s3.failure"), "db-backup-to-s3 failed beside backups\n");
    fs.writeFileSync(path.join(backupDir, "db-backup-to-s3.failure"), "db-backup-to-s3 failed in backups\n");
    fs.utimesSync(backupFile, new Date("2026-07-06T03:17:02.000Z"), new Date("2026-07-06T03:17:02.000Z"));
    const app = createApp(createHealthyDb(), testServerInfo, {
      enabled: true,
      backupDir,
      maxAgeHours: 26,
      now: new Date("2026-07-06T04:00:00.000Z"),
    });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.databaseBackup).toMatchObject({ status: "ok", lastFailure: null, warnings: [] });
    expect(res.body.warnings).toBeUndefined();
  });

  it("warns when the runtime exposure ports are in the OS outbound port range (GRE-7956)", async () => {
    const warning = {
      code: "runtime_exposure_ports_in_ephemeral_range",
      message: "Runtime exposure ports 42000-42999 are inside the Linux outbound port range.",
    };
    mockInspectRuntimeExposurePortRange.mockReturnValue([warning]);

    const res = await request(createApp(createHealthyDb())).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual([warning]);
  });

  it("reports the nightly live backup and merges its warnings", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-health-live-backup-"));
    const backupDir = path.join(root, "GSAM-backups");
    fs.mkdirSync(backupDir);
    fs.writeFileSync(path.join(backupDir, "nightly-20261022-023000.sql.gz"), "dump");
    const stateFile = path.join(root, "live-backup.json");
    fs.writeFileSync(stateFile, JSON.stringify({
      version: 1,
      backupDir,
      finishedAt: "2026-10-22T02:41:00Z",
      ok: false,
      failure: "failed: files archive, secrets key archive",
      offsite: { status: "not_configured" },
    }));
    const app = createApp(createHealthyDb(), testServerInfo, undefined, undefined, { stateFile, maxAgeHours: 30 });

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.liveBackup).toMatchObject({
      status: "warning",
      backupDir,
      databaseDump: { name: "nightly-20261022-023000.sql.gz" },
      filesArchive: null,
      secretsKeyArchive: null,
      offsite: { status: "not_configured" },
    });
    expect(res.body.warnings.map((warning: { code: string }) => warning.code)).toEqual([
      "live_backup_last_run_failed",
      "live_backup_offsite_missing",
      "live_backup_files_missing",
      "live_backup_secrets_key_missing",
    ]);
  });

  it("shows anonymous probes the live backup status without paths or failure text", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-health-live-backup-redacted-"));
    const stateFile = path.join(root, "live-backup.json");
    fs.writeFileSync(stateFile, JSON.stringify({
      version: 1,
      backupDir: path.join(root, "missing"),
      ok: false,
      failure: "failed: database dump",
    }));
    const app = express();
    app.use((req, _res, next) => {
      (req as any).actor = { type: "none", source: "none" };
      next();
    });
    app.use(
      "/health",
      healthRoutes({
        execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
        select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn().mockResolvedValue([{ count: 1 }]) })) })),
      } as unknown as Db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
        liveBackupHealth: { stateFile, maxAgeHours: 30 },
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.liveBackup.status).toBe("warning");
    expect(res.body.liveBackup.warnings[0]).toEqual({
      code: "live_backup_last_run_failed",
      message: "Last nightly backup run had a failure.",
    });
    expect(res.body.warnings).toEqual(res.body.liveBackup.warnings);
    expect(res.text).not.toContain(root);
    expect(res.text).not.toContain("failed: database dump");
  });

  it("surfaces redacted database backup warnings for anonymous authenticated probes", async () => {
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-health-redacted-backups-"));
    const backupFile = path.join(backupDir, "paperclip-20260705-031702.sql.gz");
    fs.writeFileSync(backupFile, "backup");
    fs.utimesSync(
      backupFile,
      new Date("2026-07-05T03:17:02.000Z"),
      new Date("2026-07-05T03:17:02.000Z"),
    );
    const { healthRoutes } = await import("../routes/health.js");
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([{ count: 1 }]),
        })),
      })),
    } as unknown as Db;
    const app = express();
    app.use((req, _res, next) => {
      (req as any).actor = { type: "none", source: "none" };
      next();
    });
    app.use(
      "/health",
      healthRoutes(db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
        databaseBackupHealth: {
          enabled: true,
          backupDir,
          maxAgeHours: 26,
          now: new Date("2026-07-06T13:00:00.000Z"),
        },
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      deploymentMode: "authenticated",
      deploymentExposure: "public",
      localAiLoginSupported: false,
      commit: testServerInfo.git.fullSha,
      bootstrapStatus: "ready",
      bootstrapInviteActive: false,
      databaseBackup: {
        enabled: true,
        status: "warning",
        warnings: [
          {
            code: "database_backup_stale",
            message: "Latest database backup is stale.",
          },
        ],
      },
      warnings: [
        {
          code: "database_backup_stale",
          message: "Latest database backup is stale.",
        },
      ],
    });
  });

  describe("partner branding (GRE-1192)", () => {
    const partnerEnv = {
      GSAM_BRAND_NAME: "Partner Co",
      GSAM_BRAND_LOGO_URL: "https://cdn.example.com/partner-logo.svg",
      GSAM_BRAND_PRIMARY_COLOR: "#0f766e",
    };
    const partnerBranding = {
      name: "Partner Co",
      logoUrl: "https://cdn.example.com/partner-logo.svg",
      colors: {
        light: { primary: "#0f766e", primaryForeground: "#f5f7f2" },
        dark: { primary: "#0f766e", primaryForeground: "#f5f7f2" },
      },
    };

    it("omits branding entirely when no brand env var is set", async () => {
      const app = createApp(createHealthyDb(), testServerInfo, undefined, {});

      const res = await request(app).get("/health");

      expect(res.status).toBe(200);
      expect(Object.prototype.hasOwnProperty.call(res.body, "branding")).toBe(false);
    });

    it("returns the partner brand on the full response", async () => {
      const app = createApp(createHealthyDb(), testServerInfo, undefined, partnerEnv);

      const res = await request(app).get("/health");

      expect(res.status).toBe(200);
      expect(res.body.branding).toEqual(partnerBranding);
    });

    it("returns the partner brand to anonymous callers so the sign-in page can show it", async () => {
      const db = {
        execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn().mockResolvedValue([{ count: 1 }]),
          })),
        })),
      } as unknown as Db;
      const app = express();
      app.use((req, _res, next) => {
        (req as any).actor = { type: "none", source: "none" };
        next();
      });
      app.use(
        "/health",
        healthRoutes(db, {
          deploymentMode: "authenticated",
          deploymentExposure: "public",
          authReady: true,
          companyDeletionEnabled: false,
          serverInfo: testServerInfo,
          runtimeEnv: partnerEnv,
        }),
      );

      const res = await request(app).get("/health");

      expect(res.status).toBe(200);
      expect(res.body.serverInfo).toBeUndefined();
      expect(res.body.branding).toEqual(partnerBranding);
    });

    it("drops a colour that fails contrast and keeps the rest of the brand", async () => {
      const app = createApp(undefined, testServerInfo, undefined, {
        GSAM_BRAND_NAME: "Partner Co",
        GSAM_BRAND_PRIMARY_COLOR: "#ffff00",
      });

      const res = await request(app).get("/health");

      expect(res.status).toBe(200);
      expect(res.body.branding).toEqual({
        name: "Partner Co",
        logoUrl: null,
        colors: { light: null, dark: { primary: "#ffff00", primaryForeground: "#0e1611" } },
      });
    });
  });

  it("redacts detailed metadata for anonymous requests in authenticated mode", async () => {
    const devServerStatus = await import("../dev-server-status.js");
    vi.spyOn(devServerStatus, "readPersistedDevServerStatus").mockReturnValue(undefined);
    const { healthRoutes } = await import("../routes/health.js");
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([{ count: 1 }]),
        })),
      })),
    } as unknown as Db;
    const app = express();
    app.use((req, _res, next) => {
      (req as any).actor = { type: "none", source: "none" };
      next();
    });
    app.use(
      "/health",
      healthRoutes(db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      deploymentMode: "authenticated",
      deploymentExposure: "public",
      localAiLoginSupported: false,
      commit: testServerInfo.git.fullSha,
      bootstrapStatus: "ready",
      bootstrapInviteActive: false,
    });
    expect(res.body.serverInfo).toBeUndefined();
  });

  it("redacts detailed metadata when authenticated mode is reached without auth middleware", async () => {
    const devServerStatus = await import("../dev-server-status.js");
    vi.spyOn(devServerStatus, "readPersistedDevServerStatus").mockReturnValue(undefined);
    const { healthRoutes } = await import("../routes/health.js");
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([{ count: 1 }]),
        })),
      })),
    } as unknown as Db;
    const app = express();
    app.use(
      "/health",
      healthRoutes(db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      deploymentMode: "authenticated",
      deploymentExposure: "public",
      localAiLoginSupported: false,
      commit: testServerInfo.git.fullSha,
      bootstrapStatus: "ready",
      bootstrapInviteActive: false,
    });
    expect(res.body.serverInfo).toBeUndefined();
  });

  it("keeps detailed metadata for authenticated requests in authenticated mode", async () => {
    const devServerStatus = await import("../dev-server-status.js");
    vi.spyOn(devServerStatus, "readPersistedDevServerStatus").mockReturnValue(undefined);
    const { healthRoutes } = await import("../routes/health.js");
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([{ count: 1 }]),
        })),
      })),
    } as unknown as Db;
    const app = express();
    app.use((req, _res, next) => {
      (req as any).actor = { type: "board", userId: "user-1", source: "session" };
      next();
    });
    app.use(
      "/health",
      healthRoutes(db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      version: serverVersion,
      serverVersion,
      deploymentMode: "authenticated",
      deploymentExposure: "public",
      authReady: true,
      bootstrapStatus: "ready",
      bootstrapInviteActive: false,
      features: {
        companyDeletionEnabled: false,
      },
      serverInfo: testServerInfo,
    });
  });

  it("reports bootstrap_pending in authenticated mode when no instance admin exists", async () => {
    const { healthRoutes } = await import("../routes/health.js");
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([{ count: 0 }]),
        })),
      })),
    } as unknown as Db;
    const app = express();
    app.use((req, _res, next) => {
      (req as any).actor = { type: "none", source: "none" };
      next();
    });
    app.use(
      "/health",
      healthRoutes(db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      bootstrapStatus: "bootstrap_pending",
      bootstrapInviteActive: false,
    });
  });

  it("reports bootstrapStatus ready for cloud-managed instances regardless of instance admin count", async () => {
    vi.stubEnv("GSAM_CLOUD_TENANT_SERVER_TOKEN", "test-tenant-server-token");
    const { healthRoutes } = await import("../routes/health.js");
    const db = {
      execute: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([{ count: 0 }]),
        })),
      })),
    } as unknown as Db;
    const app = express();
    app.use((req, _res, next) => {
      (req as any).actor = { type: "none", source: "none" };
      next();
    });
    app.use(
      "/health",
      healthRoutes(db, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      bootstrapStatus: "ready",
      bootstrapInviteActive: false,
    });
  });

  it("omits version and serverVersion on 503 database outages for unauthenticated callers in authenticated mode", async () => {
    const { healthRoutes } = await import("../routes/health.js");
    const failingDb = {
      execute: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")),
    } as unknown as Db;

    const anonApp = express();
    anonApp.use((req, _res, next) => {
      (req as any).actor = { type: "none", source: "none" };
      next();
    });
    anonApp.use(
      "/health",
      healthRoutes(failingDb, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const anonRes = await request(anonApp).get("/health").expect(503);
    expect(anonRes.body).toEqual({
      status: "unhealthy",
      commit: testServerInfo.git.fullSha,
      error: "database_unreachable",
    });
    expect(anonRes.body.version).toBeUndefined();
    expect(anonRes.body.serverVersion).toBeUndefined();
    expect(anonRes.body.serverInfo).toBeUndefined();

    const boardApp = express();
    boardApp.use((req, _res, next) => {
      (req as any).actor = { type: "board", userId: "user-1", source: "session" };
      next();
    });
    boardApp.use(
      "/health",
      healthRoutes(failingDb, {
        deploymentMode: "authenticated",
        deploymentExposure: "public",
        authReady: true,
        companyDeletionEnabled: false,
        serverInfo: testServerInfo,
      }),
    );

    const boardRes = await request(boardApp).get("/health").expect(503);
    expect(boardRes.body).toEqual({
      status: "unhealthy",
      version: serverVersion,
      serverVersion,
      commit: testServerInfo.git.fullSha,
      error: "database_unreachable",
      serverInfo: testServerInfo,
    });
  });
});

describe("GET /health/live-release (GRE-50)", () => {
  function createActorApp(actorType: string | null) {
    const app = express();
    app.use((req, _res, next) => {
      if (actorType) (req as unknown as { actor: { type: string } }).actor = { type: actorType };
      next();
    });
    app.use(
      "/health",
      healthRoutes(createHealthyDb(), {
        deploymentMode: "authenticated",
        deploymentExposure: "private",
        authReady: true,
        companyDeletionEnabled: true,
        serverInfo: testServerInfo,
      }),
    );
    return app;
  }

  it("requires a signed-in caller", async () => {
    expect((await request(createActorApp(null)).get("/health/live-release?ref=abcdef1")).status).toBe(401);
    expect((await request(createActorApp("none")).get("/health/live-release?ref=abcdef1")).status).toBe(401);
  });

  it("accepts only a commit SHA or a release tag as ref", async () => {
    const res = await request(createActorApp("agent")).get("/health/live-release").query({ ref: "--output=/tmp/x" });
    expect(res.status).toBe(400);
  });
});
