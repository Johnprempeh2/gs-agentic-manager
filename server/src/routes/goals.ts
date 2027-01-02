import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import {
  createGoalCheckInSchema,
  createGoalKpiReadingSchema,
  createGoalSchema,
  createKpiDraftsFromPackSchema,
  isBoardGoalKind,
  isUuidLike,
  updateGoalSchema,
  type KpiReadingSource,
} from "@greatstone/shared";
import { trackGoalCreated } from "@greatstone/shared/telemetry";
import { forbidden, notFound, unprocessable } from "../errors.js";
import { hiddenGoalIdsFor } from "../services/project-access.js";
import { validate } from "../middleware/validate.js";
import { accessService, goalService, logActivity } from "../services/index.js";
import { authorizationDeniedDetails } from "../services/authorization.js";
import { isAcceptingDraftKpi } from "../services/goals.js";
import { assertEntitled, isEntitled, requireEntitlement } from "../services/entitlements.js";
import { strategyBoardService } from "../services/strategy-board.js";
import { logger } from "../middleware/logger.js";
import { assertCompanyAccess, getAccessibleResource, getActorInfo, hasCompanyBoardRole, projectViewerUserId } from "./authz.js";
import { assertStandardTrustForControlPlaneWrite } from "./agent-request-trust.js";
import { getTelemetryClient } from "../telemetry.js";

export const BOARD_LAYER_REQUIRED_MESSAGE =
  "Only board members (company owners) may edit the vision, values and critical success factors";

/**
 * Layer rights, one role check: the board layers (vision, value, csf) need a
 * company owner. Pillars and below keep the normal write rules, so company
 * admins (Exco), operators and agents may edit them.
 */
function assertMayEditGoalKinds(req: Request, companyId: string, ...kinds: Array<string | null | undefined>) {
  if (kinds.some((kind) => isBoardGoalKind(kind)) && !hasCompanyBoardRole(req, companyId)) {
    throw forbidden(BOARD_LAYER_REQUIRED_MESSAGE, { code: "board_layer_required" });
  }
}

