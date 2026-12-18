import { fromLegacyEnvKey } from "@greatstone/shared/legacy-env";

// A local agent process (and every tool, shell and MCP server it starts) must
// not inherit the GS Agentic Manager server's complete environment. The server
// env holds host authority: the database URL, the auth secret that can sign
// run tokens, cloud keys and email/storage credentials. A local child gets a
// closed set of host context (PATH, locale, home, certificates, proxies,
// toolchain locations) plus named provider credentials. Explicit adapter and
// runtime env is merged on top by the caller and is not limited by this list.
const AGENT_INHERITED_HOST_ENV_KEYS = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "USER",
  "USERNAME",
  "LOGNAME",
  "SHELL",
  "TERM",
  "COLORTERM",
  "NO_COLOR",
  "FORCE_COLOR",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "SSH_AUTH_SOCK",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  // Toolchain locations, so an agent finds the same node/pnpm/go/rust as the host.
  "NVM_DIR",
  "NVM_BIN",
  "PNPM_HOME",
  "COREPACK_HOME",
  "VOLTA_HOME",
  "BUN_INSTALL",
  "GOPATH",
  "GOROOT",
  "CARGO_HOME",
  "RUSTUP_HOME",
  "JAVA_HOME",
  "PYENV_ROOT",
]);

// Provider credentials and config homes the local CLIs read from the host.
const AGENT_INHERITED_PROVIDER_ENV_KEYS = new Set([
  // claude
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_USE_BEDROCK",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "AWS_BEARER_TOKEN_BEDROCK",
  // codex / opencode
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CODEX_API_KEY",
  "CODEX_HOME",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "DEEPSEEK_API_KEY",
  "MISTRAL_API_KEY",
  "ZAI_API_KEY",
  "MINIMAX_API_KEY",
  // gemini
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_GENAI_USE_GCA",
  "GOOGLE_CLOUD_PROJECT",
  // cursor
  "CURSOR_API_KEY",
  "CURSOR_HOME",
  // kimi
  "KIMI_API_KEY",
  "MOONSHOT_API_KEY",
  "KIMI_MODEL_NAME",
  "KIMI_MODEL_API_KEY",
  "KIMI_MODEL_BASE_URL",
  "KIMI_MODEL_PROVIDER_TYPE",
  "KIMI_CODE_HOME",
  // grok
  "XAI_API_KEY",
  "GROK_HOME",
  // hermes
  "HERMES_HOME",
]);

// AWS credentials are the server's cloud keys unless Claude runs on Bedrock,
// where they are the provider credential. Forward them only in Bedrock mode.
const AGENT_BEDROCK_AWS_ENV_KEYS = new Set([
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_REGION",
  "AWS_DEFAULT_REGION",
  "AWS_PROFILE",
  "AWS_CONFIG_FILE",
  "AWS_SHARED_CREDENTIALS_FILE",
]);

// GSAM_* names are stripped from the inherited env except these three, which
// tell a local CLI where the server listens.
const AGENT_INHERITED_RUNTIME_ENV_KEYS = new Set([
  "GSAM_RUNTIME_API_URL",
  "GSAM_LISTEN_HOST",
  "GSAM_LISTEN_PORT",
]);

// Server authority. Never given to an agent process, whatever the source.
// BETTER_AUTH_SECRET is the fallback signing key for run tokens
// (server/src/agent-jwt-secret.ts), so a child holding it can mint a token for
// any company.
const SERVER_AUTHORITY_ENV_KEYS = new Set([
  "BETTER_AUTH_SECRET",
  "GSAM_AGENT_JWT_SECRET",
]);

// The server's own database. Never inherited; an explicit value is dropped
// only when it is the server's URL, so an agent configured with its own
// project database keeps it.
const SERVER_DATABASE_ENV_KEY = "DATABASE_URL";

/**
 * Operator escape hatch: a comma-separated list of extra host env names a
 * deployment needs its local agents to inherit. It can never re-admit server
 * authority or the server database URL.
 */
export const AGENT_INHERIT_ENV_KEYS_VAR = "GSAM_AGENT_INHERIT_ENV_KEYS";

function isTruthyFlag(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

function isServerAuthorityKey(key: string): boolean {
  const canonical = fromLegacyEnvKey(key).toUpperCase();
  return SERVER_AUTHORITY_ENV_KEYS.has(canonical) || canonical === SERVER_DATABASE_ENV_KEY;
}

function readOperatorAllowedKeys(serverEnv: NodeJS.ProcessEnv): Set<string> {
  const raw = serverEnv[AGENT_INHERIT_ENV_KEYS_VAR] ?? "";
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toUpperCase())
      .filter((entry) => entry.length > 0),
  );
}

