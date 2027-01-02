import { mkdir, mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runDatabaseBackup, selectBackupsToPrune, type BackupRetentionPolicy } from "./backup-lib.js";

vi.mock("postgres", () => ({ default: () => Object.assign(async () => [], { end: async () => {} }) }));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LIVE: BackupRetentionPolicy = { hourlyDays: 2, dailyDays: 7, weeklyWeeks: 4, monthlyMonths: 1 };
// Saturday 2 January 2027, 10:30 local time.
const NOW = new Date(2027, 0, 2, 10, 30).getTime();

const at = (mtimeMs: number) => ({ fullPath: new Date(mtimeMs).toISOString(), mtimeMs });
const local = (month: number, day: number, hour: number) => at(new Date(month === 12 ? 2026 : 2027, month - 1, day, hour).getTime());
const hourly = (from: number, to: number) =>
  Array.from({ length: Math.floor((to - from) / HOUR) + 1 }, (_, i) => at(to - i * HOUR));
function kept<T extends { fullPath: string; mtimeMs: number }>(backups: T[], retention: BackupRetentionPolicy, now = NOW) {
  const pruned = new Set(selectBackupsToPrune(backups, retention, now));
  return backups.filter((backup) => !pruned.has(backup));
}

describe("backup retention", () => {
  it("keeps every backup up to exactly 2 days old, then thins", () => {
    const newerSameDay = at(NOW - 2 * DAY + HOUR);
    const edge = at(NOW - 2 * DAY);
    const past = at(NOW - 2 * DAY - 1);
    expect(kept([newerSameDay, edge, past], LIVE)).toEqual([newerSameDay, edge]);
  });

  it("keeps the newest backup of each calendar day from 2 to 7 days", () => {
    const result = kept(hourly(NOW - 7 * DAY + HOUR, NOW), LIVE);
    expect(result.filter((b) => b.mtimeMs >= NOW - 2 * DAY)).toHaveLength(49);
    const thinned = result.filter((b) => b.mtimeMs < NOW - 2 * DAY);
    // 31 December still has hourly backups, so its newest one is among those.
    expect(thinned.map((b) => new Date(b.mtimeMs).getDate())).toEqual([30, 29, 28, 27, 26]);
    expect(thinned.every((b) => new Date(b.mtimeMs).getHours() === 23)).toBe(true);
  });

  it("keeps a day's only backup, whatever its hour", () => {
    const backups = [local(1, 2, 10), local(12, 30, 3), local(12, 28, 15)];
    expect(kept(backups, LIVE)).toEqual(backups);
  });

  it("hands over to the weekly and monthly tiers as before", () => {
    // Older than 7 days: Fri 25, Thu 24 and Mon 21 December share a week; the 20th is the week before.
    const week = [local(12, 25, 23), local(12, 24, 23), local(12, 21, 23)];
    const weekBefore = [local(12, 20, 23), local(12, 19, 23)];
    const monthly = [at(new Date(2026, 11, 4, 12).getTime()), at(new Date(2026, 11, 3, 12).getTime())];
    const tooOld = at(new Date(2026, 9, 15, 12).getTime());
    const backups = [local(1, 2, 10), ...week, ...weekBefore, ...monthly, tooOld];
    const expected = [local(1, 2, 10), week[0], weekBefore[0], monthly[0]];
    expect(kept(backups, LIVE)).toEqual(expected);
    expect(kept(backups, { ...LIVE, hourlyDays: undefined })).toEqual(expected);
  });

  it("leaves the same weekly and monthly backups as the old rule after months of hourly runs", () => {
    const run = (retention: BackupRetentionPolicy) => {
      let files: ReturnType<typeof at>[] = [];
      for (let now = NOW - 90 * DAY; now <= NOW; now += HOUR) {
        files = kept([...files, at(now)], retention, now);
        expect(files.at(-1)?.mtimeMs).toBe(now);
      }
      return files;
    };
    const older = (files: ReturnType<typeof at>[]) => files.filter((b) => b.mtimeMs < NOW - 8 * DAY);
    const thinned = run(LIVE);
    expect(older(thinned)).toEqual(older(run({ ...LIVE, hourlyDays: undefined })));
    expect(older(thinned).length).toBeGreaterThanOrEqual(3);
  });

  it("keeps every backup for the whole daily window when hourlyDays is absent or longer", () => {
    const backups = hourly(NOW - 30 * DAY, NOW);
    const days30 = { dailyDays: 30, weeklyWeeks: 4, monthlyMonths: 1 };
    expect(kept(backups, days30)).toEqual(backups);
    expect(kept(backups, { ...days30, hourlyDays: 30 })).toEqual(backups);
    expect(kept(backups, { ...LIVE, hourlyDays: 30 })).toEqual(backups);
  });

  it("changes nothing when it runs twice", () => {
    const once = kept(hourly(NOW - 40 * DAY, NOW), LIVE);
    expect(selectBackupsToPrune(once, LIVE, NOW)).toEqual([]);
  });

  it("never selects the newest backup", () => {
    for (const hourlyDays of [undefined, 0, 2, 30]) {
      const backups = hourly(NOW - 40 * DAY, NOW);
      expect(selectBackupsToPrune(backups, { ...LIVE, hourlyDays }, NOW)).not.toContain(backups[0]);
    }
  });
});

