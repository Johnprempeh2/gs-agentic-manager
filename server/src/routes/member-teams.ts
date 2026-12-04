import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { createMemberTeamSchema, updateMemberTeamSchema } from "@greatstone/shared";
import { assertBoard, assertCompanyAccess, getActorInfo } from "./authz.js";
import { forbidden } from "../errors.js";
import { accessService } from "../services/access.js";
import { logActivity } from "../services/activity-log.js";
import { memberTeamService } from "../services/member-teams.js";
import { companyAiAccessOverview } from "../services/ai-access-overview.js";
import { validate } from "../middleware/validate.js";

/**
 * Teams of people and the admin view of who uses which AI account. Both are
 * for connection managers only: the same people who may share a company AI
 * account (owners, admins, or holders of tools:manage_connections).
 */
async function assertConnectionManager(db: Db, req: Request, companyId: string) {
  assertBoard(req);
  assertCompanyAccess(req, companyId);
  const membership = req.actor.memberships?.find((m) => m.companyId === companyId && m.status === "active");
  const userId = getActorInfo(req).actorId;
  const manager =
    req.actor.source === "local_implicit" ||
    req.actor.isInstanceAdmin ||
    membership?.membershipRole === "owner" ||
    membership?.membershipRole === "admin" ||
    (membership?.membershipRole !== "viewer" &&
      await accessService(db).hasPermission(companyId, "user", userId, "tools:manage_connections"));
  if (!manager) throw forbidden("Only a connection manager can manage teams and AI access");
  return userId;
}

export function memberTeamRoutes(db: Db) {
  const router = Router();
  const teams = memberTeamService(db);

  router.get("/companies/:companyId/member-teams", async (req, res) => {
    const companyId = req.params.companyId as string;
    await assertConnectionManager(db, req, companyId);
    res.json(await teams.list(companyId));
  });

  router.post("/companies/:companyId/member-teams", validate(createMemberTeamSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = await assertConnectionManager(db, req, companyId);
    const team = await teams.create(companyId, req.body, userId);
    await logActivity(db, {
      companyId, actorType: "user", actorId: userId, action: "member_team.created",
      entityType: "member_team", entityId: team.id, details: { name: team.name, memberCount: team.memberUserIds.length },
    });
    res.status(201).json(team);
  });

  router.patch("/companies/:companyId/member-teams/:teamId", validate(updateMemberTeamSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = await assertConnectionManager(db, req, companyId);
    const team = await teams.update(companyId, req.params.teamId as string, req.body);
    await logActivity(db, {
      companyId, actorType: "user", actorId: userId, action: "member_team.updated",
      entityType: "member_team", entityId: team.id, details: { name: team.name, memberCount: team.memberUserIds.length },
    });
    res.json(team);
  });

  router.delete("/companies/:companyId/member-teams/:teamId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = await assertConnectionManager(db, req, companyId);
    const teamId = req.params.teamId as string;
    await teams.remove(companyId, teamId);
    await logActivity(db, {
      companyId, actorType: "user", actorId: userId, action: "member_team.deleted",
      entityType: "member_team", entityId: teamId, details: {},
    });
    res.status(204).end();
  });

  router.get("/companies/:companyId/ai-access", async (req, res) => {
    const companyId = req.params.companyId as string;
    await assertConnectionManager(db, req, companyId);
    res.json(await companyAiAccessOverview(db, companyId));
  });

  return router;
}
