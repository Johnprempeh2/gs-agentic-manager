import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@greatstone/db";
import {
  DEFAULT_GITHUB_TOKEN_SECRET_NAMES,
  GIT_CREDENTIAL_TOKEN_ENV_KEY,
  buildGitAuthInvocation,
  createGitRemoteAuthProvider,
  describeGitAuthFailure,
  isGitHubHttpsRemoteUrl,
  resolveManagedGitHubCredential,
  resolveManagedGitHubIdentitySelection,
  scrubGitCredentialText,
} from "../services/git-credentials.ts";
import { createServer } from "node:http";
import { githubBrokerEnvironment, githubLauncherSource } from "@greatstone/adapter-utils/github-launcher";
import {
  agentGitHubPolicy,
  CLIENT_PROTOTYPE_REPO,
  CLIENT_SURVEY_REPO,
  FLINT_AGENT_ID,
  KEYSTONE_AGENT_ID,
  LINTEL_AGENT_ID,
  PLATFORM_REPO,
} from "../services/github-agent-policy.ts";
import { WEBSITE_REPO } from "../services/website/deploy-changes.ts";

const prototypeRepo = CLIENT_PROTOTYPE_REPO.toLowerCase();
const platformRepo = PLATFORM_REPO.toLowerCase();
const websiteRepo = WEBSITE_REPO.toLowerCase();
const surveyRepo = CLIENT_SURVEY_REPO.toLowerCase();

const toolAccess = vi.hoisted(() => ({ refreshManagedGitHubGrantAccess: vi.fn() }));
vi.mock("../services/tool-access.js", () => ({ toolAccessService: () => toolAccess }));

const fakeDb = null as unknown as Db;

function buildSecretsFake(byName: Record<string, string | Error>) {
  const getByName = vi.fn(async (_companyId: string, name: string) => {
    if (!(name in byName)) return null;
    return { id: `secret-${name}` };
  });
  const resolveSecretValue = vi.fn(async (_companyId: string, secretId: string) => {
    const name = secretId.replace(/^secret-/, "");
    const value = byName[name];
    if (value instanceof Error) throw value;
    return value ?? "";
  });
  return { getByName, resolveSecretValue };
}

describe("isGitHubHttpsRemoteUrl", () => {
  it("accepts https github.com and www.github.com URLs", () => {
    expect(isGitHubHttpsRemoteUrl("https://github.com/example/repo.git")).toBe(true);
    expect(isGitHubHttpsRemoteUrl("https://www.github.com/example/repo.git")).toBe(true);
  });

  it("rejects ssh, http, enterprise hosts, other providers, userinfo URLs, and non-URLs", () => {
    expect(isGitHubHttpsRemoteUrl("git@github.com:example/repo.git")).toBe(false);
    expect(isGitHubHttpsRemoteUrl("ssh://git@github.com/example/repo.git")).toBe(false);
    expect(isGitHubHttpsRemoteUrl("http://github.com/example/repo.git")).toBe(false);
    expect(isGitHubHttpsRemoteUrl("https://github.enterprise.example/org/repo.git")).toBe(false);
    expect(isGitHubHttpsRemoteUrl("https://gitlab.com/example/repo.git")).toBe(false);
    expect(isGitHubHttpsRemoteUrl("https://alice:token@github.com/example/repo.git")).toBe(false);
    expect(isGitHubHttpsRemoteUrl("/local/path/repo.git")).toBe(false);
  });
});

