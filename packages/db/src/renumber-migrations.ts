// Moves this branch's new migrations to just after the base branch's last
// migration: renames the .sql files, rewrites their journal entries (tag, idx,
// when), restores the base snapshots and regenerates the newest one with
// drizzle-kit, then runs check:migrations. See doc/DATABASE.md "Migration
// snapshots". Refuses any migration that is already in a release tag.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type JournalEntry = {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
};

export type Journal = {
  version: string;
  dialect: string;
  entries: JournalEntry[];
};

export type RenumberPlanItem = {
  from: string;
  to: string;
};

export type RegenerateSnapshotInput = {
  /** packages/db directory. */
  dbDir: string;
  /** Journal ending just before the last renumbered migration; drizzle-kit appends one entry to it. */
  journalBeforeLast: Journal;
  /** Tag of the last renumbered migration, whose snapshot is needed. */
  lastTag: string;
};

export type RenumberOptions = {
  /** packages/db directory (git commands run here). */
  dbDir: string;
  /** Ref whose migrations come first, for example origin/main. */
  baseRef: string;
  /** Tag patterns that mark a release; a migration found in one is never renumbered. */
  releasedTagPatterns: string[];
  regenerateSnapshot: (input: RegenerateSnapshotInput) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
};

export type RenumberResult = {
  plan: RenumberPlanItem[];
  changed: boolean;
};

export const DEFAULT_RELEASED_TAG_PATTERNS = ["live-*", "rc-*", "v*"];
const TEMP_MIGRATION_NAME = "gsam_renumber_tmp";

