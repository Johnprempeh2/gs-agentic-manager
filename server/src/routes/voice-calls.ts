import { createHash } from "node:crypto";
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { agents, authUsers, companies, type Db } from "@greatstone/db";
import { badRequest, forbidden, notFound } from "../errors.js";
import { logActivity } from "../services/activity-log.js";
import { mintVoiceCallSecret, resolveVoiceCallConfig, type VoiceCallConfig } from "../services/voice-calls.js";
import { assertBoard, assertCompanyAccess, getActorInfo } from "./authz.js";

// Voice calls with an agent. The server mints a short-lived OpenAI Realtime
// secret carrying the agent's persona and tool list; the browser connects over
// WebRTC and runs the tools against GSAM's own API as the signed-in person.

export function voiceCallRoutes(db: Db, options: { env?: NodeJS.ProcessEnv; resolveConfig?: () => VoiceCallConfig | null } = {}) {
  const router = Router();
  const resolveConfig = options.resolveConfig ?? (() => resolveVoiceCallConfig(options.env ?? process.env));

  router.get("/companies/:companyId/voice-calls/status", (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const config = resolveConfig();
    res.setHeader("Cache-Control", "private, no-store");
    res.json(config ? { enabled: true, model: config.model, maxMinutes: config.maxMinutes } : { enabled: false, model: null, maxMinutes: null });
  });

  router.post("/companies/:companyId/voice-calls", async (req, res) => {
    assertBoard(req);
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const userId = req.actor.userId;
    if (!userId) throw forbidden("Board user context required");
    const config = resolveConfig();
    if (!config) throw forbidden("Voice calls are not switched on for this organisation");
    const agentId = typeof req.body?.agentId === "string" ? req.body.agentId.trim() : "";
    if (!agentId) throw badRequest("agentId is required");

    const [agent] = await db
      .select({ id: agents.id, name: agents.name, title: agents.title })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .limit(1);
    if (!agent) throw notFound("Agent not found");
    const [company] = await db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
    const [user] = await db.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId)).limit(1);

    const minted = await mintVoiceCallSecret(
      config,
      {
        agentName: agent.name,
        agentTitle: agent.title,
        companyName: company?.name ?? "the company",
        userName: user?.name?.split(/\s+/)[0] ?? null,
      },
      // A hashed id lets OpenAI's abuse checks tell callers apart without seeing who they are.
      { safetyIdentifier: createHash("sha256").update(`gsam-voice:${userId}`).digest("hex") },
    );

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: agent.id,
      runId: null,
      action: "voice_call.started",
      entityType: "agent",
      entityId: agent.id,
      details: { model: config.model, maxMinutes: config.maxMinutes },
    });

    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ...minted, agentName: agent.name });
  });

  return router;
}