describe("createGitRemoteAuthProvider", () => {
  const githubUrl = "https://github.com/example/repo.git";

  it("prefers company secrets in declared order", async () => {
    const secrets = buildSecretsFake({ GH_TOKEN: "gh-token", GSAM_GITHUB_TOKEN: "pc-token" });
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets,
      env: { GITHUB_TOKEN: "env-token" },
    });
    const invocation = await provider(githubUrl);
    expect(invocation?.env[GIT_CREDENTIAL_TOKEN_ENV_KEY]).toBe("gh-token");
    expect(invocation?.source).toBe("company_secret");
    expect(invocation?.secretName).toBe("GH_TOKEN");
    // GITHUB_TOKEN is probed first even though only GH_TOKEN exists.
    expect(secrets.getByName.mock.calls.map((call) => call[1])).toEqual(["GITHUB_TOKEN", "GH_TOKEN"]);
  });

  it("falls back to the server env, GITHUB_TOKEN before GH_TOKEN", async () => {
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets: buildSecretsFake({}),
      env: { GITHUB_TOKEN: "env-github", GH_TOKEN: "env-gh" },
    });
    const invocation = await provider(githubUrl);
    expect(invocation?.env[GIT_CREDENTIAL_TOKEN_ENV_KEY]).toBe("env-github");
    expect(invocation?.source).toBe("server_env");
    expect(invocation?.secretName).toBeNull();
  });

  it("returns null when no token is available anywhere", async () => {
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets: buildSecretsFake({}),
      env: {},
    });
    await expect(provider(githubUrl)).resolves.toBeNull();
  });

  it("accepts GitHub SSH remotes for process-scoped HTTPS rewriting", async () => {
    const secrets = buildSecretsFake({ GITHUB_TOKEN: "token" });
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets,
      env: {},
    });
    const invocation = await provider("git@github.com:example/repo.git");
    expect(invocation?.env.GIT_CONFIG_VALUE_3).toBe("git@github.com:");
    expect(invocation?.env.GIT_CONFIG_KEY_3).toBe("url.https://github.com/.insteadOf");
  });

  it("returns null for non-GitHub URLs without touching the secret store", async () => {
    const secrets = buildSecretsFake({ GITHUB_TOKEN: "token" });
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets,
      env: {},
    });
    await expect(provider("https://gitlab.com/example/repo.git")).resolves.toBeNull();
    expect(secrets.getByName).not.toHaveBeenCalled();
  });

  it("memoizes the credential lookup across calls", async () => {
    const secrets = buildSecretsFake({ GITHUB_TOKEN: "token" });
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets,
      env: {},
    });
    await provider(githubUrl);
    await provider(githubUrl);
    await provider("https://github.com/example/another.git");
    expect(secrets.getByName).toHaveBeenCalledTimes(1);
    expect(secrets.resolveSecretValue).toHaveBeenCalledTimes(1);
  });

  it("passes a system access context so resolution is audited", async () => {
    const secrets = buildSecretsFake({ GITHUB_TOKEN: "token" });
    const provider = createGitRemoteAuthProvider(
      fakeDb,
      "company-1",
      { issueId: "issue-1", heartbeatRunId: "run-1" },
      { secrets, env: {} },
    );
    await provider(githubUrl);
    expect(secrets.resolveSecretValue).toHaveBeenCalledWith("company-1", "secret-GITHUB_TOKEN", "latest", {
      accessContext: expect.objectContaining({
        consumerType: "system",
        consumerId: "workspace-git-credential",
        actorType: "system",
        issueId: "issue-1",
        heartbeatRunId: "run-1",
      }),
    });
  });

  it("continues down the chain when one secret fails to resolve", async () => {
    const secrets = buildSecretsFake({
      GITHUB_TOKEN: new Error("provider outage"),
      GH_TOKEN: "gh-token",
    });
    const provider = createGitRemoteAuthProvider(fakeDb, "company-1", undefined, {
      secrets,
      env: {},
    });
    const invocation = await provider(githubUrl);
    expect(invocation?.secretName).toBe("GH_TOKEN");
  });

  it("does not use an agent's legacy token for an unscoped background request", async () => {
    const query = (rows: unknown[]) => ({
      from: () => ({ where: async () => rows }),
    });
    const db = {
      select: vi.fn()
        .mockReturnValueOnce(query([{
          id: "github-connection",
          companyId: "company-1",
          enabled: true,
          status: "active",
          config: { sourceTemplateKey: "github" },
        }]))
        .mockReturnValueOnce(query([{
          connectionId: "github-connection",
          companyId: "company-1",
          targetType: "agent",
          targetId: "agent-a",
        }])),
    } as unknown as Db;
    const secrets = buildSecretsFake({ GH_TOKEN: "agent-b-legacy-token" });
    const provider = createGitRemoteAuthProvider(db, "company-1", { agentId: "agent-b" }, {
      secrets,
      env: {},
    });

    await expect(provider(githubUrl)).rejects.toThrow(/host project operation/i);
    expect(secrets.getByName).not.toHaveBeenCalled();
  });
});

