import { describe, expect, it } from "vitest";
import type { Db } from "@greatstone/db";
import { instanceSettingsService } from "../services/instance-settings.js";

const MANAGED_ENV = { GSAM_MANAGED_CONFIG: JSON.stringify({ v: 1, mode: "cloud", catalogVersion: "2026.720.0", features: {}, plugins: { autoInstall: [] } }) };
const TIERS = { weeklyWeeks: 4, monthlyMonths: 1 };

/** Mirrors the stub in instance-settings-managed-overlay.test.ts. */
function service(general: Record<string, unknown>, runtimeEnv: Record<string, string> = {}) {
  const row = {
    id: "row-1",
    singletonKey: "default",
    defaultEnvironmentId: null,
    general,
    experimental: {},
    createdAt: new Date("2026-06-20T00:00:00.000Z"),
    updatedAt: new Date("2026-06-20T00:00:00.000Z"),
  };
  const db = {
    select: () => ({ from: () => Object.assign(Promise.resolve([]), { where: () => Promise.resolve([row]) }) }),
  } as unknown as Db;
  return instanceSettingsService(db, { runtimeEnv });
}

async function retention(general: Record<string, unknown>, runtimeEnv?: Record<string, string>) {
  return (await service(general, runtimeEnv).getGeneral()).backupRetention;
}

describe("backup retention for settings stored without hourlyDays (GRE-10701)", () => {
  it("keeps every backup for 2 days on the default 7 days, stored or not", async () => {
    const expected = { hourlyDays: 2, dailyDays: 7, ...TIERS };
    expect(await retention({})).toEqual(expected);
    expect(await retention({ backupRetention: { dailyDays: 7, ...TIERS } })).toEqual(expected);
  });

  it("uses the same default when the stored settings do not parse", async () => {
    expect(await retention({ backupRetention: { dailyDays: 99 } })).toEqual({ hourlyDays: 2, dailyDays: 7, ...TIERS });
  });

  it("keeps every backup for any other number of days", async () => {
    for (const dailyDays of [3, 14, 30]) {
      expect(await retention({ backupRetention: { dailyDays, ...TIERS } })).toEqual({
        hourlyDays: dailyDays,
        dailyDays,
        ...TIERS,
      });
    }
  });

  it("keeps every backup for all daily days on a client install", async () => {
    expect(await retention({}, MANAGED_ENV)).toEqual({ hourlyDays: 7, dailyDays: 7, ...TIERS });
    expect(await retention({ backupRetention: { dailyDays: 30, ...TIERS } }, MANAGED_ENV)).toEqual({
      hourlyDays: 30,
      dailyDays: 30,
      ...TIERS,
    });
  });

  it("keeps a stored hourlyDays", async () => {
    const backupRetention = { hourlyDays: 7, dailyDays: 7, ...TIERS };
    expect(await retention({ backupRetention })).toEqual(backupRetention);
  });
});
