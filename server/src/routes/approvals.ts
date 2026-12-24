import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { agents, heartbeatRuns, type Db } from "@greatstone/db";
import {
  AI_ROUTE_CHANGE_APPROVAL_TYPE,
  BUDGET_TOP_UP_APPROVAL_TYPE,
  OPERATOR_APPROVAL_REQUIRED_ERROR_CODE,
  WEBSITE_PUBLISH_APPROVAL_TYPE,
  COMMERCE_REFUND_REQUEST_APPROVAL_TYPE,
  COMMERCE_PUBLISH_REQUEST_APPROVAL_TYPE,
  COMMERCE_CHANGE_REQUEST_APPROVAL_TYPE,
  WEBSITE_ACCESS_CHANGE_APPROVAL_TYPE,
  addApprovalCommentSchema,
  createApprovalSchema,
  requestApprovalRevisionSchema,
  resolveApprovalSchema,
  resubmitApprovalSchema,
  escalateToOwnerSchema,
} from "@greatstone/shared";
import { validate } from "../middleware/validate.js";
import { logger } from "../middleware/logger.js";
import {
  approvalService,
  accessService,
  heartbeatService,
  issueApprovalService,
  logActivity,
  secretService,
} from "../services/index.js";
import {
  assertBoard,
  assertCompanyAccess,
  getAccessibleResource,
  getActorInfo,
  hasCompanyAccess,
  hasCompanyOwnerOrAdminRole,
  isHostingOperator,
} from "./authz.js";
import { assertCanResolveBudgetOverride, budgetAuthorityService } from "../services/budget-authority.js";
import { requestedAiRoute } from "../services/ai-route-change.js";
import { budgetTopUpService } from "../services/budget-top-ups.js";
import { redactEventPayload } from "../redaction.js";
import type { PluginWorkerManager } from "../services/plugin-worker-manager.js";
import { issueService } from "../services/issues.js";
import {
  PERMISSION_GRANT_APPROVAL_TYPE,
  permissionGrantRequestService,
} from "../services/permission-grant-requests.js";
import { authorizationDeniedDetails } from "../services/authorization.js";
import { forbidden, unprocessable } from "../errors.js";
import {
  assertCanApproveAsPerson,
  assertMayDecideRouted,
  companyOwnerUserId,
  personName as personNameOf,
  routeApprovalTo,
} from "../services/approval-authority.js";
import { approvals as approvalsTable } from "@greatstone/db";
import { REVIEW_PATH_RECOVERY_INSTRUCTION } from "../services/recovery/review-path-recovery.js";
import { websitePublishApprovals } from "../services/website/publish-approval.js";
import { commerceRefundApprovals } from "../services/website/commerce-refund-approval.js";
import { commercePublishApprovals, type TellRequester } from "../services/website/commerce-publish-approval.js";
import { websiteAccessService } from "../services/website/access.js";
import { commerceChangeApprovals } from "../services/website/commerce-change-approval.js";
import { missionService } from "../services/missions.js";
import type { WebsiteDataBridgeOptions } from "../services/website/data-bridge.js";

function redactApprovalPayload<T extends { payload: Record<string, unknown> }>(approval: T): T {
  return {
    ...approval,
    payload: redactEventPayload(approval.payload) ?? {},
  };
}

function isStatusOnlyRecoveryContext(contextSnapshot: unknown) {
  if (!contextSnapshot || typeof contextSnapshot !== "object" || Array.isArray(contextSnapshot)) return false;
  const context = contextSnapshot as Record<string, unknown>;
  return context.recoveryIntent === "status_only" &&
    context.allowDeliverableWork === false &&
    context.allowDocumentUpdates === false &&
    context.resumeRequiresNormalModel === true;
}

