import { Router } from "express";
import type { Db } from "@greatstone/db";
import { badRequest, forbidden } from "../errors.js";
import { weeklyReportService } from "../services/weekly-report.js";
import { assertBoard, assertCompanyAccess } from "./authz.js";

/** "This week at Greatstone": the weekly executive report for the signed-in board user. */
export function weeklyReportRoutes(db: Db, service = weeklyReportService(db)) {
  const router = Router();

  router.get("/companies/:companyId/weekly-report", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    if (!req.actor.userId) throw forbidden("Board user context required");
    res.json(await service.build(companyId, req.actor.userId));
  });

  router.get("/companies/:companyId/year-report", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    if (!req.actor.userId) throw forbidden("Board user context required");
    const thisYear = new Date().getUTCFullYear();
    const year = req.query.year === undefined ? thisYear : Number(req.query.year);
    if (!Number.isInteger(year) || year < 2000 || year > thisYear) throw badRequest(`year must be a whole number from 2000 to ${thisYear}`);
    res.json(await service.buildYear(companyId, req.actor.userId, year));
  });

  return router;
}
