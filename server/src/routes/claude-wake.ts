import { Router, type Request } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, companies, issues } from "@greatstone/db";
import { HttpError, unauthorized } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { logActivity } from "../services/activity-log.js";
import {
  CLAUDE_WAKE_MAX_TEXT,
  CLAUDE_WAKE_NOT_SET_UP,
  claudeWakeConfig,
  claudeWakeLimiter,
  claudeWakeText,
  fireClaudeWake,
  type ClaudeWakeConfig,
  type ClaudeWakeResult,
} from "../services/claude-wake.js";

// Wake a Claude chat (John, 1 Jan 2027). See services/claude-wake.ts.

export const wakeClaudeChatSchema = z.object({
  text: z.string().trim().min(1).max(CLAUDE_WAKE_MAX_TEXT),
  /** A GSAM page the chat should know about, such as the task's address. */
  link: z.string().url().max(500).optional(),
  issueId: z.string().uuid().optional(),
});

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

export function claudeWakeRoutes(
  db: Db,
  opts: {
    config?: () => ClaudeWakeConfig | null;
    fire?: (config: ClaudeWakeConfig, text: string) => Promise<ClaudeWakeResult>;
    limiter?: ReturnType<typeof claudeWakeLimiter>;
  } = {},
) {
  const router = Router();
  const readConfig = opts.config ?? (() => claudeWakeConfig());
  const fire = opts.fire ?? fireClaudeWake;
  const limiter = opts.limiter ?? claudeWakeLimiter();

  router.get("/agents/me/claude-chats/status", (req, res) => {
    agentActor(req);
    res.json({ ready: readConfig() !== null });
  });

  router.post("/agents/me/claude-chats", validate(wakeClaudeChatSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    const config = readConfig();
    if (!config) throw new HttpError(409, CLAUDE_WAKE_NOT_SET_UP, { code: "CLAUDE_WAKE_NOT_SET_UP" });
    if (!limiter.take(companyId)) throw new HttpError(429, "Too many Claude chats woken this hour. Try again later.");

    const body = req.body as z.infer<typeof wakeClaudeChatSchema>;
    const [agent] = await db
      .select({ name: agents.name })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .limit(1);
    const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);

    // Only an issue in the agent's own company is linked in the log.
    const issueId = body.issueId
      ? (await db.select({ id: issues.id }).from(issues).where(and(eq(issues.id, body.issueId), eq(issues.companyId, companyId))).limit(1))[0]?.id ?? null
      : null;

    const result = await fire(config, claudeWakeText({ agentName: agent?.name ?? "A GSAM agent", companyName: company?.name, text: body.text, link: body.link }));
    await logActivity(db, {
      companyId,
      actorType: "agent",
      actorId: agentId,
      agentId,
      runId,
      issueId,
      action: "claude_chat.woken",
      entityType: "agent",
      entityId: agentId,
      // The brief itself is not logged: it can carry work detail.
      details: { sessionId: result.sessionId, sessionUrl: result.sessionUrl, textLength: body.text.length },
    });
    res.status(201).json(result);
  });

  return router;
}
