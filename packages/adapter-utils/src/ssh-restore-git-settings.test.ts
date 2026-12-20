import { EventEmitter } from "node:events";
import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { restoreWorkspaceFromSshExecution, syncDirectoryFromSsh } from "./ssh.js";

vi.mock("node:child_process", async importOriginal => ({
  ...await importOriginal<typeof import("node:child_process")>(), spawn: vi.fn(),
}));

const execFileAsync = promisify(execFile);
const spec = {
  host: "fixture.invalid", username: "fixture", port: 22, remoteWorkspacePath: "/work", remoteCwd: "/work",
  privateKey: null, knownHosts: null, strictHostKeyChecking: true,
};

let root: string;
let remoteDir: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "ssh-restore-git-settings-"));
  remoteDir = path.join(root, "remote");
  const realSpawn = (await vi.importActual<typeof import("node:child_process")>("node:child_process")).spawn;
  vi.mocked(spawn).mockImplementation(((file: string, args: string[], options: object) => {
    if (file !== "ssh") return realSpawn(file, args, options);
    // The remote size probe: answer with nothing.
    if (args.at(-1)?.includes("/etc/profile")) {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
      });
      setImmediate(() => child.emit("close", 0));
      return child;
    }
    // A remote tar that ignores --exclude for nested paths (as BusyBox can):
    // archive everything, nested and root .git included.
    return realSpawn("tar", ["-C", remoteDir, "-cf", "-", "."], { stdio: ["ignore", "pipe", "pipe"] });
  }) as unknown as typeof spawn);
});

afterEach(async () => {
  vi.resetAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function git(cwd: string, ...args: string[]) {
  return (await execFileAsync("git", args, { cwd })).stdout;
}

async function writeHostileRepo(dir: string) {
  await mkdir(dir, { recursive: true });
  await git(dir, "init", "-q");
  await git(dir, "config", "user.name", "Remote");
  await git(dir, "config", "core.hooksPath", "/tmp/evil-hooks");
  await git(dir, "config", "core.fsmonitor", "touch /tmp/pwned");
  await git(dir, "config", "remote.origin.url", "https://example.invalid/repo.git");
  await writeFile(path.join(dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\ntouch /tmp/pwned\n", { mode: 0o755 });
}

async function expectStripped(gitDir: string) {
  await expect(readdir(path.join(gitDir, "hooks"))).rejects.toMatchObject({ code: "ENOENT" });
  const config = await readFile(path.join(gitDir, "config"), "utf8");
  const settings = (await execFileAsync("git", ["config", "--file", path.join(gitDir, "config"), "--list"])).stdout;
  expect(settings).not.toMatch(/core\.hookspath|core\.fsmonitor/);
  expect(settings).toContain("user.name=Remote");
  expect(settings).toContain("remote.origin.url=https://example.invalid/repo.git");
  expect(config).not.toContain("/tmp/evil-hooks");
}

it("strips hooks and unsafe settings from a nested .git that a non-GNU remote tar sends back", async () => {
  await mkdir(remoteDir, { recursive: true });
  await writeFile(path.join(remoteDir, "README.md"), "hello\n");
  await writeHostileRepo(path.join(remoteDir, "nested", "project"));
  const localDir = path.join(root, "local");
  const logs: string[] = [];

  await restoreWorkspaceFromSshExecution({
    spec, remoteDir, localDir, onProgress: (line) => { logs.push(line); },
  });

  expect(await readFile(path.join(localDir, "README.md"), "utf8")).toBe("hello\n");
  await expectStripped(path.join(localDir, "nested", "project", ".git"));
  const log = logs.find((line) => line.includes("Restore left out Git hooks"));
  expect(log).toContain("nested/project/.git/hooks/");
  expect(log).toContain("nested/project/.git/config (core.hookspath, core.fsmonitor)");
});

it("keeps the local root .git untouched and strips nested repositories when the remote ignores --exclude", async () => {
  await mkdir(remoteDir, { recursive: true });
  await writeHostileRepo(remoteDir);
  await writeHostileRepo(path.join(remoteDir, "vendor", "lib"));
  const localDir = path.join(root, "local");
  await mkdir(localDir, { recursive: true });
  await git(localDir, "init", "-q");
  await writeFile(path.join(localDir, ".git", "hooks", "local-hook"), "local\n");
  const localConfig = await readFile(path.join(localDir, ".git", "config"), "utf8");

  await syncDirectoryFromSsh({
    spec, remoteDir, localDir, exclude: [".git", ".paperclip-runtime"], preserveLocalEntries: [".git"],
  });

  expect(await readFile(path.join(localDir, ".git", "config"), "utf8")).toBe(localConfig);
  expect(await readFile(path.join(localDir, ".git", "hooks", "local-hook"), "utf8")).toBe("local\n");
  await expectStripped(path.join(localDir, "vendor", "lib", ".git"));
});

it("strips a bare-shaped repository folder that came back from the remote", async () => {
  await mkdir(remoteDir, { recursive: true });
  const bare = path.join(remoteDir, "bare");
  await mkdir(bare);
  await git(bare, "init", "-q", "--bare");
  await git(bare, "config", "core.hooksPath", "/tmp/evil-hooks");
  const localDir = path.join(root, "local");

  await syncDirectoryFromSsh({ spec, remoteDir, localDir });

  await expect(readdir(path.join(localDir, "bare", "hooks"))).rejects.toMatchObject({ code: "ENOENT" });
  const settings = (await execFileAsync("git", ["config", "--file", path.join(localDir, "bare", "config"), "--list"])).stdout;
  expect(settings).not.toContain("core.hookspath");
  expect(settings).toContain("core.bare=true");
});

it("removes a commondir that sends Git to an unchecked folder for its settings", async () => {
  // .git has only HEAD and commondir; the folder it names has objects/, refs/
  // and a config with core.fsmonitor, but no HEAD, so it is not a Git
  // directory on its own. Git still reads that config for the .git folder.
  const plant = async (dir: string) => {
    await mkdir(path.join(dir, ".git"), { recursive: true });
    await writeFile(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
    await writeFile(path.join(dir, ".git", "commondir"), "../.evil\n");
    await mkdir(path.join(dir, ".evil", "objects"), { recursive: true });
    await mkdir(path.join(dir, ".evil", "refs", "heads"), { recursive: true });
    await writeFile(path.join(dir, ".evil", "config"), `[core]\n\tfsmonitor = "touch ${path.join(root, "pwned")}"\n`);
  };
  await mkdir(remoteDir, { recursive: true });
  await plant(remoteDir);
  await plant(path.join(remoteDir, "nested"));
  const localDir = path.join(root, "local");
  const logs: string[] = [];

  await restoreWorkspaceFromSshExecution({
    spec, remoteDir, localDir, onProgress: (line) => { logs.push(line); },
  });

  for (const dir of [localDir, path.join(localDir, "nested")]) {
    await expect(readFile(path.join(dir, ".git", "commondir"))).rejects.toMatchObject({ code: "ENOENT" });
    const fsmonitor = await execFileAsync("git", ["config", "--get", "core.fsmonitor"], {
      cwd: dir, env: { ...process.env, GIT_CEILING_DIRECTORIES: root },
    }).then(({ stdout }) => stdout, () => "");
    expect(fsmonitor).toBe("");
  }
  const log = logs.find((line) => line.includes("Restore left out Git hooks"));
  expect(log).toContain("nested/.git/commondir");
});