function bedrockModeEnabled(env: NodeJS.ProcessEnv): boolean {
  for (const [key, value] of Object.entries(env)) {
    const upper = key.toUpperCase();
    if (upper === "CLAUDE_CODE_USE_BEDROCK" && isTruthyFlag(value)) return true;
    if (upper === "ANTHROPIC_BEDROCK_BASE_URL" && typeof value === "string" && value.trim()) return true;
  }
  return false;
}

/**
 * Project the server environment onto the closed set a local agent process may
 * inherit. `explicitEnv` is the adapter/runtime env the caller will merge on
 * top; it only decides whether Bedrock mode is on (so AWS keys are needed).
 * `includeProviderCredentials: false` drops provider and AWS keys, for a
 * command that runs on an SSH or sandbox target.
 */
export function projectAgentInheritedHostEnv(
  serverEnv: NodeJS.ProcessEnv,
  explicitEnv: NodeJS.ProcessEnv = {},
  options: { includeProviderCredentials?: boolean } = {},
): Record<string, string> {
  const operatorKeys = readOperatorAllowedKeys(serverEnv);
  const providers = options.includeProviderCredentials !== false;
  const bedrock = providers && (bedrockModeEnabled(serverEnv) || bedrockModeEnabled(explicitEnv));
  const projected: Record<string, string> = {};
  for (const [key, value] of Object.entries(serverEnv)) {
    if (typeof value !== "string") continue;
    if (isServerAuthorityKey(key)) continue;
    const upper = key.toUpperCase();
    const allowed =
      AGENT_INHERITED_HOST_ENV_KEYS.has(upper) ||
      /^LC_[A-Z0-9_]{1,32}$/.test(upper) ||
      AGENT_INHERITED_PROVIDER_ENV_KEYS.has(upper) ||
      AGENT_INHERITED_RUNTIME_ENV_KEYS.has(fromLegacyEnvKey(key)) ||
      (bedrock && AGENT_BEDROCK_AWS_ENV_KEYS.has(upper)) ||
      (operatorKeys.has(upper) && !fromLegacyEnvKey(key).startsWith("GSAM_"));
    // Not even the operator list puts server credentials on a remote command.
    if (!providers && (AGENT_INHERITED_PROVIDER_ENV_KEYS.has(upper) || AGENT_BEDROCK_AWS_ENV_KEYS.has(upper))) continue;
    if (allowed) projected[key] = value;
  }
  return projected;
}

/**
 * The env an adapter hands to a child it starts outside `runChildProcess`
 * (runtime install, command probes, model listing) or passes as explicit spawn
 * env: the allowlisted host slice with `explicitEnv` on top, string values
 * only, server authority removed. Use this instead of `{ ...process.env, ...env }`.
 */
export function mergeAgentHostEnv(
  explicitEnv: NodeJS.ProcessEnv,
  serverEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const merged: Record<string, string> = { ...projectAgentInheritedHostEnv(serverEnv, explicitEnv) };
  for (const [key, value] of Object.entries(explicitEnv)) {
    if (typeof value === "string") merged[key] = value;
  }
  stripServerAuthorityEnv(merged, serverEnv);
  return merged;
}

/**
 * The env for a command an adapter runs on an SSH or sandbox target (command
 * checks, installs, environment tests). Same allowlist as `mergeAgentHostEnv`,
 * but the server's provider keys stay on the server: they belong to this
 * machine, not the target. A credential bound for the run arrives in
 * `explicitEnv` and is kept. Upstream #25479.
 */
export function mergeRemoteAgentHostEnv(
  explicitEnv: NodeJS.ProcessEnv,
  serverEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const merged: Record<string, string> = {
    ...projectAgentInheritedHostEnv(serverEnv, explicitEnv, { includeProviderCredentials: false }),
  };
  for (const [key, value] of Object.entries(explicitEnv)) {
    if (typeof value === "string") merged[key] = value;
  }
  stripServerAuthorityEnv(merged, serverEnv);
  return merged;
}

/**
 * Remove server authority from a fully merged child env, whatever put it
 * there (an adapter that spread `process.env`, a config binding). The auth and
 * JWT secrets always go; DATABASE_URL goes when it is the server's own value.
 */
export function stripServerAuthorityEnv(
  env: NodeJS.ProcessEnv,
  serverEnv: NodeJS.ProcessEnv = process.env,
): void {
  const serverDatabaseUrl = serverEnv[SERVER_DATABASE_ENV_KEY];
  for (const key of Object.keys(env)) {
    const canonical = fromLegacyEnvKey(key).toUpperCase();
    if (SERVER_AUTHORITY_ENV_KEYS.has(canonical)) {
      delete env[key];
      continue;
    }
    if (
      canonical === SERVER_DATABASE_ENV_KEY &&
      typeof serverDatabaseUrl === "string" &&
      serverDatabaseUrl.length > 0 &&
      env[key] === serverDatabaseUrl
    ) {
      delete env[key];
    }
  }
}