describe("pruning after a backup run", () => {
  const dirs: string[] = [];
  const sql = "--\n-- PostgreSQL database dump\n\nCREATE TABLE public.fixture (id int);\n-- PostgreSQL database dump complete\n--\n";

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function fixture(exitCode: number) {
    const dir = await mkdtemp(join(tmpdir(), "backup-retention-"));
    dirs.push(dir);
    const bin = join(dir, "fake-pg-dump");
    await writeFile(
      bin,
      `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(sql)}, () => process.exit(${exitCode}));\n`,
      { mode: 0o755 },
    );
    vi.stubEnv("GSAM_PG_DUMP_PATH", bin);
    const backupDir = join(dir, "backups");
    await mkdir(backupDir);
    for (const hour of [1, 2, 3]) {
      const file = join(backupDir, `paperclip-old-${hour}.sql.gz`);
      const date = new Date();
      date.setDate(date.getDate() - 4);
      date.setHours(hour, 0, 0, 0);
      await writeFile(file, gzipSync(sql));
      await utimes(file, date, date);
    }
    return backupDir;
  }
  const backup = (backupDir: string) =>
    runDatabaseBackup({ connectionString: "postgres://test@localhost/fixture", backupDir, backupEngine: "pg_dump", retention: LIVE });

  it("keeps the new backup and the newest of an old day", async () => {
    const backupDir = await fixture(0);
    const result = await backup(backupDir);
    expect(result.prunedCount).toBe(2);
    expect((await readdir(backupDir)).map((name) => join(backupDir, name)).sort()).toEqual(
      [result.backupFile, join(backupDir, "paperclip-old-3.sql.gz")].sort(),
    );
  });

  it("removes nothing when the dump fails", async () => {
    const backupDir = await fixture(1);
    await expect(backup(backupDir)).rejects.toThrow(/failed with exit code 1/);
    expect((await readdir(backupDir)).sort()).toEqual([1, 2, 3].map((hour) => `paperclip-old-${hour}.sql.gz`));
  });

  it("keeps the new backup when the pruning after it fails", async () => {
    const backupDir = await fixture(0);
    // A dangling link makes the directory scan throw.
    await symlink(join(backupDir, "missing"), join(backupDir, "paperclip-broken.sql.gz"));
    await expect(backup(backupDir)).rejects.toThrow(/ENOENT/);
    expect(await readdir(backupDir)).toHaveLength(5);
  });
});