export function goalRoutes(db: Db) {
  const router = Router();
  const svc = goalService(db);
  const access = accessService(db);
  const board = strategyBoardService(db);
  // GRE-1382: plain goals are Foundation; the KPI cascade (goals with a kind)
  // and KPI readings are the Strategy module.
  const requireStrategy = requireEntitlement(db, "enableStrategy");
  const assertStrategy = () => assertEntitled(db, "enableStrategy");

  /**
   * Board control panel (GRE-1135): after a KPI's reading or plan changes,
   * open or clear its red spell and alert the chair once. A failure here is
   * logged and never fails the write; the hourly sweep checks again.
   */
  // Upstream #27097: goal reads and writes go through the access decision, so a
  // viewer cannot change goals and a paused or low-trust agent cannot touch them.
  async function assertGoalAction(req: Request, companyId: string, action: "goal:read" | "goal:manage") {
    const decision = await access.decide({
      actor: req.actor,
      action,
      resource: { type: "company", companyId },
    });
    if (!decision.allowed) {
      throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
    }
  }

  async function checkKpiAlert(companyId: string, goalId: string, readingId: string | null = null) {
    try {
      if (!(await isEntitled(db, "enableStrategyBoard"))) return;
      await board.evaluateAlerts(companyId, { goalIds: [goalId], readingId });
    } catch (err) {
      logger.error({ err, companyId, goalId }, "strategy board: KPI alert check failed; the hourly sweep will retry");
    }
  }

  /** Goals are company strategy, never inside a low-trust boundary (upstream #27098). */
  function assertGoalWrite(req: Request, companyId: string) {
    return assertStandardTrustForControlPlaneWrite(db, req, companyId, "goals");
  }

  router.get("/companies/:companyId/goals", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    await assertGoalAction(req, companyId, "goal:read");
    const result = await svc.listWithProgress(companyId);
    // Goals that only belong to restricted projects this person is not on (2 Jan 2027).
    const viewer = req.canSeeProject ? projectViewerUserId(req, companyId) : null;
    const hidden = await hiddenGoalIdsFor(db, companyId, viewer);
    res.json(hidden.size ? result.filter((goal) => !hidden.has(goal.id)) : result);
  });

  router.param("id", async (req, _res, next, id) => {
    try {
      if (req.canSeeProject && isUuidLike(id)) {
        const goal = await svc.getById(id);
        const viewer = goal ? projectViewerUserId(req, goal.companyId) : null;
        if (goal && viewer !== null && (await hiddenGoalIdsFor(db, goal.companyId, viewer)).has(goal.id)) {
          throw notFound("Goal not found");
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  router.get("/goals/:id", async (req, res) => {
    const id = req.params.id as string;
    const goal = await getAccessibleResource(req, res, svc.getDetail(id), "Goal not found");
    if (!goal) return;
    await assertGoalAction(req, goal.companyId, "goal:read");
    res.json(goal);
  });

  router.get("/goals/:id/check-ins", async (req, res) => {
    const id = req.params.id as string;
    const goal = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!goal) return;
    await assertGoalAction(req, goal.companyId, "goal:read");
    res.json(await svc.listCheckIns(goal.id));
  });

  router.post("/goals/:id/check-ins", validate(createGoalCheckInSchema), async (req, res) => {
    const id = req.params.id as string;
    const goal = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!goal) return;
    await assertGoalWrite(req, goal.companyId);
    await assertGoalAction(req, goal.companyId, "goal:manage");
    const actor = getActorInfo(req);
    // Agents check in on goals they own; the lead agent may check in on any
    // goal. Board users are not limited.
    if (actor.actorType === "agent") {
      const isOwner = actor.agentId != null && actor.agentId === goal.ownerAgentId;
      const isLead = !isOwner
        && actor.agentId != null
        && actor.agentId === (await svc.getCompanyLeadAgentId(goal.companyId));
      if (!isOwner && !isLead) {
        throw forbidden("Only the goal owner or the lead agent may post a check-in");
      }
    }
    const checkIn = await svc.createCheckIn(goal, req.body, {
      agentId: actor.agentId,
      userId: actor.actorType === "user" ? actor.actorId : null,
    });
    await logActivity(db, {
      companyId: goal.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.check_in_created",
      entityType: "goal",
      entityId: goal.id,
      details: { checkInId: checkIn.id, progressPercent: checkIn.progressPercent },
    });
    res.status(201).json(checkIn);
  });

  router.get("/goals/:id/readings", requireStrategy, async (req, res) => {
    const id = req.params.id as string;
    const goal = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!goal) return;
    await assertGoalAction(req, goal.companyId, "goal:read");
    res.json(await svc.listReadings(goal.id));
  });

  /**
   * Records a KPI reading. Source rules, so an owner cannot mark their own
   * number as checked:
   * - owner_reported: any board user, the owner agent or the lead agent.
   * - agent_verified / system: agents only, and not the KPI's owner agent.
   */
  router.post("/goals/:id/readings", requireStrategy, validate(createGoalKpiReadingSchema), async (req, res) => {
    const id = req.params.id as string;
    const goal = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!goal) return;
    await assertGoalWrite(req, goal.companyId);
    await assertGoalAction(req, goal.companyId, "goal:manage");
    if (goal.kind !== "kpi") throw unprocessable("Readings can only be recorded on a KPI goal");
    const actor = getActorInfo(req);
    const source = req.body.source as KpiReadingSource;
    if (source === "owner_reported") {
      if (actor.actorType === "agent") {
        const isOwner = actor.agentId != null && actor.agentId === goal.ownerAgentId;
        const isLead = !isOwner
          && actor.agentId != null
          && actor.agentId === (await svc.getCompanyLeadAgentId(goal.companyId));
        if (!isOwner && !isLead) {
          throw forbidden("Only the KPI owner or the lead agent may post an owner-reported reading", {
            code: "kpi_reading_not_owner",
          });
        }
      }
    } else if (actor.actorType !== "agent") {
      throw forbidden("Only an agent that checked the data may post a verified or system reading", {
        code: "kpi_reading_agent_only",
      });
    } else if (actor.agentId != null && actor.agentId === goal.ownerAgentId) {
      throw forbidden("The KPI owner cannot verify its own reading; another agent must check it", {
        code: "kpi_reading_self_verify",
      });
    }
    const reading = await svc.createReading(goal, req.body, {
      agentId: actor.agentId,
      userId: actor.actorType === "user" ? actor.actorId : null,
    });
    await logActivity(db, {
      companyId: goal.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.kpi_reading_recorded",
      entityType: "goal",
      entityId: goal.id,
      details: { readingId: reading.id, value: reading.value, readingDate: reading.readingDate, source: reading.source },
    });
    await checkKpiAlert(goal.companyId, goal.id, reading.id);
    res.status(201).json(reading);
  });

  /**
   * Pre-fills draft KPIs under this goal from slide-5 rows of a research pack
   * document (GRE-1161), in one transaction. Drafts have a baseline and a
   * benchmark note but no target and no status until a person accepts them.
   */
  router.post("/goals/:id/kpi-drafts", requireStrategy, validate(createKpiDraftsFromPackSchema), async (req, res) => {
    const id = req.params.id as string;
    const parent = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!parent) return;
    await assertGoalWrite(req, parent.companyId);
    await assertGoalAction(req, parent.companyId, "goal:manage");
    const actor = getActorInfo(req);
    const created = await svc.createKpiDraftsFromPack(parent, req.body, {
      agentId: actor.agentId,
      userId: actor.actorType === "user" ? actor.actorId : null,
    });
    await logActivity(db, {
      companyId: parent.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.kpi_drafts_created",
      entityType: "goal",
      entityId: parent.id,
      details: {
        goalIds: created.map((goal) => goal.id),
        sourceIssueId: req.body.sourceIssueId,
        documentKey: req.body.documentKey,
        bulletIds: created.map((goal) => goal.sourceBulletId),
      },
    });
    res.status(201).json(created);
  });

  router.post("/companies/:companyId/goals", validate(createGoalSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    if (req.body.kind) await assertStrategy();
    assertCompanyAccess(req, companyId);
    await assertGoalWrite(req, companyId);
    await assertGoalAction(req, companyId, "goal:manage");
    assertMayEditGoalKinds(req, companyId, req.body.kind);
    const goal = await svc.create(companyId, req.body);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.created",
      entityType: "goal",
      entityId: goal.id,
      details: { title: goal.title },
    });
    const telemetryClient = getTelemetryClient();
    if (telemetryClient) {
      trackGoalCreated(telemetryClient, { goalLevel: goal.level });
    }
    res.status(201).json(goal);
  });

  // One click: the empty one-page strategic plan (vision, values, CSF, objective, KPI).
  // It creates board layers, so it needs a board member like any vision edit.
  router.post("/companies/:companyId/goals/strategic-plan", requireStrategy, async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    await assertGoalWrite(req, companyId);
    await assertGoalAction(req, companyId, "goal:manage");
    assertMayEditGoalKinds(req, companyId, "vision");
    const created = await svc.createStrategicPlan(companyId);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.strategic_plan_created",
      entityType: "goal",
      entityId: created[0].id,
      details: { goalIds: created.map((goal) => goal.id) },
    });
    res.status(201).json(created);
  });

  router.patch("/goals/:id", validate(updateGoalSchema), async (req, res) => {
    const id = req.params.id as string;
    if (req.body.kind) await assertStrategy();
    const existing = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!existing) return;
    await assertGoalWrite(req, existing.companyId);
    await assertGoalAction(req, existing.companyId, "goal:manage");
    // Turning a strategy goal into a plain goal (kind: null) stays open.
    if (existing.kind && req.body.kind !== null) await assertStrategy();
    assertMayEditGoalKinds(req, existing.companyId, existing.kind, req.body.kind);
    // A person accepts a draft KPI; an agent may fill it in but not make it live.
    if (isAcceptingDraftKpi(existing, req.body.status) && getActorInfo(req).actorType !== "user") {
      throw forbidden("Only a person may accept a draft KPI", { code: "kpi_draft_accept_person_only" });
    }
    const goal = await svc.update(id, req.body);
    if (!goal) {
      res.status(404).json({ error: "Goal not found" });
      return;
    }

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: goal.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.updated",
      entityType: "goal",
      entityId: goal.id,
      details: req.body,
    });
    if (goal.kind === "kpi" || existing.kind === "kpi") await checkKpiAlert(goal.companyId, goal.id);

    res.json(goal);
  });

  router.delete("/goals/:id", async (req, res) => {
    const id = req.params.id as string;
    const existing = await getAccessibleResource(req, res, svc.getById(id), "Goal not found");
    if (!existing) return;
    await assertGoalWrite(req, existing.companyId);
    await assertGoalAction(req, existing.companyId, "goal:manage");
    assertMayEditGoalKinds(req, existing.companyId, existing.kind);
    const goal = await svc.remove(id);
    if (!goal) {
      res.status(404).json({ error: "Goal not found" });
      return;
    }

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: goal.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "goal.deleted",
      entityType: "goal",
      entityId: goal.id,
    });

    res.json(goal);
  });

  return router;
}
