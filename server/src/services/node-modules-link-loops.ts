import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

// Matches `find -maxdepth 4 -name node_modules` in scripts/provision-worktree.sh.
const MAX_NODE_MODULES_DEPTH = 4;
const SKIPPED_DIR_NAMES = new Set([".git", ".gsam", "node_modules", "dist"]);

async function readDirEntries(dir: string): Promise<Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function resolvesInALoop(linkPath: string) {
  try {
    await fs.stat(linkPath);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ELOOP";
  }
}

async function removeIfLooping(linkPath: string, removed: string[]) {
  if (!(await resolvesInALoop(linkPath))) return;
  try {
    await fs.unlink(linkPath);
    removed.push(linkPath);
  } catch {
    // Leave it; the provision command reports the ELOOP itself.
  }
}

async function removeLoopingLinksInside(nodeModulesDir: string, removed: string[]) {
  for (const entry of await readDirEntries(nodeModulesDir)) {
    const entryPath = path.join(nodeModulesDir, entry.name);
    if (entry.isSymbolicLink()) {
      await removeIfLooping(entryPath, removed);
    } else if (entry.isDirectory() && entry.name.startsWith("@")) {
      for (const scoped of await readDirEntries(entryPath)) {
        if (scoped.isSymbolicLink()) await removeIfLooping(path.join(entryPath, scoped.name), removed);
      }
    }
  }
}

/**
 * Removes symlinks in a workspace's `node_modules` folders that resolve in a
 * loop (ELOOP), such as `node_modules/node_modules -> <itself>`. pnpm install
 * stops on such a link, so one left in a reused worktree fails setup on every
 * wake (GRE-9181). A looping link can never resolve, so removing it loses
 * nothing. Returns the removed paths.
 */
export async function removeLoopingNodeModulesLinks(root: string): Promise<string[]> {
  const removed: string[] = [];

  async function walk(dir: string, depth: number) {
    for (const entry of await readDirEntries(dir)) {
      const entryPath = path.join(dir, entry.name);
      if (entry.name === "node_modules") {
        if (entry.isSymbolicLink()) await removeIfLooping(entryPath, removed);
        else if (entry.isDirectory()) await removeLoopingLinksInside(entryPath, removed);
        continue;
      }
      if (depth < MAX_NODE_MODULES_DEPTH && entry.isDirectory() && !SKIPPED_DIR_NAMES.has(entry.name)) {
        await walk(entryPath, depth + 1);
      }
    }
  }

  await walk(root, 1);
  return removed;
}