function git(dbDir: string, args: string[], input?: string): string {
  return execFileSync("git", args, {
    cwd: dbDir,
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
}

function withNumber(tag: string, number: number): string {
  if (!/^\d{4}_/.test(tag)) throw new Error(`Migration ${tag} does not start with a 4-digit number`);
  return `${String(number).padStart(4, "0")}${tag.slice(4)}`;
}

function parseJournal(raw: string, label: string): Journal {
  try {
    return JSON.parse(raw) as Journal;
  } catch {
    throw new Error(`${label} is not valid JSON`);
  }
}

function serializeJournal(journal: Journal): string {
  // Same layout drizzle-kit writes: two-space indent, no trailing newline.
  return JSON.stringify(journal, null, 2);
}

function readRefFile(dbDir: string, ref: string, path: string): string | null {
  try {
    return git(dbDir, ["show", `${ref}:./${path}`]);
  } catch {
    return null;
  }
}

/** Branch migrations whose file is in a release tag, as "file (tag)" strings. */
export function findReleasedMigrations(
  dbDir: string,
  files: string[],
  releasedTagPatterns: string[],
): string[] {
  if (files.length === 0 || releasedTagPatterns.length === 0) return [];
  const tags = git(dbDir, ["tag", "--list", ...releasedTagPatterns])
    .split("\n")
    .filter(Boolean);
  if (tags.length === 0) return [];
  const prefix = git(dbDir, ["rev-parse", "--show-prefix"]).trim();
  const queries = tags.flatMap((tag) =>
    files.map((file) => ({ tag, file, spec: `${tag}:${prefix}src/migrations/${file}` })),
  );
  const output = git(
    dbDir,
    ["cat-file", "--batch-check=%(objectname)"],
    `${queries.map((query) => query.spec).join("\n")}\n`,
  ).split("\n");
  const released = new Map<string, string>();
  queries.forEach((query, index) => {
    if (!output[index]?.endsWith("missing") && !released.has(query.file)) {
      released.set(query.file, query.tag);
    }
  });
  return [...released].map(([file, tag]) => `${file} (${tag})`);
}

async function listSnapshotFiles(metaDir: string): Promise<string[]> {
  return (await readdir(metaDir)).filter((entry) => entry.endsWith("_snapshot.json")).sort();
}

export async function renumberMigrations(options: RenumberOptions): Promise<RenumberResult> {
  const { dbDir, baseRef } = options;
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  const migrationsDir = join(dbDir, "src", "migrations");
  const metaDir = join(migrationsDir, "meta");
  const journalPath = join(metaDir, "_journal.json");

  const baseJournalRaw = readRefFile(dbDir, baseRef, "src/migrations/meta/_journal.json");
  if (baseJournalRaw === null) {
    throw new Error(`Cannot read the migration journal at ${baseRef}. Run git fetch, or pass --base <ref>.`);
  }
  const baseJournal = parseJournal(baseJournalRaw, `${baseRef} journal`);
  const baseTags = new Set(baseJournal.entries.map((entry) => entry.tag));

  const localFiles = (await readdir(migrationsDir)).filter((entry) => entry.endsWith(".sql")).sort();
  const localTags = new Set(localFiles.map((file) => file.slice(0, -".sql".length)));
  const missing = [...baseTags].filter((tag) => !localTags.has(tag));
  if (missing.length > 0) {
    throw new Error(
      `This branch does not have ${missing.length} migration(s) from ${baseRef} (first: ${missing[0]}). Merge ${baseRef} first, then run renumber.`,
    );
  }

  const branchFiles = localFiles.filter((file) => !baseTags.has(file.slice(0, -".sql".length)));
  if (branchFiles.length === 0) {
    log(`No migrations on this branch beyond ${baseRef}. Nothing to renumber.`);
    return { plan: [], changed: false };
  }

  const released = findReleasedMigrations(dbDir, branchFiles, options.releasedTagPatterns);
  if (released.length > 0) {
    throw new Error(
      `Refusing to renumber migration(s) already in a release: ${released.join(", ")}. A released migration must never be renamed (doc/DATABASE.md, Taking upstream migrations, rule 5).`,
    );
  }

  // Keep each migration's original `when` where we know it: from the
  // working-tree journal, or from HEAD's when a merge left conflict markers in it.
  const currentJournalRaw = existsSync(journalPath) ? await readFile(journalPath, "utf8") : "";
  const knownEntries = new Map<string, JournalEntry>();
  for (const raw of [readRefFile(dbDir, "HEAD", "src/migrations/meta/_journal.json"), currentJournalRaw]) {
    let entries: JournalEntry[] = [];
    try {
      entries = raw ? (JSON.parse(raw) as Journal).entries : [];
    } catch {
      continue;
    }
    for (const entry of entries) knownEntries.set(entry.tag, entry);
  }

  const lastBase = baseJournal.entries.at(-1);
  let nextNumber = lastBase ? lastBase.idx + 1 : 0;
  let previousWhen = lastBase?.when ?? 0;
  const plan: RenumberPlanItem[] = [];
  const branchEntries: JournalEntry[] = [];
  for (const file of branchFiles) {
    const from = file.slice(0, -".sql".length);
    const to = withNumber(from, nextNumber);
    const original = knownEntries.get(from);
    const when = Math.max(original?.when ?? now(), previousWhen + 1);
    branchEntries.push({
      idx: nextNumber,
      version: original?.version ?? lastBase?.version ?? "7",
      when,
      tag: to,
      breakpoints: original?.breakpoints ?? true,
    });
    plan.push({ from, to });
    previousWhen = when;
    nextNumber += 1;
  }

  const finalJournal: Journal = { ...baseJournal, entries: [...baseJournal.entries, ...branchEntries] };
  const lastTag = plan.at(-1)!.to;
  const lastSnapshot = `${lastTag.slice(0, 4)}_snapshot.json`;
  const alreadyClean =
    plan.every((item) => item.from === item.to) &&
    currentJournalRaw === serializeJournal(finalJournal) &&
    (await listSnapshotFiles(metaDir)).at(-1) === lastSnapshot;
  if (alreadyClean) {
    log(`Migrations already follow ${baseRef}: ${plan.map((item) => item.to).join(", ")}.`);
    return { plan, changed: false };
  }

  for (const item of plan) {
    if (item.from === item.to) continue;
    if (existsSync(join(migrationsDir, `${item.to}.sql`))) {
      throw new Error(`Cannot rename ${item.from}.sql: ${item.to}.sql already exists`);
    }
  }
  for (const item of plan) {
    if (item.from !== item.to) {
      await rename(join(migrationsDir, `${item.from}.sql`), join(migrationsDir, `${item.to}.sql`));
      log(`${item.from} -> ${item.to}`);
    }
  }

  // Put back the base branch's snapshots, then drop every other snapshot, so
  // the newest snapshot on disk is the base's last one.
  await mkdir(metaDir, { recursive: true });
  const prefix = git(dbDir, ["rev-parse", "--show-prefix"]).trim();
  const baseSnapshots = git(dbDir, ["ls-tree", "--name-only", baseRef, "--", "src/migrations/meta/"])
    .split("\n")
    .filter(Boolean)
    .map((path) => basename(path))
    .filter((file) => file.endsWith("_snapshot.json"));
  for (const file of await listSnapshotFiles(metaDir)) {
    if (!baseSnapshots.includes(file)) await rm(join(metaDir, file));
  }
  for (const file of baseSnapshots) {
    const content = git(dbDir, ["show", `${baseRef}:${prefix}src/migrations/meta/${file}`]);
    await writeFile(join(metaDir, file), content);
  }

  try {
    await options.regenerateSnapshot({
      dbDir,
      journalBeforeLast: { ...finalJournal, entries: finalJournal.entries.slice(0, -1) },
      lastTag,
    });
  } finally {
    await writeFile(journalPath, serializeJournal(finalJournal));
  }
  return { plan, changed: true };
}

/**
 * Regenerates the newest snapshot with drizzle-kit: with a journal that ends
 * just before the last migration, `generate` writes the snapshot under the
 * last migration's number. Its SQL file is a throwaway; the branch keeps its
 * own (possibly hand-edited) SQL.
 */
export async function regenerateSnapshotWithDrizzle(input: RegenerateSnapshotInput): Promise<void> {
  const { dbDir, journalBeforeLast, lastTag } = input;
  const migrationsDir = join(dbDir, "src", "migrations");
  await writeFile(join(migrationsDir, "meta", "_journal.json"), serializeJournal(journalBeforeLast));
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { cwd: dbDir, stdio: "inherit" });
  await rm(join(dbDir, "dist"), { recursive: true, force: true });
  run("pnpm", ["exec", "tsc", "-p", "tsconfig.json"]);
  run("pnpm", ["exec", "drizzle-kit", "generate", "--name", TEMP_MIGRATION_NAME]);
  const tempSql = join(migrationsDir, `${lastTag.slice(0, 4)}_${TEMP_MIGRATION_NAME}.sql`);
  if (existsSync(tempSql)) {
    await rm(tempSql);
  } else {
    console.log("No schema change on this branch; the base branch's newest snapshot stays the newest.");
  }
}

function parseArgs(argv: string[]): { baseRef: string; releasedTagPatterns: string[] } {
  let baseRef = "origin/main";
  const releasedTagPatterns: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--base") {
      baseRef = argv[++index] ?? "";
    } else if (arg === "--released") {
      releasedTagPatterns.push(argv[++index] ?? "");
    } else if (arg === "--") {
      continue;
    } else {
      throw new Error(`Unknown argument ${arg}. Usage: renumber [--base <ref>] [--released <tag-pattern>]...`);
    }
  }
  if (!baseRef) throw new Error("--base needs a ref");
  return {
    baseRef,
    releasedTagPatterns: releasedTagPatterns.length > 0 ? releasedTagPatterns : DEFAULT_RELEASED_TAG_PATTERNS,
  };
}

async function main() {
  const { baseRef, releasedTagPatterns } = parseArgs(process.argv.slice(2));
  const dbDir = fileURLToPath(new URL("..", import.meta.url));
  const result = await renumberMigrations({
    dbDir,
    baseRef,
    releasedTagPatterns,
    regenerateSnapshot: regenerateSnapshotWithDrizzle,
    log: (line) => console.log(line),
  });
  if (result.changed) {
    execFileSync("pnpm", ["run", "check:migrations"], { cwd: dbDir, stdio: "inherit" });
    console.log(
      `Renumbered after ${baseRef}. Stage src/migrations (renamed .sql, _journal.json, snapshots) and name the mapping in your commit message.`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`renumber: ${detail}`);
    process.exitCode = 1;
  }
}
