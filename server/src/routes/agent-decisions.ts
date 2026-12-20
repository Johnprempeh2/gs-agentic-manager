import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { logAgentDecisionSchema, reviewAgentDecisionSchema } from "@greatstone/shared";
import { eq } from "drizzle-orm";
import { agents } from "@greatstone/db";
import { notFound, unauthorized } from "../errors.js";
import { assertCompanyAccess, hasCompanyAccess } from "./authz.js";
import { validate } from "../middleware/validate.js";
import { agentDecisionService, type AgentDecisionService } from "../services/agent-decisions.js";
import { agentMessageService } from "../services/agent-messages.js";

// Decision journal (ideas lab, 11 Dec 2026): Everest logs real decisions,
// asks how they turned out at 30 and 90 days, and learns the person's judgement.

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

const queryUser = (req: Request) => (typeof req.query.userId === "string" && req.query.userId.trim() ? req.query.userId.trim() : undefined);

export function agentDecisionRoutes(db: Db, opts: { service?: AgentDecisionService } = {}) {
  const router = Router();
  const decisions = opts.service ?? agentDecisionService(db);
  const messages = agentMessageService(db);

  router.get("/agents/me/decisions", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    await messages.assertExecutive(companyId, agentId, "read the decision journal");
    const limit = Number(req.query.limit);
    res.json(await decisions.list(companyId, agentId, {
      userId: queryUser(req),
      awaiting: req.query.awaiting === "true",
      limit: Number.isFinite(limit) ? limit : undefined,
    }));
  });

  router.post("/agents/me/decisions", validate(logAgentDecisionSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.status(201).json(await decisions.log(companyId, agentId, req.body, { runId }));
  });

  router.post("/agents/me/decisions/:decisionId/review", validate(reviewAgentDecisionSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.json(await decisions.review(companyId, agentId, req.params.decisionId as string, req.body, { runId }));
  });

  router.get("/agents/me/decisions/lessons", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    await messages.assertExecutive(companyId, agentId, "read decision lessons");
    res.json(await decisions.lessons(companyId, agentId, { userId: queryUser(req) }));
  });

  // The board's view of an agent's journal.
  router.get("/agents/:agentId/decisions", async (req, res) => {
    const agentId = req.params.agentId as string;
    const [agent] = await db.select({ id: agents.id, companyId: agents.companyId }).from(agents).where(eq(agents.id, agentId)).limit(1);
    // Same 404 for "no such agent" and "another company's agent": no existence oracle.
    if (!agent || !hasCompanyAccess(req, agent.companyId)) throw notFound("Agent not found");
    assertCompanyAccess(req, agent.companyId);
    const [list, lessons] = await Promise.all([decisions.list(agent.companyId, agent.id, { limit: 100 }), decisions.lessons(agent.companyId, agent.id)]);
    res.json({ decisions: list, lessons });
  });

  return router;
}