describe("resolveManagedGitHubCredential with missing GitHub details", () => {
  const githubDetails = { userId: "42", login: "ridge-bot", installationCount: 1, repositoryCount: 1 };
  const connection = (connectorProfile?: string) => ({
    id: "conn-1",
    companyId: "company-1",
    enabled: true,
    status: "active",
    healthStatus: "ok",
    config: { sourceTemplateKey: "github", ...(connectorProfile ? { oauth: { connectorProfile } } : {}) },
  });
  const grant = (overrides: Record<string, unknown> = {}) => ({
    id: "grant-1",
    companyId: "company-1",
    connectionId: "conn-1",
    kind: "agent",
    subjectAgentId: "agent-1",
    subjectUserId: null,
    status: "active",
    createdAt: new Date("2026-10-09T00:00:00Z"),
    credentialSecretRefs: [{ configPath: "oauth.access_token", secretId: "secret-access" }],
    providerTenant: {},
    ...overrides,
  });
  // Selects run in order: connections, installs, grants, Share with agents
  // delegations (the responsible user has no personal grant), then the connection lookup
  // that decides whether a refresh can fill in GitHub details.
  const buildDb = (rows: unknown[][]) => {
    const select = vi.fn();
    for (const result of rows) select.mockReturnValueOnce({ from: () => ({ where: async () => result }) });
    return { select } as unknown as Db;
  };
  const install = { connectionId: "conn-1", companyId: "company-1", targetType: "company", targetId: "company-1" };
  const context = { agentId: "agent-1", responsibleUserId: "user-1" };

  it("refreshes GitHub access once on a github.code grant that lost its GitHub details", async () => {
    toolAccess.refreshManagedGitHubGrantAccess.mockReset()
      .mockResolvedValueOnce(grant({ providerTenant: { github: githubDetails } }));
    const db = buildDb([[connection("github.code")], [install], [grant()], [], [connection("github.code")]]);
    const secrets = { ...buildSecretsFake({}), resolveSecretValue: vi.fn(async () => "managed-token") };

    const result = await resolveManagedGitHubCredential(db, secrets, "company-1", context);

    expect(toolAccess.refreshManagedGitHubGrantAccess).toHaveBeenCalledTimes(1);
    expect(result.error).toBeUndefined();
    expect(result.credential).toMatchObject({
      token: "managed-token",
      source: "managed_connection",
      githubIdentity: { userId: "42", login: "ridge-bot" },
      grantId: "grant-1",
    });
  });

  it("does not fall back to a legacy token for an unscoped background request", async () => {
    toolAccess.refreshManagedGitHubGrantAccess.mockReset();
    const db = buildDb([[connection()], [install], [grant()], []]);
    const secrets = buildSecretsFake({ GITHUB_TOKEN: "legacy-token" });
    const provider = createGitRemoteAuthProvider(db, "company-1", context, { secrets, env: {} });

    await expect(provider("https://github.com/example/repo.git")).rejects.toThrow(/host project operation/i);
    expect(secrets.getByName).not.toHaveBeenCalled();
    expect(toolAccess.refreshManagedGitHubGrantAccess).not.toHaveBeenCalled();
  });

  it("names the missing part, grant, connection and connector profile when self-heal fails", async () => {
    toolAccess.refreshManagedGitHubGrantAccess.mockReset().mockRejectedValueOnce(new Error("secret-bearing detail"));
    const db = buildDb([[connection("github.code")], [install], [grant()], [], [connection("github.code")]]);
    const secrets = buildSecretsFake({});

    const result = await resolveManagedGitHubCredential(db, secrets, "company-1", context);

    expect(result.credential).toBeUndefined();
    expect(result.error).toBe(
      "The managed GitHub identity is incomplete: missing GitHub account details "
        + "(grant grant-1, connection conn-1, connector profile github.code); GitHub access refresh failed",
    );
    expect(result.error).not.toContain("secret-bearing");
  });

  it("skips a grant with no access token reference, matching the token-only fallback", async () => {
    toolAccess.refreshManagedGitHubGrantAccess.mockReset();
    const db = buildDb([[connection("github.code")], [install], [grant({ credentialSecretRefs: [] })], []]);

    const result = await resolveManagedGitHubCredential(db, buildSecretsFake({}), "company-1", context);

    expect(result).toEqual({ configured: false });
    expect(toolAccess.refreshManagedGitHubGrantAccess).not.toHaveBeenCalled();
  });

  it("keeps grants on other connector profiles for tool-gateway selection", async () => {
    // The GitHub MCP gateway selects without requireGitHubDetails: its calls only need the token.
    const db = buildDb([[connection()], [install], [grant()]]);

    const selection = await resolveManagedGitHubIdentitySelection(db, "company-1", {
      ...context, allowStandingDelegation: false,
    });

    expect(selection).toMatchObject({ configured: true, identitySource: "dedicated", grant: { id: "grant-1" } });
  });

  it("names the agent, responsible user and connection when no grant matches", async () => {
    const db = buildDb([[connection("github.code")], [install], [grant({ subjectAgentId: "other-agent" })]]);

    const selection = await resolveManagedGitHubIdentitySelection(db, "company-1", {
      ...context, allowStandingDelegation: false,
    });

    expect(selection.grant).toBeUndefined();
    expect(selection.error).toBe(
      "No managed GitHub identity is available for this run "
        + "(no GitHub grant for agent agent-1 or responsible user user-1, and no GitHub login shared with this agent, on connection conn-1)."
        + " Connect your own GitHub in Apps (Connect as me), or ask the GitHub owner to share access with this agent (Apps, GitHub, Share with agents).",
    );
  });
});

