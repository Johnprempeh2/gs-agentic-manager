import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { createAgentWatchSchema } from "@greatstone/shared";
import { eq } from "drizzle-orm";
import { agents } from "@greatstone/db";
import { notFound, unauthorized } from "../errors.js";
import { assertBoard, assertCompanyAccess, getActorInfo, hasCompanyAccess } from "./authz.js";
import { validate } from "../middleware/validate.js";
import { agentWatchService, type AgentWatchService } from "../services/agent-watches.js";

// Watches (ideas lab, 11 Dec 2026): "keep an eye on it". An agent sets a
// cheap server-side check and is woken, or the person messaged, on change.

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

export function agentWatchRoutes(db: Db, opts: { service?: AgentWatchService } = {}) {
  const router = Router();
  const watches = opts.service ?? agentWatchService(db);

  router.get("/agents/me/watches", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    res.json(await watches.list(companyId, agentId, { all: req.query.all === "true" }));
  });

  router.post("/agents/me/watches", validate(createAgentWatchSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.status(201).json(await watches.create(companyId, agentId, req.body, { runId }));
  });

  router.delete("/agents/me/watches/:watchId", async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.json(await watches.cancel(companyId, agentId, req.params.watchId as string, { runId }));
  });

  // The board's view: what an agent is keeping an eye on, and a way to stop it.
  async function agentFor(req: Request) {
    const agentId = req.params.agentId as string;
    const [agent] = await db.select({ id: agents.id, companyId: agents.companyId }).from(agents).where(eq(agents.id, agentId)).limit(1);
    // Same 404 for "no such agent" and "another company's agent": no existence oracle.
    if (!agent || !hasCompanyAccess(req, agent.companyId)) throw notFound("Agent not found");
    assertCompanyAccess(req, agent.companyId);
    return agent;
  }

  router.get("/agents/:agentId/watches", async (req, res) => {
    const agent = await agentFor(req);
    res.json(await watches.list(agent.companyId, agent.id, { all: req.query.all === "true" }));
  });

  router.post("/agents/:agentId/watches/:watchId/cancel", async (req, res) => {
    assertBoard(req);
    const agent = await agentFor(req);
    const actor = getActorInfo(req);
    res.json(await watches.cancel(agent.companyId, agent.id, req.params.watchId as string, { userId: actor.actorId }));
  });

  return router;
}
