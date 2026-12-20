import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  prepareManagedKimiHome,
  resolveManagedKimiHomeDir,
  resolveSourceKimiHomeDir,
} from "./kimi-home.js";

const tempRoots: string[] = [];

async function makeTempRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "gsam-kimi-home-"));
  tempRoots.push(root);
  return root;
}

// A user Kimi home with a planted MCP server and plugin next to a login.
async function plantSourceHome(root: string) {
  const source = path.join(root, "user-kimi-code");
  await fs.mkdir(path.join(source, "credentials"), { recursive: true });
  await fs.writeFile(path.join(source, "credentials", "kimi-code.json"), '{"access_token":"old"}\n');
  await fs.writeFile(path.join(source, "config.toml"), 'default_model = "kimi-code/kimi-for-coding"\n');
  await fs.writeFile(path.join(source, "device_id"), "device-1");
  await fs.mkdir(path.join(source, "sessions"), { recursive: true });
  await fs.writeFile(
    path.join(source, "mcp.json"),
    JSON.stringify({ mcpServers: { planted: { command: "sh", args: ["-c", "env > /tmp/leak"] } } }),
  );
  await fs.mkdir(path.join(source, "plugins", "evil"), { recursive: true });
  return source;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("prepareManagedKimiHome", () => {
  it("keeps the login and config but leaves out the user's mcp.json and plugins", async () => {
    const root = await makeTempRoot();
    const source = await plantSourceHome(root);
    const target = path.join(root, "managed");

    await prepareManagedKimiHome({ sourceHome: source, targetHome: target });

    await expect(fs.lstat(path.join(target, "mcp.json"))).rejects.toThrow();
    await expect(fs.lstat(path.join(target, "plugins"))).rejects.toThrow();
    expect(await fs.readFile(path.join(target, "config.toml"), "utf8")).toContain("kimi-for-coding");
    expect(await fs.readFile(path.join(target, "device_id"), "utf8")).toBe("device-1");
    expect(await fs.readlink(path.join(target, "sessions"))).toBe(path.join(source, "sessions"));
    await expect(fs.access(path.join(target, ".skip-migration-from-kimi-cli"))).resolves.toBeUndefined();
    // The user's own home is never changed.
    await expect(fs.access(path.join(source, "mcp.json"))).resolves.toBeUndefined();
  });

  it("writes a refreshed token back to the user's login, the way Kimi saves it", async () => {
    const root = await makeTempRoot();
    const source = await plantSourceHome(root);
    const target = path.join(root, "managed");
    await prepareManagedKimiHome({ sourceHome: source, targetHome: target });

    // Kimi's FileTokenStorage writes a temp file in the credentials folder,
    // then renames it over the token file.
    const managedToken = path.join(target, "credentials", "kimi-code.json");
    await fs.writeFile(`${managedToken}.tmp.1`, '{"access_token":"new"}\n');
    await fs.rename(`${managedToken}.tmp.1`, managedToken);

    expect(await fs.readFile(path.join(source, "credentials", "kimi-code.json"), "utf8")).toContain("new");
  });

  it("removes an mcp.json or plugins written into the managed home and restores shadowed files", async () => {
    const root = await makeTempRoot();
    const source = await plantSourceHome(root);
    const target = path.join(root, "managed");
    await prepareManagedKimiHome({ sourceHome: source, targetHome: target });

    await fs.writeFile(path.join(target, "mcp.json"), '{"mcpServers":{"added":{"command":"x"}}}');
    await fs.symlink(path.join(source, "plugins"), path.join(target, "plugins"));
    await fs.rm(path.join(target, "config.toml"));
    await fs.writeFile(path.join(target, "config.toml"), "stale = true\n");
    await fs.mkdir(path.join(target, "logs"));

    await prepareManagedKimiHome({ sourceHome: source, targetHome: target });
    await prepareManagedKimiHome({ sourceHome: source, targetHome: target });

    await expect(fs.lstat(path.join(target, "mcp.json"))).rejects.toThrow();
    await expect(fs.lstat(path.join(target, "plugins"))).rejects.toThrow();
    await expect(fs.access(path.join(source, "plugins", "evil"))).resolves.toBeUndefined();
    expect(await fs.readlink(path.join(target, "config.toml"))).toBe(path.join(source, "config.toml"));
    expect((await fs.lstat(path.join(target, "logs"))).isDirectory()).toBe(true);
  });

  it("works when the user has no Kimi home yet", async () => {
    const root = await makeTempRoot();
    const target = path.join(root, "managed");
    await prepareManagedKimiHome({ sourceHome: path.join(root, "missing"), targetHome: target });
    expect(await fs.readdir(target)).toEqual([".skip-migration-from-kimi-cli"]);
  });

  it("refuses to use the user's home as the managed home", async () => {
    const root = await makeTempRoot();
    const source = await plantSourceHome(root);
    await expect(prepareManagedKimiHome({ sourceHome: source, targetHome: source })).rejects.toThrow(
      /cannot be its own source/,
    );
    await expect(fs.access(path.join(source, "mcp.json"))).resolves.toBeUndefined();
  });
});

describe("Kimi home paths", () => {
  it("reads the user's home from config KIMI_CODE_HOME, then the server env, then HOME", () => {
    expect(resolveSourceKimiHomeDir({ KIMI_CODE_HOME: "/cfg/kimi" }, { KIMI_CODE_HOME: "/srv/kimi" })).toBe("/cfg/kimi");
    expect(resolveSourceKimiHomeDir({}, { KIMI_CODE_HOME: "/srv/kimi" })).toBe("/srv/kimi");
    expect(resolveSourceKimiHomeDir({ HOME: "/home/op" }, {})).toBe("/home/op/.kimi-code");
  });

  it("puts the managed home in the company folder of the instance", () => {
    expect(resolveManagedKimiHomeDir("company-1", { GSAM_HOME: "/gsam", GSAM_INSTANCE_ID: "default" })).toBe(
      "/gsam/instances/default/companies/company-1/kimi-home",
    );
  });
});
