/**
 * Gemini CLI starts every MCP server in `~/.gemini/settings.json`, the repo's
 * `.gemini/settings.json` and installed extensions, and they inherit the run's
 * env (GSAM_API_KEY, broker tokens). `--allowed-mcp-server-names` filters all of
 * them, including servers sent in ACP `session/new` (GRE-7567).
 *
 * Gemini treats an empty allowlist as "allow all", so with no GSAM servers we
 * pass a name no real server uses.
 */
export const GEMINI_ALLOWED_MCP_SERVER_NAMES_FLAG = "--allowed-mcp-server-names";
export const GEMINI_NO_MCP_SERVERS_PLACEHOLDER = "gsam-no-unmanaged-mcp-servers";

// Gemini splits the flag value on commas, so a name with a comma (or a name
// that is not a plain token in a shell command line) cannot be allowlisted.
// Dropping it only blocks that server; it never lets another one through.
const SAFE_SERVER_NAME = /^[A-Za-z0-9_.-]+$/;

export function buildGeminiAllowedMcpServerNamesArg(serverNames: readonly string[]): string {
  const names = [...new Set(serverNames.map((name) => name.trim()).filter((name) => SAFE_SERVER_NAME.test(name)))];
  return `${GEMINI_ALLOWED_MCP_SERVER_NAMES_FLAG}=${(names.length > 0 ? names : [GEMINI_NO_MCP_SERVERS_PLACEHOLDER]).join(",")}`;
}
