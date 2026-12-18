import type { Request, RequestHandler } from "express";
import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";
import { betterAuth, type Auth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins";
import { qaBrowserLoginPlugin } from "./qa-browser-login-plugin.js";
import { toNodeHandler } from "better-auth/node";
import type { Db } from "@greatstone/db";
import {
  authAccounts,
  authSessions,
  authTwoFactors,
  authUsers,
  authVerifications,
} from "@greatstone/db";
import { PASSWORD_MIN_LENGTH } from "@greatstone/shared";
import type { Config } from "../config.js";
import { resolvePaperclipInstanceId } from "../home-paths.js";
import { inviteSignUpGatePlugin } from "./invite-sign-up-gate.js";
import { passwordPolicyPlugin } from "./password-policy-plugin.js";
import {
  DEFAULT_SIGN_IN_LOCKOUT,
  createSignInLockout,
  databaseSignInLockoutStore,
  signInLockoutPlugin,
} from "./sign-in-lockout.js";
import { signInHistoryPlugin } from "./sign-in-history.js";
import { twoStepRequiredPlugin } from "./two-step-requirement.js";
import {
  workspaceLoginHandoffPlugin,
  type WorkspaceHandoffExpectedIdentity,
} from "./workspace-login-handoff-plugin.js";
import {
  normalizeWorkspaceHandoffOrigin,
  resolveWorkspaceHandoffLocalCompanyId,
  resolveWorkspaceHandoffLocalKey,
  resolveWorkspaceHandoffLocalWorkspaceId,
} from "./workspace-login-handoff.js";

export type BetterAuthSessionUser = {
  id: string;
  email?: string | null;
  name?: string | null;
  twoFactorEnabled?: boolean;
};

export type BetterAuthSessionResult = {
  session: { id: string; userId: string; createdAt?: Date | null } | null;
  user: BetterAuthSessionUser | null;
};

type BetterAuthGetSessionApi = {
  getSession?: (input: { headers: Headers }) => Promise<unknown>;
};

type BetterAuthHandlerTarget = Extract<Parameters<typeof toNodeHandler>[0], { handler: Auth["handler"] }>;

type BetterAuthSessionResolver = {
  api?: BetterAuthGetSessionApi;
};

type BetterAuthInstance = BetterAuthHandlerTarget & BetterAuthSessionResolver;

const AUTH_COOKIE_PREFIX_FALLBACK = "default";
const AUTH_COOKIE_PREFIX_INVALID_SEGMENTS_RE = /[^a-zA-Z0-9_-]+/g;

export function legacyAccountIssuerForCreate(account: { providerId: string; issuer?: unknown }): string | null {
  if (typeof account.issuer === "string" && account.issuer.trim()) return account.issuer;
  return account.providerId === "credential" ? "local:credential" : null;
}

export function deriveAuthCookiePrefix(instanceId = resolvePaperclipInstanceId()): string {
  const scopedInstanceId = instanceId
    .trim()
    .replace(AUTH_COOKIE_PREFIX_INVALID_SEGMENTS_RE, "-")
    .replace(/^-+|-+$/g, "") || AUTH_COOKIE_PREFIX_FALLBACK;
  return `paperclip-${scopedInstanceId}`;
}

/**
 * Header Better Auth reads the client address from. `createBetterAuthHandler`
 * overwrites it on every request with Express's `req.ip`, which follows the
 * operator's `TRUST_PROXY` setting, so a client cannot pick a fresh address
 * per attempt (as it could with a raw `X-Forwarded-For`) to dodge the sign-in
 * rate limit.
 */
export const AUTH_CLIENT_IP_HEADER = "x-gsam-client-ip";

/** A bare IP for Better Auth, or null (drops zone ids, unwraps IPv4-mapped IPv6). */
export function normalizeClientIpForBetterAuth(rawIp: string | undefined | null): string | null {
  if (typeof rawIp !== "string") return null;
  let candidate = rawIp.trim();
  const zoneIdx = candidate.indexOf("%");
  if (zoneIdx > 0) candidate = candidate.slice(0, zoneIdx);
  candidate = candidate.replace(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i, "$1");
  return isIP(candidate) !== 0 ? candidate : null;
}

/** Express's proxy-validated client IP (TRUST_PROXY), never a raw X-Forwarded-For. */
export function resolveVerifiedClientIpFromRequest(req: Pick<Request, "ip" | "socket">): string | null {
  return normalizeClientIpForBetterAuth(req.ip) ?? normalizeClientIpForBetterAuth(req.socket?.remoteAddress);
}

/** The name an authenticator app shows next to the code. */
export const TWO_FACTOR_ISSUER = "GSAM";

export function buildBetterAuthAdvancedOptions(input: { disableSecureCookies: boolean }) {
  return {
    cookiePrefix: deriveAuthCookiePrefix(),
    ipAddress: { ipAddressHeaders: [AUTH_CLIENT_IP_HEADER] },
    ...(input.disableSecureCookies ? { useSecureCookies: false } : {}),
  };
}

export function shouldEnableAuthRateLimit(input: {
  deploymentMode: Config["deploymentMode"];
  deploymentExposure?: Config["deploymentExposure"];
  override?: string | undefined;
}): boolean {
  const override = input.override?.trim().toLowerCase();
  if (override === "true") return true;
  if (override === "false") return false;

  return input.deploymentMode === "authenticated";
}

export function buildBetterAuthRateLimitOptions(input: {
  deploymentMode: Config["deploymentMode"];
  deploymentExposure?: Config["deploymentExposure"];
  override?: string | undefined;
}) {
  return {
    enabled: shouldEnableAuthRateLimit(input),
  };
}

export function shouldDisableSecureAuthCookies(input: {
  deploymentMode: Config["deploymentMode"];
  deploymentExposure?: Config["deploymentExposure"];
  authBaseUrlMode: Config["authBaseUrlMode"];
  authPublicBaseUrl: string | undefined;
  publicUrl?: string | undefined;
  managedRuntimePublicUrl?: string | undefined;
  requestUrl?: string | undefined;
}): boolean {
  const publicUrl = (
    input.publicUrl?.trim() ||
    (input.authBaseUrlMode === "explicit" ? input.authPublicBaseUrl?.trim() : "")
  );
  if (
    input.deploymentMode === "authenticated" &&
    isHttpsUrl(publicUrl) &&
    isHttpsUrl(input.managedRuntimePublicUrl) &&
    isHttpLoopbackUrl(input.requestUrl)
  ) {
    return true;
  }
  if (publicUrl) return publicUrl.startsWith("http://");

  return (
    input.deploymentMode === "authenticated" &&
    (
      (input.deploymentExposure === "private" && input.authBaseUrlMode === "auto") ||
      input.deploymentExposure === undefined
    )
  );
}

function isHttpsUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

function isHttpLoopbackUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && isLoopbackHostname(url.hostname);
  } catch {
    return false;
  }
}

