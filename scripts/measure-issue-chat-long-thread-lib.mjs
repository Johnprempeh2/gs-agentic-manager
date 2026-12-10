// Guards for scripts/measure-issue-chat-long-thread.mjs (GRE-8172, register
// row 530). The harness used to open http://localhost:3100 (the live app) when
// no base URL was set, and to attach any stored board token when none matched
// the origin, so a plain run from a worktree loaded John's live board with his
// credential. Now:
//   - GSAM_PERF_BASE_URL is required; there is no default.
//   - a base URL on port 3100 is refused unless --allow-live is passed.
//   - only a stored token whose apiBase has the same origin is used.

export const LIVE_PORT = "3100";

export function resolvePerfTarget({ env = process.env, argv = process.argv.slice(2) } = {}) {
  const rawBase = env.GSAM_PERF_BASE_URL?.trim();
  if (!rawBase) {
    return {
      error:
        "GSAM_PERF_BASE_URL is not set. Point it at a sandbox (pnpm dev:once --data-dir ./tmp/sandbox prints the URL); " +
        "this harness has no default base URL.",
    };
  }
  let parsed;
  try {
    parsed = new URL(rawBase);
  } catch {
    return { error: `GSAM_PERF_BASE_URL is not a valid URL: ${rawBase}` };
  }
  if (parsed.port === LIVE_PORT && !argv.includes("--allow-live")) {
    return {
      error:
        `GSAM_PERF_BASE_URL uses port ${LIVE_PORT}, the live app. Use a sandbox, ` +
        "or pass --allow-live if you really mean to measure the live app.",
    };
  }
  const baseUrl = rawBase.replace(/\/$/, "");
  const companyPrefix = env.GSAM_PERF_COMPANY_PREFIX;
  const url = companyPrefix
    ? `${baseUrl}/${companyPrefix}/tests/perf/long-thread`
    : `${baseUrl}/tests/perf/long-thread`;
  return { url, origin: new URL(url).origin };
}

// auth is the parsed ~/.gsam/auth.json. Returns the token stored for this
// origin, or null. There is no fallback to another origin's token.
export function selectBoardToken(auth, origin) {
  const credentials = auth?.credentials || {};
  const matching = Object.values(credentials).find((entry) => {
    if (!entry || !entry.token || !entry.apiBase) return false;
    try {
      return new URL(entry.apiBase).origin === origin;
    } catch {
      return false;
    }
  });
  return matching?.token ?? null;
}
