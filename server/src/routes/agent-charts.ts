import { Router } from "express";
import { agentChartSchema } from "@greatstone/shared";
import { unauthorized } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { renderChartPng } from "../services/agent-charts.js";

// Charts for chat (ideas lab, 11 Dec 2026): an agent posts the numbers and
// gets back a PNG to attach to its reply.
export function agentChartRoutes() {
  const router = Router();
  router.post("/agents/me/charts", validate(agentChartSchema), async (req, res) => {
    if (req.actor.type !== "agent" || !req.actor.agentId) throw unauthorized("Agent authentication required");
    const png = await renderChartPng(req.body);
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Disposition", 'inline; filename="chart.png"');
    res.send(png);
  });
  return router;
}
