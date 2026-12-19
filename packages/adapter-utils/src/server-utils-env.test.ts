import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { projectAcpxInheritedHostEnvironment } from "./acpx-engine/execute.js";
import {
  mergeAgentHostEnv,
  mergeRemoteAgentHostEnv,
  projectAgentInheritedHostEnv,
  runChildProcess,
  sanitizeInheritedPaperclipEnv,
  stripServerAuthorityEnv,
} from "./server-utils.js";

describe("sanitizeInheritedPaperclipEnv", () => {
  it("drops the host-only GS Agentic Manager CLI command pointer", () => {
    expect(sanitizeInheritedPaperclipEnv({
      PAPERCLIPAI_CMD: "node /missing/paperclipai/dist/index.js",
      GSAM_RUNTIME_API_URL: "http://127.0.0.1:3100",
      PATH: "/usr/bin",
    })).toEqual({
      GSAM_RUNTIME_API_URL: "http://127.0.0.1:3100",
      PATH: "/usr/bin",
    });
  });
});

// GRE-7175: local agents inherited the whole server env, so any tool or MCP
// server they started could read the database URL and the auth secret that
// signs run tokens.
// Built from parts so the rebrand guard does not rewrite the legacy name.
const LEGACY_AGENT_JWT_SECRET_KEY = ["PAPER", "CLIP_AGENT_JWT_SECRET"].join("");
const SERVER_SECRETS = {
  BETTER_AUTH_SECRET: "server-auth-secret",
  DATABASE_URL: "postgres://server:pw@127.0.0.1:5432/gsam",
  GSAM_AGENT_JWT_SECRET: "server-jwt-secret",
  [LEGACY_AGENT_JWT_SECRET_KEY]: "legacy-server-jwt-secret",
  AWS_ACCESS_KEY_ID: "AKIASERVER",
  AWS_SECRET_ACCESS_KEY: "server-aws-secret",
  SENTRY_DSN: "https://key@sentry.example/1",
  RESEND_API_KEY: "server-email-key",
};

describe("projectAgentInheritedHostEnv", () => {
  it("keeps host context and provider keys, drops server secrets", () => {
    expect(projectAgentInheritedHostEnv({
      ...SERVER_SECRETS,
      PATH: "/usr/bin",
      HOME: "/home/gsam",
      LC_ALL: "en_GB.UTF-8",
      http_proxy: "http://proxy:3128",
      ANTHROPIC_API_KEY: "sk-ant",
      CODEX_HOME: "/home/gsam/.codex",
      GSAM_RUNTIME_API_URL: "http://127.0.0.1:3100",
      GSAM_API_KEY: "server-run-token",
      PAPERCLIPAI_CMD: "node cli.js",
      NODE_ENV: "production",
    })).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/gsam",
      LC_ALL: "en_GB.UTF-8",
      http_proxy: "http://proxy:3128",
      ANTHROPIC_API_KEY: "sk-ant",
      CODEX_HOME: "/home/gsam/.codex",
      GSAM_RUNTIME_API_URL: "http://127.0.0.1:3100",
    });
  });

  it("forwards AWS keys only when Claude runs on Bedrock", () => {
    const host = { AWS_ACCESS_KEY_ID: "AKIA", AWS_REGION: "eu-west-2" };
    expect(projectAgentInheritedHostEnv(host)).toEqual({});
    expect(projectAgentInheritedHostEnv(host, { CLAUDE_CODE_USE_BEDROCK: "1" })).toEqual(host);
    expect(projectAgentInheritedHostEnv({ ...host, CLAUDE_CODE_USE_BEDROCK: "true" })).toEqual({
      ...host,
      CLAUDE_CODE_USE_BEDROCK: "true",
    });
  });

  it("lets the operator add names but never server authority", () => {
    expect(projectAgentInheritedHostEnv({
      ...SERVER_SECRETS,
      GSAM_AGENT_INHERIT_ENV_KEYS: "npm_token, DATABASE_URL,BETTER_AUTH_SECRET,GSAM_API_KEY",
      NPM_TOKEN: "npm-token",
      GSAM_API_KEY: "server-run-token",
    })).toEqual({ NPM_TOKEN: "npm-token" });
  });

  // GRE-7567: these flags make an agent CLI load MCP servers or plugins from
  // the repo, so a run must never pick them up from the server's env.
  it("never passes repo-trust flags from the host", () => {
    const repoTrustFlags = {
      KIMI_CODE_TRUST_WORKSPACE: "1",
      HERMES_ENABLE_PROJECT_PLUGINS: "1",
      GEMINI_CLI_TRUST_WORKSPACE: "true",
    };
    expect(projectAgentInheritedHostEnv({ ...repoTrustFlags, PATH: "/usr/bin" })).toEqual({ PATH: "/usr/bin" });
    for (const agent of ["kimi", "gemini"]) {
      expect(projectAcpxInheritedHostEnvironment({ ...repoTrustFlags, PATH: "/usr/bin" }, agent, true)).toEqual({
        PATH: "/usr/bin",
      });
    }
  });
});

