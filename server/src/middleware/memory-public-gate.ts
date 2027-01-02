import type { Request, RequestHandler } from "express";
import { HttpError } from "../errors.js";
import { createInviteRateLimiter, type InviteRateLimiter } from "../services/invite-rate-limit.js";

/**
 * The public memory address (John, 1 Jan 2027). Tailscale Funnel carries
 * Claude.ai and ChatGPT to GSAM's memory sign-in. Every request that comes
 * through Funnel (tailscaled sets `Tailscale-Funnel-Request`) passes this gate
 * first, before any key is looked up:
 *
 * - Each client address gets a small budget per minute on the memory paths:
 *   tighter on sign-in (register, authorize, token), looser on the memory tools.
 * - Other paths are left alone: Funnel already publishes the chat webhooks, and
 *   which paths are public is set by `tailscale funnel --set-path` on the PC.
 *
 * Requests from the tailnet or this PC never carry the header and pass
 * untouched.
 */

const PUBLIC_PATHS: Array<{ pattern: RegExp; bucket: "sign_in" | "tools" }> = [
  { pattern: /^\/\.well-known\/oauth-(authorization-server|protected-resource)(\/api\/mcp\/memory-tools)?\/?$/, bucket: "sign_in" },
  { pattern: /^\/\.well-known\/openid-configuration\/?$/, bucket: "sign_in" },
  { pattern: /^\/oauth\/memory\/(register|authorize|token)\/?$/, bucket: "sign_in" },
  { pattern: /^\/api\/mcp\/memory-tools\/?$/, bucket: "tools" },
];

export const MEMORY_PUBLIC_SIGN_IN_PER_MINUTE = 20;
export const MEMORY_PUBLIC_TOOLS_PER_MINUTE = 120;

export function isFunnelRequest(req: Pick<Request, "headers">) {
  return req.headers["tailscale-funnel-request"] !== undefined;
}

/** Which budget a public path uses, or null when the path is not public. */
export function memoryPublicBucket(path: string): "sign_in" | "tools" | null {
  if (/(^|\/)\.\.?(\/|$)|%2e|%2f|%5c|\\/i.test(path)) return null;
  return PUBLIC_PATHS.find(({ pattern }) => pattern.test(path))?.bucket ?? null;
}

/**
 * The client's address for the budget. Funnel connects from this machine, so
 * the socket address is the same for everyone; tailscaled appends the real
 * client to X-Forwarded-For, so the last entry is the one it wrote. Earlier
 * entries are whatever the client sent and are ignored.
 */
export function funnelClientAddress(req: Pick<Request, "headers"> & { socket?: { remoteAddress?: string | null } | null }) {
  const header = req.headers["x-forwarded-for"];
  const raw = Array.isArray(header) ? header.join(",") : header ?? "";
  const last = raw.split(",").map((part) => part.trim()).filter(Boolean).pop();
  return last || req.socket?.remoteAddress || "unknown";
}

export function memoryPublicGate(
  options: { signIn?: InviteRateLimiter; tools?: InviteRateLimiter } = {},
): RequestHandler {
  const limiters = {
    sign_in: options.signIn ?? createInviteRateLimiter({ maxRequests: MEMORY_PUBLIC_SIGN_IN_PER_MINUTE }),
    tools: options.tools ?? createInviteRateLimiter({ maxRequests: MEMORY_PUBLIC_TOOLS_PER_MINUTE }),
  };
  return (req, res, next) => {
    if (!isFunnelRequest(req)) return next();
    const bucket = memoryPublicBucket(req.path);
    if (!bucket) return next();
    const result = limiters[bucket].consume(`${bucket}:${funnelClientAddress(req)}`);
    res.setHeader("X-RateLimit-Limit", String(result.limit));
    res.setHeader("X-RateLimit-Remaining", String(result.remaining));
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
      return next(new HttpError(429, "Too many requests. Try again shortly.", { retryAfterSeconds: result.retryAfterSeconds }));
    }
    next();
  };
}
