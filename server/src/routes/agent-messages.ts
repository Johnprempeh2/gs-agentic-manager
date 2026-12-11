import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { createAgentTeamChatSchema, sendAgentMessageSchema } from "@greatstone/shared";
import { forbidden, unauthorized, unprocessable } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { requireEntitlement } from "../services/entitlements.js";
import { agentMessageService, type AgentMessageService } from "../services/agent-messages.js";
import { issueService } from "../services/issues.js";
import { moneyRadarService } from "../services/money-radar.js";
import { teamChatService } from "../services/team-chats.js";

// Agent messages (John, 6 Dec 2026): Everest and the executive agents message
// people first. Agents below them get a 403 that names who to report to.

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

export function agentMessageRoutes(db: Db, opts: { service?: AgentMessageService } = {}) {
  const router = Router();
  const messages = opts.service ?? agentMessageService(db);
  const chats = teamChatService(db);
  router.use("/agents/me/team-chats", requireEntitlement(db, "enableTeamChat"));

  /** People this agent may message. */
  router.get("/agents/me/messages/people", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    res.json(await messages.listPeople(companyId, agentId));
  });

  /** Where this agent can reach one person: its direct chat, then shared group chats. */
  router.get("/agents/me/messages/chats", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    const userId = typeof req.query.userId === "string" ? req.query.userId.trim() : "";
    if (!userId) throw unprocessable("userId is required");
    res.json(await messages.listChats(companyId, agentId, userId));
  });

  /** Message a person first. */
  router.post("/agents/me/messages", validate(sendAgentMessageSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.status(201).json(await messages.send(companyId, agentId, req.body, { runId }));
  });

  /** The group chats this agent is in, newest activity first, with open polls. */
  router.get("/agents/me/team-chats", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    res.json(await chats.listForAgent(companyId, agentId));
  });

  /**
   * Start a group with people when a subject needs several of them together
   * (the same agents who may message people first may do this).
   */
  router.post("/agents/me/team-chats", validate(createAgentTeamChatSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    const allowed = new Set((await messages.listPeople(companyId, agentId)).map((person) => person.userId));
    const outside = (req.body.userIds as string[]).filter((id) => !allowed.has(id));
    if (outside.length) throw forbidden("You may not start a chat with some of these people", { userIds: outside });
    const chat = await chats.createGroupByAgent(companyId, agentId, req.body);
    if (req.body.body) {
      const comment = await issueService(db).addComment(chat.id, req.body.body, { agentId, runId });
      void chats.notifyPeople(chat, comment, { type: "agent", id: agentId });
    }
    res.status(201).json(await chats.summary(chat, `agent:${agentId}`));
  });

  /**
   * Money radar: leads, deals and packs going cold, ranked by value at stake,
   * each with the next step to draft. Same people as messaging may read it.
   */
  router.get("/agents/me/money-radar", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    await messages.assertExecutive(companyId, agentId);
    const raw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
    const limit = raw !== undefined && Number.isFinite(raw) ? raw : undefined;
    res.json(await moneyRadarService(db).scan(companyId, { limit }));
  });

  return router;
}