function requestUrlFromHeaders(headers: Headers): string | undefined {
  const host = headers.get("host")?.trim();
  if (!host) return undefined;

  const forwardedProtocol = headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim().toLowerCase();
  const protocol = forwardedProtocol === "http" || forwardedProtocol === "https"
    ? forwardedProtocol
    : (() => {
      try {
        return isLoopbackHostname(new URL(`http://${host}`).hostname) ? "http" : "https";
      } catch {
        return "https";
      }
    })();
  return `${protocol}://${host}`;
}

function headersFromNodeHeaders(rawHeaders: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, raw] of Object.entries(rawHeaders)) {
    if (!raw) continue;
    if (Array.isArray(raw)) {
      for (const value of raw) headers.append(key, value);
      continue;
    }
    headers.set(key, raw);
  }
  return headers;
}

function headersFromExpressRequest(req: Request): Headers {
  const headers = headersFromNodeHeaders(req.headers);
  // Never trust a client-sent value; see AUTH_CLIENT_IP_HEADER.
  headers.delete(AUTH_CLIENT_IP_HEADER);
  const clientIp = resolveVerifiedClientIpFromRequest(req);
  if (clientIp) headers.set(AUTH_CLIENT_IP_HEADER, clientIp);
  return headers;
}

export function deriveAuthTrustedOrigins(config: Config, opts?: { listenPort?: number }): string[] {
  const baseUrl = config.authBaseUrlMode === "explicit" ? config.authPublicBaseUrl : undefined;
  const trustedOrigins = new Set<string>();

  if (baseUrl) {
    try {
      trustedOrigins.add(new URL(baseUrl).origin);
    } catch {
      // Better Auth will surface invalid base URL separately.
    }
  }
  if (config.deploymentMode === "authenticated") {
    const port = opts?.listenPort ?? config.port;
    const needsPortVariants = port !== 80 && port !== 443;
    for (const hostname of config.allowedHostnames) {
      const trimmed = hostname.trim().toLowerCase();
      if (!trimmed) continue;
      trustedOrigins.add(`https://${trimmed}`);
      trustedOrigins.add(`http://${trimmed}`);
      if (needsPortVariants) {
        trustedOrigins.add(`https://${trimmed}:${port}`);
        trustedOrigins.add(`http://${trimmed}:${port}`);
      }
    }
  }

  return Array.from(trustedOrigins);
}

