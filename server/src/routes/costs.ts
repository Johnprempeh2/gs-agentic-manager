import { Router } from "express";
import type { Db } from "@greatstone/db";
import {
  createCompanySubscriptionSchema,
  createCostEventSchema,
  createFinanceEventSchema,
  normalizeIssueIdentifier,
  resolveBudgetIncidentSchema,
  updateBudgetSchema,
  updateCompanySubscriptionSchema,
  upsertBudgetPolicySchema,
  updateBudgetAuthoritySchema,
  attachBudgetTopUpInvoiceSchema,
  recordBudgetPreAuthorisationSchema,
  requestBudgetTopUpSchema,
  type BudgetScopeType,
  type BudgetWindowKind,
} from "@greatstone/shared";
import { validate } from "../middleware/validate.js";
import {
  budgetService,
  costService,
  costLedgerService,
  costLedgerToCsv,
  parseLedgerMonth,
  financeService,
  companyService,
  agentService,
  issueService,
  heartbeatService,
  accessService,
  logActivity,
} from "../services/index.js";
import {
  assertBoard,
  assertCompanyAccess,
  assertInstanceAdmin,
  getAccessibleResource,
  getActorInfo,
  hasCompanyOwnerOrAdminRole,
  isHostingOperator,
  OWNER_OR_ADMIN_REQUIRED_CODE,
  OWNER_OR_ADMIN_REQUIRED_MESSAGE,
  projectViewerUserId,
} from "./authz.js";
import { hiddenProjectIdsFor } from "../services/project-access.js";
import {
  assertBudgetWithinAuthority,
  assertCanResolveBudgetOverride,
  budgetAuthorityService,
  canResolveBudgetOverride,
  type BudgetChange,
  type SpendingActor,
} from "../services/budget-authority.js";
import { budgetTopUpService, type TopUpActor } from "../services/budget-top-ups.js";
import type { BudgetServiceHooks } from "../services/budgets.js";
import { fetchAllQuotaWindows } from "../services/quota-windows.js";
import { badRequest, forbidden } from "../errors.js";
import { usageBreakdown } from "../services/usage-breakdown.js";
import type { PluginWorkerManager } from "../services/plugin-worker-manager.js";

export function parseCostDateRange(query: Record<string, unknown>) {
  const fromRaw = query.from as string | undefined;
  const toRaw = query.to as string | undefined;
  const from = fromRaw ? new Date(fromRaw) : undefined;
  const to = toRaw ? new Date(toRaw) : undefined;
  if (from && isNaN(from.getTime())) throw badRequest("invalid 'from' date");
  if (to && isNaN(to.getTime())) throw badRequest("invalid 'to' date");
  return (from || to) ? { from, to } : undefined;
}

export function parseCostLimit(query: Record<string, unknown>) {
  const raw = Array.isArray(query.limit) ? query.limit[0] : query.limit;
  if (raw == null || raw === "") return 100;
  const limit = typeof raw === "number" ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(limit) || limit <= 0 || limit > 500) {
    throw badRequest("invalid 'limit' value");
  }
  return limit;
}

