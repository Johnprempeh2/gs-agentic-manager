const SILENCED_SUCCESS_METHODS = new Set(["GET", "HEAD"]);

const SILENCED_SUCCESS_API_PATHS = [
  /^\/api\/health(?:\/|$)/,
  /^\/api\/companies\/[^/]+\/activity(?:\/|$)/,
  /^\/api\/companies\/[^/]+\/dashboard(?:\/|$)/,
  /^\/api\/companies\/[^/]+\/heartbeat-runs(?:\/|$)/,
  /^\/api\/companies\/[^/]+\/issues(?:\/|$)/,
  /^\/api\/companies\/[^/]+\/live-runs(?:\/|$)/,
  /^\/api\/companies\/[^/]+\/sidebar-badges(?:\/|$)/,
  /^\/api\/heartbeat-runs\/[^/]+\/log(?:\/|$)/,
];

const SILENCED_SUCCESS_STATIC_PREFIXES = [
  "/@fs/",
  "/@id/",
  "/@react-refresh",
  "/@vite/",
  "/_plugins/",
  "/assets/",
  "/node_modules/",
  "/src/",
];

const SILENCED_SUCCESS_STATIC_PATHS = new Set([
  "/",
  "/index.html",
  "/favicon.ico",
  "/site.webmanifest",
  "/sw.js",
]);

function normalizePath(url: string): string {
  const trimmed = url.trim();
  if (trimmed.length === 0) return "/";
  const pathname = trimmed.split("?")[0]?.trim() ?? "/";
  return pathname.length > 0 ? pathname : "/";
}

const SECRET_SENSITIVE_HTTP_PATHS = [
  // App connect and reconnect carry provider credentials; a pasted MCP JSON
  // config can carry env secrets (upstream #23931).
  /^\/api\/companies\/[^/]+\/tools\/apps\/connect\/?$/i,
  /^\/api\/(?:agents\/me\/)?tool-connections\/[^/]+\/reconnect\/?$/i,
  /^\/api\/companies\/[^/]+\/tools\/mcp\/import-json\/?$/i,
  /^\/api\/chat-endpoints\/[^/]+\/setup(?:-secret)?(?:\/|$)/,
  // Adding a mailbox carries its IMAP password (GRE-1343).
  /^\/api\/companies\/[^/]+\/mailboxes\/?$/,
  // Mailbox sign-in app settings carry the OAuth client secret (GRE-1349).
  /^\/api\/companies\/[^/]+\/mailbox-oauth\/apps\/[^/]+\/?$/,
  // Connecting a website site carries its Netlify token (GRE-2137).
  /^\/api\/companies\/[^/]+\/website\/sites(?:\/[^/]+)?\/?$/,
  // A website licence's key or download link (GRE-4783): issuing or editing one, or asking for it on a card.
  /^\/api\/companies\/[^/]+\/website\/sites\/[^/]+\/commerce\/(?:customers\/[^/]+\/licences|licences\/[^/]+|change-requests)\/?$/i,
];
const SECRET_SENSITIVE_HTTP_METHODS = new Set(["POST", "PUT", "PATCH"]);

/** Authentication paths and payloads can carry session or reset credentials. */
export function isAuthenticationHttpRequest(url: string | undefined): boolean {
  if (!url) return false;
  const path = normalizePath(url).replace(/^https?:\/\/[^/]*/i, "");
  const matches = (value: string) => /^\/api\/auth(?:\/|$)/i.test(value);
  // Keep raw namespaces private even if a rejected URL has dot segments.
  if (matches(path)) return true;
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    return matches(new URL(url).pathname);
  } catch {
    return false;
  }
}

const TOOL_CALL_HTTP_PATHS = [
  /^\/api\/tool-gateway\/tools\/call\/?$/i,
  /^\/api\/tool-gateway\/gateways\/[^/]+\/mcp\/?$/i,
  /^\/mcp\/gateways\/[^/]+\/?$/i,
  /^\/mcp\/native-runs\/[^/]+\/?$/i,
  /^\/mcp\/runtime-tools\/?$/i,
  /^\/mcp\/runner\/?$/i,
  /^\/api\/mcp\/project-tools\/?$/i,
  /^\/api\/issues\/[^/]+\/mcp-app-views\/[^/]+\/tool-calls\/?$/i,
  /^\/api\/tool-connections\/[^/]+\/test-calls\/?$/i,
];

export function isPrivateToolCallHttpRequest(url: string | undefined): boolean {
  if (!url) return false;
  const pathname = normalizePath(url).replace(/^https?:\/\/[^/]*/i, "");
  return TOOL_CALL_HTTP_PATHS.some((pattern) => pattern.test(pathname));
}

const PRIVATE_WEBHOOK_HTTP_PATH = /^\/api\/(?:chat-webhooks|private-chat\/whatsapp-web|routine-triggers\/public|inbound\/tasks|calendar-feeds)(?:\/|$)/i;

/** Provider payloads are private even when a method/signature is rejected. */
export function isPrivateWebhookHttpRequest(
  method: string | undefined,
  url: string | undefined,
): boolean {
  if (!method || !url) return false;
  let pathname = normalizePath(url);
  if (/^https?:\/\//i.test(pathname)) {
    // Do not let URL dot-segment normalization erase an explicitly supplied
    // ingress namespace on a malformed absolute-form callback.
    const rawPath = pathname.replace(/^https?:\/\/[^/]*/i, "");
    if (PRIVATE_WEBHOOK_HTTP_PATH.test(rawPath)) return true;
    try {
      pathname = new URL(url).pathname;
    } catch {
      return false;
    }
  }
  // This namespace is reserved for provider ingress, including malformed or
  // unknown callback paths. Rejecting a route must not make its payload public.
  return PRIVATE_WEBHOOK_HTTP_PATH.test(pathname);
}

