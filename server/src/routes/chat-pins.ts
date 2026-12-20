import { Router, type Request, type Response } from "express";
import type { Db } from "@greatstone/db";
import { setChatPinSchema } from "@greatstone/shared";
import { validate } from "../middleware/validate.js";
import { chatPinService } from "../services/index.js";
import { assertBoard, assertCompanyAccess } from "./authz.js";

function requireBoardUserId(req: Request, res: Response): string | null {
  assertBoard(req);
  if (!req.actor.userId) {
    res.status(403).json({ error: "Board user context required" });
    return null;
  }
  return req.actor.userId;
}

/** The reader's pinned chats in Messages (GRE-9170): personal, so the user id comes from the session. */
export function chatPinRoutes(db: Db) {
  const router = Router();
  const svc = chatPinService(db);

  router.get("/companies/:companyId/chat-pins/me", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const userId = requireBoardUserId(req, res);
    if (!userId) return;
    res.json(await svc.list(companyId, userId));
  });

  router.put("/companies/:companyId/chat-pins/me", validate(setChatPinSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const userId = requireBoardUserId(req, res);
    if (!userId) return;
    res.json(await svc.set({ companyId, userId, actor: req.actor, key: req.body.key, pinned: req.body.pinned }));
  });

  return router;
}
