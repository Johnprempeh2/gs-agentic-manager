import type { OutgoingHttpHeader, OutgoingHttpHeaders } from "node:http";
import type { RequestHandler, Response } from "express";

export const BASELINE_CONTENT_SECURITY_POLICY = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";

// Upstream paperclip #25881. The microphone stays allowed for our own pages
// (voice notes, voice calls); everything else is off.
export const BASELINE_PERMISSIONS_POLICY =
  "accelerometer=(), bluetooth=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(self), midi=(), payment=(), serial=(), usb=(), xr-spatial-tracking=()";

export const API_DEFAULT_CACHE_CONTROL = "private, no-store";

export const API_JSON_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

/**
 * Baseline browser protections on every response, for an instance that may sit
 * on the public internet (one client instance per server, GRE-664).
 *
 * - `X-Content-Type-Options: nosniff`: a file is never run as a type it was
 *   not served as.
 * - `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`: no other site
 *   can put the board in a frame (clickjacking). The app's own previews still
 *   frame its own pages.
 * - `Referrer-Policy: strict-origin-when-cross-origin`: links out never carry
 *   a page path, which can hold a token (invites, acceptance links).
 * - `Permissions-Policy`: browser features the board never uses are off.
 * - `Strict-Transport-Security`, only when the instance's public address is
 *   HTTPS: browsers then refuse plain HTTP to that host.
 *
 * Routes that need a stricter Content-Security-Policy (attachments, sandboxed
 * previews) set their own, which replaces this one.
 */
export function securityHeaders(opts: { publicBaseUrl?: string | undefined }): RequestHandler {
  const hsts = isHttps(opts.publicBaseUrl);
  return (_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Content-Security-Policy", BASELINE_CONTENT_SECURITY_POLICY);
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", BASELINE_PERMISSIONS_POLICY);
    if (hsts) res.setHeader("Strict-Transport-Security", "max-age=15552000");
    next();
  };
}

function isHttps(value: string | undefined): boolean {
  if (!value) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

const kApiHeadersPatched = Symbol("gsam.apiDefaultSecurityHeadersPatched");

type ExplicitWriteHeadHeaders = OutgoingHttpHeaders | OutgoingHttpHeader[] | undefined;

/**
 * Defaults for `/api/*` responses (upstream paperclip #25881), applied when the
 * headers are written so a route's own value always wins:
 *
 * - `Cache-Control: private, no-store` unless the route set a cache header, so
 *   no shared cache or browser disk cache keeps API data.
 * - A locked-down `Content-Security-Policy` on JSON bodies unless the route set
 *   its own (the baseline policy above does not count as the route's own).
 */
export function apiDefaultSecurityHeaders(): RequestHandler {
  return (_req, res, next) => {
    const marked = res as Response & { [kApiHeadersPatched]?: boolean };
    if (marked[kApiHeadersPatched]) {
      next();
      return;
    }
    marked[kApiHeadersPatched] = true;

    const originalWriteHead = res.writeHead;
    res.writeHead = function patchedApiWriteHead(
      this: Response,
      _statusCode: number,
      statusMessageOrHeaders?: string | OutgoingHttpHeaders | OutgoingHttpHeader[],
      maybeHeaders?: OutgoingHttpHeaders | OutgoingHttpHeader[],
    ) {
      if (!this.headersSent) {
        const explicitHeaders: ExplicitWriteHeadHeaders =
          typeof statusMessageOrHeaders === "object" && statusMessageOrHeaders !== null
            ? statusMessageOrHeaders
            : maybeHeaders;

        if (!hasHeader(this, explicitHeaders, "cache-control")) {
          this.setHeader("Cache-Control", API_DEFAULT_CACHE_CONTROL);
        }

        const csp = getHeader(this, explicitHeaders, "content-security-policy");
        if (
          isJsonContentType(getHeader(this, explicitHeaders, "content-type")) &&
          (csp === undefined || csp === BASELINE_CONTENT_SECURITY_POLICY) &&
          findExplicitHeader(explicitHeaders, "content-security-policy") === undefined
        ) {
          this.setHeader("Content-Security-Policy", API_JSON_CONTENT_SECURITY_POLICY);
        }
      }
      return originalWriteHead.apply(this, arguments as unknown as Parameters<typeof originalWriteHead>);
    } as typeof res.writeHead;

    next();
  };
}

function findExplicitHeader(headers: ExplicitWriteHeadHeaders, lowerName: string): unknown {
  if (!headers) return undefined;
  if (Array.isArray(headers)) {
    for (let i = 0; i < headers.length; i += 1) {
      const entry = headers[i];
      if (Array.isArray(entry) && entry.length >= 2) {
        if (String(entry[0]).toLowerCase() === lowerName) return entry[1];
      } else if (typeof entry === "string" && i + 1 < headers.length) {
        if (entry.toLowerCase() === lowerName) return headers[i + 1];
        i += 1;
      }
    }
    return undefined;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerName && value !== undefined) return value;
  }
  return undefined;
}

function hasHeader(res: Response, explicit: ExplicitWriteHeadHeaders, lowerName: string): boolean {
  return res.hasHeader(lowerName) || findExplicitHeader(explicit, lowerName) !== undefined;
}

function getHeader(res: Response, explicit: ExplicitWriteHeadHeaders, lowerName: string): unknown {
  const value = findExplicitHeader(explicit, lowerName);
  return value !== undefined ? value : res.getHeader(lowerName);
}

function isJsonContentType(value: unknown): boolean {
  const raw = (Array.isArray(value) ? value.join(",") : String(value ?? "")).toLowerCase();
  return raw.includes("application/json") || raw.includes("+json");
}
