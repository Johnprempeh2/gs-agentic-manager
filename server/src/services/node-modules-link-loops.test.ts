import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeLoopingNodeModulesLinks } from "./node-modules-link-loops.js";

const tempDirs: string[] = [];

async function makeWorkspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "node-modules-link-loops-"));
  tempDirs.push(root);
  await fs.mkdir(path.join(root, "node_modules", ".pnpm", "pkg@1.0.0", "node_modules", "pkg"), { recursive: true });
  await fs.symlink(".pnpm/pkg@1.0.0/node_modules/pkg", path.join(root, "node_modules", "pkg"));
  await fs.mkdir(path.join(root, "server", "node_modules", "@scope"), { recursive: true });
  return root;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("removeLoopingNodeModulesLinks", () => {
  it("removes node_modules/node_modules linked to itself and keeps working links (GRE-9181)", async () => {
    const root = await makeWorkspace();
    // What `ln -s "$WS/node_modules/node_modules" "$D/node_modules/node_modules"`
    // wrote through a scratch checkout whose node_modules linked to $WS/node_modules.
    const selfLoop = path.join(root, "node_modules", "node_modules");
    await fs.symlink(selfLoop, selfLoop);
    await expect(fs.readFile(path.join(selfLoop, "package.json"))).rejects.toMatchObject({ code: "ELOOP" });

    const removed = await removeLoopingNodeModulesLinks(root);

    expect(removed).toEqual([selfLoop]);
    await expect(fs.lstat(selfLoop)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.stat(path.join(root, "node_modules", "pkg"))).resolves.toBeTruthy();
  });

  it("removes looping links in nested and scoped node_modules folders", async () => {
    const root = await makeWorkspace();
    const a = path.join(root, "server", "node_modules", "a");
    const b = path.join(root, "server", "node_modules", "b");
    await fs.symlink(b, a);
    await fs.symlink(a, b);
    const scoped = path.join(root, "server", "node_modules", "@scope", "self");
    await fs.symlink(scoped, scoped);

    const removed = await removeLoopingNodeModulesLinks(root);

    // Removing one link of the a <-> b cycle breaks it; the other is left dangling.
    expect(removed).toContain(scoped);
    expect(removed.filter((link) => link === a || link === b)).toHaveLength(1);
    expect(await removeLoopingNodeModulesLinks(root)).toEqual([]);
  });

  it("removes a workspace node_modules that is itself a looping link", async () => {
    const root = await makeWorkspace();
    const loop = path.join(root, "packages", "db", "node_modules");
    await fs.mkdir(path.dirname(loop), { recursive: true });
    await fs.symlink(loop, loop);

    expect(await removeLoopingNodeModulesLinks(root)).toEqual([loop]);
  });

  it("leaves dangling links alone and returns nothing when there is no loop", async () => {
    const root = await makeWorkspace();
    const dangling = path.join(root, "node_modules", "gone");
    await fs.symlink(path.join(root, "missing"), dangling);

    expect(await removeLoopingNodeModulesLinks(root)).toEqual([]);
    await expect(fs.lstat(dangling)).resolves.toBeTruthy();
  });
});
