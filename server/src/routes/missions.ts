import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { proposeMissionSchema, startMissionFromReplySchema, updateMissionSchema } from "@greatstone/shared";
import { unauthorized } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { missionService, type MissionService } from "../services/missions.js";
import { assertCompanyAccess } from "./authz.js";

// Missions (John, 11 Dec 2026): Everest turns a goal or errand someone
// mentions into a plan card; their yes sets it up (see services/missions.ts).

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

export function missionRoutes(db: Db, opts: { service?: MissionService } = {}) {
  const router = Router();
  const missions = opts.service ?? missionService(db);

  /** Propose a mission to a person: one plan card in their chat. Executives only. */
  router.post("/agents/me/missions", validate(proposeMissionSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.status(201).json(await missions.propose(companyId, agentId, req.body, { runId }));
  });

  /** The person said yes in words (for example by text): start the mission from their message. */
  router.post("/agents/me/missions/:approvalId/start", validate(startMissionFromReplySchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.json(await missions.startFromReply(companyId, agentId, req.params.approvalId as string, req.body.commentId, { runId }));
  });

  /** The person asked to pause, resume, cancel or change check-ins on a mission this agent runs. */
  router.patch("/agents/me/missions/:approvalId", validate(updateMissionSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.json(await missions.update(companyId, agentId, req.params.approvalId as string, req.body, { runId }));
  });

  /** The missions this agent runs or has proposed; ?all=true includes closed ones. */
  router.get("/agents/me/missions", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    const includeClosed = req.query.all === "true" || req.query.all === "1";
    const userId = typeof req.query.userId === "string" && req.query.userId.trim() ? req.query.userId.trim() : undefined;
    res.json(await missions.list(companyId, { agentId, userId, includeClosed }));
  });

  /** One mission this agent runs, with each step's task and status. */
  router.get("/agents/me/missions/:approvalId", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    res.json(await missions.getForAgent(companyId, agentId, req.params.approvalId as string));
  });

  /** A person's missions for the app; ?all=true includes closed ones. */
  router.get("/companies/:companyId/missions", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const includeClosed = req.query.all === "true" || req.query.all === "1";
    const userId = req.actor.type === "board" ? req.actor.userId ?? undefined : undefined;
    const everyone = req.query.everyone === "true" && req.actor.type === "board";
    res.json(await missions.list(companyId, { userId: everyone ? undefined : userId, includeClosed }));
  });

  return router;
}
