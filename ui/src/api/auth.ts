import {
  INVITE_SIGN_UP_TOKEN_HEADER,
  authSessionSchema,
  currentUserPreferencesSchema,
  type CurrentUserPreferences,
  type UpdateCurrentUserPreferences,
  currentUserProfileSchema,
  type AuthSession,
  type CurrentUserProfile,
  type UpdateCurrentUserProfile,
} from "@greatstone/shared";
import { redactUrlSecrets } from "@/lib/redact-url-secrets";
import { takeEarlyResponse } from "@/lib/early-fetch";
import { tenantSessionRecovery } from "@/lib/tenant-session-recovery";

export type SignedInDevice = {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  /** The device this request came from. */
  current: boolean;
};

/** One recent sign-in attempt on this person's account. */
export type SignInAttempt = {
  id: string;
  /** signed_in, wrong_password, or code_needed (password right, two-step code not given). */
  outcome: "signed_in" | "wrong_password" | "code_needed";
  ipAddress: string | null;
  userAgent: string | null;
  at: string;
};

type AuthErrorBody =
  | {
    code?: string;
    message?: string;
    error?: string | { code?: string; message?: string };
  }
  | null;

export interface SignOutResult {
  success?: boolean;
  redirectTo?: string;
}

export class AuthApiError extends Error {
  status: number;
  code: string | null;
  body: unknown;

  constructor(message: string, status: number, body: unknown, code: string | null = null) {
    super(message);
    this.name = "AuthApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

function toSession(value: unknown): AuthSession | null {
  const direct = authSessionSchema.safeParse(value);
  if (direct.success) return direct.data;

  if (!value || typeof value !== "object") return null;
  const nested = authSessionSchema.safeParse((value as Record<string, unknown>).data);
  return nested.success ? nested.data : null;
}

function extractAuthError(payload: AuthErrorBody, status: number) {
  const nested =
    payload?.error && typeof payload.error === "object"
      ? payload.error
      : null;
  const code =
    typeof nested?.code === "string"
      ? nested.code
      : typeof payload?.code === "string"
        ? payload.code
        : null;
  const message =
    typeof nested?.message === "string" && nested.message.trim().length > 0
      ? nested.message
      : typeof payload?.message === "string" && payload.message.trim().length > 0
        ? payload.message
        : typeof payload?.error === "string" && payload.error.trim().length > 0
          ? payload.error
          : `Request failed: ${status}`;

  return new AuthApiError(message, status, payload, code);
}

// Rich diagnostics for auth requests. Network-layer failures (Safari
// "Load failed" / Chrome "Failed to fetch") throw a TypeError *before* any
// HTTP response, so they are indistinguishable from a bad password in the UI
// unless we log the resolved request URL + origin here. See PAP-13466.
function resolveAuthUrl(path: string) {
  const relative = `/api/auth${path}`;
  try {
    return new URL(relative, window.location.origin).href;
  } catch {
    return relative;
  }
}

function logAuthNetworkFailure(method: string, path: string, error: unknown) {
  // eslint-disable-next-line no-console
  console.error("[auth] request failed at the network layer (no HTTP response)", {
    method,
    requestUrl: resolveAuthUrl(path),
    pageOrigin: typeof window !== "undefined" ? window.location.origin : "(no window)",
    pageHref: typeof window !== "undefined" ? redactUrlSecrets(window.location.href) : "(no window)",
    credentials: "include",
    online: typeof navigator !== "undefined" ? navigator.onLine : "(no navigator)",
    errorName: error instanceof Error ? error.name : typeof error,
    errorMessage: error instanceof Error ? error.message : String(error),
    error,
    hint:
      "This means the browser never got a response from the server. Common causes: " +
      "the page origin differs from the API host (mixed http/https, wrong hostname/port, " +
      "or a proxy/tunnel that only forwards the page but not /api), an SSL error, or the " +
      "connection was reset. A wrong password would instead return HTTP 401, not this.",
  });
}

function logAuthHttpError(method: string, path: string, status: number, statusText: string, body: unknown) {
  // eslint-disable-next-line no-console
  console.error("[auth] request returned an error status", {
    method,
    requestUrl: resolveAuthUrl(path),
    status,
    statusText,
    body,
  });
}

async function authPost(
  path: string,
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`/api/auth${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
    });
  } catch (networkError) {
    logAuthNetworkFailure("POST", path, networkError);
    throw networkError;
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
    if (recovery) return recovery;
    logAuthHttpError("POST", path, res.status, res.statusText, payload);
    throw extractAuthError(payload as AuthErrorBody, res.status);
  }
  return payload;
}

async function authPatch<T>(path: string, body: Record<string, unknown>, parse: (value: unknown) => T): Promise<T> {
  const res = await fetch(`/api/auth${path}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
    if (recovery) return recovery;
    throw extractAuthError(payload as AuthErrorBody, res.status);
  }
  return parse(payload);
}

export const authApi = {
  getSession: async (): Promise<AuthSession | null> => {
    // The page may have started this request before the app's code arrived (lib/early-fetch).
    const res = await (takeEarlyResponse("/api/auth/get-session") ?? fetch("/api/auth/get-session", {
      credentials: "include",
      headers: { Accept: "application/json" },
    }));
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
      if (recovery) return recovery;
      if (res.status === 401) return null;
      throw new Error(`Failed to load session (${res.status})`);
    }
    const direct = toSession(payload);
    if (direct) return direct;
    const nested = payload && typeof payload === "object" ? toSession((payload as Record<string, unknown>).data) : null;
    return nested;
  },