/**
 * These routes accept or create one-time connector credentials. A provider or
 * validation error can echo credential material in its message even after the
 * structured request body has been redacted, so HTTP failure logs use generic
 * error metadata for the whole route. Webhook failures also use generic error
 * metadata: raw provider text/files/credentials cannot be named-field redacted.
 */
export function isSecretSensitiveHttpRequest(
  method: string | undefined,
  url: string | undefined,
): boolean {
  if (isAuthenticationHttpRequest(url)) return true;
  if (isPrivateWebhookHttpRequest(method, url)) return true;
  if (!method || !url) return false;
  if (!SECRET_SENSITIVE_HTTP_METHODS.has(method.toUpperCase())) return false;
  const pathname = normalizePath(url).replace(/^https?:\/\/[^/]*/i, "");
  return SECRET_SENSITIVE_HTTP_PATHS.some((pattern) => pattern.test(pathname));
}

const MEMORY_CONTENT_HTTP_PATHS = [
  /^\/api\/companies\/[^/]+\/memory\/(?:records|recall)\/?$/i,
  // The live handoff and NOW.md sent back by the sync: a person's own notes (GRE-10669).
  /^\/api\/companies\/[^/]+\/memory\/handoff(?:\/file)?\/?$/i,
  // Entries sent by the Mac sync and by a Claude or ChatGPT import (GRE-10675).
  /^\/api\/companies\/[^/]+\/memory\/(?:sync|import(?:\/check)?)\/?$/i,
  // Writes on one record, link, conflict or lead: new text, or a reason or note that can quote the memory (GRE-10675).
  /^\/api\/companies\/[^/]+\/memory\/records\/[^/]+\/(?:review|supersede|revise|retire|delete|steward-action)\/?$/i,
  /^\/api\/companies\/[^/]+\/memory\/(?:relationships|conflicts\/[^/]+\/resolve|link-leads\/[^/]+\/(?:confirm|dismiss))\/?$/i,
  /^\/api\/mcp\/memory-tools\/?$/i,
  // Licence activation steps (GRE-3982) are free text the site refuses when it holds a licence key: the refused
  // body is the key. Both ways to write them (the PUT and a vendor PATCH) are left out.
  /^\/api\/companies\/[^/]+\/website\/sites\/[^/]+\/commerce\/vendors\/[^/]+(?:\/activation-steps)?\/?$/i,
  // A client member's email and name (GRE-4085): adding one, or asking for it on a card.
  /^\/api\/companies\/[^/]+\/website\/sites\/[^/]+\/access\/(?:clients\/[^/]+\/members|change-requests)\/?$/i,
];

/**
 * Memory contributions and recall queries carry free text. A refused
 * contribution (422 memory_sensitive_content, GRE-868) holds the very secret
 * or personal data the gateway declined to store, and key-name redaction
 * cannot find a value inside `content`. Failure logs omit these bodies (GRE-879).
 */
export function isMemoryContentHttpRequest(
  method: string | undefined,
  url: string | undefined,
): boolean {
  if (!method || !url) return false;
  if (!SECRET_SENSITIVE_HTTP_METHODS.has(method.toUpperCase())) return false;
  const pathname = normalizePath(url);
  return MEMORY_CONTENT_HTTP_PATHS.some((pattern) => pattern.test(pathname));
}

const MCP_ENDPOINT_PATHS = [
  /^\/mcp\/gateways\/[^/]+\/?$/,
  /^\/mcp\/runtime-tools\/?$/,
  /^\/api\/mcp\/project-tools\/?$/,
  /^\/api\/mcp\/memory-tools\/?$/,
  /^\/api\/tool-gateway\/gateways\/[^/]+\/mcp\/?$/,
];

/**
 * MCP clients GET their server endpoint once per session to open an optional
 * SSE stream. GS Agentic Manager's MCP endpoints offer none and answer 405, as
 * the Streamable HTTP transport specifies. That is protocol negotiation, not a
 * failure, so it is logged at info rather than as a warning.
 */
export function isMcpSseStreamRefusal(
  method: string | undefined,
  url: string | undefined,
  statusCode: number,
): boolean {
  if (statusCode !== 405 || method?.toUpperCase() !== "GET" || !url) return false;
  const pathname = normalizePath(url);
  return MCP_ENDPOINT_PATHS.some((pattern) => pattern.test(pathname));
}

export function shouldSilenceHttpSuccessLog(
  method: string | undefined,
  url: string | undefined,
  statusCode: number,
): boolean {
  if (statusCode >= 400) return false;
  if (statusCode === 304) return true;
  if (!method || !url) return false;
  if (!SILENCED_SUCCESS_METHODS.has(method.toUpperCase())) return false;

  const pathname = normalizePath(url);
  if (SILENCED_SUCCESS_STATIC_PATHS.has(pathname)) return true;
  if (
    SILENCED_SUCCESS_STATIC_PREFIXES.some((prefix) =>
      pathname.startsWith(prefix),
    )
  )
    return true;
  return SILENCED_SUCCESS_API_PATHS.some((pattern) => pattern.test(pathname));
}