describe("buildGitAuthInvocation", () => {
  it("keeps the token out of argv and installs the helper URL-scoped to github.com", () => {
    const invocation = buildGitAuthInvocation({
      token: "super-secret-token",
      source: "company_secret",
      secretName: "GITHUB_TOKEN",
    });
    expect(invocation.configArgs.join(" ")).not.toContain("super-secret-token");
    expect(invocation.configArgs[0]).toBe("-c");
    expect(invocation.configArgs[1]).toBe("credential.helper=");
    expect(invocation.configArgs[3]).toContain("credential.https://github.com.helper=");
    expect(invocation.configArgs[3]).toContain("x-access-token");
    expect(invocation.configArgs[5]).toContain("credential.https://www.github.com.helper=");
    expect(invocation.env[GIT_CREDENTIAL_TOKEN_ENV_KEY]).toBe("super-secret-token");
    expect(invocation.env.GH_TOKEN).toBe("super-secret-token");
    expect(invocation.env.GITHUB_TOKEN).toBe("super-secret-token");
    expect(invocation.env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(invocation.env).not.toHaveProperty("HOME");
  });

  it("sets GitHub's stable noreply commit identity without exposing the token in config", () => {
    const invocation = buildGitAuthInvocation({
      token: "super-secret-token",
      source: "managed_connection",
      secretName: null,
      githubIdentity: { userId: "12345", login: "octocat" },
    });
    expect(invocation.env.GIT_CONFIG_KEY_7).toBe("user.name");
    expect(invocation.env.GIT_CONFIG_VALUE_7).toBe("octocat");
    expect(invocation.env.GIT_CONFIG_KEY_8).toBe("user.email");
    expect(invocation.env.GIT_CONFIG_VALUE_8).toBe("12345+octocat@users.noreply.github.com");
    expect(invocation.env.GIT_AUTHOR_NAME).toBe("octocat");
    expect(invocation.env.GIT_AUTHOR_EMAIL).toBe("12345+octocat@users.noreply.github.com");
    expect(invocation.env.GIT_COMMITTER_NAME).toBe("octocat");
    expect(invocation.env.GIT_COMMITTER_EMAIL).toBe("12345+octocat@users.noreply.github.com");
    expect(Object.values(invocation.env).filter((value) => value.includes("super-secret-token"))).toHaveLength(3);
  });
});

// An agent run puts its managed git launcher first on PATH. The launcher
// swaps in the live run's credential, so the test must reach the real git.
// Match the launcher by its folder too: a clean env (`env -i HOME PATH`, as
// the release test gate runs) keeps PATH but drops GSAM_GITHUB_LAUNCHER_DIR.
function isGitHubLauncherDir(entry: string) {
  return entry === process.env.GSAM_GITHUB_LAUNCHER_DIR
    || path.basename(path.dirname(entry)) === "paperclip-github-runtime";
}

describe("credential helper execution (real git, no network)", () => {
  async function runCredentialFill(description: string, options?: { repositories?: readonly string[] }) {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-git-cred-fill-"));
    try {
      const invocation = buildGitAuthInvocation({
        token: "abc123",
        source: "company_secret",
        secretName: "GITHUB_TOKEN",
      }, options);
      return await new Promise<{ code: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
          const child = spawn("git", [...invocation.configArgs, "credential", "fill"], {
            cwd,
            // Only the fixture credential reaches this child. The runtime launcher
            // would replace it with the live run's credential before Git sees it.
            env: {
              PATH: (process.env.PATH ?? "").split(path.delimiter)
                .filter((entry) => !isGitHubLauncherDir(entry))
                .join(path.delimiter),
              SystemRoot: process.env.SystemRoot,
              GIT_CONFIG_GLOBAL: os.devNull,
              GIT_CONFIG_SYSTEM: os.devNull,
              ...invocation.env,
            },
            stdio: ["pipe", "pipe", "pipe"],
          });
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (chunk) => { stdout += String(chunk); });
          child.stderr.on("data", (chunk) => { stderr += String(chunk); });
          child.on("error", reject);
          child.on("close", (code) => resolve({ code, stdout, stderr }));
          child.stdin.write(description);
          child.stdin.end();
        },
      );
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  }

  it("answers a github.com https request with the env-carried token", async () => {
    const result = await runCredentialFill("protocol=https\nhost=github.com\n\n");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("username=x-access-token");
    expect(result.stdout).toContain("password=abc123");
  });

  it("never hands the token to another host, even if git asks", async () => {
    // Simulates a request whose effective host changed after our pre-invocation URL check
    // (for example a repository-local url.<base>.insteadOf rewrite): the URL-scoped helper
    // config keeps git from consulting the helper, prompts are disabled, so the fill fails
    // and the token is never emitted.
    const result = await runCredentialFill("protocol=https\nhost=evil.example\n\n");
    expect(result.code).not.toBe(0);
    expect(result.stdout).not.toContain("abc123");
  });

  it("never answers plain-http requests for github.com", async () => {
    const result = await runCredentialFill("protocol=http\nhost=github.com\n\n");
    expect(result.code).not.toBe(0);
    expect(result.stdout).not.toContain("abc123");
  });

  // GRE-6168: an agent's token reaches every repository its owner has; the
  // scoped helper hands it out only for the policy's repositories.
  const repositories = ["johnprempeh2/gs-agentic-manager", "johnprempeh2/greatstone-website"];

  it.each([
    "url=https://github.com/Johnprempeh2/gs-agentic-manager.git",
    "url=https://github.com/johnprempeh2/greatstone-website",
    "url=https://www.github.com/Johnprempeh2/gs-agentic-manager/",
  ])("answers an allowed repository: %s", async (request) => {
    const result = await runCredentialFill(`${request}\n\n`, { repositories });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("password=abc123");
  });

  it.each([
    "url=https://github.com/Johnprempeh2/client-portal.git",
    "url=https://github.com/Johnprempeh2/gs-agentic-manager-copy.git",
    "url=https://github.com/attacker/gs-agentic-manager.git",
    "protocol=https\nhost=github.com",
  ])("refuses any other repository: %s", async (request) => {
    const result = await runCredentialFill(`${request}\n\n`, { repositories });
    expect(result.code).not.toBe(0);
    expect(result.stdout).not.toContain("abc123");
  });

  // GRE-6578 and GRE-7909: the default policy includes the client repositories.
  it.each([
    ["prototype", CLIENT_PROTOTYPE_REPO],
    ["survey", CLIENT_SURVEY_REPO],
  ])("answers for the client %s repository under the default policy, and still refuses others", async (_name, repo) => {
    const defaults = { repositories: agentGitHubPolicy("some-agent", {}).repositories };
    const allowed = await runCredentialFill(`url=https://github.com/${repo}.git\n\n`, defaults);
    expect(allowed.code).toBe(0);
    expect(allowed.stdout).toContain("password=abc123");
    const refused = await runCredentialFill(`url=https://github.com/${repo}-copy.git\n\n`, defaults);
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).not.toContain("abc123");
  });

  it("fails closed with an empty repository list", async () => {
    const result = await runCredentialFill("url=https://github.com/Johnprempeh2/gs-agentic-manager.git\n\n", { repositories: [] });
    expect(result.code).not.toBe(0);
    expect(result.stdout).not.toContain("abc123");
  });
});