  /**
   * `twoFactorRequired` is true when the password was right and the person has
   * two-step sign-in on: no session exists yet, and the code step
   * (`verifyTwoStepCode`) finishes the sign-in.
   */
  signInEmail: async (input: { email: string; password: string }): Promise<{ twoFactorRequired: boolean }> => {
    const payload = await authPost("/sign-in/email", input);
    const twoFactorRequired = Boolean(
      payload && typeof payload === "object" && (payload as { twoFactorRedirect?: unknown }).twoFactorRedirect === true,
    );
    return { twoFactorRequired };
  },

  /** The code step of sign-in: a 6-digit app code, or a backup code. */
  verifyTwoStepCode: async (input: { code: string; trustDevice: boolean; backup: boolean }) => {
    const code = input.code.replace(/\s+/g, "");
    await authPost(input.backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp", {
      code,
      trustDevice: input.trustDevice,
    });
  },

  /** `required`: an admin has made two-step sign-in compulsory on this instance. */
  getTwoStepStatus: async (): Promise<{ enabled: boolean; available: boolean; required: boolean }> => {
    const res = await fetch("/api/auth/two-step-status", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) throw extractAuthError(payload as AuthErrorBody, res.status);
    const value = (payload ?? {}) as { enabled?: unknown; available?: unknown; required?: unknown };
    return { enabled: value.enabled === true, available: value.available === true, required: value.required === true };
  },

  /** Starts turning two-step sign-in on. It is on only after `confirmTwoStep`. */
  startTwoStep: async (password: string): Promise<{ totpURI: string; backupCodes: string[] }> => {
    const payload = (await authPost("/two-factor/enable", { password })) as { totpURI?: unknown; backupCodes?: unknown } | null;
    if (!payload || typeof payload.totpURI !== "string" || !Array.isArray(payload.backupCodes)) {
      throw new Error("The server did not return an authenticator key");
    }
    return { totpURI: payload.totpURI, backupCodes: payload.backupCodes.filter((c): c is string => typeof c === "string") };
  },

  /** Proves the authenticator app works, which turns two-step sign-in on. */
  confirmTwoStep: async (code: string) => {
    await authPost("/two-factor/verify-totp", { code: code.replace(/\s+/g, "") });
  },

  turnOffTwoStep: async (password: string) => {
    await authPost("/two-factor/disable", { password });
  },

  /**
   * `inviteToken` is sent from the invite landing page only. While public
   * sign-up is closed, the server creates the account only when it names a
   * pending invite that admits a human; it does not accept the invite.
   */
  signUpEmail: async (
    input: { name: string; email: string; password: string },
    options: { inviteToken?: string | null } = {},
  ) => {
    const inviteToken = options.inviteToken?.trim();
    await authPost(
      "/sign-up/email",
      input,
      inviteToken ? { [INVITE_SIGN_UP_TOKEN_HEADER]: inviteToken } : {},
    );
  },

  getPreferences: async (expectedUserId: string): Promise<CurrentUserPreferences> => {
    const res = await fetch(`/api/auth/preferences?expectedUserId=${encodeURIComponent(expectedUserId)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
      if (recovery) return recovery;
      throw extractAuthError(payload as AuthErrorBody, res.status);
    }
    return currentUserPreferencesSchema.parse(payload);
  },

  updatePreferences: (input: UpdateCurrentUserPreferences): Promise<CurrentUserPreferences> =>
    authPatch("/preferences", input, (payload) => currentUserPreferencesSchema.parse(payload)),

  /** Where this person is signed in, newest first. No tokens; rows go by session id. */
  listSessions: async (): Promise<SignedInDevice[]> => {
    const res = await fetch("/api/auth/sessions", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) throw extractAuthError(payload as AuthErrorBody, res.status);
    const rows = (payload as { sessions?: unknown } | null)?.sessions;
    return Array.isArray(rows) ? (rows as SignedInDevice[]) : [];
  },

  /** This person's recent sign-in attempts, newest first. */
  listSignInHistory: async (): Promise<SignInAttempt[]> => {
    const res = await fetch("/api/auth/sign-in-history", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) throw extractAuthError(payload as AuthErrorBody, res.status);
    const rows = (payload as { events?: unknown } | null)?.events;
    return Array.isArray(rows) ? (rows as SignInAttempt[]) : [];
  },

  signOutDevice: async (sessionId: string) => {
    await authPost(`/sessions/${encodeURIComponent(sessionId)}/revoke`, {});
  },

  signOutOtherDevices: async (): Promise<number> => {
    const payload = (await authPost("/sessions/revoke-others", {})) as { revoked?: unknown } | null;
    return typeof payload?.revoked === "number" ? payload.revoked : 0;
  },

  getProfile: async (): Promise<CurrentUserProfile> => {
    const res = await fetch("/api/auth/profile", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const recovery = tenantSessionRecovery.recoverIfNeeded(res.status, payload);
      if (recovery) return recovery;
      throw new Error((payload as { error?: string } | null)?.error ?? `Failed to load profile (${res.status})`);
    }
    return currentUserProfileSchema.parse(payload);
  },

  updateProfile: async (input: UpdateCurrentUserProfile): Promise<CurrentUserProfile> =>
    authPatch("/profile", input, (payload) => currentUserProfileSchema.parse(payload)),

  signOut: async (): Promise<SignOutResult | null> => {
    const payload = await authPost("/sign-out", {});
    if (!payload || typeof payload !== "object") return null;

    const result = payload as Record<string, unknown>;
    return {
      ...(typeof result.success === "boolean" ? { success: result.success } : {}),
      ...(typeof result.redirectTo === "string" ? { redirectTo: result.redirectTo } : {}),
    };
  },
};
