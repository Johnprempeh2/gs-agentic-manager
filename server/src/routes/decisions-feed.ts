import { Router, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@greatstone/db";
import { companyMemberships, issueComments, issues } from "@greatstone/db";
import type { DecisionClarityResponse, DecisionsFeedCount } from "@greatstone/shared";
import { logger } from "../middleware/logger.js";
import { validate } from "../middleware/validate.js";
import { logActivity } from "../services/activity-log.js";
import { heartbeatService } from "../services/heartbeat.js";
import { issueService } from "../services/issues.js";
import { parseIssueExecutionState } from "../services/issue-execution-policy.js";
import { DECISIONS_CLARITY_SOURCE, decisionsFeedService } from "../services/decisions-feed.js";
import { needsMeService } from "../services/needs-me.js";
import type { AttentionServiceOptions } from "../services/attention.js";
import {
  assertBoard,
  assertCompanyAccess,
  hasCompanyOwnerOrAdminRole,
  OWNER_OR_ADMIN_REQUIRED_CODE,
  OWNER_OR_ADMIN_REQUIRED_MESSAGE,
} from "./authz.js";
import { forbidden, notFound } from "../errors.js";

type Heartbeat = ReturnType<typeof heartbeatService>;

const clarityRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  clientRequestId: z.string().uuid().optional(),
}).strict();

function boardUserId(req: Request, res: Response, companyId: string) {
  assertCompanyAccess(req, companyId);
  assertBoard(req);
  if (!req.actor.userId) {
    res.status(403).json({ error: "Board user context required" });
    return null;
  }
  return req.actor.userId;
}

/**
 * "View Ben That's Desk": an owner or admin may read a member's Desk as that
 * member sees it (`?member=<userId>`). Returns whose Desk to build.
 */
async function deskSubject(db: Db, req: Request, companyId: string, viewerUserId: string) {
  const member = typeof req.query.member === "string" ? req.query.member.trim() : "";
  if (!member || member === viewerUserId) return { userId: viewerUserId, asMember: false };
  if (!hasCompanyOwnerOrAdminRole(req, companyId)) throw forbidden(OWNER_OR_ADMIN_REQUIRED_MESSAGE, { code: OWNER_OR_ADMIN_REQUIRED_CODE });
  const [row] = await db
    .select({ id: companyMemberships.id })
    .from(companyMemberships)
    .where(and(
      eq(companyMemberships.companyId, companyId),
      eq(companyMemberships.principalType, "user"),
      eq(companyMemberships.principalId, member),
      eq(companyMemberships.status, "active"),
    ));
  if (!row) throw notFound("Member not found");
  return { userId: member, asMember: true };
}

function reviewReturnAgentId(status: string, executionState: unknown): string | null {
  if (status !== "in_review") return null;
  const state = parseIssueExecutionState(executionState);
  if (state?.status !== "pending") return null;
  const owner = state.returnAssignee;
  return owner?.type === "agent" && owner.agentId ? owner.agentId : null;
}

function clarityCommentBody(question: string) {
  return `**Question from the board** (asked from Decisions)\n\n${question}\n\nPlease answer in a short comment on this task. This is a question only: do not change the task's status or take it back from review.`;
}

