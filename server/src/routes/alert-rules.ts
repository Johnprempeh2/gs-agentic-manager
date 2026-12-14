import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { createAlertRuleSchema, updateAlertRuleSchema } from "@greatstone/shared";
import { forbidden } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { accessService } from "../services/access.js";
import { logActivity } from "../services/activity-log.js";
import { alertRuleService } from "../services/alert-rules.js";
import { assertBoard, assertCompanyAccess, getActorInfo } from "./authz.js";

/**
 * Alert rules (GRE-8627): board routes to add, change and remove "alert me
 * when this person does something big". Watching a person is a people
 * setting, so it needs users:manage_permissions; agents can never call these.
 */
export function alertRuleRoutes(db: Db) {
  const router = Router();
  const service = alertRuleService(db);

  async function manager(req: Request, companyId: string) {
    assertBoard(req);
    assertCompanyAccess(req, companyId);
    if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return;
    if (
      !req.actor.userId ||
      !(await accessService(db).hasPermission(companyId, "user", req.actor.userId, "users:manage_permissions"))
    ) {
      throw forbidden("Missing permission: users:manage_permissions");
    }
  }

  async function audit(req: Request, companyId: string, action: string, ruleId: string, details: Record<string, unknown> = {}) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action,
      entityType: "alert_rule",
      entityId: ruleId,
      details,
    });
  }

  router.get("/companies/:companyId/alert-rules", async (req, res) => {
    const companyId = req.params.companyId as string;
    await manager(req, companyId);
    res.json(await service.list(companyId));
  });

  router.post("/companies/:companyId/alert-rules", validate(createAlertRuleSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    await manager(req, companyId);
    const rule = await service.create(companyId, req.body, req.actor.userId ?? null);
    await audit(req, companyId, "alert_rule.created", rule.id, {
      name: rule.name,
      watchedUserId: rule.watchedUserId,
      notifyUserId: rule.notifyUserId,
      actionGroups: rule.actionGroups,
    });
    res.status(201).json(rule);
  });

  router.patch("/companies/:companyId/alert-rules/:ruleId", validate(updateAlertRuleSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    await manager(req, companyId);
    const rule = await service.update(companyId, req.params.ruleId as string, req.body);
    await audit(req, companyId, "alert_rule.updated", rule.id, req.body as Record<string, unknown>);
    res.json(rule);
  });

  router.delete("/companies/:companyId/alert-rules/:ruleId", async (req, res) => {
    const companyId = req.params.companyId as string;
    await manager(req, companyId);
    const rule = await service.remove(companyId, req.params.ruleId as string);
    await audit(req, companyId, "alert_rule.deleted", rule.id, { name: rule.name });
    res.json({ ok: true });
  });

  return router;
}
