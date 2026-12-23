import type { Request, Response } from "express";
import { buildStandaloneHtmlContentSecurityPolicy } from "../ui-content-security-policy.js";

const PASSED_ON = ["state", "code", "error", "iss"] as const;

/**
 * The phone app opens a provider's sign-in in a browser sheet that has no GSAM
 * session, so the callback cannot be accepted there. This page gives the
 * answer back to the app on the same device, which calls the same callback
 * with its own sign-in.
 *
 * The answer is not kept here for someone to claim later: the person who
 * started a sign-in could then attach the account of whoever they sent the
 * link to. The callback still checks that the state belongs to its caller.
 */
export function oauthAppHandoffHtml(query: Request["query"]) {
  const answer = new URLSearchParams();
  for (const key of PASSED_ON) {
    const value = query[key];
    if (typeof value === "string") answer.set(key, value);
  }
  // URLSearchParams percent-encodes quotes and angle brackets.
  const link = `gsam://oauth?${answer.toString().replaceAll("&", "&amp;")}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${link}"><title>Finish signing in</title></head><body><h1>Finish signing in</h1><p><a href="${link}">Go back to the GSAM app</a></p><p>Not using the app? Sign in to GSAM in this browser, then start again.</p></body></html>`;
}

/** True when it answered: a signed-out browser brought a provider's answer. */
export function handOffToApp(req: Request, res: Response) {
  if (req.actor.type !== "none" || typeof req.query.state !== "string" || !req.query.state) return false;
  const html = oauthAppHandoffHtml(req.query);
  res
    .set("Content-Security-Policy", buildStandaloneHtmlContentSecurityPolicy(html))
    .set("X-Frame-Options", "DENY")
    .set("X-Content-Type-Options", "nosniff")
    .set("Referrer-Policy", "no-referrer")
    .set("Cache-Control", "no-store")
    .type("html")
    .send(html);
  return true;
}