export function decisionsFeedRoutes(
  db: Db,
  opts: { heartbeat?: Pick<Heartbeat, "wakeup">; serviceOptions?: AttentionServiceOptions } = {},
) {
  const router = Router();
  const feeds = decisionsFeedService(db, opts.serviceOptions);
  const needsMe = needsMeService(db, opts.serviceOptions);
  let heartbeat = opts.heartbeat ?? null;
  const wakeup: Heartbeat["wakeup"] = (...args) => (heartbeat ??= heartbeatService(db)).wakeup(...args);

  router.get("/companies/:companyId/decisions-feed", async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = boardUserId(req, res, companyId);
    if (!userId) return;
    res.json(await feeds.build(companyId, await deskSubject(db, req, companyId, userId)));
  });

  router.get("/companies/:companyId/decisions-feed/count", async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = boardUserId(req, res, companyId);
    if (!userId) return;
    // The one "needs you" number, the same build every surface reads.
    const mine = await needsMe.build(companyId, { userId });
    const body: DecisionsFeedCount = { companyId, generatedAt: mine.generatedAt, count: mine.decisionCount };
    res.json(body);
  });

  // One "needs me" list and count: open decisions plus tasks assigned to the user.
  router.get("/companies/:companyId/needs-me", async (req, res) => {
    const companyId = req.params.companyId as string;
    const userId = boardUserId(req, res, companyId);
    if (!userId) return;
    res.json(await needsMe.build(companyId, await deskSubject(db, req, companyId, userId)));
  });

  // Ask for clarity: post the board's short question on the task and wake the
  // owning agent. The answer is the agent's next comment, shown on the card.
  router.post(
    "/companies/:companyId/decisions-feed/cards/:cardId/clarity",
    validate(clarityRequestSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const cardId = req.params.cardId as string;
      const userId = boardUserId(req, res, companyId);
      if (!userId) return;
      const { question, clientRequestId } = req.body as z.infer<typeof clarityRequestSchema>;

      // Re-check the card at use time: a card whose cause is gone takes no question.
      const feed = await feeds.build(companyId, { userId });
      const card = feed.cards.find((candidate) => candidate.id === cardId);
      if (!card?.task) {
        res.status(404).json({ error: "Decision card not found" });
        return;
      }
      const [issue] = await db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          status: issues.status,
          assigneeAgentId: issues.assigneeAgentId,
          executionState: issues.executionState,
        })
        .from(issues)
        .where(and(eq(issues.id, card.task.id), eq(issues.companyId, companyId)));
      if (!issue) {
        res.status(404).json({ error: "Decision card not found" });
        return;
      }
      // A task in review is assigned to its reviewer: the question goes to the
      // agent that sent it for review, and the review stays open (GRE-6542).
      const agentId = issue.assigneeAgentId ?? reviewReturnAgentId(issue.status, issue.executionState);
      if (!agentId) {
        res.status(409).json({ error: "No agent owns this task. Reassign it first." });
        return;
      }

      if (clientRequestId) {
        const [existing] = await db
          .select({ id: issueComments.id })
          .from(issueComments)
          .where(and(
            eq(issueComments.issueId, issue.id),
            eq(issueComments.authorUserId, userId),
            eq(issueComments.clientRequestId, clientRequestId),
          ));
        if (existing) {
          const body: DecisionClarityResponse = { cardId, issueId: issue.id, commentId: existing.id, agentId, woken: false };
          res.status(200).json(body);
          return;
        }
      }

      const comment = await issueService(db).addComment(issue.id, clarityCommentBody(question), { userId }, {
        authorType: "user",
        ...(clientRequestId ? { clientRequestId } : {}),
      });
      await logActivity(db, {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "issue.comment_added",
        entityType: "issue",
        entityId: issue.id,
        details: {
          commentId: comment.id,
          identifier: issue.identifier,
          source: DECISIONS_CLARITY_SOURCE,
          cardId,
          agentId,
          question,
        },
      });

      let woken = false;
      try {
        await wakeup(agentId, {
          source: "automation",
          triggerDetail: "system",
          reason: "issue_commented",
          payload: { issueId: issue.id, commentId: comment.id, mutation: "comment", clarityRequest: true },
          idempotencyKey: `decisions-clarity:${comment.id}`,
          requestedByActorType: "user",
          requestedByActorId: userId,
          contextSnapshot: {
            issueId: issue.id,
            taskId: issue.id,
            commentId: comment.id,
            wakeCommentId: comment.id,
            source: "decisions.clarity",
            wakeReason: "issue_commented",
          },
        });
        woken = true;
      } catch (error) {
        // The question is saved and shows on the card as unanswered, and the
        // response says the agent was not woken, so the board can ask again.
        logger.warn({ err: error, issueId: issue.id, agentId }, "decisions clarity wake failed");
      }

      const body: DecisionClarityResponse = { cardId, issueId: issue.id, commentId: comment.id, agentId, woken };
      res.status(201).json(body);
    },
  );

  return router;
}
