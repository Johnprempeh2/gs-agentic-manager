import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkMigrationNumbering } from "./check-migration-numbering.js";
import { analyzeMigrationSafety } from "./check-migration-safety.js";
import {
  renumberMigrations,
  type Journal,
  type RegenerateSnapshotInput,
} from "./renumber-migrations.js";

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.com",
  GIT_COMMITTER_NAME: "fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.com",
};

const fixtures: string[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function git(cwd: string, args: string[]) {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

type FixtureMigration = { tag: string; when: number; sql: string };

async function writeMigrations(dbDir: string, migrations: FixtureMigration[]) {
  const migrationsDir = join(dbDir, "src", "migrations");
  await mkdir(join(migrationsDir, "meta"), { recursive: true });
  const journal: Journal = {
    version: "7",
    dialect: "postgresql",
    entries: migrations.map((migration) => ({
      idx: Number(migration.tag.slice(0, 4)),
      version: "7",
      when: migration.when,
      tag: migration.tag,
      breakpoints: true,
    })),
  };
  await writeFile(join(migrationsDir, "meta", "_journal.json"), JSON.stringify(journal, null, 2));
  for (const migration of migrations) {
    await writeFile(join(migrationsDir, `${migration.tag}.sql`), migration.sql);
    await writeFile(
      join(migrationsDir, "meta", `${migration.tag.slice(0, 4)}_snapshot.json`),
      JSON.stringify({ id: migration.tag, prevId: "unknown" }, null, 2),
    );
  }
}

const INIT = { tag: "0000_init", when: 1_000, sql: 'CREATE TABLE "widgets" ("id" uuid PRIMARY KEY);\n' };
const MAIN = { tag: "0001_main_gadgets", when: 3_000, sql: 'CREATE TABLE "gadgets" ("id" uuid PRIMARY KEY);\n' };
const BRANCH = { tag: "0001_branch_widget_name", when: 2_000, sql: 'ALTER TABLE "widgets" ADD COLUMN "name" text;\n' };
const BRANCH_TWO = { tag: "0002_branch_widget_size", when: 2_500, sql: 'ALTER TABLE "widgets" ADD COLUMN "size" integer;\n' };

/**
 * A repo where main and the feature branch each added a migration numbered
 * 0001 after the shared 0000. The feature branch has merged main and stopped
 * on the journal/snapshot conflict, as `-merge` in .gitattributes forces.
 */
async function createClashFixture(options: { releaseBranchCommit?: boolean } = {}) {
  const repo = await mkdtemp(join(tmpdir(), "renumber-fixture-"));
  fixtures.push(repo);
  const dbDir = join(repo, "packages", "db");
  git(repo, ["init", "-q", "-b", "main"]);
  await mkdir(dbDir, { recursive: true });
  await writeFile(join(dbDir, ".gitattributes"), "src/migrations/meta/** -diff -merge\n");
  await writeMigrations(dbDir, [INIT]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);

  git(repo, ["checkout", "-q", "-b", "feature"]);
  await writeMigrations(dbDir, [INIT, BRANCH, BRANCH_TWO]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "feature migrations"]);
  if (options.releaseBranchCommit) git(repo, ["tag", "live-2026-12-04.1"]);

  git(repo, ["checkout", "-q", "main"]);
  // Main moved on: its own 0001 lands first.
  await writeMigrations(dbDir, [INIT, MAIN]);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "main migration"]);

  git(repo, ["checkout", "-q", "feature"]);
  try {
    git(repo, ["merge", "-q", "--no-edit", "main"]);
  } catch {
    // Expected: _journal.json and the 0001 snapshot conflict.
  }
  return { repo, dbDir, migrationsDir: join(dbDir, "src", "migrations") };
}

/** Stands in for drizzle-kit: records the newest snapshot it would diff against. */
function fakeRegenerate(calls: Array<RegenerateSnapshotInput & { newestSnapshot: string; prevId: string }>) {
  return async (input: RegenerateSnapshotInput) => {
    const metaDir = join(input.dbDir, "src", "migrations", "meta");
    const snapshots = (await readdir(metaDir)).filter((file) => file.endsWith("_snapshot.json")).sort();
    const newestSnapshot = snapshots.at(-1)!;
    const prevId = (JSON.parse(await readFile(join(metaDir, newestSnapshot), "utf8")) as { id: string }).id;
    calls.push({ ...input, newestSnapshot, prevId });
    await writeFile(
      join(metaDir, `${input.lastTag.slice(0, 4)}_snapshot.json`),
      JSON.stringify({ id: input.lastTag, prevId }, null, 2),
    );
  };
}

