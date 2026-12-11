import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { createStandingOrderSchema } from "@greatstone/shared";
import { unauthorized } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { standingOrderService, type StandingOrderService } from "../services/standing-orders.js";
import { assertCompanyAccess } from "./authz.js";

// Standing orders (11 Dec 2026): recurring asks set up from chat; see services/standing-orders.ts.

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

export function standingOrderRoutes(db: Db, opts: { service?: StandingOrderService } = {}) {
  const router = Router();
  const orders = opts.service ?? standingOrderService(db);

  /** Set up a standing order for a person. Executives only. */
  router.post("/agents/me/standing-orders", validate(createStandingOrderSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.status(201).json(await orders.create(companyId, agentId, req.body, { runId }));
  });

  /** Standing orders this agent runs; ?userId= for one person, ?all=true includes stopped ones. */
  router.get("/agents/me/standing-orders", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    const userId = typeof req.query.userId === "string" && req.query.userId.trim() ? req.query.userId.trim() : undefined;
    const includeArchived = req.query.all === "true" || req.query.all === "1";
    res.json(await orders.list(companyId, { agentId, userId, includeArchived }));
  });

  /** Stop one (the person asked). */
  router.delete("/agents/me/standing-orders/:routineId", async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.json(await orders.stop(companyId, agentId, req.params.routineId as string, { runId }));
  });

  /** The signed-in person's standing orders. */
  router.get("/companies/:companyId/standing-orders", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const userId = req.actor.type === "board" ? req.actor.userId ?? undefined : undefined;
    res.json(userId ? await orders.list(companyId, { userId }) : []);
  });

  return router;
}
