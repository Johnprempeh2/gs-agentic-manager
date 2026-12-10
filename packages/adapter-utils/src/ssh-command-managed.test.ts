import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    execFile: vi.fn((file: string, args: string[], options: object, callback: Parameters<typeof actual.execFile>[3]) => {
      if (file !== "ssh") throw new Error(`Unexpected subprocess ${file}`);
      return actual.execFile("sh", ["-c", args.at(-1)!], options, callback);
    }),
    spawn: vi.fn((file: string, args: string[], options: Parameters<typeof actual.spawn>[2]) => {
      if (file !== "ssh") throw new Error(`Unexpected subprocess ${file}`);
      return actual.spawn("sh", ["-c", args.at(-1)!], options);
    }),
  };
});

import { createSshCommandManagedRuntimeRunner } from "./ssh.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function runner() {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "ssh-managed-argv-"));
  roots.push(cwd);
  return createSshCommandManagedRuntimeRunner({
    spec: {
      host: "fixture.invalid", username: "fixture", port: 22,
      remoteCwd: cwd, remoteWorkspacePath: cwd,
      privateKey: null, knownHosts: null, strictHostKeyChecking: true,
    },
  });
}

const identity = { PAPERCLIP_RUN_ID: "fixture-run", PAPERCLIP_COMPANY_ID: "fixture-company", PAPERCLIP_AGENT_ID: "fixture-agent" };

describe("SSH command-managed run supervision", () => {
  it.skipIf(process.platform !== "linux")("supervises identity-bound commands without changing shell arguments or stdin", async () => {
    const result = await (await runner()).execute({ command: "sh", args: ["-c", 'printf "%s\\n" "$0" "$1"; cat', "probe", "two words"],
      env: identity, stdin: "provider input\n", timeoutMs: 5000 });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("probe\ntwo words\nprovider input\n");
  });

  it.skipIf(process.platform !== "linux")("supervises identified SSH commands without changing argv or leaking the supervisor marker to children", async () => {
    const result = await (await runner()).execute({ command: process.execPath,
      args: ["-e", "console.log(JSON.stringify({ arg: process.argv[1], marker: process.env.PAPERCLIP_SSH_RUN_SUPERVISOR ?? null, run: process.env.PAPERCLIP_RUN_ID }))", "quote's argument"],
      env: identity, timeoutMs: 5000 });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ arg: "quote's argument", marker: null, run: "fixture-run" });
  });

  it("keeps the existing launch for commands without the full run identity", async () => {
    const result = await (await runner()).execute({ command: "sh", args: ["-c", 'printf "%s\\n" "${PAPERCLIP_SSH_RUN_SUPERVISOR:-none}"'],
      env: { PAPERCLIP_RUN_ID: "fixture-run" }, timeoutMs: 5000 });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("none\n");
  });
});
