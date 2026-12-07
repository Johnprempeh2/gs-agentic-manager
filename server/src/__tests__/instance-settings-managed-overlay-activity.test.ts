import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activityLog, companies, createDb } from "@greatstone/db";
import {
  MANAGED_OVERLAY_APPLIED_ACTION,
  instanceSettingsService,
} from "../services/instance-settings.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

// Greatstone (GRE-7145): the managed overlay is never persisted, so the first
// read that sees it change a switch writes one activity row per company and
// later reads write none. scripts/beta-switch-age.mjs reads that row as the
// switch's "on since" date.
function managedEnv(features: Record<string, boolean>) {
  return {
    GSAM_MANAGED_CONFIG: JSON.stringify({
      v: 1,
      mode: "cloud",
      catalogVersion: "2026.720.0",
      features,
      plugins: { autoInstall: [] },
    }),
  };
}

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("managed overlay activity row", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  const companyIds = [randomUUID(), randomUUID()];

  beforeAll(async () => {
    temporary = await startEmbeddedPostgresTestDatabase("gsam-managed-overlay-activity-");
    db = createDb(temporary.connectionString);
    for (const id of companyIds) {
      await db.insert(companies).values({ id, name: "Overlay co", issuePrefix: `O${id.slice(0, 6)}` });
    }
  });
  afterAll(async () => {
    await temporary?.cleanup();
  });

  const overlayRows = () =>
    db.select().from(activityLog).where(eq(activityLog.action, MANAGED_OVERLAY_APPLIED_ACTION));

  it("writes one row per company on the first read and none on 10 more reads or a restart", async () => {
    const env = managedEnv({ enablePipelines: true });
    const svc = instanceSettingsService(db, { runtimeEnv: env });

    expect((await svc.getExperimental()).enablePipelines).toBe(true);
    const first = await overlayRows();
    expect(first).toHaveLength(2);
    expect(first.map((row) => row.companyId).sort()).toEqual([...companyIds].sort());
    for (const row of first) {
      expect(row.actorType).toBe("system");
      expect(row.entityType).toBe("instance_settings");
      expect(row.details).toMatchObject({ key: "enablePipelines", oldValue: false, newValue: true });
    }

    for (let i = 0; i < 10; i += 1) await svc.getExperimental();
    await svc.get();
    expect(await overlayRows()).toHaveLength(2);

    // A new process has an empty in-memory record; the activity log stops a repeat.
    const restartedDb = createDb(temporary.connectionString);
    await instanceSettingsService(restartedDb, { runtimeEnv: env }).getExperimental();
    expect(await overlayRows()).toHaveLength(2);
  });

  it("writes nothing when the managed value equals the value without the overlay", async () => {
    const svc = instanceSettingsService(db, { runtimeEnv: managedEnv({ enableSandboxDuplexBridge: false }) });
    await svc.getExperimental();
    const rows = await overlayRows();
    expect(rows.filter((row) => row.details?.key === "enableSandboxDuplexBridge")).toHaveLength(0);
  });
});