export function approvalRoutes(
  db: Db,
  options: { pluginWorkerManager?: PluginWorkerManager; websiteDataBridge?: WebsiteDataBridgeOptions } = {},
) {
  const router = Router();
  const svc = approvalService(db);
  const access = accessService(db);
  const heartbeat = heartbeatService(db, {
    pluginWorkerManager: options.pluginWorkerManager,
  });
  const issueApprovalsSvc = issueApprovalService(db);
  const issuesSvc = issueService(db);
  const permissionGrants = permissionGrantRequestService(db);
  const secretsSvc = secretService(db);
  const topUps = budgetTopUpService(db, {
    cancelWorkForScope: heartbeat.cancelBudgetScopeWork,
    noticeHardStop: heartbeat.noticeBudgetHardStop,
    releaseHeldWorkForScope: (scope: { companyId: string }) =>
      heartbeat.releaseBudgetHeldWork({ companyId: scope.companyId }).then(() => undefined),
  });
  const websitePublish = websitePublishApprovals(db);
  const commerceRefunds = commerceRefundApprovals(db, options.websiteDataBridge);
  // GRE-4089, GRE-4085: a rejected or void ask (publish, access change) is told to the asker, on its task and with a wake.
  const tellRequester = (kind: string): TellRequester => async (approval, message, outcome, userId) => {
    const linkedIssues = await issueApprovalsSvc.listIssuesForApproval(approval.id);
    for (const issue of linkedIssues) await issuesSvc.addComment(issue.id, message, { userId });
    if (!approval.requestedByAgentId) return;
    const issueId = linkedIssues[0]?.id ?? null;
    const wakeReason = `approval_${outcome}`;
    try {
      await heartbeat.wakeup(approval.requestedByAgentId, {
        source: "automation",
        triggerDetail: "system",
        reason: wakeReason,
        idempotencyKey: `${kind}:${approval.id}:${outcome}`,
        payload: { approvalId: approval.id, approvalStatus: outcome, issueId, message },
        requestedByActorType: "user",
        requestedByActorId: userId,
        contextSnapshot: { source: `approval.${outcome}`, approvalId: approval.id, approvalStatus: outcome, issueId, taskId: issueId, wakeReason },
      });
    } catch (err) {
      logger.warn({ err, approvalId: approval.id, requestedByAgentId: approval.requestedByAgentId }, "failed to wake the requester");
    }
  };
  const commercePublish = commercePublishApprovals(db, options.websiteDataBridge, tellRequester("commerce-publish-request"));
  const websiteAccess = websiteAccessService(db, options.websiteDataBridge, tellRequester("website-access-change"));
  const commerceChanges = commerceChangeApprovals(db, options.websiteDataBridge, tellRequester("commerce-change-request"));
  const missions = missionService(db, { heartbeat });
  const strictSecretsMode = process.env.GSAM_SECRETS_STRICT_MODE === "true";

  async function lostReviewPathIssueIds(
    companyId: string,
    linkedIssues: Awaited<ReturnType<typeof issueApprovalsSvc.listIssuesForApproval>>,
  ) {
    const attention = await issuesSvc.listReviewAttention(companyId, linkedIssues);
    return new Set(linkedIssues
      .filter((issue) => attention.get(issue.id)?.state === "stalled")
      .map((issue) => issue.id));
  }

  function approvalReviewPathContext(approvalId: string) {
    return {
      reviewPathLost: true,
      reviewPathConsumedRef: approvalId,
      reviewPathInstruction: REVIEW_PATH_RECOVERY_INSTRUCTION,
    };
  }

  async function queueAdditionalApprovalReviewPathWakes(input: {
    approvalId: string;
    approvalStatus: string;
    companyId: string;
    linkedIssues: Awaited<ReturnType<typeof issueApprovalsSvc.listIssuesForApproval>>;
    lostIssueIds: Set<string>;
    alreadyWoken?: { agentId: string; issueId: string } | null;
    requestedByUserId: string;
  }) {
    for (const issue of input.linkedIssues) {
      if (!input.lostIssueIds.has(issue.id) || !issue.assigneeAgentId) continue;
      if (
        input.alreadyWoken?.agentId === issue.assigneeAgentId
        && input.alreadyWoken.issueId === issue.id
      ) continue;

      const wakeReason = `approval_${input.approvalStatus}`;
      try {
        const wakeRun = await heartbeat.wakeup(issue.assigneeAgentId, {
          source: "automation",
          triggerDetail: "system",
          reason: wakeReason,
          idempotencyKey: `approval-review-path:${input.approvalId}:${issue.id}:${input.approvalStatus}`,
          payload: {
            approvalId: input.approvalId,
            approvalStatus: input.approvalStatus,
            issueId: issue.id,
            ...approvalReviewPathContext(input.approvalId),
          },
          requestedByActorType: "user",
          requestedByActorId: input.requestedByUserId,
          contextSnapshot: {
            source: `approval.${input.approvalStatus}`,
            approvalId: input.approvalId,
            approvalStatus: input.approvalStatus,
            issueId: issue.id,
            taskId: issue.id,
            wakeReason,
            ...approvalReviewPathContext(input.approvalId),
          },
        });

        await logActivity(db, {
          companyId: input.companyId,
          actorType: "user",
          actorId: input.requestedByUserId,
          action: "approval.review_path_wakeup_queued",
          entityType: "approval",
          entityId: input.approvalId,
          details: {
            approvalStatus: input.approvalStatus,
            issueId: issue.id,
            assigneeAgentId: issue.assigneeAgentId,
            wakeRunId: wakeRun?.id ?? null,
          },
        });
      } catch (err) {
        logger.warn(
          { err, approvalId: input.approvalId, issueId: issue.id, agentId: issue.assigneeAgentId },
          "failed to queue review-path wake after approval resolution",
        );
        await logActivity(db, {
          companyId: input.companyId,
          actorType: "user",
          actorId: input.requestedByUserId,
          action: "approval.review_path_wakeup_failed",
          entityType: "approval",
          entityId: input.approvalId,
          details: {
            approvalStatus: input.approvalStatus,
            issueId: issue.id,
            assigneeAgentId: issue.assigneeAgentId,
            error: err instanceof Error ? err.message : String(err),
          },
        });
      }
    }
  }

  // A Grant writes an agent grant, so it needs the same right as the board
  // agent-permission route (GRE-601).
  async function assertCanDecidePermissionGrant(req: Request, approval: { type: string; companyId: string }) {
    if (approval.type !== PERMISSION_GRANT_APPROVAL_TYPE) return;
    const decision = await access.decide({
      actor: req.actor,
      action: "agents:create",
      resource: { type: "company", companyId: approval.companyId },
    });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
  }

  // GRE-1363: a budget override is decided by a named approver (or the
  // operator); an AI route change only by the operator. Same rule for
  // approve, reject and request-revision.
  async function assertCanDecideSpendingApproval(req: Request, approval: { type: string; companyId: string; payload: unknown }) {
    if (approval.type === "budget_override_required") {
      const authority = await budgetAuthorityService(db).get(approval.companyId);
      assertCanResolveBudgetOverride(authority, {
        userId: req.actor.userId ?? null,
        operator: isHostingOperator(req),
        clientAdmin: hasCompanyOwnerOrAdminRole(req, approval.companyId),
      });
      return;
    }
    // GRE-1371: a top-up card is decided only by the side it waits on.
    if (approval.type === BUDGET_TOP_UP_APPROVAL_TYPE) {
      await topUps.assertCanDecide(approval, {
        userId: req.actor.userId ?? null,
        operator: isHostingOperator(req),
        clientAdmin: hasCompanyOwnerOrAdminRole(req, approval.companyId),
      });
      return;
    }
    if (approval.type !== AI_ROUTE_CHANGE_APPROVAL_TYPE) return;
    if (!isHostingOperator(req)) {
      throw forbidden("Only the hosting operator can decide an AI route change.", {
        code: OPERATOR_APPROVAL_REQUIRED_ERROR_CODE,
      });
    }
    if (requestedAiRoute((approval.payload ?? {}) as Record<string, unknown>) === undefined) {
      throw unprocessable("This AI route change names no valid route");
    }
  }

  const personName = (userId: string | null | undefined) => personNameOf(db, userId);

  /**
   * The owner (or an admin) deciding an approval routed to someone else takes
   * it over: recorded on the row, as a comment the routed person sees, and in
   * activity.
   */
  async function recordTakeOver(
    req: Request,
    approval: { id: string; companyId: string; approverUserId?: string | null },
    decision: string,
  ) {
    const deciderId = req.actor.userId ?? null;
    const routedTo = approval.approverUserId ?? null;
    if (!deciderId || !routedTo || routedTo === deciderId) return;
    await db.update(approvalsTable).set({ decidedOnBehalfOfUserId: routedTo }).where(eq(approvalsTable.id, approval.id));
    const [decider, routed] = await Promise.all([personName(deciderId), personName(routedTo)]);
    await svc.addComment(approval.id, `${decider} took this over and ${decision} it on behalf of ${routed}.`, { userId: deciderId });
    await logActivity(db, {
      companyId: approval.companyId,
      actorType: "user",
      actorId: deciderId,
      action: "approval.taken_over",
      entityType: "approval",
      entityId: approval.id,
      details: { onBehalfOfUserId: routedTo, decision },
    });
  }

  async function requireApprovalAccess(req: Request, id: string) {
    const approval = await svc.getById(id);
    if (!approval || !hasCompanyAccess(req, approval.companyId)) {
      return null;
    }
    assertCompanyAccess(req, approval.companyId);
    return approval;
  }

  async function assertApprovalAccessAllowed(req: Request, res: any, companyId: string) {
    const decision = await access.decide({
      actor: req.actor,
      action: "company_scope:read",
      resource: { type: "company", companyId },
    });
    if (decision.allowed) return true;
    res.status(403).json({ error: "Approvals are outside this actor's authorization boundary" });
    return false;
  }

  async function assertApprovalMutationAllowedByRunContext(req: Request, res: any, companyId: string) {
    if (req.actor.type !== "agent") return true;
    const runId = req.actor.runId?.trim();
    if (!runId || !req.actor.agentId) return true;

    const run = await db
      .select({
        id: heartbeatRuns.id,
        companyId: heartbeatRuns.companyId,
        agentId: heartbeatRuns.agentId,
        contextSnapshot: heartbeatRuns.contextSnapshot,
      })
      .from(heartbeatRuns)
      .where(eq(heartbeatRuns.id, runId))
      .then((rows) => rows[0] ?? null);
    if (!run || run.companyId !== companyId || run.agentId !== req.actor.agentId) return true;
    if (!isStatusOnlyRecoveryContext(run.contextSnapshot)) return true;

    res.status(403).json({
      error: "Status-only recovery runs cannot create or modify approvals",
      details: {
        companyId,
        runId: run.id,
        recoveryIntent: "status_only",
        resumeRequiresNormalModel: true,
      },
    });
    return false;
  }

  router.get("/companies/:companyId/approvals", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertApprovalAccessAllowed(req, res, companyId))) return;
    const status = req.query.status as string | undefined;
    const result = await svc.list(companyId, status);
    res.json(result.map((approval) => redactApprovalPayload(approval)));
  });

  router.get("/approvals/:id", async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    if (!(await assertApprovalAccessAllowed(req, res, approval.companyId))) return;
    res.json(redactApprovalPayload(approval));
  });

  router.post("/companies/:companyId/approvals", validate(createApprovalSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertApprovalAccessAllowed(req, res, companyId))) return;
    if (!(await assertApprovalMutationAllowedByRunContext(req, res, companyId))) return;
    const rawIssueIds = req.body.issueIds;
    const issueIds = Array.isArray(rawIssueIds)
      ? rawIssueIds.filter((value: unknown): value is string => typeof value === "string")
      : [];
    const uniqueIssueIds = Array.from(new Set(issueIds));
    const { issueIds: _issueIds, ...approvalInput } = req.body;
    if (approvalInput.type === AI_ROUTE_CHANGE_APPROVAL_TYPE) {
      throw unprocessable("Ask for an AI route change with POST /api/companies/:companyId/ai-route-change-requests");
    }
    if (approvalInput.type === BUDGET_TOP_UP_APPROVAL_TYPE) {
      throw unprocessable("Ask for a top-up with POST /api/companies/:companyId/budgets/top-ups");
    }
    // GRE-2109: the server builds a Publish proposal from the approved changes; callers cannot set its payload.
    if (approvalInput.type === WEBSITE_PUBLISH_APPROVAL_TYPE) {
      throw unprocessable("Propose a Publish with POST /api/companies/:companyId/website/sites/:siteId/publish-proposals");
    }
    // GRE-2354 2c(b): the card is opened with the site's request record, never by hand.
    if (approvalInput.type === COMMERCE_REFUND_REQUEST_APPROVAL_TYPE) {
      throw unprocessable("Ask for a refund with POST /api/companies/:companyId/website/sites/:siteId/commerce/refund-requests");
    }
    // GRE-4089: the card holds the record as the site gave it, never a caller's copy.
    if (approvalInput.type === COMMERCE_PUBLISH_REQUEST_APPROVAL_TYPE) {
      throw unprocessable("Ask to publish with POST /api/companies/:companyId/website/sites/:siteId/commerce/publish-requests");
    }
    // GRE-4085: the card holds the row as the site gave it, never a caller's copy.
    if (approvalInput.type === WEBSITE_ACCESS_CHANGE_APPROVAL_TYPE) {
      throw unprocessable("Ask for an access change with POST /api/companies/:companyId/website/sites/:siteId/access/change-requests");
    }
    // GRE-4783: the card keeps a licence key in the vault, never in a caller's payload.
    if (approvalInput.type === COMMERCE_CHANGE_REQUEST_APPROVAL_TYPE) {
      throw unprocessable("Ask for a commerce change with POST /api/companies/:companyId/website/sites/:siteId/commerce/change-requests");
    }
    const normalizedPayload =
      approvalInput.type === "hire_agent"
        ? await secretsSvc.normalizeHireApprovalPayloadForPersistence(
            companyId,
            approvalInput.payload,
            { strictMode: strictSecretsMode },
          )
        : approvalInput.payload;

    const actor = getActorInfo(req);
    // Upstream #27038: the target and requesting agents must be in this company,
    // and an agent always asks as itself.
    const agentInCompany = async (agentId: string) => {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agentId)) return false;
      const [row] = await db
        .select({ id: agents.id })
        .from(agents)
        .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
        .limit(1);
      return Boolean(row);
    };
    const targetAgentId = approvalInput.type === "hire_agent" && typeof normalizedPayload?.agentId === "string"
      ? normalizedPayload.agentId.trim()
      : "";
    if (targetAgentId && !(await agentInCompany(targetAgentId))) {
      throw unprocessable("Target agent must belong to this company");
    }
    const requestedByAgentId = actor.actorType === "agent" ? actor.actorId : (approvalInput.requestedByAgentId ?? null);
    if (requestedByAgentId && actor.actorType !== "agent" && !(await agentInCompany(requestedByAgentId.trim()))) {
      throw unprocessable("Requesting agent must belong to this company");
    }
    const approval = await svc.create(companyId, {
      ...approvalInput,
      payload: normalizedPayload,
      requestedByUserId: actor.actorType === "user" ? actor.actorId : null,
      requestedByAgentId,
      // An agent working on a person's task asks that person; anything else asks the owner.
      approverUserId: await routeApprovalTo(db, companyId, {
        requestedByAgentId: actor.actorType === "agent" ? requestedByAgentId : null,
        issueIds: uniqueIssueIds,
        runId: actor.actorType === "agent" ? actor.runId ?? null : null,
      }),
      status: "pending",
      decisionNote: null,
      decidedByUserId: null,
      decidedAt: null,
      updatedAt: new Date(),
    });

    if (uniqueIssueIds.length > 0) {
      await issueApprovalsSvc.linkManyForApproval(approval.id, uniqueIssueIds, {
        agentId: actor.agentId,
        userId: actor.actorType === "user" ? actor.actorId : null,
      });
    }

    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "approval.created",
      entityType: "approval",
      entityId: approval.id,
      details: { type: approval.type, issueIds: uniqueIssueIds },
    });

    res.status(201).json(redactApprovalPayload(approval));
  });

  router.get("/approvals/:id/issues", async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    if (!(await assertApprovalAccessAllowed(req, res, approval.companyId))) return;
    const issues = await issueApprovalsSvc.listIssuesForApproval(id);
    res.json(issues);
  });

  router.post("/approvals/:id/approve", validate(resolveApprovalSchema), async (req, res) => {
    assertBoard(req);
    const id = req.params.id as string;
    const existing = await requireApprovalAccess(req, id);
    if (!existing) {
      res.status(404).json({ error: "Approval not found" });
      return;
    }
    await assertCanDecidePermissionGrant(req, existing);
    await assertCanDecideSpendingApproval(req, existing);
    await websitePublish.assertCanDecide(req.actor, existing);
    await websitePublish.assertCanStart(existing);
    await commerceRefunds.assertCanDecide(req.actor, existing);
    await commercePublish.assertCanDecide(req.actor, existing);
    await websiteAccess.assertCanDecide(req.actor, existing);
    await commerceChanges.assertCanDecide(req.actor, existing);
    // After the type checks, so a refusal names the most specific reason.
    await assertCanApproveAsPerson(db, access, req.actor, existing);
    await assertMayDecideRouted(db, req.actor, existing);
    const decidedByUserId = req.actor.userId ?? "board";
    const resolved = await svc.approve(id, decidedByUserId, req.body.decisionNote);
    const { applied } = resolved;
    // GRE-2109: "Approve and Publish" starts the Publish in the approver's name; if it cannot start, the approval reopens.
    let approval = applied ? await websitePublish.startApprovedPublish(resolved.approval, decidedByUserId) : resolved.approval;
    // GRE-2354 2c(b): the refund decision goes to the site in the approver's name; if it cannot land, the card reopens.
    if (applied) approval = await commerceRefunds.applyDecision(approval, "approved", decidedByUserId);
    // GRE-4089: the catalogue change is published in the approver's name, once; a changed record voids the card.
    if (applied) approval = await commercePublish.applyApproval(approval, decidedByUserId);
    // GRE-4085: the access change is made in the approver's name, once; a changed row voids the card.
    if (applied) approval = await websiteAccess.applyApproval(approval, decidedByUserId);
    // GRE-4783: the commerce settings change is made in the approver's name, once; the site's refusal closes the card.
    if (applied) approval = await commerceChanges.applyApproval(approval, decidedByUserId);
    // Missions (John, 11 Dec 2026): the person's yes sets the whole plan up at once.
    if (applied) approval = await missions.applyApproval(approval, decidedByUserId);
    // Applied after the card: the budget sweep settles it if the server stops in between.
    if (applied && approval.type === BUDGET_TOP_UP_APPROVAL_TYPE) await topUps.settleApproval(approval);

    if (applied) {
      const linkedIssues = await issueApprovalsSvc.listIssuesForApproval(approval.id);
      const linkedIssueIds = linkedIssues.map((issue) => issue.id);
      const primaryIssueId = linkedIssueIds[0] ?? null;
      const lostReviewIssueIds = await lostReviewPathIssueIds(approval.companyId, linkedIssues);
      const primaryReviewPathContext = primaryIssueId && lostReviewIssueIds.has(primaryIssueId)
        ? approvalReviewPathContext(approval.id)
        : null;

      await logActivity(db, {
        companyId: approval.companyId,
        actorType: "user",
        actorId: req.actor.userId ?? "board",
        action: "approval.approved",
        entityType: "approval",
        entityId: approval.id,
        details: {
          type: approval.type,
          requestedByAgentId: approval.requestedByAgentId,
          linkedIssueIds,
        },
      });

      let primaryReviewPathWakeCovered = false;
      if (approval.requestedByAgentId) {
        try {
          const wakeRun = await heartbeat.wakeup(approval.requestedByAgentId, {
            source: "automation",
            triggerDetail: "system",
            reason: "approval_approved",
            payload: {
              approvalId: approval.id,
              approvalStatus: approval.status,
              issueId: primaryIssueId,
              issueIds: linkedIssueIds,
              ...(primaryReviewPathContext ?? {}),
            },
            requestedByActorType: "user",
            requestedByActorId: req.actor.userId ?? "board",
            contextSnapshot: {
              source: "approval.approved",
              approvalId: approval.id,
              approvalStatus: approval.status,
              issueId: primaryIssueId,
              issueIds: linkedIssueIds,
              taskId: primaryIssueId,
              wakeReason: "approval_approved",
              ...(primaryReviewPathContext ?? {}),
            },
          });
          primaryReviewPathWakeCovered = Boolean(wakeRun && primaryReviewPathContext);

          await logActivity(db, {
            companyId: approval.companyId,
            actorType: "user",
            actorId: req.actor.userId ?? "board",
            action: "approval.requester_wakeup_queued",
            entityType: "approval",
            entityId: approval.id,
            details: {
              requesterAgentId: approval.requestedByAgentId,
              wakeRunId: wakeRun?.id ?? null,
              linkedIssueIds,
            },
          });
        } catch (err) {
          logger.warn(
            {
              err,
              approvalId: approval.id,
              requestedByAgentId: approval.requestedByAgentId,
            },
            "failed to queue requester wakeup after approval",
          );
          await logActivity(db, {
            companyId: approval.companyId,
            actorType: "user",
            actorId: req.actor.userId ?? "board",
            action: "approval.requester_wakeup_failed",
            entityType: "approval",
            entityId: approval.id,
            details: {
              requesterAgentId: approval.requestedByAgentId,
              linkedIssueIds,
              error: err instanceof Error ? err.message : String(err),
            },
          });
        }
      }

      await queueAdditionalApprovalReviewPathWakes({
        approvalId: approval.id,
        approvalStatus: approval.status,
        companyId: approval.companyId,
        linkedIssues,
        lostIssueIds: lostReviewIssueIds,
        alreadyWoken: primaryReviewPathWakeCovered && approval.requestedByAgentId && primaryIssueId
          ? { agentId: approval.requestedByAgentId, issueId: primaryIssueId }
          : null,
        requestedByUserId: req.actor.userId ?? "board",
      });
    }
    if (applied) await recordTakeOver(req, existing, "approved");

    res.json(redactApprovalPayload(approval));
  });

  router.post("/approvals/:id/reject", validate(resolveApprovalSchema), async (req, res) => {
    assertBoard(req);
    const id = req.params.id as string;
    const existing = await requireApprovalAccess(req, id);
    if (!existing) {
      res.status(404).json({ error: "Approval not found" });
      return;
    }
    await assertCanDecidePermissionGrant(req, existing);
    await assertCanDecideSpendingApproval(req, existing);
    await websitePublish.assertCanDecide(req.actor, existing);
    await commerceRefunds.assertCanDecide(req.actor, existing);
    await commercePublish.assertCanDecide(req.actor, existing);
    await websiteAccess.assertCanDecide(req.actor, existing);
    await commerceChanges.assertCanDecide(req.actor, existing);
    await assertMayDecideRouted(db, req.actor, existing);
    const decidedByUserId = req.actor.userId ?? "board";
    const rejected = await svc.reject(id, decidedByUserId, req.body.decisionNote);
    const { applied } = rejected;
    if (applied) await recordTakeOver(req, existing, "rejected");
    const approval = applied ? await commerceRefunds.applyDecision(rejected.approval, "rejected", decidedByUserId) : rejected.approval;
    if (applied) await commercePublish.applyRejection(approval, decidedByUserId, req.body.decisionNote);
    if (applied) await websiteAccess.applyRejection(approval, decidedByUserId, req.body.decisionNote);
    if (applied) await commerceChanges.applyRejection(approval, decidedByUserId, req.body.decisionNote);
    if (applied && approval.type === BUDGET_TOP_UP_APPROVAL_TYPE) await topUps.settleApproval(approval);

    if (applied) {
      const linkedIssues = await issueApprovalsSvc.listIssuesForApproval(approval.id);
      const lostReviewIssueIds = await lostReviewPathIssueIds(approval.companyId, linkedIssues);
      await logActivity(db, {
        companyId: approval.companyId,
        actorType: "user",
        actorId: req.actor.userId ?? "board",
        action: "approval.rejected",
        entityType: "approval",
        entityId: approval.id,
        details: { type: approval.type },
      });
      if (approval.type === PERMISSION_GRANT_APPROVAL_TYPE) {
        await permissionGrants.commentOnDenial(approval, decidedByUserId, req.body.decisionNote);
      }
      await queueAdditionalApprovalReviewPathWakes({
        approvalId: approval.id,
        approvalStatus: approval.status,
        companyId: approval.companyId,
        linkedIssues,
        lostIssueIds: lostReviewIssueIds,
        requestedByUserId: req.actor.userId ?? "board",
      });
    }

    res.json(redactApprovalPayload(approval));
  });

  router.post(
    "/approvals/:id/request-revision",
    validate(requestApprovalRevisionSchema),
    async (req, res) => {
      assertBoard(req);
      const id = req.params.id as string;
      const existing = await requireApprovalAccess(req, id);
      if (!existing) {
        res.status(404).json({ error: "Approval not found" });
        return;
      }
      if (existing.type === PERMISSION_GRANT_APPROVAL_TYPE) {
        throw unprocessable("A permission request can only be granted or denied");
      }
      if (existing.type === COMMERCE_REFUND_REQUEST_APPROVAL_TYPE) {
        throw unprocessable("A refund request can only be approved or rejected");
      }
      if (existing.type === COMMERCE_PUBLISH_REQUEST_APPROVAL_TYPE) {
        throw unprocessable("A publish request can only be approved or rejected");
      }
      if (existing.type === WEBSITE_ACCESS_CHANGE_APPROVAL_TYPE) {
        throw unprocessable("An access change can only be approved or rejected");
      }
      if (existing.type === COMMERCE_CHANGE_REQUEST_APPROVAL_TYPE) {
        throw unprocessable("A commerce change can only be approved or rejected");
      }
      await assertCanDecideSpendingApproval(req, existing);
      await websitePublish.assertCanDecide(req.actor, existing);
      await assertMayDecideRouted(db, req.actor, existing);
      const decidedByUserId = req.actor.userId ?? "board";
      const approval = await svc.requestRevision(id, decidedByUserId, req.body.decisionNote);
      await recordTakeOver(req, existing, "sent back");

      await logActivity(db, {
        companyId: approval.companyId,
        actorType: "user",
        actorId: req.actor.userId ?? "board",
        action: "approval.revision_requested",
        entityType: "approval",
        entityId: approval.id,
        details: { type: approval.type },
      });

      res.json(redactApprovalPayload(approval));
    },
  );

  // "Escalate to owner": the person it waits on hands it to the owner with a
  // short note. The owner's Desk shows it; activity records who and why.
  router.post("/approvals/:id/escalate", validate(escalateToOwnerSchema), async (req, res) => {
    assertBoard(req);
    const id = req.params.id as string;
    const existing = await requireApprovalAccess(req, id);
    if (!existing) {
      res.status(404).json({ error: "Approval not found" });
      return;
    }
    if (existing.status !== "pending" && existing.status !== "revision_requested") {
      throw unprocessable("Only an open approval can be escalated");
    }
    const userId = req.actor.userId;
    if (!userId) throw forbidden("A person escalates.");
    const ownerId = await companyOwnerUserId(db, existing.companyId);
    if (!ownerId) throw unprocessable("This company has no owner to escalate to");
    if (ownerId === existing.approverUserId) throw unprocessable("This is already with the owner");
    const note = String(req.body.note).trim();
    const [updated] = await db
      .update(approvalsTable)
      .set({ approverUserId: ownerId, escalatedByUserId: userId, escalationNote: note, updatedAt: new Date() })
      .where(eq(approvalsTable.id, existing.id))
      .returning();
    await svc.addComment(existing.id, `Escalated to ${await personName(ownerId)} by ${await personName(userId)}: ${note}`, { userId });
    await logActivity(db, {
      companyId: existing.companyId,
      actorType: "user",
      actorId: userId,
      action: "approval.escalated",
      entityType: "approval",
      entityId: existing.id,
      details: { fromUserId: existing.approverUserId ?? null, toUserId: ownerId, note },
    });
    res.json(redactApprovalPayload(updated!));
  });

  router.post("/approvals/:id/resubmit", validate(resubmitApprovalSchema), async (req, res) => {
    const id = req.params.id as string;
    const existing = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!existing) return;
    if (!(await assertApprovalMutationAllowedByRunContext(req, res, existing.companyId))) return;

    if (req.actor.type === "agent" && req.actor.agentId !== existing.requestedByAgentId) {
      res.status(403).json({ error: "Only requesting agent can resubmit this approval" });
      return;
    }
    if (existing.type === WEBSITE_PUBLISH_APPROVAL_TYPE && req.body.payload) {
      throw unprocessable("A Publish proposal is built by the server. Propose again with POST /api/companies/:companyId/website/sites/:siteId/publish-proposals");
    }
    if (existing.type === WEBSITE_ACCESS_CHANGE_APPROVAL_TYPE) {
      throw unprocessable("An access change is not resubmitted. Ask again with POST /api/companies/:companyId/website/sites/:siteId/access/change-requests");
    }
    if (existing.type === COMMERCE_CHANGE_REQUEST_APPROVAL_TYPE) {
      throw unprocessable("A commerce change is not resubmitted. Ask again with POST /api/companies/:companyId/website/sites/:siteId/commerce/change-requests");
    }
    if (existing.type === COMMERCE_PUBLISH_REQUEST_APPROVAL_TYPE) {
      throw unprocessable("A publish request is not resubmitted. Ask again with POST /api/companies/:companyId/website/sites/:siteId/commerce/publish-requests");
    }
    if (existing.type === COMMERCE_REFUND_REQUEST_APPROVAL_TYPE && req.body.payload) {
      throw unprocessable("A refund request card is built by the server. Ask again with POST /api/companies/:companyId/website/sites/:siteId/commerce/refund-requests");
    }

    const normalizedPayload = req.body.payload
      ? existing.type === "hire_agent"
        ? await secretsSvc.normalizeHireApprovalPayloadForPersistence(
            existing.companyId,
            req.body.payload,
            { strictMode: strictSecretsMode },
          )
        : req.body.payload
      : undefined;
    const approval = await svc.resubmit(id, normalizedPayload);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: approval.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "approval.resubmitted",
      entityType: "approval",
      entityId: approval.id,
      details: { type: approval.type },
    });
    res.json(redactApprovalPayload(approval));
  });

  router.get("/approvals/:id/comments", async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    const comments = await svc.listComments(id);
    res.json(comments);
  });

  router.post("/approvals/:id/comments", validate(addApprovalCommentSchema), async (req, res) => {
    const id = req.params.id as string;
    const approval = await getAccessibleResource(req, res, svc.getById(id), "Approval not found");
    if (!approval) return;
    if (!(await assertApprovalMutationAllowedByRunContext(req, res, approval.companyId))) return;
    const actor = getActorInfo(req);
    const comment = await svc.addComment(id, req.body.body, {
      agentId: actor.agentId ?? undefined,
      userId: actor.actorType === "user" ? actor.actorId : undefined,
    });

    await logActivity(db, {
      companyId: approval.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "approval.comment_added",
      entityType: "approval",
      entityId: approval.id,
      details: { commentId: comment.id },
    });

    res.status(201).json(comment);
  });

  return router;
}
