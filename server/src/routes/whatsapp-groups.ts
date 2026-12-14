import { Router, type Request } from "express";
import { logger } from "../middleware/logger.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";
import {
  authorizedWhatsAppGroupsIngress,
  whatsappGroupInboundSchema,
  whatsappGroupService,
  type WhatsAppGroupsConfig,
} from "../services/whatsapp-groups.js";

type Heartbeat = { wakeup: (agentId: string, input: Record<string, unknown>) => Promise<unknown> };

/** Guest turns in a bridged group wake agents the same way a person's message in the chat does. */
export function whatsappGroupWake(heartbeat: Heartbeat) {
  return (agentId: string, input: { chat: { id: string }; commentId: string; requestedByUserId: string; listen: boolean }) =>
    heartbeat.wakeup(agentId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_comment_mentioned",
      payload: { issueId: input.chat.id, commentId: input.commentId },
      requestedByActorType: "user",
      requestedByActorId: input.requestedByUserId,
      contextSnapshot: {
        issueId: input.chat.id,
        taskId: input.chat.id,
        commentId: input.commentId,
        wakeCommentId: input.commentId,
        wakeReason: "issue_comment_mentioned",
        source: "comment.mention",
        ...(input.listen ? { teamChatListen: true } : {}),
      },
    });
}

/**
 * The relay posts each guest message here (tailnet only, private deployments).
 * 204 once saved or already saved, so the relay can forget it.
 */
export function whatsappGroupRoutes(service: ReturnType<typeof whatsappGroupService>, config: WhatsAppGroupsConfig) {
  const router = Router();
  const limiter = createInviteRateLimiter({ windowMs: 60_000, maxRequests: 240 });
  router.post("/api/private-chat/whatsapp-groups/messages", async (req: Request, res) => {
    if (!limiter.consume(`whatsapp-groups:${req.ip || "unknown"}`).allowed) {
      res.sendStatus(429);
      return;
    }
    const origin = `${req.protocol || "https"}://${req.get("host") ?? "localhost"}`;
    if (!authorizedWhatsAppGroupsIngress(origin, req.get("authorization"), config)) {
      res.sendStatus(401);
      return;
    }
    const input = whatsappGroupInboundSchema.safeParse(req.body);
    if (!input.success) {
      res.sendStatus(400);
      return;
    }
    const outcome = await service.receive(input.data);
    if (outcome === "unknown_group") {
      logger.warn({ group: input.data.group }, "WhatsApp group message for a group that is not linked");
      res.sendStatus(403);
      return;
    }
    res.sendStatus(204);
  });
  return router;
}

/** Sends members' and agents' messages out to the linked groups every few seconds. */
export function startWhatsAppGroupSweeper(service: ReturnType<typeof whatsappGroupService>, everyMs = 4_000) {
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    const timer = setTimeout(() => {
      void service.sweep()
        .catch((err) => logger.warn({ err }, "WhatsApp group sweep failed"))
        .finally(tick);
    }, everyMs);
    timer.unref?.();
  };
  tick();
  return () => { stopped = true; };
}