export function costRoutes(
  db: Db,
  options: {
    pluginWorkerManager?: PluginWorkerManager;
    /** Tests replace the heartbeat's budget hooks to watch them. */
    budgetHooks?: BudgetServiceHooks;
  } = {},
) {
  const router = Router();
  const heartbeat = heartbeatService(db, {
    pluginWorkerManager: options.pluginWorkerManager,
  });
  const budgetHooks: BudgetServiceHooks = options.budgetHooks ?? {
    cancelWorkForScope: heartbeat.cancelBudgetScopeWork,
    noticeHardStop: heartbeat.noticeBudgetHardStop,
    releaseHeldWorkForScope: (scope: { companyId: string }) =>
      heartbeat.releaseBudgetHeldWork({ companyId: scope.companyId }).then(() => undefined),
  };
  const costs = costService(db, budgetHooks);
  const ledger = costLedgerService(db);
  const finance = financeService(db);
  const budgets = budgetService(db, budgetHooks);
  const companies = companyService(db);
  const agents = agentService(db);
  const issues = issueService(db);
  const access = accessService(db);
  const authority = budgetAuthorityService(db);
  const topUps = budgetTopUpService(db, budgetHooks);

  function topUpActor(req: Parameters<typeof assertCompanyAccess>[0], companyId: string): TopUpActor {
    return { ...spendingActor(req, companyId), clientAdmin: hasCompanyOwnerOrAdminRole(req, companyId) };
  }

  function spendingActor(req: Parameters<typeof assertCompanyAccess>[0], companyId: string): SpendingActor {
    return {
      userId: req.actor.userId ?? null,
      operator: isHostingOperator(req),
      clientAdmin: hasCompanyOwnerOrAdminRole(req, companyId),
    };
  }

  /** Budget writes are for the owner, admins and the hosting operator. */
  function assertBudgetWriter(req: Parameters<typeof assertCompanyAccess>[0], companyId: string) {
    if (isHostingOperator(req)) return;
    if (!hasCompanyOwnerOrAdminRole(req, companyId)) {
      throw forbidden(OWNER_OR_ADMIN_REQUIRED_MESSAGE, { code: OWNER_OR_ADMIN_REQUIRED_CODE });
    }
  }

  /**
   * GRE-1363: a budget write stays inside the operator ceiling, and a scope
   * stopped at its cap waits for a named approver, whatever route lifts it.
   */
  async function assertBudgetChangeAllowed(
    req: Parameters<typeof assertCompanyAccess>[0],
    companyId: string,
    change: BudgetChange & { scopeId: string },
  ) {
    assertBudgetWriter(req, companyId);
    const actor = spendingActor(req, companyId);
    const current = await authority.get(companyId);
    assertBudgetWithinAuthority(current, change, actor);
    if (!canResolveBudgetOverride(current, actor)
      && await authority.hasOpenHardStop(companyId, change.scopeType, change.scopeId)) {
      assertCanResolveBudgetOverride(current, actor);
    }
  }

  function isDated(effectiveFrom: string | null | undefined) {
    return Boolean(effectiveFrom) && new Date(effectiveFrom!).getTime() > Date.now();
  }

  async function resolveIssueByRef(rawId: string) {
    const identifier = normalizeIssueIdentifier(rawId);
    if (identifier) {
      return issues.getByIdentifier(identifier);
    }
    return issues.getById(rawId);
  }

  async function assertCompanyCostReadAllowed(req: Parameters<typeof assertCompanyAccess>[0], res: any, companyId: string) {
    const decision = await access.decide({
      actor: req.actor,
      action: "company_scope:read",
      resource: { type: "company", companyId },
    });
    if (decision.allowed) return true;
    res.status(403).json({ error: "Costs are outside this actor's authorization boundary" });
    return false;
  }

  async function assertIssueCostReadAllowed(req: Parameters<typeof assertCompanyAccess>[0], res: any, issue: {
    id: string;
    companyId: string;
    projectId: string | null;
    parentId: string | null;
    assigneeAgentId: string | null;
    assigneeUserId: string | null;
    status: string;
  }) {
    const decision = await access.decide({
      actor: req.actor,
      action: "issue:read",
      resource: {
        type: "issue",
        companyId: issue.companyId,
        issueId: issue.id,
        projectId: issue.projectId,
        parentIssueId: issue.parentId,
        assigneeAgentId: issue.assigneeAgentId,
        assigneeUserId: issue.assigneeUserId,
        status: issue.status,
      },
    });
    if (decision.allowed) return true;
    res.status(403).json({ error: "Issue costs are outside this actor's authorization boundary" });
    return false;
  }

  router.post("/companies/:companyId/cost-events", validate(createCostEventSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);

    if (req.actor.type === "agent" && req.actor.agentId !== req.body.agentId) {
      res.status(403).json({ error: "Agent can only report its own costs" });
      return;
    }

    const event = await costs.createEvent(companyId, {
      ...req.body,
      occurredAt: new Date(req.body.occurredAt),
    });

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "cost.reported",
      entityType: "cost_event",
      entityId: event.id,
      details: { costCents: event.costCents, model: event.model },
    });

    res.status(201).json(event);
  });

  router.post("/companies/:companyId/finance-events", validate(createFinanceEventSchema), async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);

    const event = await finance.createEvent(companyId, {
      ...req.body,
      occurredAt: new Date(req.body.occurredAt),
    });

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "finance_event.reported",
      entityType: "finance_event",
      entityId: event.id,
      details: {
        amountCents: event.amountCents,
        biller: event.biller,
        eventKind: event.eventKind,
        direction: event.direction,
      },
    });

    res.status(201).json(event);
  });

  router.get("/companies/:companyId/costs/summary", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const summary = await costs.summary(companyId, range);
    res.json(summary);
  });

  router.get("/issues/:id/cost-summary", async (req, res) => {
    const rawId = req.params.id as string;
    const issue = await getAccessibleResource(req, res, resolveIssueByRef(rawId), "Issue not found");
    if (!issue) return;
    if (!(await assertIssueCostReadAllowed(req, res, issue))) return;
    const excludeRoot = req.query.excludeRoot === "true" || req.query.excludeRoot === "1";
    const summary = await costs.issueTreeSummary(issue.companyId, issue.id, { excludeRoot });
    res.json(summary);
  });

  router.get("/companies/:companyId/costs/by-agent", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await costs.byAgent(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/by-agent-model", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await costs.byAgentModel(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/by-provider", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await costs.byProvider(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/by-biller", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await costs.byBiller(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/api-equivalent", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const summary = await costs.apiEquivalent(companyId, range);
    res.json(summary);
  });

  router.get("/companies/:companyId/costs/ledger", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const month = parseLedgerMonth(req.query.month);
    res.json(await ledger.monthly(companyId, month));
  });

  router.get("/companies/:companyId/costs/ledger/export", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const month = parseLedgerMonth(req.query.month);
    const result = await ledger.monthly(companyId, month);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="cost-ledger-${result.month}.csv"`);
    res.send(costLedgerToCsv(result));
  });

  router.get("/companies/:companyId/costs/subscriptions", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    res.json(await costs.listSubscriptions(companyId));
  });

  router.post(
    "/companies/:companyId/costs/subscriptions",
    validate(createCompanySubscriptionSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      assertBoard(req);
      const subscription = await costs.createSubscription(companyId, req.body);
      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        action: "company.subscription_created",
        entityType: "company",
        entityId: companyId,
        details: {
          subscriptionId: subscription.id,
          provider: subscription.provider,
          plan: subscription.plan,
          monthlyPriceCents: subscription.monthlyPriceCents,
        },
      });
      res.status(201).json(subscription);
    },
  );

  router.patch(
    "/companies/:companyId/costs/subscriptions/:subscriptionId",
    validate(updateCompanySubscriptionSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      assertBoard(req);
      const subscription = await costs.updateSubscription(companyId, req.params.subscriptionId as string, req.body);
      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        action: "company.subscription_updated",
        entityType: "company",
        entityId: companyId,
        details: {
          subscriptionId: subscription.id,
          provider: subscription.provider,
          plan: subscription.plan,
          monthlyPriceCents: subscription.monthlyPriceCents,
        },
      });
      res.json(subscription);
    },
  );

  router.delete("/companies/:companyId/costs/subscriptions/:subscriptionId", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    const subscription = await costs.deleteSubscription(companyId, req.params.subscriptionId as string);
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "company.subscription_deleted",
      entityType: "company",
      entityId: companyId,
      details: { subscriptionId: subscription.id, provider: subscription.provider, plan: subscription.plan },
    });
    res.json(subscription);
  });

  router.get("/companies/:companyId/costs/finance-summary", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const summary = await finance.summary(companyId, range);
    res.json(summary);
  });

  router.get("/companies/:companyId/costs/finance-by-biller", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await finance.byBiller(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/finance-by-kind", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await finance.byKind(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/finance-events", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const limit = parseCostLimit(req.query);
    const rows = await finance.list(companyId, range, limit);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/window-spend", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const rows = await costs.windowSpend(companyId);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/quota-windows", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    assertBoard(req);
    // validate companyId resolves to a real company so the "__none__" sentinel
    // and any forged ids are rejected before we touch provider credentials
    const company = await companies.getById(companyId);
    if (!company) {
      res.status(404).json({ error: "Company not found" });
      return;
    }
    const results = await fetchAllQuotaWindows();
    res.json(results);
  });

  router.get("/companies/:companyId/budgets/overview", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const overview = await budgets.overview(companyId);
    res.json(overview);
  });

  router.get("/companies/:companyId/budgets/authority", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    res.json(await authority.get(companyId));
  });

  router.put(
    "/companies/:companyId/budgets/authority",
    validate(updateBudgetAuthoritySchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      assertInstanceAdmin(req);
      res.json(await authority.update(companyId, req.body, req.actor.userId ?? "board"));
    },
  );

  // GRE-1371: top-ups and pre-authorised extra ceilings, one ledger per company.
  router.get("/companies/:companyId/budgets/top-ups", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const windowStart = typeof req.query.windowStart === "string" ? req.query.windowStart : undefined;
    if (windowStart !== undefined && !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(windowStart)) {
      throw badRequest("windowStart must be the first day of a month, YYYY-MM-01");
    }
    res.json(await topUps.window(companyId, new Date(), windowStart));
  });

  router.post(
    "/companies/:companyId/budgets/top-ups",
    validate(requestBudgetTopUpSchema),
    async (req, res) => {
      assertBoard(req);
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      const result = await topUps.request(companyId, req.body, topUpActor(req, companyId), new Date());
      res.status(result.status === "applied" ? 200 : 202).json(result);
    },
  );

  router.post(
    "/companies/:companyId/budgets/pre-authorisations",
    validate(recordBudgetPreAuthorisationSchema),
    async (req, res) => {
      assertBoard(req);
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      res.json(await topUps.preAuthorise(companyId, req.body, topUpActor(req, companyId), new Date()));
    },
  );

  router.post(
    "/companies/:companyId/budgets/top-ups/:topUpId/invoice-line",
    validate(attachBudgetTopUpInvoiceSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      assertInstanceAdmin(req);
      res.json(await topUps.attachInvoice(
        companyId,
        req.params.topUpId as string,
        req.body.invoiceReference,
        req.actor.userId ?? "board",
        new Date(),
      ));
    },
  );

  router.post(
    "/companies/:companyId/budgets/policies",
    validate(upsertBudgetPolicySchema),
    async (req, res) => {
      assertBoard(req);
      const companyId = req.params.companyId as string;
      assertCompanyAccess(req, companyId);
      await assertBudgetChangeAllowed(req, companyId, req.body);
      const summary = await budgets.upsertPolicy(companyId, req.body, req.actor.userId ?? "board");
      res.json(summary);
    },
  );

  router.post(
    "/companies/:companyId/budget-incidents/:incidentId/resolve",
    validate(resolveBudgetIncidentSchema),
    async (req, res) => {
      assertBoard(req);
      const companyId = req.params.companyId as string;
      const incidentId = req.params.incidentId as string;
      assertCompanyAccess(req, companyId);
      const actor = spendingActor(req, companyId);
      const current = await authority.get(companyId);
      assertCanResolveBudgetOverride(current, actor);
      const incident = await budgets.resolveIncident(
        companyId,
        incidentId,
        req.body,
        req.actor.userId ?? "board",
        (policy, amount) => assertBudgetWithinAuthority(current, {
          scopeType: policy.scopeType as BudgetScopeType,
          windowKind: policy.windowKind as BudgetWindowKind,
          amount,
        }, actor),
      );
      res.json(incident);
    },
  );

  router.get("/companies/:companyId/costs/by-billing-code", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await costs.byBillingCode(companyId, range);
    res.json(rows);
  });

  router.get("/companies/:companyId/costs/usage-breakdown", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const projectId = typeof req.query.projectId === "string" && req.query.projectId ? req.query.projectId : null;
    res.json(await usageBreakdown(db, companyId, range, projectId));
  });

  router.get("/companies/:companyId/costs/by-project", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    if (!(await assertCompanyCostReadAllowed(req, res, companyId))) return;
    const range = parseCostDateRange(req.query);
    const rows = await costs.byProject(companyId, range);
    // Restricted projects this person is not on stay out (2 Jan 2027).
    const viewer = req.canSeeProject ? projectViewerUserId(req, companyId) : null;
    if (viewer === null) {
      res.json(rows);
      return;
    }
    const hidden = await hiddenProjectIdsFor(db, companyId, viewer);
    res.json(rows.filter((row) => !row.projectId || !hidden.has(row.projectId)));
  });

  router.patch("/companies/:companyId/budgets", validate(updateBudgetSchema), async (req, res) => {
    assertBoard(req);
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    await assertBudgetChangeAllowed(req, companyId, {
      scopeType: "company",
      scopeId: companyId,
      windowKind: "calendar_month_utc",
      amount: req.body.budgetMonthlyCents,
    });
    const datedChange = {
      ...(req.body.effectiveFrom ? { effectiveFrom: req.body.effectiveFrom } : {}),
      ...(req.body.reason ? { reason: req.body.reason } : {}),
    };
    if (isDated(req.body.effectiveFrom)) {
      // GRE-1363: the old cap stays until the date; the budget sweep applies it.
      await budgets.upsertPolicy(
        companyId,
        { scopeType: "company", scopeId: companyId, amount: req.body.budgetMonthlyCents, windowKind: "calendar_month_utc", ...datedChange },
        req.actor.userId ?? "board",
      );
      const unchanged = await companies.getById(companyId);
      if (!unchanged) {
        res.status(404).json({ error: "Company not found" });
        return;
      }
      res.json(unchanged);
      return;
    }
    const company = await companies.update(companyId, { budgetMonthlyCents: req.body.budgetMonthlyCents });
    if (!company) {
      res.status(404).json({ error: "Company not found" });
      return;
    }

    await logActivity(db, {
      companyId,
      actorType: "user",
      actorId: req.actor.userId ?? "board",
      action: "company.budget_updated",
      entityType: "company",
      entityId: companyId,
      details: { budgetMonthlyCents: req.body.budgetMonthlyCents },
    });

    await budgets.upsertPolicy(
      companyId,
      {
        scopeType: "company",
        scopeId: companyId,
        amount: req.body.budgetMonthlyCents,
        windowKind: "calendar_month_utc",
        ...datedChange,
      },
      req.actor.userId ?? "board",
    );

    res.json(company);
  });

  router.patch("/agents/:agentId/budgets", validate(updateBudgetSchema), async (req, res) => {
    const agentId = req.params.agentId as string;
    const agent = await getAccessibleResource(req, res, agents.getById(agentId), "Agent not found");
    if (!agent) return;

    assertBoard(req);
    await assertBudgetChangeAllowed(req, agent.companyId, {
      scopeType: "agent",
      scopeId: agent.id,
      windowKind: "calendar_month_utc",
      amount: req.body.budgetMonthlyCents,
    });
    const datedChange = {
      ...(req.body.effectiveFrom ? { effectiveFrom: req.body.effectiveFrom } : {}),
      ...(req.body.reason ? { reason: req.body.reason } : {}),
    };
    if (isDated(req.body.effectiveFrom)) {
      await budgets.upsertPolicy(
        agent.companyId,
        { scopeType: "agent", scopeId: agent.id, amount: req.body.budgetMonthlyCents, windowKind: "calendar_month_utc", ...datedChange },
        req.actor.userId ?? "board",
      );
      res.json(agent);
      return;
    }

    const updated = await agents.update(agentId, { budgetMonthlyCents: req.body.budgetMonthlyCents });
    if (!updated) {
      res.status(404).json({ error: "Agent not found" });
      return;
    }

    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId: updated.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      action: "agent.budget_updated",
      entityType: "agent",
      entityId: updated.id,
      details: { budgetMonthlyCents: updated.budgetMonthlyCents },
    });

    await budgets.upsertPolicy(
      updated.companyId,
      {
        scopeType: "agent",
        scopeId: updated.id,
        amount: updated.budgetMonthlyCents,
        windowKind: "calendar_month_utc",
        ...datedChange,
      },
      req.actor.type === "board" ? req.actor.userId ?? "board" : null,
    );

    res.json(updated);
  });

  return router;
}
