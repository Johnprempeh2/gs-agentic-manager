import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import express, { type Request, type RequestHandler } from "express";
import { applyTrustProxy, parseTrustProxyEnv } from "./trust-proxy.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const DEFAULT_DEV_ORIGINS = [
  "http://localhost:3100",
  "http://127.0.0.1:3100",
];

function parseOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

function isLoopbackHostHeader(host: string | undefined): boolean {
  if (!host) return false;
  try {
    const hostname = new URL(`http://${host}`).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
  } catch {
    return false;
  }
}

/** An Express request or a raw WebSocket upgrade request. */
type OriginCheckRequestLike = {
  headers?: IncomingHttpHeaders;
  header?: (name: string) => string | undefined;
  secure?: boolean;
  socket?: { encrypted?: boolean; remoteAddress?: string };
  app?: { get?: (name: string) => unknown };
};

type TrustProxyFn = (address: string, hop: number) => boolean;

function readHeader(req: OriginCheckRequestLike, name: string): string | undefined {
  if (typeof req.header === "function") return req.header(name);
  return firstHeaderValue(req.headers?.[name.toLowerCase()]);
}

let cachedEnvTrustProxyRaw: string | undefined;
let cachedEnvTrustProxyFn: TrustProxyFn | undefined;

/**
 * Raw upgrade requests have no Express app, so compile the same TRUST_PROXY
 * value Express uses (app.ts) into a matcher.
 */
function resolveEnvTrustProxyFn(): TrustProxyFn | undefined {
  const raw = process.env.TRUST_PROXY;
  if (raw === cachedEnvTrustProxyRaw) return cachedEnvTrustProxyFn;
  cachedEnvTrustProxyRaw = raw;
  try {
    const value = parseTrustProxyEnv(raw);
    if (value === undefined || value === false) {
      cachedEnvTrustProxyFn = undefined;
    } else {
      const compilerApp = express();
      applyTrustProxy(compilerApp, value);
      const compiled = compilerApp.get("trust proxy fn");
      cachedEnvTrustProxyFn = typeof compiled === "function" ? (compiled as TrustProxyFn) : undefined;
    }
  } catch {
    cachedEnvTrustProxyFn = undefined;
  }
  return cachedEnvTrustProxyFn;
}

function isTrustedProxyPeer(req: OriginCheckRequestLike): boolean {
  const remoteAddress = req.socket?.remoteAddress;
  const appTrustProxy = req.app?.get?.("trust proxy fn");
  const trustProxy = typeof appTrustProxy === "function"
    ? (appTrustProxy as TrustProxyFn)
    : req.app
      ? undefined
      : resolveEnvTrustProxyFn();
  return Boolean(remoteAddress && trustProxy && trustProxy(remoteAddress, 0));
}

/**
 * Resolve the host used for same-origin checks without letting a direct client
 * promote its own X-Forwarded-Host value into the trusted-origin set. Express
 * compiles the operator's TRUST_PROXY setting into `trust proxy fn`; only a
 * trusted immediate peer may supply the forwarded host.
 */
function requestHost(req: OriginCheckRequestLike): string | undefined {
  const host = readHeader(req, "host")?.trim();
  if (isTrustedProxyPeer(req)) {
    return readHeader(req, "x-forwarded-host")?.split(",")[0]?.trim() || host;
  }
  return host;
}

function isHttpsRequestOrDeployment(req: OriginCheckRequestLike, publicUrl: string | null): boolean {
  if (publicUrl?.startsWith("https://")) return true;
  if (req.secure === true || req.socket?.encrypted === true) return true;
  if (isTrustedProxyPeer(req)) {
    const forwardedProto = readHeader(req, "x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (forwardedProto === "https") return true;
  }
  return false;
}

function trustedOriginsForRequest(req: OriginCheckRequestLike) {
  const origins = new Set<string>();
  const host = requestHost(req);
  // Behind some reverse proxies the Host / X-Forwarded-Host header may
  // not match the public URL (for example when TLS terminates at the
  // edge and the inbound Host is an internal service name). Trust the
  // explicitly-configured GSAM_PUBLIC_URL when it's set.
  const publicUrl = parseOrigin(process.env.GSAM_PUBLIC_URL?.trim());
  // An HTTPS deployment never trusts cleartext or dev origins: a page served
  // over http:// (or another local port) must not mutate an HTTPS board.
  const httpsRequired = isHttpsRequestOrDeployment(req, publicUrl);
  if (!httpsRequired && (!host || isLoopbackHostHeader(host))) {
    for (const devOrigin of DEFAULT_DEV_ORIGINS) origins.add(devOrigin.toLowerCase());
  }
  if (host) {
    if (!httpsRequired) origins.add(`http://${host}`.toLowerCase());
    origins.add(`https://${host}`.toLowerCase());
  }
  if (publicUrl && (!httpsRequired || publicUrl.startsWith("https://"))) origins.add(publicUrl);
  return origins;
}

/**
 * Return the upgrade's browser Origin only when it is an origin the board
 * mutation guard trusts. Browsers always send Origin on WebSocket upgrades,
 * so a missing Origin is not trusted.
 */
export function trustedWebSocketUpgradeOrigin(
  req: Pick<IncomingMessage, "headers"> & { socket?: { encrypted?: boolean; remoteAddress?: string } },
): string | null {
  const origin = parseOrigin(firstHeaderValue(req.headers?.origin));
  if (origin && trustedOriginsForRequest(req).has(origin)) return origin;
  return null;
}

/**
 * Return the browser origin only when it is the same origin GS Agentic Manager's CSRF
 * guard accepts for this request. Callers may use this as browser-reachability
 * evidence, but must still apply any protocol-specific constraints (for
 * example OAuth requiring HTTPS outside loopback).
 */
export function trustedBoardMutationOrigin(req: Request): string | null {
  const allowedOrigins = trustedOriginsForRequest(req);
  const origin = parseOrigin(req.header("origin"));
  if (origin && allowedOrigins.has(origin)) return origin;

  const refererOrigin = parseOrigin(req.header("referer"));
  if (refererOrigin && allowedOrigins.has(refererOrigin)) return refererOrigin;

  return null;
}

export function boardMutationGuard(): RequestHandler {
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    if (req.actor.type !== "board") {
      next();
      return;
    }

    // Local-trusted mode, board bearer keys, trusted Cloud tenant calls, and
    // signed Cloud control assertions are not browser-session requests.
    // In these modes, origin/referer headers can be absent; do not block those mutations.
    if (
      req.actor.source === "local_implicit"
      || req.actor.source === "board_key"
      || req.actor.source === "cloud_tenant"
      || req.actor.source === "cloud_control"
    ) {
      next();
      return;
    }

    if (!trustedBoardMutationOrigin(req)) {
      res.status(403).json({ error: "Board mutation requires trusted browser origin" });
      return;
    }

    next();
  };
}
