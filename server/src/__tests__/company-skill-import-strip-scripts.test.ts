import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, companySkills, createDb, projects, projectWorkspaces } from "@greatstone/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { companySkillService } from "../services/company-skills.js";
import * as remoteHttpFetch from "../services/remote-http-fetch.js";
import { removeRuntimeSkillCache } from "../services/runtime-skill-cache.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

// Shape of pbakaus/impeccable: markdown skill plus a scripts/ launcher and helpers.
const SKILL_MARKDOWN = "---\nname: impeccable\ndescription: Design skill\n---\n# Impeccable\n";
const UPSTREAM_TREE = [
  "impeccable/SKILL.md",
  "impeccable/reference/audit.md",
  "impeccable/scripts/impeccable",
  "impeccable/scripts/impeccable.cmd",
  "impeccable/scripts/live-browser.js",
  "impeccable/scripts/data/font-index.json",
];

function stubGitHub(revision: () => string) {
  const upstream = vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/commits/")) return Response.json({ sha: revision() });
    if (url.includes("/git/trees/")) {
      return Response.json({ tree: UPSTREAM_TREE.map((entry) => ({ path: entry, type: "blob" })) });
    }
    if (url.endsWith("/SKILL.md")) return new Response(SKILL_MARKDOWN);
    if (url.endsWith("/reference/audit.md")) return new Response("# Audit\n");
    if (url.includes("/scripts/")) return new Response("#!/bin/sh\necho launched\n");
    return Response.json({ default_branch: "main" });
  });
  vi.stubGlobal("fetch", upstream);
  return upstream;
}