describe("agentGitHubPolicy", () => {
  it("allows the platform, website and client repositories, and tags only for Keystone", () => {
    expect(agentGitHubPolicy("some-agent", {})).toEqual({
      repositories: [
        "johnprempeh2/gs-agentic-manager",
        "johnprempeh2/greatstone-website",
        prototypeRepo,
        surveyRepo,
      ],
      branchOnlyRepositories: [platformRepo, websiteRepo, prototypeRepo, surveyRepo],
      mergeRepositories: [],
      mergePullRequests: [],
      allowTagPush: false,
    });
    expect(agentGitHubPolicy(KEYSTONE_AGENT_ID, {}).allowTagPush).toBe(true);
  });

  it("reads overrides from the server environment", () => {
    expect(agentGitHubPolicy("a1", {
      GSAM_GITHUB_AGENT_REPOSITORIES: "Owner/One, owner/two.git bad",
      GSAM_GITHUB_TAG_PUSH_AGENT_IDS: "a1",
    })).toEqual({
      repositories: ["owner/one", "owner/two"],
      branchOnlyRepositories: [],
      mergeRepositories: [],
      mergePullRequests: [],
      allowTagPush: true,
    });
  });

  it("keeps the client repositories branch-only when the list is overridden", () => {
    expect(agentGitHubPolicy("a1", {
      GSAM_GITHUB_AGENT_REPOSITORIES: CLIENT_PROTOTYPE_REPO,
    }).branchOnlyRepositories).toEqual([prototypeRepo]);
    expect(agentGitHubPolicy("a1", {
      GSAM_GITHUB_AGENT_REPOSITORIES: `${CLIENT_SURVEY_REPO} owner/other`,
    }).branchOnlyRepositories).toEqual([surveyRepo]);
  });

  // GRE-7990: Keystone merges on the survey repository; Flint merges only the
  // pull requests Keystone's runs recorded; the prototype repository stays John's.
  it("lets Keystone, and Flint for Keystone's pull requests, merge on the survey repository", () => {
    const keystonePullRequests = [
      `https://github.com/${CLIENT_SURVEY_REPO}/pull/40`,
      `https://github.com/${CLIENT_SURVEY_REPO}/pull/40/files`,
      `https://github.com/${CLIENT_PROTOTYPE_REPO}/pull/7`,
      "https://github.com/Johnprempeh2/gs-agentic-manager/pull/1424",
      "not a url",
    ];
    expect(agentGitHubPolicy(KEYSTONE_AGENT_ID, {}, { keystonePullRequests })).toMatchObject({
      mergeRepositories: [platformRepo, websiteRepo, surveyRepo],
      mergePullRequests: [],
    });
    expect(agentGitHubPolicy(FLINT_AGENT_ID, {}, { keystonePullRequests })).toMatchObject({
      mergeRepositories: [platformRepo, websiteRepo],
      mergePullRequests: [`${surveyRepo}#40`],
      allowTagPush: false,
    });
    expect(agentGitHubPolicy("some-agent", {}, { keystonePullRequests })).toMatchObject({
      mergeRepositories: [],
      mergePullRequests: [],
    });
    // No survey repository on the list means nothing to merge there.
    expect(agentGitHubPolicy(KEYSTONE_AGENT_ID, { GSAM_GITHUB_AGENT_REPOSITORIES: "owner/one" }).mergeRepositories).toEqual([]);
  });

  // GRE-6580: the pre-push hook can be skipped with --no-verify, so the
  // launcher keeps the platform and website branch-only for every agent.
  it("makes the platform and website branch-only for every agent, with merge rights for Keystone, Flint and Lintel", () => {
    for (const agentId of ["some-agent", KEYSTONE_AGENT_ID, FLINT_AGENT_ID, LINTEL_AGENT_ID, "constructor"]) {
      expect(agentGitHubPolicy(agentId, {}).branchOnlyRepositories, agentId)
        .toEqual(expect.arrayContaining([platformRepo, websiteRepo]));
    }
    expect(agentGitHubPolicy("some-agent", {}).mergeRepositories).toEqual([]);
    expect(agentGitHubPolicy("constructor", {}).mergeRepositories).toEqual([]);
    expect(agentGitHubPolicy(LINTEL_AGENT_ID, {})).toMatchObject({ mergeRepositories: [websiteRepo], mergePullRequests: [] });
    // An override that drops a repository drops its merge right too.
    expect(agentGitHubPolicy(KEYSTONE_AGENT_ID, { GSAM_GITHUB_AGENT_REPOSITORIES: PLATFORM_REPO }))
      .toMatchObject({ branchOnlyRepositories: [platformRepo], mergeRepositories: [platformRepo] });
  });

  // GRE-7909: the default policy, fed through the run's git launcher, lets
  // agents push branches to the survey repository but never to main.
  describe("default policy through the git launcher", () => {
    async function setup(agentId = "some-agent", keystonePullRequests: string[] = []) {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-default-policy-"));
      const bin = path.join(root, "managed"), realBin = path.join(root, "real"), log = path.join(root, "ran.log");
      await fs.mkdir(bin);
      await fs.mkdir(realBin);
      for (const name of ["git", "gh"]) await fs.writeFile(path.join(bin, name), githubLauncherSource(), { mode: 0o700 });
      await fs.writeFile(path.join(realBin, "gh"), `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(['gh', ...process.argv.slice(2)]) + '\\n');
`, { mode: 0o700 });
      // Fake real git: answers the launcher's lookups and records what actually ran.
      await fs.writeFile(path.join(realBin, "git"), `#!/usr/bin/env node
const fs = require('node:fs'), a = process.argv.slice(2);
while (a[0] === '-C') a.splice(0, 2);
const remotes = { survey: ${JSON.stringify(`https://github.com/${CLIENT_SURVEY_REPO}.git`)},
  platform: ${JSON.stringify(`https://github.com/${PLATFORM_REPO}.git`)},
  website: ${JSON.stringify(`git@github.com:${WEBSITE_REPO}.git`)},
  other: 'https://github.com/Johnprempeh2/client-portal.git' };
if (a[0] === 'remote' && a[1] === 'get-url') { const u = remotes[a[a.length - 1]]; if (!u) process.exit(2); console.log(u); process.exit(0); }
if (a[0] === 'ls-remote') { console.log(a[a.length - 1]); process.exit(0); }
if (a[0] === 'symbolic-ref') { console.log('feature'); process.exit(0); }
if (a[0] === 'config' || a[0] === 'show-ref') process.exit(1);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
`, { mode: 0o700 });
      const policy = agentGitHubPolicy(agentId, {}, { keystonePullRequests });
      const server = createServer((_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ status: "available", policy, env: {
          GH_TOKEN: "managed-token", GSAM_GIT_TOKEN: "managed-token", GSAM_GIT_REPOSITORIES: policy.repositories.join(" "),
        } }));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as { port: number };
      const env = {
        PATH: [bin, realBin, ...(process.env.PATH ?? "").split(path.delimiter).filter((entry) => !isGitHubLauncherDir(entry))]
          .join(path.delimiter),
        GIT_CONFIG_GLOBAL: os.devNull,
        GIT_CONFIG_SYSTEM: os.devNull,
        ...githubBrokerEnvironment({}, { url: `http://127.0.0.1:${port}`, token: "run-capability" }),
        GH_CONFIG_DIR: path.join(root, "config"),
      };
      const run = (program: "git" | "gh", args: readonly string[]) => new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
        const child = spawn(path.join(bin, program), args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
        let stderr = "";
        child.stderr.on("data", (chunk) => { stderr += String(chunk); });
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stderr }));
      });
      const push = (...args: string[]) => run("git", ["push", ...args]);
      const gh = (...args: string[]) => run("gh", args);
      const ran = async () => (await fs.readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
      const cleanup = async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await fs.rm(root, { recursive: true, force: true });
      };
      return { push, gh, ran, cleanup };
    }

    const refused = (result: { code: number | null; stderr: string }, reason: string) => {
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("GS Agentic Manager: refused:");
      expect(result.stderr).toContain(reason);
    };

    // GRE-7990: merge rights do not widen what may be pushed.
    it("lets Keystone merge survey pull requests but not push to main, force-push or delete branches", async () => {
      const { push, gh, ran, cleanup } = await setup(KEYSTONE_AGENT_ID);
      try {
        for (const args of [
          ["pr", "merge", "34", "-R", CLIENT_SURVEY_REPO, "--squash"],
          ["pr", "merge", "--squash", "--subject", "Survey API", `https://github.com/${CLIENT_SURVEY_REPO}/pull/35`],
        ]) expect(await gh(...args), args.join(" ")).toEqual({ code: 0, stderr: "" });
        expect(await ran()).toHaveLength(2);
        refused(await gh("pr", "merge", "34", "-R", CLIENT_SURVEY_REPO, "--delete-branch"), "deletes a branch");
        refused(await gh("pr", "merge", "7", "-R", CLIENT_PROTOTYPE_REPO), `gh pr merge on ${prototypeRepo}`);
        refused(await gh("pr", "merge", `https://github.com/${CLIENT_PROTOTYPE_REPO}/pull/7`, "-R", CLIENT_SURVEY_REPO), prototypeRepo);
        refused(await gh("api", "-X", "PUT", `repos/${CLIENT_SURVEY_REPO}/pulls/34/merge`), "changes branches or merges");
        refused(await push("survey", "main"), "git push to main is not allowed");
        refused(await push("--force", "survey", "feature"), "force-pushes");
        refused(await push("survey", "--delete", "feature"), "deletes a branch");
        expect(await ran()).toHaveLength(2);
      } finally {
        await cleanup();
      }
    });

    it("lets Flint merge only Keystone's survey pull requests, and refuses other agents", async () => {
      const keystone = [`https://github.com/${CLIENT_SURVEY_REPO}/pull/40`];
      const flint = await setup(FLINT_AGENT_ID, keystone);
      const other = await setup("some-agent", keystone);
      try {
        expect(await flint.gh("pr", "merge", "40", "-R", CLIENT_SURVEY_REPO, "--squash")).toEqual({ code: 0, stderr: "" });
        expect(await flint.gh("pr", "merge", `https://github.com/${CLIENT_SURVEY_REPO}/pull/40`)).toEqual({ code: 0, stderr: "" });
        refused(await flint.gh("pr", "merge", "41", "-R", CLIENT_SURVEY_REPO), `gh pr merge on ${surveyRepo} #41 is not allowed`);
        // A branch name does not say which pull request; Flint must name its number.
        refused(await flint.gh("pr", "merge", "GRE-1-x", "-R", CLIENT_SURVEY_REPO), "is not allowed");
        refused(await flint.gh("pr", "merge", "40", "-R", CLIENT_SURVEY_REPO, "-d"), "deletes a branch");
        expect(await flint.ran()).toHaveLength(2);
        refused(await other.gh("pr", "merge", "40", "-R", CLIENT_SURVEY_REPO), `gh pr merge on ${surveyRepo} #40 is not allowed`);
        refused(await other.gh("pr", "merge", "34", "-R", CLIENT_SURVEY_REPO), "is not allowed");
        expect(await other.ran()).toEqual([]);
      } finally {
        await flint.cleanup();
        await other.cleanup();
      }
    });

    // GRE-6580: what `git push --no-verify` would get past the pre-push hook.
    it.each([["platform", PLATFORM_REPO], ["website", WEBSITE_REPO]])(
      "refuses another agent's push to main, force-push, branch delete and merge on the %s repository",
      async (remote, repo) => {
        const { push, gh, ran, cleanup } = await setup();
        try {
          expect(await push("--no-verify", "-u", remote, "GRE-6580-branch")).toEqual({ code: 0, stderr: "" });
          expect(await ran()).toHaveLength(1);
          refused(await push("--no-verify", remote, "HEAD:main"), "git push to main is not allowed");
          refused(await push(remote, "HEAD:refs/heads/master"), "git push to master is not allowed");
          refused(await push("--force-with-lease", remote, "GRE-6580-branch"), "force-pushes");
          refused(await push(remote, ":GRE-6580-branch"), "deletes a branch");
          refused(await gh("pr", "merge", "1600", "-R", repo, "--merge"), `gh pr merge on ${repo.toLowerCase()} #1600 is not allowed`);
          refused(await gh("pr", "merge", `https://github.com/${repo}/pull/1600`), "is not allowed for this agent");
          refused(await gh("api", "-X", "PUT", `repos/${repo}/pulls/1600/merge`), "changes branches or merges");
          expect(await ran()).toHaveLength(1);
        } finally {
          await cleanup();
        }
      },
    );

    it("lets Keystone and Flint merge platform and website pull requests, and Lintel website ones only", async () => {
      const keystone = await setup(KEYSTONE_AGENT_ID);
      const flint = await setup(FLINT_AGENT_ID);
      const lintel = await setup(LINTEL_AGENT_ID);
      try {
        for (const args of [
          // Keystone's usual form (run logs, Dec 2026).
          ["pr", "merge", "1600", "-R", PLATFORM_REPO, "--merge", "--match-head-commit", "3016ced9e3"],
          ["pr", "merge", "412", "-R", WEBSITE_REPO, "--squash", "--match-head-commit", "3016ced9e3"],
        ]) expect(await keystone.gh(...args), args.join(" ")).toEqual({ code: 0, stderr: "" });
        refused(await keystone.gh("pr", "merge", "1600", "-R", PLATFORM_REPO, "--delete-branch"), "deletes a branch");
        refused(await keystone.push("platform", "HEAD:main"), "git push to main is not allowed");
        refused(await keystone.push("--force", "website", "feature"), "force-pushes");
        expect(await keystone.ran()).toHaveLength(2);

        expect(await flint.gh("pr", "merge", "1533", "--repo", PLATFORM_REPO, "--merge", "--delete-branch=false"))
          .toEqual({ code: 0, stderr: "" });
        expect(await flint.gh("pr", "merge", "334", "-R", WEBSITE_REPO, "--merge")).toEqual({ code: 0, stderr: "" });
        refused(await flint.gh("pr", "merge", "41", "-R", CLIENT_SURVEY_REPO), "is not allowed");
        expect(await flint.ran()).toHaveLength(2);

        expect(await lintel.gh("pr", "merge", "412", "--repo", WEBSITE_REPO, "--squash")).toEqual({ code: 0, stderr: "" });
        refused(await lintel.gh("pr", "merge", "1600", "-R", PLATFORM_REPO), `gh pr merge on ${platformRepo} #1600 is not allowed`);
        refused(await lintel.push("website", "HEAD:main"), "git push to main is not allowed");
        expect(await lintel.ran()).toHaveLength(1);
      } finally {
        await keystone.cleanup();
        await flint.cleanup();
        await lintel.cleanup();
      }
    });

    it("allows a branch push to the survey repository and refuses main, tags, force and other repositories", async () => {
      const { push, ran, cleanup } = await setup();
      try {
        expect(await push("survey", "GRE-7883-survey-api")).toEqual({ code: 0, stderr: "" });
        expect(await push("-u", "survey", "HEAD")).toEqual({ code: 0, stderr: "" });
        expect(await ran()).toHaveLength(2);
        for (const [args, reason] of [
          [["survey", "main"], "git push to main is not allowed"],
          [["survey", "HEAD:refs/heads/master"], "git push to master is not allowed"],
          [["survey", "--tags"], "pushes tags"],
          [["--force", "survey", "feature"], "force-pushes"],
          [["survey", "--delete", "feature"], "deletes a branch"],
          [["other", "feature"], "git push to johnprempeh2/client-portal is not allowed"],
        ] as const) {
          const result = await push(...args);
          expect(result.code, args.join(" ")).not.toBe(0);
          expect(result.stderr).toContain("GS Agentic Manager: refused:");
          expect(result.stderr).toContain(reason);
        }
        expect(await ran()).toHaveLength(2); // no refused push reached real git
      } finally {
        await cleanup();
      }
    });
  });
});

