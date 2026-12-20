import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import { connectPersonCalendarSchema } from "@greatstone/shared";
import { eq } from "drizzle-orm";
import { agents } from "@greatstone/db";
import { notFound, unauthorized } from "../errors.js";
import { assertBoard, assertCompanyAccess, getActorInfo, hasCompanyAccess } from "./authz.js";
import { validate } from "../middleware/validate.js";
import { meetingAutopilotService, type MeetingAutopilotService } from "../services/meeting-autopilot.js";
import { agentMessageService } from "../services/agent-messages.js";

// Meeting autopilot (ideas lab, 11 Dec 2026): a person's private calendar link,
// so the agent briefs them before each meeting and offers the follow-up after.

function agentActor(req: Request) {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId) {
    throw unauthorized("Agent authentication required");
  }
  return { agentId: req.actor.agentId, companyId: req.actor.companyId, runId: req.actor.runId ?? null };
}

export function personCalendarRoutes(db: Db, opts: { service?: MeetingAutopilotService } = {}) {
  const router = Router();
  const calendars = opts.service ?? meetingAutopilotService(db);
  const messages = agentMessageService(db);

  router.get("/agents/me/calendars", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    res.json(await calendars.list(companyId, agentId));
  });

  router.post("/agents/me/calendars", validate(connectPersonCalendarSchema), async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.status(201).json(await calendars.connect(companyId, agentId, req.body, { runId }));
  });

  router.get("/agents/me/calendars/upcoming", async (req, res) => {
    const { agentId, companyId } = agentActor(req);
    await messages.assertExecutive(companyId, agentId, "read people's calendars");
    const hours = typeof req.query.hours === "string" ? Number(req.query.hours) : undefined;
    res.json(await calendars.upcoming(companyId, agentId, {
      userId: typeof req.query.userId === "string" && req.query.userId ? req.query.userId : undefined,
      hours: hours !== undefined && Number.isFinite(hours) ? hours : undefined,
    }));
  });

  router.delete("/agents/me/calendars/:calendarId", async (req, res) => {
    const { agentId, companyId, runId } = agentActor(req);
    res.json(await calendars.disconnect(companyId, agentId, req.params.calendarId as string, { runId }));
  });

  // The board's view: which calendars an agent reads (never the secret link), and a way to stop it.
  async function agentFor(req: Request) {
    const agentId = req.params.agentId as string;
    const [agent] = await db.select({ id: agents.id, companyId: agents.companyId }).from(agents).where(eq(agents.id, agentId)).limit(1);
    // Same 404 for "no such agent" and "another company's agent": no existence oracle.
    if (!agent || !hasCompanyAccess(req, agent.companyId)) throw notFound("Agent not found");
    assertCompanyAccess(req, agent.companyId);
    return agent;
  }

  router.get("/agents/:agentId/calendars", async (req, res) => {
    const agent = await agentFor(req);
    res.json(await calendars.list(agent.companyId, agent.id));
  });

  router.post("/agents/:agentId/calendars/:calendarId/disconnect", async (req, res) => {
    assertBoard(req);
    const agent = await agentFor(req);
    const actor = getActorInfo(req);
    res.json(await calendars.disconnect(agent.companyId, agent.id, req.params.calendarId as string, { userId: actor.actorId }));
  });

  // A person links their own calendar in the app, so the secret link never goes through a chat.
  const myCalendarSchema = connectPersonCalendarSchema.omit({ userId: true });
  function person(req: Request) {
    assertBoard(req);
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const actor = getActorInfo(req);
    if (actor.actorType !== "user") throw unauthorized("Sign in to link your calendar");
    return { companyId, userId: actor.actorId };
  }

  router.get("/companies/:companyId/my-calendar", async (req, res) => {
    const { companyId, userId } = person(req);
    res.json({ calendar: await calendars.forPerson(companyId, userId) });
  });

  router.put("/companies/:companyId/my-calendar", validate(myCalendarSchema), async (req, res) => {
    const { companyId, userId } = person(req);
    res.json({ calendar: await calendars.connectForPerson(companyId, userId, req.body) });
  });

  router.delete("/companies/:companyId/my-calendar", async (req, res) => {
    const { companyId, userId } = person(req);
    res.json(await calendars.disconnectForPerson(companyId, userId));
  });

  return router;
}
