// Which companies let owners and admins read other people's agent chats
// (GRE-8949). The chat privacy checks in routes/authz.ts are synchronous, so
// this loads the answer once per request. Off everywhere by default: each
// chat is private to its owner. Cached briefly; the table is tiny.

import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { companies, type Db } from "@greatstone/db";

const CACHE_MS = 5_000;

export function agentChatOversight(db: Db, options: { now?: () => number } = {}): RequestHandler {
  const now = options.now ?? Date.now;
  let cached: { at: number; ids: ReadonlySet<string> } | null = null;
  let pending: Promise<ReadonlySet<string>> | null = null;

  async function load(): Promise<ReadonlySet<string>> {
    if (cached && now() - cached.at < CACHE_MS) return cached.ids;
    pending ??= db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.agentChatOversight, true))
      .then((rows) => {
        cached = { at: now(), ids: new Set(rows.map((row) => row.id)) };
        return cached.ids;
      })
      .finally(() => { pending = null; });
    return pending;
  }

  return (req, _res, next) => {
    const person = req.actor.type === "board"
      ? req.actor.source !== "local_implicit" && Boolean(req.actor.userId)
      : req.actor.type === "agent" && Boolean(req.actor.onBehalfOfUserId);
    if (!person) {
      next();
      return;
    }
    load()
      .then((ids) => {
        req.agentChatOversightCompanyIds = ids;
        next();
      })
      .catch(next);
  };
}