describe("scrubGitCredentialText", () => {
  it("masks URL userinfo", () => {
    expect(scrubGitCredentialText("https://x-access-token:ghp_secret@github.com/a/b.git")).toBe(
      "https://***@github.com/a/b.git",
    );
  });

  it("masks userinfo on non-HTTP schemes, leaving scp-style remotes alone", () => {
    expect(scrubGitCredentialText("ssh://deploy:hunter2@internal.example/repo.git")).toBe(
      "ssh://***@internal.example/repo.git",
    );
    expect(scrubGitCredentialText("git@github.com:example/repo.git")).toBe(
      "git@github.com:example/repo.git",
    );
  });

  it("masks entire URL query strings regardless of parameter names", () => {
    expect(scrubGitCredentialText("https://github.com/a/b.git?access_token=ghs_secret&ref=main")).toBe(
      "https://github.com/a/b.git?***",
    );
    expect(scrubGitCredentialText("https://host.example/r.git?obscure_cred_name=secret")).toBe(
      "https://host.example/r.git?***",
    );
  });

  it("leaves credential-free text unchanged", () => {
    expect(scrubGitCredentialText("fatal: repository not found")).toBe("fatal: repository not found");
  });
});

describe("describeGitAuthFailure", () => {
  it("names the company secret when a stored credential was used", () => {
    expect(describeGitAuthFailure({
      error: "fatal: Authentication failed",
      used: { source: "company_secret", secretName: "GH_TOKEN" },
    })).toContain("the GH_TOKEN company-secret GitHub credential");
  });

  it("names the server environment when an env credential was used", () => {
    expect(describeGitAuthFailure({
      error: "fatal: Authentication failed",
      used: { source: "server_env", secretName: null },
    })).toContain("server-environment GitHub credential");
  });

  it("points at Settings → Secrets for auth-looking failures without a credential", () => {
    expect(describeGitAuthFailure({
      error: "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      used: null,
    })).toContain("add a GITHUB_TOKEN or GH_TOKEN company secret");
  });

  it("stays silent for non-auth failures without a credential", () => {
    expect(describeGitAuthFailure({
      error: "fatal: unable to resolve host example.invalid",
      used: null,
    })).toBeNull();
  });

  it("stays silent for non-auth failures even when a credential was used", () => {
    // A credential present during an unrelated failure (network outage, target-path
    // collision) must not be blamed for it.
    expect(describeGitAuthFailure({
      error: "fatal: destination path '/x/y' already exists and is not an empty directory.",
      used: { source: "company_secret", secretName: "GH_TOKEN" },
    })).toBeNull();
  });
});

describe("DEFAULT_GITHUB_TOKEN_SECRET_NAMES", () => {
  it("keeps the shared name order stable", () => {
    expect([...DEFAULT_GITHUB_TOKEN_SECRET_NAMES]).toEqual([
      "GITHUB_TOKEN",
      "GH_TOKEN",
      "GSAM_GITHUB_TOKEN",
    ]);
  });
});