/**
 * Identity a managed workspace instance compares an inbound handoff ticket
 * against. Every field comes from persisted configuration or injected runtime
 * identity — never from request headers — so a spoofed `X-Forwarded-Host` or
 * Tailscale identity header cannot retarget a ticket. Returns null when this
 * process was not started as a managed workspace, which leaves the exchange
 * endpoint unregistered.
 */
export function resolveWorkspaceHandoffIdentity(
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): WorkspaceHandoffExpectedIdentity | null {
  const key = resolveWorkspaceHandoffLocalKey(env);
  if (!key) return null;
  const configuredOrigin =
    normalizeWorkspaceHandoffOrigin(env.GSAM_PUBLIC_URL)
    ?? (config.authBaseUrlMode === "explicit"
      ? normalizeWorkspaceHandoffOrigin(config.authPublicBaseUrl)
      : null);
  return {
    key,
    instanceId: resolvePaperclipInstanceId(),
    executionWorkspaceId: resolveWorkspaceHandoffLocalWorkspaceId(env),
    companyId: resolveWorkspaceHandoffLocalCompanyId(env),
    origin: configuredOrigin,
  };
}

export function createBetterAuthInstance(db: Db, config: Config, trustedOrigins: string[]): BetterAuthInstance {
  const baseUrl = config.authBaseUrlMode === "explicit" ? config.authPublicBaseUrl : undefined;
  const publicUrl = process.env.GSAM_PUBLIC_URL?.trim() || baseUrl;
  const managedRuntimePublicUrl = process.env.GSAM_MANAGED_RUNTIME_PUBLIC_URL?.trim() || undefined;
  const secret = process.env.BETTER_AUTH_SECRET ?? process.env.GSAM_AGENT_JWT_SECRET;
  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET (or GSAM_AGENT_JWT_SECRET) must be set. " +
      "For local development, set BETTER_AUTH_SECRET=paperclip-dev-secret in your .env file.",
    );
  }
  const disableSecureCookies = shouldDisableSecureAuthCookies({
    deploymentMode: config.deploymentMode,
    deploymentExposure: config.deploymentExposure,
    authBaseUrlMode: config.authBaseUrlMode,
    authPublicBaseUrl: config.authPublicBaseUrl,
    publicUrl,
  });

  const workspaceHandoffEnabled = Boolean(resolveWorkspaceHandoffIdentity(config));
  const plugins = [
    // Wrong-password lockout per account, on top of Better Auth's per-address
    // rate limit. Authenticated mode only: local_trusted has no sign-in.
    ...(config.deploymentMode === "authenticated"
      ? [signInLockoutPlugin(createSignInLockout(DEFAULT_SIGN_IN_LOCKOUT, databaseSignInLockoutStore(db)))]
      : []),
    // Two-step sign-in with an authenticator app, on top of the password. Off
    // for each person until they turn it on in Profile; once on, sign-in asks
    // for a 6-digit code (or a backup code). Better Auth locks the code step
    // after repeated wrong codes.
    ...(config.deploymentMode === "authenticated"
      ? [
          twoFactor({ issuer: TWO_FACTOR_ISSUER, backupCodeOptions: { amount: 10 } }),
          // While an admin requires two-step sign-in, nobody can turn it off.
          twoStepRequiredPlugin(db),
          // Each person's recent sign-in attempts, for Profile. After
          // twoFactor, so it sees a password step held for its code.
          signInHistoryPlugin(db, AUTH_CLIENT_IP_HEADER),
        ]
      : []),
    // Closed sign-up is enforced here rather than by Better Auth's own
    // `disableSignUp`, so a person holding a valid human invite can still
    // create the account the invite landing page then accepts it with. Every
    // other sign-up gets Better Auth's usual "sign up is not enabled" refusal.
    ...(config.authDisableSignUp ? [inviteSignUpGatePlugin({ db })] : []),
    // Every new password: 12 characters or more, not well known, not made
    // from the email. After the invite gate, so a sign-up without an invite
    // still gets the usual refusal.
    ...(config.deploymentMode === "authenticated" ? [passwordPolicyPlugin()] : []),
    // One-time browser login link for an agent's QA log-in (GRE-2387). The QA
    // account has no password; this link is the only way in.
    ...(config.deploymentMode === "authenticated" ? [qaBrowserLoginPlugin({ db })] : []),
    // Registered only for a managed workspace instance: the plugin is what makes
    // `Open workspace` password-independent, and a control-plane instance that
    // was never handed a workspace key must not expose the exchange at all.
    ...(workspaceHandoffEnabled
      ? [
          workspaceLoginHandoffPlugin({
            db,
            // Re-resolved per exchange so a hot restart cannot keep validating
            // against an origin the control plane has since republished.
            resolveExpectedIdentity: () =>
              resolveWorkspaceHandoffIdentity(config) ?? {
                key: null,
                instanceId: null,
                executionWorkspaceId: null,
                companyId: null,
                origin: null,
              },
          }),
        ]
      : []),
  ];

  const authConfig = {
    baseURL: baseUrl,
    secret,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
        twoFactor: authTwoFactors,
      },
    }),
    account: {
      additionalFields: {
        issuer: { type: "string" as const, required: false, input: false, returned: false },
      },
    },
    databaseHooks: {
      account: {
        create: {
          before: async (account: { providerId: string; issuer?: unknown }) => ({
            data: { ...account, issuer: legacyAccountIssuerForCreate(account) },
          }),
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      // `passwordPolicyPlugin` holds new passwords to the full rule; this is
      // Better Auth's own floor behind it.
      ...(config.deploymentMode === "authenticated" ? { minPasswordLength: PASSWORD_MIN_LENGTH } : {}),
      // Always false at the library level: when GSAM's `authDisableSignUp` is
      // set, `inviteSignUpGatePlugin` (above) is the gate and refuses every
      // sign-up that does not carry a valid human invite.
      disableSignUp: false,
    },
    rateLimit: buildBetterAuthRateLimitOptions({
      deploymentMode: config.deploymentMode,
      deploymentExposure: config.deploymentExposure,
      override: process.env.GSAM_AUTH_RATE_LIMIT_ENABLED,
    }),
    advanced: buildBetterAuthAdvancedOptions({ disableSecureCookies }),
    ...(plugins.length > 0 ? { plugins } : {}),
  };

  if (!baseUrl) {
    delete (authConfig as { baseURL?: string }).baseURL;
  }

  const defaultAuth = betterAuth(authConfig);
  const supportsManagedLoopbackAuth = Boolean(
    !disableSecureCookies &&
    isHttpsUrl(publicUrl) &&
    isHttpsUrl(managedRuntimePublicUrl),
  );
  if (!supportsManagedLoopbackAuth) return defaultAuth;

  // Better Auth fixes both the Secure attribute and the __Secure- name prefix
  // when an instance is created. Keep the public instance unchanged and route
  // only managed HTTP-loopback requests through a cookie-compatible instance.
  const loopbackAuth = betterAuth({
    ...authConfig,
    advanced: buildBetterAuthAdvancedOptions({ disableSecureCookies: true }),
  });
  const cookieSecurityInput = {
    deploymentMode: config.deploymentMode,
    deploymentExposure: config.deploymentExposure,
    authBaseUrlMode: config.authBaseUrlMode,
    authPublicBaseUrl: config.authPublicBaseUrl,
    publicUrl,
    managedRuntimePublicUrl,
  };

  return {
    handler: (request) => {
      const auth = shouldDisableSecureAuthCookies({
        ...cookieSecurityInput,
        requestUrl: request.url,
      }) ? loopbackAuth : defaultAuth;
      return auth.handler(request);
    },
    api: {
      getSession: (input) => {
        const auth = shouldDisableSecureAuthCookies({
          ...cookieSecurityInput,
          requestUrl: requestUrlFromHeaders(input.headers),
        }) ? loopbackAuth : defaultAuth;
        return auth.api.getSession(input);
      },
    },
  };
}