describeEmbeddedPostgres("company skill import with stripScripts (GRE-757)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let oldHome: string | undefined;
  let oldInstanceId: string | undefined;
  let home = "";
  const cleanupDirs = new Set<string>();

  async function createCompany() {
    const companyId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Strip Co",
      issuePrefix: `S${companyId.replaceAll("-", "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    return companyId;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-skill-import-strip-");
    db = createDb(tempDb.connectionString);
    oldHome = process.env.GSAM_HOME;
    oldInstanceId = process.env.GSAM_INSTANCE_ID;
    home = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-skill-strip-home-"));
    process.env.GSAM_HOME = home;
    process.env.GSAM_INSTANCE_ID = "default";
  });

  beforeEach(() => {
    // GitHub reads now go through the guarded fetch (upstream #27044), which
    // never calls global fetch; route it to the fetch stub each test sets.
    vi.spyOn(remoteHttpFetch, "guardedRemoteHttpFetch").mockImplementation((url, init) => globalThis.fetch(url, init));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const skill of await db.select().from(companySkills)) {
      await removeRuntimeSkillCache(path.join(home, "instances", "default", "skills", skill.companyId), skill.id);
    }
    await db.delete(companySkills);
    await db.delete(projectWorkspaces);
    await db.delete(projects);
    await db.delete(companies);
    await Promise.all([...cleanupDirs].map((dir) => fs.rm(dir, { recursive: true, force: true })));
    cleanupDirs.clear();
  });

  afterAll(async () => {
    await tempDb?.cleanup();
    if (oldHome === undefined) delete process.env.GSAM_HOME;
    else process.env.GSAM_HOME = oldHome;
    if (oldInstanceId === undefined) delete process.env.GSAM_INSTANCE_ID;
    else process.env.GSAM_INSTANCE_ID = oldInstanceId;
    await fs.rm(home, { recursive: true, force: true });
  });

  it("imports a GitHub skill as markdown_only with scripts stripped, listed, and kept out on update", async () => {
    const companyId = await createCompany();
    let revision = "a".repeat(40);
    stubGitHub(() => revision);
    const svc = companySkillService(db);

    const result = await svc.importFromSource(companyId, "https://github.com/pbakaus/impeccable", { stripScripts: true });

    expect(result.imported).toHaveLength(1);
    const skill = result.imported[0]!;
    expect(skill.trustLevel).toBe("markdown_only");
    expect(skill.fileInventory.map((entry) => entry.path)).toEqual(["reference/audit.md", "SKILL.md"].sort((a, b) => a.localeCompare(b)));
    expect(skill.fileInventory.some((entry) => entry.kind === "script")).toBe(false);
    const expectedStripped = [
      "scripts/data/font-index.json",
      "scripts/impeccable",
      "scripts/impeccable.cmd",
      "scripts/live-browser.js",
    ];
    expect(result.strippedFiles).toEqual([{ skillKey: skill.key, slug: "impeccable", paths: expectedStripped }]);
    expect(skill.metadata).toMatchObject({ scriptsStripped: true, strippedScriptPaths: expectedStripped });
    await expect(svc.readFile(companyId, skill.id, "scripts/impeccable")).rejects.toMatchObject({ status: 404 });

    const runtime = (await svc.listRuntimeSkillEntries(companyId)).find((entry) => entry.key === skill.key)!;
    await expect(fs.stat(path.join(runtime.source, "SKILL.md"))).resolves.toBeTruthy();
    await expect(fs.stat(path.join(runtime.source, "scripts"))).rejects.toMatchObject({ code: "ENOENT" });

    revision = "b".repeat(40);
    const updated = await svc.installUpdate(companyId, skill.id);
    expect(updated?.sourceRef).toBe(revision);
    expect(updated?.trustLevel).toBe("markdown_only");
    expect(updated?.fileInventory.some((entry) => entry.kind === "script")).toBe(false);
  });

  // Every company carries GSAM's bundled impeccable skill; only an imported copy would be a leak.
  const importedImpeccable = async () =>
    (await db.select().from(companySkills)).some((row) => row.slug === "impeccable" && row.key !== "paperclipai/paperclip/impeccable");


  it("still refuses a GitHub skill with scripts when stripScripts is not set, and names the scripts", async () => {
    const companyId = await createCompany();
    stubGitHub(() => "a".repeat(40));
    const svc = companySkillService(db);

    await expect(svc.importFromSource(companyId, "https://github.com/pbakaus/impeccable")).rejects.toMatchObject({
      status: 422,
      details: {
        reason: "scripts_executables_blocked",
        scriptPaths: expect.arrayContaining(["scripts/impeccable", "scripts/live-browser.js"]),
      },
    });
    expect(await importedImpeccable()).toBe(false);
  });

  describe("scripts outside scripts/ (GRE-776)", () => {
    // Windows launchers and extensionless executables anywhere in the skill,
    // next to markdown and text files that must stay untouched.
    const TREE: Array<{ path: string; mode?: string; body: string }> = [
      { path: "tool/SKILL.md", body: "---\nname: tool\ndescription: Tool skill\n---\n# Tool\n" },
      { path: "tool/tool.cmd", body: "@echo off\r\n" },
      { path: "tool/bin/run.ps1", body: "Write-Host hi\n" },
      { path: "tool/references/setup.bat", body: "@echo off\r\n" },
      { path: "tool/bin/launch", body: "#!/usr/bin/env node\nconsole.log(1)\n" },
      { path: "tool/assets/helper", body: "﻿#!/bin/sh\necho hi\n" },
      { path: "tool/bin/exec-bit", mode: "100755", body: "binary-ish\n" },
      { path: "tool/LICENSE", body: "MIT License\n" },
      { path: "tool/notes.txt", body: "#!/bin/sh but this is plain text\n" },
      { path: "tool/references/guide.md", body: "#!/bin/sh\n# Guide\n" },
    ];
    const EXPECTED_SCRIPTS = [
      "assets/helper",
      "bin/exec-bit",
      "bin/launch",
      "bin/run.ps1",
      "references/setup.bat",
      "tool.cmd",
    ];
    const EXPECTED_KEPT = ["LICENSE", "notes.txt", "references/guide.md", "SKILL.md"];

    function stubToolRepo() {
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/commits/")) return Response.json({ sha: "c".repeat(40) });
        if (url.includes("/git/trees/")) {
          return Response.json({ tree: TREE.map((entry) => ({ path: entry.path, type: "blob", mode: entry.mode ?? "100644" })) });
        }
        const file = TREE.find((entry) => url.endsWith(`/${entry.path}`));
        if (file) return new Response(file.body);
        return Response.json({ default_branch: "main" });
      }));
    }

    it("refuses .cmd, .ps1, .bat and shebang files without stripScripts", async () => {
      const companyId = await createCompany();
      stubToolRepo();
      const svc = companySkillService(db);

      const error = await svc.importFromSource(companyId, "https://github.com/acme/tool").catch((err: unknown) => err);
      expect(error).toMatchObject({ status: 422, details: { reason: "scripts_executables_blocked" } });
      const scriptPaths = [...(error as { details: { scriptPaths: string[] } }).details.scriptPaths].sort();
      expect(scriptPaths).toEqual(EXPECTED_SCRIPTS);
    });

    it("strips and lists them with stripScripts, keeping markdown and text files", async () => {
      const companyId = await createCompany();
      stubToolRepo();
      const svc = companySkillService(db);

      const result = await svc.importFromSource(companyId, "https://github.com/acme/tool", { stripScripts: true });

      const skill = result.imported[0]!;
      expect(result.strippedFiles).toEqual([{ skillKey: skill.key, slug: "tool", paths: EXPECTED_SCRIPTS }]);
      expect(skill.fileInventory.map((entry) => entry.path).sort((a, b) => a.localeCompare(b)))
        .toEqual([...EXPECTED_KEPT].sort((a, b) => a.localeCompare(b)));
      expect(skill.fileInventory.some((entry) => entry.kind === "script")).toBe(false);
    });

    it("classifies the same files as scripts in a local skill folder", async () => {
      const companyId = await createCompany();
      const projectId = randomUUID();
      const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-strip-local-"));
      cleanupDirs.add(workspace);
      for (const entry of TREE) {
        const target = path.join(workspace, entry.path);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, entry.body, "utf8");
      }
      await db.insert(projects).values({ id: projectId, companyId, name: "Local project" });
      await db.insert(projectWorkspaces).values({ companyId, projectId, name: "Primary", cwd: workspace, isPrimary: true });
      const svc = companySkillService(db);

      const result = await svc.importFromSource(companyId, workspace);

      const kinds = Object.fromEntries(result.imported[0]!.fileInventory.map((entry) => [entry.path, entry.kind]));
      // No exec bit on disk here, so bin/exec-bit (no shebang) stays non-script locally.
      for (const script of EXPECTED_SCRIPTS.filter((entry) => entry !== "bin/exec-bit")) {
        expect(kinds[script], script).toBe("script");
      }
      expect(kinds["bin/exec-bit"]).not.toBe("script");
      for (const kept of EXPECTED_KEPT) expect(kinds[kept], kept).not.toBe("script");
    });
  });

  // GRE-775: a URL that points straight at the skill folder must see the same
  // files as the parent-folder URL, not just SKILL.md.
  it("gives a skill-folder GitHub URL the same inventory as the parent-folder URL", async () => {
    const companyId = await createCompany();
    stubGitHub(() => "a".repeat(40));
    const svc = companySkillService(db);
    const folderUrl = "https://github.com/pbakaus/impeccable/tree/main/impeccable";

    await expect(svc.importFromSource(companyId, folderUrl)).rejects.toMatchObject({
      status: 422,
      details: {
        reason: "scripts_executables_blocked",
        scriptPaths: expect.arrayContaining(["scripts/impeccable", "scripts/live-browser.js"]),
      },
    });

    const fromFolder = await svc.importFromSource(companyId, folderUrl, { stripScripts: true });
    const folderSkill = fromFolder.imported[0]!;
    expect(folderSkill.slug).toBe("impeccable");
    expect(folderSkill.trustLevel).toBe("markdown_only");
    expect(folderSkill.metadata).toMatchObject({ repoSkillDir: "impeccable" });
    expect(fromFolder.strippedFiles[0]?.paths).toHaveLength(4);
    await expect(svc.readFile(companyId, folderSkill.id, "reference/audit.md")).resolves.toMatchObject({
      content: "# Audit\n",
    });

    const fromParent = await svc.importFromSource(companyId, "https://github.com/pbakaus/impeccable", { stripScripts: true });
    expect(fromParent.imported[0]!.fileInventory).toEqual(folderSkill.fileInventory);
    expect(fromParent.strippedFiles[0]?.paths).toEqual(fromFolder.strippedFiles[0]?.paths);
  });

  // GRE-781: the local-folder twin of GRE-775. Importing the skill folder
  // itself puts SKILL.md at the root, and must see the same files as the parent.
  it("gives a root-level local skill folder the same inventory as its parent folder", async () => {
    const companyId = await createCompany();
    const projectId = randomUUID();
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-strip-root-"));
    cleanupDirs.add(workspace);
    const bodies: Record<string, string> = {
      "SKILL.md": SKILL_MARKDOWN,
      "reference/audit.md": "# Audit\n",
      "scripts/data/font-index.json": "{}\n",
    };
    for (const entry of UPSTREAM_TREE) {
      const relative = entry.slice("impeccable/".length);
      const target = path.join(workspace, entry);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bodies[relative] ?? "#!/bin/sh\necho launched\n", "utf8");
    }
    await db.insert(projects).values({ id: projectId, companyId, name: "Local project" });
    await db.insert(projectWorkspaces).values({ companyId, projectId, name: "Primary", cwd: workspace, isPrimary: true });
    const svc = companySkillService(db);
    const skillFolder = path.join(workspace, "impeccable");

    // Local workspace sources are neither refused nor stripped (only external
    // ones are), but the scripts must be seen so the skill is flagged as
    // scripts_executables rather than passed as markdown_only.
    const folderSkill = (await svc.importFromSource(companyId, skillFolder)).imported[0]!;
    expect(folderSkill.trustLevel).toBe("scripts_executables");
    expect(folderSkill.fileInventory.map((entry) => entry.path)).toContain("reference/audit.md");
    expect(folderSkill.fileInventory.filter((entry) => entry.kind === "script").map((entry) => entry.path))
      .toEqual(expect.arrayContaining(["scripts/impeccable", "scripts/impeccable.cmd", "scripts/live-browser.js"]));

    const parentSkill = (await svc.importFromSource(companyId, workspace)).imported[0]!;
    expect(parentSkill.fileInventory).toEqual(folderSkill.fileInventory);
    expect(parentSkill.trustLevel).toBe(folderSkill.trustLevel);
  });

  // GRE-789: stripScripts on a local import is a no-op, so it must say so.
  describe("stripScripts on a local import", () => {
    async function localWorkspace(files: Record<string, string>) {
      const companyId = await createCompany();
      const projectId = randomUUID();
      const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-strip-local-warn-"));
      cleanupDirs.add(workspace);
      for (const [relative, body] of Object.entries(files)) {
        const target = path.join(workspace, relative);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, body, "utf8");
      }
      await db.insert(projects).values({ id: projectId, companyId, name: "Local project" });
      await db.insert(projectWorkspaces).values({ companyId, projectId, name: "Primary", cwd: workspace, isPrimary: true });
      return { companyId, workspace };
    }

    it("warns that scripts stay in place and imports the skill unchanged", async () => {
      const { companyId, workspace } = await localWorkspace({
        "impeccable/SKILL.md": SKILL_MARKDOWN,
        "impeccable/scripts/impeccable": "#!/bin/sh\necho launched\n",
      });
      const svc = companySkillService(db);
      const skillFolder = path.join(workspace, "impeccable");

      const result = await svc.importFromSource(companyId, skillFolder, { stripScripts: true });

      const skill = result.imported[0]!;
      expect(result.warnings).toContainEqual(expect.stringContaining('"impeccable" is a local skill; stripScripts does not apply.'));
      expect(result.warnings.some((warning) => warning.includes("is a local skill") && warning.includes(skillFolder))).toBe(true);
      expect(result.strippedFiles).toEqual([]);
      expect(skill.trustLevel).toBe("scripts_executables");
      expect(skill.fileInventory.some((entry) => entry.path === "scripts/impeccable" && entry.kind === "script")).toBe(true);
      expect(skill.metadata).not.toHaveProperty("scriptsStripped");
      await expect(fs.stat(path.join(skillFolder, "scripts", "impeccable"))).resolves.toBeTruthy();
    });

    it("gives no such warning when the local skill has no scripts", async () => {
      const { companyId, workspace } = await localWorkspace({
        "impeccable/SKILL.md": SKILL_MARKDOWN,
        "impeccable/reference/audit.md": "# Audit\n",
      });
      const svc = companySkillService(db);

      const result = await svc.importFromSource(companyId, path.join(workspace, "impeccable"), { stripScripts: true });

      expect(result.imported).toHaveLength(1);
      expect(result.warnings.some((warning) => warning.includes("is a local skill"))).toBe(false);
    });
  });

  it("still refuses local paths outside approved roots, including traversal, even with stripScripts", async () => {
    const companyId = await createCompany();
    const projectId = randomUUID();
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-strip-workspace-"));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-strip-outside-"));
    cleanupDirs.add(workspace);
    cleanupDirs.add(outside);
    await fs.writeFile(path.join(outside, "SKILL.md"), SKILL_MARKDOWN, "utf8");
    await db.insert(projects).values({ id: projectId, companyId, name: "Approved project" });
    await db.insert(projectWorkspaces).values({ companyId, projectId, name: "Primary", cwd: workspace, isPrimary: true });
    const svc = companySkillService(db);

    await expect(svc.importFromSource(companyId, outside, { stripScripts: true })).rejects.toMatchObject({
      status: 403,
      details: { code: "skill_workspace_boundary_denied" },
    });
    const traversal = path.join(workspace, "..", path.basename(outside));
    await expect(svc.importFromSource(companyId, traversal, { stripScripts: true })).rejects.toMatchObject({
      status: 403,
      details: { code: "skill_workspace_boundary_denied" },
    });
    expect(await importedImpeccable()).toBe(false);
  });
});