describe("renumberMigrations", () => {
  it("moves the branch's migrations after main's last one and leaves check:migrations passing", async () => {
    const { dbDir, migrationsDir } = await createClashFixture();
    const calls: Parameters<typeof fakeRegenerate>[0] = [];

    const result = await renumberMigrations({
      dbDir,
      baseRef: "main",
      releasedTagPatterns: ["live-*"],
      regenerateSnapshot: fakeRegenerate(calls),
    });

    expect(result.changed).toBe(true);
    expect(result.plan).toEqual([
      { from: "0001_branch_widget_name", to: "0002_branch_widget_name" },
      { from: "0002_branch_widget_size", to: "0003_branch_widget_size" },
    ]);

    const sqlFiles = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql")).sort();
    expect(sqlFiles).toEqual([
      "0000_init.sql",
      "0001_main_gadgets.sql",
      "0002_branch_widget_name.sql",
      "0003_branch_widget_size.sql",
    ]);
    expect(await readFile(join(migrationsDir, "0002_branch_widget_name.sql"), "utf8")).toBe(BRANCH.sql);

    const journal = JSON.parse(await readFile(join(migrationsDir, "meta", "_journal.json"), "utf8")) as Journal;
    expect(journal.entries.map(({ idx, tag, when }) => ({ idx, tag, when }))).toEqual([
      { idx: 0, tag: "0000_init", when: 1_000 },
      { idx: 1, tag: "0001_main_gadgets", when: 3_000 },
      // The branch's migrations were written before main's, so `when` moves past main's.
      { idx: 2, tag: "0002_branch_widget_name", when: 3_001 },
      { idx: 3, tag: "0003_branch_widget_size", when: 3_002 },
    ]);

    // drizzle-kit diffed against main's newest snapshot and wrote the branch's last number.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ newestSnapshot: "0001_snapshot.json", prevId: MAIN.tag, lastTag: "0003_branch_widget_size" });
    expect(calls[0]!.journalBeforeLast.entries.map((entry) => entry.tag)).toEqual([
      "0000_init",
      "0001_main_gadgets",
      "0002_branch_widget_name",
    ]);
    const snapshots = (await readdir(join(migrationsDir, "meta"))).filter((file) => file.endsWith("_snapshot.json")).sort();
    expect(snapshots).toEqual(["0000_snapshot.json", "0001_snapshot.json", "0003_snapshot.json"]);
    expect(JSON.parse(await readFile(join(migrationsDir, "meta", "0001_snapshot.json"), "utf8"))).toMatchObject({ id: MAIN.tag });

    // check:migrations on the fixture: numbering, then safety.
    await expect(checkMigrationNumbering(migrationsDir)).resolves.toBeUndefined();
    const migrations = await Promise.all(
      sqlFiles.map(async (fileName) => ({ fileName, sql: await readFile(join(migrationsDir, fileName), "utf8") })),
    );
    expect(analyzeMigrationSafety(migrations).newFindings).toEqual([]);

    // A second run finds nothing to do.
    const again = await renumberMigrations({
      dbDir,
      baseRef: "main",
      releasedTagPatterns: ["live-*"],
      regenerateSnapshot: fakeRegenerate(calls),
    });
    expect(again.changed).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("refuses to renumber a migration that is in a release tag", async () => {
    const { dbDir, migrationsDir } = await createClashFixture({ releaseBranchCommit: true });
    const calls: Parameters<typeof fakeRegenerate>[0] = [];

    await expect(
      renumberMigrations({
        dbDir,
        baseRef: "main",
        releasedTagPatterns: ["live-*"],
        regenerateSnapshot: fakeRegenerate(calls),
      }),
    ).rejects.toThrow(/already in a release: 0001_branch_widget_name\.sql \(live-2026-12-04\.1\)/);

    expect(calls).toHaveLength(0);
    expect(existsSync(join(migrationsDir, "0001_branch_widget_name.sql"))).toBe(true);
    expect(existsSync(join(migrationsDir, "0002_branch_widget_name.sql"))).toBe(false);
  });

  it("asks for a merge when the branch lacks main's migrations", async () => {
    const { repo, dbDir } = await createClashFixture();
    git(repo, ["merge", "--abort"]);

    await expect(
      renumberMigrations({
        dbDir,
        baseRef: "main",
        releasedTagPatterns: ["live-*"],
        regenerateSnapshot: fakeRegenerate([]),
      }),
    ).rejects.toThrow(/Merge main first/);
  });
});