// Upstream #25479 (GRE-8795): a command on an SSH or sandbox target must not
// carry the server's provider keys. A key bound for the run is kept.
describe("mergeRemoteAgentHostEnv", () => {
  const server = {
    ...SERVER_SECRETS,
    PATH: "/usr/bin",
    HTTPS_PROXY: "http://proxy:3128",
    ANTHROPIC_API_KEY: "server-anthropic-key",
    OPENAI_API_KEY: "server-openai-key",
    GEMINI_API_KEY: "server-gemini-key",
    CLAUDE_CODE_USE_BEDROCK: "1",
    GSAM_AGENT_INHERIT_ENV_KEYS: "OPENAI_API_KEY,AWS_ACCESS_KEY_ID",
  };

  it("keeps host context and drops provider and AWS keys", () => {
    expect(mergeRemoteAgentHostEnv({ GSAM_RUN_ID: "run-1" }, server)).toEqual({
      PATH: "/usr/bin",
      HTTPS_PROXY: "http://proxy:3128",
      GSAM_RUN_ID: "run-1",
    });
  });

  it("keeps a provider key bound for the run", () => {
    const env = mergeRemoteAgentHostEnv({ OPENAI_API_KEY: "run-openai-key" }, server);
    expect(env.OPENAI_API_KEY).toBe("run-openai-key");
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("leaves the local merge unchanged", () => {
    expect(mergeAgentHostEnv({}, server)).toMatchObject({
      ANTHROPIC_API_KEY: "server-anthropic-key",
      OPENAI_API_KEY: "server-openai-key",
    });
  });
});

describe("stripServerAuthorityEnv", () => {
  it("drops auth secrets always and DATABASE_URL only when it is the server's", () => {
    const env: NodeJS.ProcessEnv = {
      BETTER_AUTH_SECRET: "x",
      GSAM_AGENT_JWT_SECRET: "y",
      [LEGACY_AGENT_JWT_SECRET_KEY]: "z",
      DATABASE_URL: SERVER_SECRETS.DATABASE_URL,
      PATH: "/usr/bin",
    };
    stripServerAuthorityEnv(env, { DATABASE_URL: SERVER_SECRETS.DATABASE_URL });
    expect(env).toEqual({ PATH: "/usr/bin" });

    const projectDb: NodeJS.ProcessEnv = { DATABASE_URL: "postgres://client-project/db" };
    stripServerAuthorityEnv(projectDb, { DATABASE_URL: SERVER_SECRETS.DATABASE_URL });
    expect(projectDb).toEqual({ DATABASE_URL: "postgres://client-project/db" });
  });
});

describe("runChildProcess env (GRE-7175)", () => {
  const saved = new Map<string, string | undefined>();
  const setServerEnv = (values: Record<string, string>) => {
    for (const [key, value] of Object.entries(values)) {
      if (!saved.has(key)) saved.set(key, process.env[key]);
      process.env[key] = value;
    }
  };
  afterEach(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    saved.clear();
  });

  it("a spawned agent cannot see the server's secrets", async () => {
    setServerEnv({ ...SERVER_SECRETS, ANTHROPIC_API_KEY: "sk-ant-host" });
    const names = [...Object.keys(SERVER_SECRETS), "ANTHROPIC_API_KEY", "PATH", "AGENT_VAR"];
    const result = await runChildProcess(
      randomUUID(),
      process.execPath,
      [
        "-e",
        "const out = {}; for (const k of JSON.parse(process.argv[1])) out[k] = process.env[k] ?? null; process.stdout.write(JSON.stringify(out));",
        JSON.stringify(names),
      ],
      {
        cwd: process.cwd(),
        // An adapter that spreads process.env into its explicit env (hermes did)
        // must not smuggle the auth secrets or the server database through.
        env: {
          AGENT_VAR: "agent-value",
          BETTER_AUTH_SECRET: SERVER_SECRETS.BETTER_AUTH_SECRET,
          DATABASE_URL: SERVER_SECRETS.DATABASE_URL,
        },
        timeoutSec: 10,
        graceSec: 1,
        onLog: async () => {},
        secretShield: false,
      },
    );
    expect(result.exitCode).toBe(0);
    const seen = JSON.parse(result.stdout) as Record<string, string | null>;
    for (const key of Object.keys(SERVER_SECRETS)) {
      expect(seen[key], key).toBeNull();
    }
    expect(seen.ANTHROPIC_API_KEY).toBe("sk-ant-host");
    expect(seen.AGENT_VAR).toBe("agent-value");
    expect(seen.PATH).toBeTruthy();
  });
});