export function createBetterAuthHandler(auth: BetterAuthHandlerTarget): RequestHandler {
  const handler = toNodeHandler(auth);
  return (req, res, next) => {
    // Never trust a client-sent value; see AUTH_CLIENT_IP_HEADER.
    delete req.headers[AUTH_CLIENT_IP_HEADER];
    const clientIp = resolveVerifiedClientIpFromRequest(req);
    if (clientIp) req.headers[AUTH_CLIENT_IP_HEADER] = clientIp;
    void Promise.resolve(handler(req, res)).catch(next);
  };
}

export async function resolveBetterAuthSessionFromHeaders(
  auth: BetterAuthSessionResolver,
  headers: Headers,
): Promise<BetterAuthSessionResult | null> {
  const api = auth.api;
  if (!api?.getSession) return null;

  const sessionValue = await api.getSession({
    headers,
  });
  if (!sessionValue || typeof sessionValue !== "object") return null;

  const value = sessionValue as {
    session?: { id?: string; userId?: string; createdAt?: Date | string | null } | null;
    user?: { id?: string; email?: string | null; name?: string | null; twoFactorEnabled?: boolean | null } | null;
  };
  const createdAt = value.session?.createdAt ? new Date(value.session.createdAt) : null;
  const session = value.session?.id && value.session.userId
    ? { id: value.session.id, userId: value.session.userId, createdAt: createdAt && Number.isFinite(createdAt.getTime()) ? createdAt : null }
    : null;
  const user = value.user?.id
    ? {
        id: value.user.id,
        email: value.user.email ?? null,
        name: value.user.name ?? null,
        twoFactorEnabled: value.user.twoFactorEnabled === true,
      }
    : null;

  if (!session || !user) return null;
  return { session, user };
}

export async function resolveBetterAuthSession(
  auth: BetterAuthSessionResolver,
  req: Request,
): Promise<BetterAuthSessionResult | null> {
  return resolveBetterAuthSessionFromHeaders(auth, headersFromExpressRequest(req));
}
