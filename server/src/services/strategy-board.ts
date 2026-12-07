import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  goalKpiAlerts,
  goalKpiReadings,
  goals,
  goalWhyRequests,
  issues,
  principalPermissionGrants,
  strategyBoardPacks,
  strategyBoardPeriodNotices,
  strategyBoardSettings,
  type Db,
} from "@greatstone/db";
import {
  buildStrategyBoardAreas,
  buildStrategyBoardKpis,
  buildStrategyBoardOverdueActions,
  buildStrategyBoardWhyDigest,
  countStrategyBoardKpis,
  kpiAlertAction,
  KPI_STATUS_WORDS,
  rankStrategyBoardAttention,
  renderStrategyBoardPackMarkdown,
  STRATEGY_BOARD_TREND_POINTS,
  type CreateStrategyBoardPack,
  type GoalKpiAlert,
  type GoalWhyRequest,
  type GoalWhyRequestStatus,
  type GoalWithProgress,
  type KpiReadingSource,
  type KpiStatus,
  type SetStrategyBoardMembers,
  type StrategyBoardActionTask,
  type StrategyBoardKpiView,
  type StrategyBoardMember,
  type StrategyBoardPack,
  type StrategyBoardPackListItem,
  type StrategyBoardPackSnapshot,
  type StrategyBoardPackStatus,
  type StrategyBoardSummary,
  type StrategyBoardTrendPoint,
  type StrategyBoardViewerRights,
} from "@greatstone/shared";
import { logger } from "../middleware/logger.js";
import { unprocessable } from "../errors.js";
import { isEntitled } from "./entitlements.js";
import { goalService } from "./goals.js";
import { issueService } from "./issues.js";
import { boardPeriodView, chairAlertPeriod, nextBoardPeriod, periodLabel, type StoredBoardPeriod } from "./strategy-board-period.js";

/**
 * Board control panel (GRE-1135): the board summary, slippage alerts to the
 * chair, "Why?" requests and board packs. Every function takes the company
 * id and reads only that company's rows. Callers check the
 * `enableStrategyBoard` switch and who may act.
 */

export const BOARD_MEMBER_PERMISSION = "strategy:board_member";
export const BOARD_CHAIR_PERMISSION = "strategy:board_chair";
const BOARD_PERMISSIONS = [BOARD_MEMBER_PERMISSION, BOARD_CHAIR_PERMISSION];

/** A per-KPI chair task, from before GRE-3472. Open ones still close when their KPI recovers. */
export const KPI_ALERT_ORIGIN_KIND = "strategy_board_kpi_alert";
/** The chair's one "KPIs off course" task per board period (GRE-3472). */
export const CHAIR_ALERT_ORIGIN_KIND = "strategy_board_chair_alert";
/** A KPI owner's one reading-due task per board period (GRE-3472). */
export const READING_DUE_ORIGIN_KIND = "strategy_board_reading_due";
export const WHY_REQUEST_ORIGIN_KIND = "strategy_board_why_request";

/** A person's place on the board, from their membership role and board rights. */
export interface BoardStanding {
  role: string | null;
  /** A viewer with the board member right. */
  isBoardMember: boolean;
  /** Holds the chair right and is a board member or a company owner. */
  isChair: boolean;
}

type WhyRequestRow = typeof goalWhyRequests.$inferSelect;
type AlertRow = typeof goalKpiAlerts.$inferSelect;
type PackRow = typeof strategyBoardPacks.$inferSelect;
type NoticeRow = typeof strategyBoardPeriodNotices.$inferSelect;
type NoticeKind = "reading_due" | "chair_alert";

function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * The KPI's status as the goal page words it ("watch, 12% behind plan"), so a
 * task comment matches what the owner sees when they open the KPI (GRE-7738).
 */
export function kpiStatusWords(s: KpiStatus | null | undefined): string {
  if (!s?.status) return "without a status";
  const word = KPI_STATUS_WORDS[s.status].toLowerCase();
  const detail =
    s.reason === "no_current_reading" ? "no current reading"
    : s.reason === "behind_plan" ? `${s.gapPercent ?? "-"}% behind plan`
    : s.reason === "target_met" ? "target met"
    : s.reason === "deadline_missed" ? "deadline passed"
    : s.reason === "on_track" || s.reason === "plan_below_one" ? "on plan"
    : null;
  return detail ? `${word}, ${detail}` : word;
}

/** "13 Dec 2026", UTC. */
function checkDay(at: Date): string {
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function toWhyRequest(row: WhyRequestRow): GoalWhyRequest {
  return { ...row, status: row.status as GoalWhyRequestStatus };
}

function toAlert(row: AlertRow): GoalKpiAlert {
  const { readingId: _readingId, ...rest } = row;
  return rest;
}

function toPack(row: PackRow): StrategyBoardPack {
  return { ...row, status: row.status as StrategyBoardPackStatus, snapshot: row.snapshot as unknown as StrategyBoardPackSnapshot };
}

/** Who makes a pack: a board member (accepted at once) or the board secretary agent (a draft). */
export type BoardPackMaker = { kind: "user"; userId: string | null } | { kind: "secretary"; agentId: string };

/** The agents a board member may ask, kept on their board member grant as `scope.agentIds` (GRE-1186). */
export function boardAgentIdsFromScope(scope: Record<string, unknown> | null | undefined): string[] {
  const ids = scope?.agentIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

function standingFrom(role: string | null, keys: ReadonlySet<string>): BoardStanding {
  const isBoardMember = role === "viewer" && keys.has(BOARD_MEMBER_PERMISSION);
  const isChair = keys.has(BOARD_CHAIR_PERMISSION) && (isBoardMember || role === "owner");
  return { role, isBoardMember, isChair };
}

/** Board rights of a signed-in person. Owners and admins (the C-suite) act like board members. */
export function boardViewerRights(
  standing: BoardStanding,
  opts: { isOwnerOrAdmin: boolean; isCompanyOwner: boolean },
): StrategyBoardViewerRights {
  const mayAct = standing.isBoardMember || standing.isChair || opts.isOwnerOrAdmin;
  return {
    isBoardMember: standing.isBoardMember,
    isChair: standing.isChair,
    mayAskWhy: mayAct,
    mayMakeBoardPack: mayAct,
    mayManageMembers: opts.isCompanyOwner,
  };
}

export function strategyBoardService(db: Db) {
  const goalsSvc = goalService(db);
  const issuesSvc = issueService(db);

  async function getStanding(companyId: string, userId: string): Promise<BoardStanding> {
    const [membership, grants] = await Promise.all([
      db
        .select({ role: companyMemberships.membershipRole })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.companyId, companyId),
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.principalId, userId),
            eq(companyMemberships.status, "active"),
          ),
        )
        .then((rows) => rows[0] ?? null),
      db
        .select({ key: principalPermissionGrants.permissionKey })
        .from(principalPermissionGrants)
        .where(
          and(
            eq(principalPermissionGrants.companyId, companyId),
            eq(principalPermissionGrants.principalType, "user"),
            eq(principalPermissionGrants.principalId, userId),
            inArray(principalPermissionGrants.permissionKey, BOARD_PERMISSIONS),
          ),
        ),
    ]);
    if (!membership) return { role: null, isBoardMember: false, isChair: false };
    return standingFrom(membership.role, new Set(grants.map((grant) => grant.key)));
  }

  /** The board chair's user id, or null when the board has no chair. */
  async function findChairUserId(companyId: string): Promise<string | null> {
    const holders = await db
      .select({ userId: principalPermissionGrants.principalId })
      .from(principalPermissionGrants)
      .where(
        and(
          eq(principalPermissionGrants.companyId, companyId),
          eq(principalPermissionGrants.principalType, "user"),
          eq(principalPermissionGrants.permissionKey, BOARD_CHAIR_PERMISSION),
        ),
      )
      .orderBy(asc(principalPermissionGrants.createdAt));
    for (const holder of holders) {
      if ((await getStanding(companyId, holder.userId)).isChair) return holder.userId;
    }
    return null;
  }

  async function loadOwnerNames(companyGoals: readonly GoalWithProgress[], tasks: readonly StrategyBoardActionTask[] = []) {
    const userIds = [
      ...new Set([...companyGoals.map((goal) => goal.ownerUserId), ...tasks.map((task) => task.assigneeUserId)].filter((id): id is string => !!id)),
    ];
    const agentIds = [
      ...new Set([...companyGoals.map((goal) => goal.ownerAgentId), ...tasks.map((task) => task.assigneeAgentId)].filter((id): id is string => !!id)),
    ];
    const [userRows, agentRows] = await Promise.all([
      userIds.length ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds)) : [],
      agentIds.length ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds)) : [],
    ]);
    return {
      users: new Map<string, string | null>(userRows.map((row) => [row.id, row.name])),
      agents: new Map<string, string | null>(agentRows.map((row) => [row.id, row.name])),
    };
  }

  /** The meeting's pack: the newest accepted one. Drafts never count. */
  async function latestPackRow(companyId: string): Promise<PackRow | null> {
    return db
      .select()
      .from(strategyBoardPacks)
      .where(and(eq(strategyBoardPacks.companyId, companyId), eq(strategyBoardPacks.status, "accepted")))
      .orderBy(desc(strategyBoardPacks.createdAt), desc(strategyBoardPacks.id))
      .limit(1)
      .then((rows) => rows[0] ?? null);
  }

  /** When the last accepted pack became the meeting's pack; "since the last meeting" starts here. */
  function packAcceptedAt(pack: PackRow | null): Date | null {
    return pack ? pack.acceptedAt ?? pack.createdAt : null;
  }

  /** Open "Why?" requests, and those answered since `since` (every answer when null). */
  async function whyRows(companyId: string, since: Date | null): Promise<WhyRequestRow[]> {
    const answered = since
      ? and(eq(goalWhyRequests.status, "answered"), gte(goalWhyRequests.answeredAt, since))
      : eq(goalWhyRequests.status, "answered");
    return db
      .select()
      .from(goalWhyRequests)
      .where(and(eq(goalWhyRequests.companyId, companyId), or(eq(goalWhyRequests.status, "open"), answered)));
  }

  /** The last few readings of each KPI, oldest first, for the trend sparkline. */
  async function trendsByKpi(companyId: string): Promise<Map<string, StrategyBoardTrendPoint[]>> {
    const ranked = db
      .select({
        goalId: goalKpiReadings.goalId,
        value: goalKpiReadings.value,
        readingDate: goalKpiReadings.readingDate,
        rank: sql<number>`row_number() over (partition by ${goalKpiReadings.goalId} order by ${goalKpiReadings.readingDate} desc, ${goalKpiReadings.createdAt} desc)`.as("rank"),
      })
      .from(goalKpiReadings)
      .where(eq(goalKpiReadings.companyId, companyId))
      .as("ranked");
    const rows = await db
      .select({ goalId: ranked.goalId, value: ranked.value, readingDate: ranked.readingDate })
      .from(ranked)
      .where(lte(ranked.rank, STRATEGY_BOARD_TREND_POINTS))
      .orderBy(asc(ranked.goalId), asc(ranked.readingDate), desc(ranked.rank));
    const out = new Map<string, StrategyBoardTrendPoint[]>();
    for (const row of rows) {
      const points = out.get(row.goalId) ?? [];
      points.push({ readingDate: row.readingDate, value: row.value });
      out.set(row.goalId, points);
    }
    return out;
  }

  /** Open, visible tasks with a due date before `today` (GRE-1188); the builder keeps those on the plan. */
  async function pastDueTasks(companyId: string, today: string): Promise<StrategyBoardActionTask[]> {
    return db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        goalId: issues.goalId,
        dueDate: issues.dueDate,
        assigneeUserId: issues.assigneeUserId,
        assigneeAgentId: issues.assigneeAgentId,
      })
      .from(issues)
      .where(
        and(
          eq(issues.companyId, companyId),
          isNotNull(issues.dueDate),
          lt(issues.dueDate, today),
          notInArray(issues.status, ["done", "cancelled"]),
          isNull(issues.hiddenAt),
        ),
      );
  }

  /** The board's picture of the plan today, compared with the last board pack. */
  async function buildBoard(companyId: string, today = todayIso()) {
    const [companyGoals, dueTasks] = await Promise.all([goalsSvc.listWithProgress(companyId), pastDueTasks(companyId, today)]);
    const [ownerNames, { lastPack, whyRequests }, trendById, unsentAlerts] = await Promise.all([
      loadOwnerNames(companyGoals, dueTasks),
      latestPackRow(companyId).then(async (pack) => ({ lastPack: pack, whyRequests: await whyRows(companyId, packAcceptedAt(pack)) })),
      trendsByKpi(companyId),
      db
        .select({ id: goalKpiAlerts.id })
        .from(goalKpiAlerts)
        .where(and(eq(goalKpiAlerts.companyId, companyId), isNull(goalKpiAlerts.clearedAt), isNull(goalKpiAlerts.recipientUserId)))
        .then((rows) => rows.length),
    ]);
    const statusById = new Map<string, KpiStatus>();
    const latestReadingById = new Map<string, { readingDate: string; source: KpiReadingSource }>();
    const rollup = new Map(companyGoals.map((goal) => [goal.id, goal.ragRollup]));
    for (const goal of companyGoals) {
      if (goal.kpiStatus) statusById.set(goal.id, goal.kpiStatus);
      if (goal.latestReading) latestReadingById.set(goal.id, { readingDate: goal.latestReading.readingDate, source: goal.latestReading.source });
    }
    const openWhy = new Map<string, number>();
    for (const row of whyRequests) {
      if (row.status === "open") openWhy.set(row.goalId, (openWhy.get(row.goalId) ?? 0) + 1);
    }
    const lastSnapshot = lastPack ? toPack(lastPack).snapshot : null;
    const snapshotById = lastSnapshot
      ? new Map(lastSnapshot.kpis.map((kpi) => [kpi.goalId, { status: kpi.status, latestValue: kpi.latestValue }]))
      : null;
    const kpis = buildStrategyBoardKpis({
      goals: companyGoals,
      statusById,
      latestReadingById,
      snapshotById,
      openWhyById: openWhy,
      trendById,
      ownerNames,
      today,
    });
    return {
      kpis,
      overdueActions: buildStrategyBoardOverdueActions({ goals: companyGoals, tasks: dueTasks, ownerNames, today }),
      areas: buildStrategyBoardAreas(companyGoals, rollup, ownerNames),
      lastPack,
      whyRequests,
      unsentAlerts,
      ownerNames,
    };
  }

  async function summary(companyId: string, viewer: StrategyBoardViewerRights): Promise<StrategyBoardSummary> {
    const today = todayIso();
    const [board, chairUserId, nextMeetingDate, period] = await Promise.all([
      buildBoard(companyId, today),
      findChairUserId(companyId),
      db
        .select({ date: strategyBoardSettings.nextMeetingDate })
        .from(strategyBoardSettings)
        .where(eq(strategyBoardSettings.companyId, companyId))
        .then((rows) => rows[0]?.date ?? null),
      loadPeriod(companyId),
    ]);
    return {
      companyId,
      asOf: today,
      lastSnapshot: board.lastPack
        ? {
            packId: board.lastPack.id,
            title: board.lastPack.title,
            periodStart: board.lastPack.periodStart,
            periodEnd: board.lastPack.periodEnd,
            createdAt: board.lastPack.createdAt,
          }
        : null,
      counts: countStrategyBoardKpis(board.kpis),
      attention: rankStrategyBoardAttention(board.kpis),
      areas: board.areas,
      overdueActions: board.overdueActions,
      changes: board.lastPack ? board.kpis.filter((kpi) => kpi.changedSinceSnapshot) : [],
      kpis: board.kpis,
      unsentAlerts: board.unsentAlerts,
      hasChair: chairUserId != null,
      nextMeetingDate,
      period: boardPeriodView(period, today),
      whyRequests: buildStrategyBoardWhyDigest({
        requests: board.whyRequests,
        kpis: board.kpis,
        ownerNames: board.ownerNames,
        since: packAcceptedAt(board.lastPack),
        now: new Date(),
      }),
      viewer,
    };
  }

  /** One KPI as the board sees it, for the KPI page. */
  async function kpiView(companyId: string, goalId: string, viewer: StrategyBoardViewerRights): Promise<StrategyBoardKpiView> {
    const board = await buildBoard(companyId);
    return { kpi: board.kpis.find((kpi) => kpi.goalId === goalId) ?? null, viewer };
  }

  async function companyLink(companyId: string) {
    const company = await db
      .select({ name: companies.name, issuePrefix: companies.issuePrefix })
      .from(companies)
      .where(eq(companies.id, companyId))
      .then((rows) => rows[0] ?? null);
    return { name: company?.name ?? "Company", prefix: company?.issuePrefix ?? null };
  }

  function goalHref(prefix: string | null, goalId: string) {
    return prefix ? `/${prefix}/goals/${goalId}` : `/goals/${goalId}`;
  }

  async function closeIssue(issueId: string | null, comment: string) {
    if (!issueId) return;
    try {
      await issuesSvc.addComment(issueId, comment, {});
      await issuesSvc.update(issueId, { status: "done" });
    } catch (err) {
      logger.warn({ err, issueId }, "strategy board: could not close a board task");
    }
  }

  async function loadPeriod(companyId: string): Promise<StoredBoardPeriod> {
    const row = await db
      .select({ periodStart: strategyBoardSettings.periodStart, periodEnd: strategyBoardSettings.periodEnd, periodMonths: strategyBoardSettings.periodMonths })
      .from(strategyBoardSettings)
      .where(eq(strategyBoardSettings.companyId, companyId))
      .then((rows) => rows[0] ?? null);
    return { periodStart: row?.periodStart ?? null, periodEnd: row?.periodEnd ?? null, periodMonths: row?.periodMonths ?? null };
  }

  /**
   * Claims the period's notice for one recipient. Only the writer whose insert
   * wins gets the row back and makes the task, so two sweeps make one task.
   */
  async function claimNotice(
    companyId: string,
    period: { start: string; end: string },
    kind: NoticeKind,
    recipientKey: string,
    goalIds: string[] | null = null,
  ): Promise<NoticeRow | null> {
    const [row] = await db
      .insert(strategyBoardPeriodNotices)
      .values({ companyId, periodStart: period.start, periodEnd: period.end, kind, recipientKey, goalIds })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  function spellLine(spell: AlertRow, kpi: GoalWithProgress | undefined, prefix: string | null): string {
    const title = kpi?.title ?? "A KPI";
    if (spell.clearedAt) return `- ~~${title}~~: back on course on ${todayIso(spell.clearedAt)}.`;
    const s = kpi?.kpiStatus;
    const unit = kpi?.unit ? ` ${kpi.unit}` : "";
    const red = s?.status === "red";
    const gap = red ? s.gapPercent : spell.gapPercent;
    const latest = red ? s.latestValue : spell.latestValue;
    const detail =
      red && s.reason === "deadline_missed"
        ? `deadline passed, ${latest}${unit} against a target of ${s.plannedValue}${unit}`
        : `${gap ?? "-"}% behind plan, latest ${latest ?? "-"}${unit}${red && s.latestDate ? ` on ${s.latestDate}` : ""}`;
    return `- **[${title}](${goalHref(prefix, spell.goalId)})**: ${detail}.`;
  }

  function chairTaskDescription(period: { start: string; end: string }, spells: AlertRow[], byGoal: Map<string, GoalWithProgress>, prefix: string | null) {
    const ordered = [...spells].sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
    return [
      `These KPIs went off course in the board period ${periodLabel(period)}:`,
      "",
      ...ordered.map((spell) => spellLine(spell, byGoal.get(spell.goalId), prefix)),
      "",
      "Open a KPI to see its readings and their source, or ask the owner \"Why?\" from the board control panel.",
      "",
      "This list updates when another KPI turns red or one recovers. The task closes by itself when no KPI on it is red.",
    ].join("\n");
  }

  /**
   * GRE-3472: one chair task per board period lists every red KPI. Links open
   * spells to the current period's task (new red KPIs, and those still red
   * when the period rolled over), keeps the list up to date and closes chair
   * tasks with no red KPI left. Per-KPI tasks from before stay as they are.
   */
  async function syncChairTask(companyId: string, byGoal: Map<string, GoalWithProgress>, today: string) {
    const notices = await db
      .select()
      .from(strategyBoardPeriodNotices)
      .where(and(eq(strategyBoardPeriodNotices.companyId, companyId), eq(strategyBoardPeriodNotices.kind, "chair_alert")));
    const chairIssueIds = notices.map((notice) => notice.issueId).filter((id): id is string => !!id);
    const chairUserId = await findChairUserId(companyId);
    const period = chairAlertPeriod(await loadPeriod(companyId), today);
    const link = await companyLink(companyId);
    let taskId: string | null = null;
    if (chairUserId) {
      const recipientKey = `user:${chairUserId}`;
      const current = notices.find((notice) => notice.periodEnd === period.end && notice.recipientKey === recipientKey) ?? null;
      const waiting = await db
        .select({ id: goalKpiAlerts.id })
        .from(goalKpiAlerts)
        .where(
          and(
            eq(goalKpiAlerts.companyId, companyId),
            isNull(goalKpiAlerts.clearedAt),
            isNotNull(goalKpiAlerts.recipientUserId),
            or(isNull(goalKpiAlerts.alertIssueId), chairIssueIds.length ? inArray(goalKpiAlerts.alertIssueId, chairIssueIds) : sql`false`),
          ),
        );
      const pending = waiting.length > 0;
      let created = false;
      if (current?.issueId) {
        taskId = current.issueId;
      } else if (!current && pending) {
        const claimed = await claimNotice(companyId, period, "chair_alert", recipientKey);
        // Another sweep claimed the period first: it makes the task and links these spells.
        if (claimed) {
          const issue = await issuesSvc.create(companyId, {
            title: `KPIs off course: ${periodLabel(period)}`,
            description: chairTaskDescription(period, [], byGoal, link.prefix),
            status: "todo",
            priority: "high",
            assigneeUserId: chairUserId,
            originKind: CHAIR_ALERT_ORIGIN_KIND,
            originId: claimed.id,
          });
          await db.update(strategyBoardPeriodNotices).set({ issueId: issue.id }).where(eq(strategyBoardPeriodNotices.id, claimed.id));
          taskId = issue.id;
          created = true;
        }
      }
      if (taskId) {
        // One statement, after the task id is stored: a spell another writer
        // opened meanwhile is linked here or by that writer's own sync.
        const otherChairTasks = chairIssueIds.filter((id) => id !== taskId);
        const linked = await db
          .update(goalKpiAlerts)
          .set({ alertIssueId: taskId, recipientUserId: chairUserId })
          .where(
            and(
              eq(goalKpiAlerts.companyId, companyId),
              isNull(goalKpiAlerts.clearedAt),
              isNotNull(goalKpiAlerts.recipientUserId),
              or(isNull(goalKpiAlerts.alertIssueId), otherChairTasks.length ? inArray(goalKpiAlerts.alertIssueId, otherChairTasks) : sql`false`),
            ),
          )
          .returning();
        const spells = await db.select().from(goalKpiAlerts).where(eq(goalKpiAlerts.alertIssueId, taskId));
        const task = await issuesSvc.getById(taskId);
        const description = chairTaskDescription(period, spells, byGoal, link.prefix);
        const reopen = linked.length > 0 && !created && (task?.status === "done" || task?.status === "cancelled");
        if (task && (task.description !== description || reopen)) {
          await issuesSvc.update(taskId, { description, ...(reopen ? { status: "todo" } : {}) });
        }
        if (linked.length > 0 && !created) {
          const titles = linked.map((spell) => byGoal.get(spell.goalId)?.title ?? "A KPI");
          await issuesSvc
            .addComment(taskId, `Now also off course: ${titles.join(", ")}. The list above is updated.`, {})
            .catch((err: unknown) => logger.warn({ err, issueId: taskId }, "strategy board: could not comment on the chair task"));
        }
      }
    }
    // Close every chair task with no red KPI left on it.
    const openTasks = await db
      .select({ id: issues.id })
      .from(issues)
      .where(
        and(
          eq(issues.companyId, companyId),
          eq(issues.originKind, CHAIR_ALERT_ORIGIN_KIND),
          notInArray(issues.status, ["done", "cancelled"]),
        ),
      );
    for (const task of openTasks) {
      const stillRed = await db
        .select({ id: goalKpiAlerts.id })
        .from(goalKpiAlerts)
        .where(and(eq(goalKpiAlerts.alertIssueId, task.id), isNull(goalKpiAlerts.clearedAt)))
        .limit(1);
      if (stillRed.length) continue;
      await closeIssue(
        task.id,
        task.id === taskId ? "No KPI on this list is red now." : "This board period has ended. Any KPI still red is on the next period's task.",
      );
    }
  }

  /**
   * Opens or clears KPI red spells for the company (or only `goalIds`). The
   * open-spell unique index means one spell per red state, even when two
   * writes race. Since GRE-3472 a spell makes no task of its own: the chair's
   * one task for the board period lists every red KPI.
   */
  async function evaluateAlerts(companyId: string, opts: { goalIds?: string[]; readingId?: string | null; today?: string } = {}) {
    const today = opts.today ?? todayIso();
    const companyGoals = await goalsSvc.listWithProgress(companyId);
    const byGoal = new Map(companyGoals.map((goal) => [goal.id, goal]));
    const kpis = companyGoals.filter(
      (goal) => goal.kind === "kpi" && goal.status !== "cancelled" && (!opts.goalIds || opts.goalIds.includes(goal.id)),
    );
    if (kpis.length === 0) return { opened: 0, cleared: 0 };
    const openRows = await db
      .select()
      .from(goalKpiAlerts)
      .where(and(eq(goalKpiAlerts.companyId, companyId), isNull(goalKpiAlerts.clearedAt), inArray(goalKpiAlerts.goalId, kpis.map((kpi) => kpi.id))));
    const openByGoal = new Map(openRows.map((row) => [row.goalId, row]));
    let opened = 0;
    let cleared = 0;
    let chair: { userId: string | null } | null = null;
    for (const kpi of kpis) {
      const open = openByGoal.get(kpi.id) ?? null;
      const status = kpi.kpiStatus?.status ?? null;
      const action = kpiAlertAction(status, open != null, kpi.kpiStatus?.reason);
      if (action === "open") {
        chair ??= { userId: await findChairUserId(companyId) };
        const [row] = await db
          .insert(goalKpiAlerts)
          .values({
            companyId,
            goalId: kpi.id,
            readingId: opts.readingId ?? null,
            recipientUserId: chair.userId,
            gapPercent: kpi.kpiStatus?.gapPercent ?? null,
            latestValue: kpi.kpiStatus?.latestValue ?? null,
          })
          .onConflictDoNothing()
          .returning();
        // Another write opened this spell first.
        if (!row) continue;
        opened += 1;
        if (!chair.userId) logger.warn({ companyId, goalId: kpi.id }, "strategy board: KPI turned red but the board has no chair to alert");
      } else if (action === "clear" && open) {
        await db.update(goalKpiAlerts).set({ clearedAt: new Date() }).where(eq(goalKpiAlerts.id, open.id));
        cleared += 1;
        if (open.alertIssueId) {
          const task = await db
            .select({
              originKind: issues.originKind,
              status: issues.status,
              assigneeAgentId: issues.assigneeAgentId,
              assigneeUserId: issues.assigneeUserId,
              monitorNextCheckAt: issues.monitorNextCheckAt,
              monitorScheduledBy: issues.monitorScheduledBy,
            })
            .from(issues)
            .where(eq(issues.id, open.alertIssueId))
            .then((rows) => rows[0]);
          if (task?.originKind === KPI_ALERT_ORIGIN_KIND) {
            const now = kpiStatusWords(kpi.kpiStatus);
            // GRE-7738: a dated check the owner set stays; closing would drop it silently.
            const ownerCheck =
              task.monitorScheduledBy === "assignee" &&
              (task.assigneeAgentId || task.assigneeUserId) &&
              task.monitorNextCheckAt &&
              task.monitorNextCheckAt.getTime() > Date.now()
                ? task.monitorNextCheckAt
                : null;
            if (!ownerCheck) {
              await closeIssue(open.alertIssueId, `The KPI is no longer red (now ${now}).`);
            } else if (task.status !== "done" && task.status !== "cancelled") {
              await issuesSvc
                .addComment(open.alertIssueId, `The KPI is no longer red (now ${now}); your check on ${checkDay(ownerCheck)} stays.`, {})
                .catch((err: unknown) => logger.warn({ err, issueId: open.alertIssueId }, "strategy board: could not comment on a KPI alert task"));
            }
          }
        }
      }
    }
    // A full sweep syncs even with no change: it carries red KPIs into a new period.
    if (opened || cleared || !opts.goalIds) await syncChairTask(companyId, byGoal, today);
    return { opened, cleared };
  }

  function readingTaskDescription(period: { start: string; end: string }, kpis: GoalWithProgress[], prefix: string | null) {
    return [
      `The board period ${periodLabel(period)} has ended. These KPIs you own have no reading dated inside it:`,
      "",
      ...kpis.map((kpi) => `- [${kpi.title}](${goalHref(prefix, kpi.id)})${kpi.latestReading ? `: last reading ${kpi.latestReading.readingDate}` : ": no reading yet"}`),
      "",
      `Add a reading dated between ${period.start} and ${period.end} on each KPI page, or with \`POST /api/goals/<goal id>/readings\` and \`{ "value": ..., "readingDate": "${period.end}" }\`.`,
      "",
      "This task closes by itself when every KPI above has a reading for the period.",
    ].join("\n");
  }

  /** Goal ids among `goalIds` with a reading dated inside the period. */
  async function goalsWithReading(companyId: string, goalIds: string[], period: { start: string; end: string }): Promise<Set<string>> {
    if (goalIds.length === 0) return new Set();
    const rows = await db
      .selectDistinct({ goalId: goalKpiReadings.goalId })
      .from(goalKpiReadings)
      .where(
        and(
          eq(goalKpiReadings.companyId, companyId),
          inArray(goalKpiReadings.goalId, goalIds),
          gte(goalKpiReadings.readingDate, period.start),
          lte(goalKpiReadings.readingDate, period.end),
        ),
      );
    return new Set(rows.map((row) => row.goalId));
  }

  /**
   * GRE-3472: from the period's last day until it rolls over, each KPI owner
   * gets one task listing their live KPIs with no reading in the period. Open
   * reading tasks close when every listed KPI has a reading.
   */
  async function runReadingReminders(companyId: string, stored: StoredBoardPeriod, companyGoals: GoalWithProgress[], today: string) {
    let created = 0;
    if (stored.periodStart && stored.periodEnd && today >= stored.periodEnd) {
      const period = { start: stored.periodStart, end: stored.periodEnd };
      const live = companyGoals.filter(
        (goal) => goal.kind === "kpi" && (goal.status === "active" || goal.status === "planned") && (goal.ownerUserId || goal.ownerAgentId),
      );
      const read = await goalsWithReading(companyId, live.map((goal) => goal.id), period);
      const byOwner = new Map<string, GoalWithProgress[]>();
      for (const goal of live) {
        if (read.has(goal.id)) continue;
        const key = goal.ownerUserId ? `user:${goal.ownerUserId}` : `agent:${goal.ownerAgentId}`;
        byOwner.set(key, [...(byOwner.get(key) ?? []), goal]);
      }
      const link = byOwner.size ? await companyLink(companyId) : null;
      for (const [recipientKey, owned] of byOwner) {
        owned.sort((a, b) => a.title.localeCompare(b.title));
        const claimed = await claimNotice(companyId, period, "reading_due", recipientKey, owned.map((goal) => goal.id));
        if (!claimed) continue;
        const [ownerKind, ownerId] = recipientKey.split(":") as ["user" | "agent", string];
        const issue = await issuesSvc.create(companyId, {
          title: `Readings due for ${periodLabel(period)}: ${owned.length === 1 ? owned[0].title : `${owned.length} KPIs`}`,
          description: readingTaskDescription(period, owned, link!.prefix),
          status: "todo",
          priority: "medium",
          assigneeUserId: ownerKind === "user" ? ownerId : null,
          assigneeAgentId: ownerKind === "agent" ? ownerId : null,
          originKind: READING_DUE_ORIGIN_KIND,
          originId: claimed.id,
        });
        await db.update(strategyBoardPeriodNotices).set({ issueId: issue.id }).where(eq(strategyBoardPeriodNotices.id, claimed.id));
        created += 1;
      }
    }
    // Close reading tasks whose KPIs all have a reading in their period now.
    const open = await db
      .select({ notice: strategyBoardPeriodNotices })
      .from(strategyBoardPeriodNotices)
      .innerJoin(issues, eq(issues.id, strategyBoardPeriodNotices.issueId))
      .where(
        and(
          eq(strategyBoardPeriodNotices.companyId, companyId),
          eq(strategyBoardPeriodNotices.kind, "reading_due"),
          notInArray(issues.status, ["done", "cancelled"]),
        ),
      );
    const liveIds = new Set(companyGoals.filter((goal) => goal.kind === "kpi" && goal.status !== "cancelled").map((goal) => goal.id));
    let closed = 0;
    for (const { notice } of open) {
      const listed = (notice.goalIds ?? []).filter((id) => liveIds.has(id));
      const read = await goalsWithReading(companyId, listed, { start: notice.periodStart, end: notice.periodEnd });
      if (listed.some((id) => !read.has(id))) continue;
      await closeIssue(notice.issueId, "Every KPI on this list has a reading for the period now.");
      closed += 1;
    }
    return { created, closed };
  }

  /**
   * The board's daily period work (GRE-3472), safe to run often: reading
   * tasks for an ended period, the rollover to the next period (a conditional
   * update, so two sweeps roll over once), then the KPI alerts, which carry
   * still-red KPIs into the new period's chair task.
   */
  async function runPeriodSweep(companyId: string, today = todayIso()) {
    const stored = await loadPeriod(companyId);
    const companyGoals = await goalsSvc.listWithProgress(companyId);
    const readings = await runReadingReminders(companyId, stored, companyGoals, today);
    const next = nextBoardPeriod(stored, today);
    let rolledOver = false;
    if (next) {
      const rows = await db
        .update(strategyBoardSettings)
        .set({ periodStart: next.start, periodEnd: next.end, updatedAt: new Date() })
        .where(and(eq(strategyBoardSettings.companyId, companyId), eq(strategyBoardSettings.periodEnd, stored.periodEnd!)))
        .returning({ companyId: strategyBoardSettings.companyId });
      rolledOver = rows.length > 0;
    }
    const alerts = await evaluateAlerts(companyId, { today });
    return { ...readings, rolledOver, ...alerts };
  }

  async function listAlerts(companyId: string): Promise<GoalKpiAlert[]> {
    return db
      .select()
      .from(goalKpiAlerts)
      .where(eq(goalKpiAlerts.companyId, companyId))
      .orderBy(desc(goalKpiAlerts.openedAt))
      .limit(200)
      .then((rows) => rows.map(toAlert));
  }

  async function createWhyRequest(
    goal: Pick<typeof goals.$inferSelect, "id" | "companyId" | "title" | "kind" | "ownerUserId" | "ownerAgentId">,
    question: string,
    askedByUserId: string,
  ): Promise<GoalWhyRequest> {
    if (goal.kind !== "kpi") throw unprocessable("\"Why?\" requests can only be sent on a KPI");
    if (!goal.ownerUserId && !goal.ownerAgentId) {
      throw unprocessable("This KPI has no owner to answer. Ask an owner or admin to set one first.", { code: "kpi_has_no_owner" });
    }
    const [row] = await db
      .insert(goalWhyRequests)
      .values({
        companyId: goal.companyId,
        goalId: goal.id,
        question,
        askedByUserId,
        ownerUserId: goal.ownerUserId,
        ownerAgentId: goal.ownerUserId ? null : goal.ownerAgentId,
      })
      .returning();
    const link = await companyLink(goal.companyId);
    // The owner's task, so the request lands in their inbox (a person) or
    // their queue (an agent). It is not a run: an agent takes it up on its
    // next heartbeat.
    const issue = await issuesSvc.create(goal.companyId, {
      title: `The board asks why: ${goal.title}`,
      description: [
        `A board member asks you to explain the slippage on **${goal.title}**:`,
        "",
        `> ${question.replace(/\r?\n/g, "\n> ")}`,
        "",
        `Answer on the [KPI page](${goalHref(link.prefix, goal.id)}) under "Why? requests", or with \`POST /api/why-requests/${row.id}/answer\` and \`{ "answer": "..." }\`.`,
        "Your answer is logged on the KPI and goes into the next board pack. This task closes when you answer.",
      ].join("\n"),
      status: "todo",
      priority: "high",
      assigneeUserId: goal.ownerUserId ?? null,
      assigneeAgentId: goal.ownerUserId ? null : goal.ownerAgentId,
      goalId: goal.id,
      originKind: WHY_REQUEST_ORIGIN_KIND,
      originId: row.id,
    });
    const [updated] = await db
      .update(goalWhyRequests)
      .set({ ownerIssueId: issue.id })
      .where(eq(goalWhyRequests.id, row.id))
      .returning();
    return toWhyRequest(updated);
  }

  async function answerWhyRequest(
    request: GoalWhyRequest,
    answer: string,
    by: { userId: string | null; agentId: string | null },
  ): Promise<GoalWhyRequest | null> {
    const [row] = await db
      .update(goalWhyRequests)
      .set({ status: "answered", answer, answeredByUserId: by.userId, answeredByAgentId: by.agentId, answeredAt: new Date() })
      .where(and(eq(goalWhyRequests.id, request.id), eq(goalWhyRequests.status, "open")))
      .returning();
    if (!row) return null;
    await closeIssue(row.ownerIssueId, `Answered:\n\n> ${answer.replace(/\r?\n/g, "\n> ")}`);
    return toWhyRequest(row);
  }

  async function createPack(companyId: string, input: CreateStrategyBoardPack, maker: BoardPackMaker): Promise<StrategyBoardPack> {
    const today = todayIso();
    const board = await buildBoard(companyId, today);
    const kpiIds = board.kpis.map((kpi) => kpi.goalId);
    const periodEndExclusive = new Date(`${input.periodEnd}T00:00:00Z`);
    periodEndExclusive.setUTCDate(periodEndExclusive.getUTCDate() + 1);
    const periodStartAt = new Date(`${input.periodStart}T00:00:00Z`);
    const [company, readings, whyRows] = await Promise.all([
      companyLink(companyId),
      kpiIds.length
        ? db
            .select()
            .from(goalKpiReadings)
            .where(
              and(
                eq(goalKpiReadings.companyId, companyId),
                inArray(goalKpiReadings.goalId, kpiIds),
                gte(goalKpiReadings.readingDate, input.periodStart),
                lte(goalKpiReadings.readingDate, input.periodEnd),
              ),
            )
            .orderBy(asc(goalKpiReadings.goalId), desc(goalKpiReadings.readingDate), desc(goalKpiReadings.createdAt))
        : [],
      db
        .select()
        .from(goalWhyRequests)
        .where(
          and(
            eq(goalWhyRequests.companyId, companyId),
            or(
              and(gte(goalWhyRequests.createdAt, periodStartAt), lt(goalWhyRequests.createdAt, periodEndExclusive)),
              and(gte(goalWhyRequests.answeredAt, periodStartAt), lt(goalWhyRequests.answeredAt, periodEndExclusive)),
            ),
          ),
        )
        .orderBy(asc(goalWhyRequests.createdAt)),
    ]);
    const kpiOwner = new Map(board.kpis.map((kpi) => [kpi.goalId, kpi.owner]));
    const title = input.title ?? `Board pack ${input.periodStart} to ${input.periodEnd}`;
    const snapshot: StrategyBoardPackSnapshot = {
      version: 1,
      companyName: company.name,
      title,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      asOf: today,
      counts: countStrategyBoardKpis(board.kpis),
      areas: board.areas,
      kpis: board.kpis,
      attention: rankStrategyBoardAttention(board.kpis),
      overdueActions: board.overdueActions,
      readings: readings.map((reading) => ({
        goalId: reading.goalId,
        value: reading.value,
        readingDate: reading.readingDate,
        source: reading.source as KpiReadingSource,
        note: reading.note,
      })),
      whyRequests: whyRows
        .filter((row) => kpiOwner.has(row.goalId))
        .map((row) => {
          const owner = row.ownerUserId
            ? { name: board.ownerNames.users.get(row.ownerUserId) ?? null }
            : row.ownerAgentId
              ? { name: board.ownerNames.agents.get(row.ownerAgentId) ?? kpiOwner.get(row.goalId)?.name ?? null }
              : null;
          return {
            goalId: row.goalId,
            question: row.question,
            status: row.status as GoalWhyRequestStatus,
            answer: row.answer,
            askedAt: row.createdAt.toISOString(),
            answeredAt: row.answeredAt?.toISOString() ?? null,
            ownerName: owner?.name ?? null,
          };
        }),
    };
    const [row] = await db
      .insert(strategyBoardPacks)
      .values({
        companyId,
        title,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        ...(maker.kind === "secretary"
          ? { status: "draft", createdByUserId: null, createdByAgentId: maker.agentId }
          : { status: "accepted", createdByUserId: maker.userId, acceptedByUserId: maker.userId, acceptedAt: new Date() }),
        snapshot: JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>,
        body: renderStrategyBoardPackMarkdown(snapshot),
      })
      .returning();
    return toPack(row);
  }

  /** A board member accepts a draft. Null when the pack is not a draft any more. */
  async function acceptPack(packId: string, userId: string | null): Promise<StrategyBoardPack | null> {
    const [row] = await db
      .update(strategyBoardPacks)
      .set({ status: "accepted", acceptedByUserId: userId, acceptedAt: new Date() })
      .where(and(eq(strategyBoardPacks.id, packId), eq(strategyBoardPacks.status, "draft")))
      .returning();
    return row ? toPack(row) : null;
  }

  async function listMembers(companyId: string): Promise<StrategyBoardMember[]> {
    const memberships = await db
      .select({ userId: companyMemberships.principalId, role: companyMemberships.membershipRole, name: authUsers.name, email: authUsers.email })
      .from(companyMemberships)
      .leftJoin(authUsers, eq(authUsers.id, companyMemberships.principalId))
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
        ),
      )
      .orderBy(asc(companyMemberships.createdAt));
    const grants = await db
      .select({ userId: principalPermissionGrants.principalId, key: principalPermissionGrants.permissionKey, scope: principalPermissionGrants.scope })
      .from(principalPermissionGrants)
      .where(
        and(
          eq(principalPermissionGrants.companyId, companyId),
          eq(principalPermissionGrants.principalType, "user"),
          inArray(principalPermissionGrants.permissionKey, BOARD_PERMISSIONS),
        ),
      );
    const keysByUser = new Map<string, Set<string>>();
    const agentIdsByUser = new Map<string, string[]>();
    for (const grant of grants) {
      const keys = keysByUser.get(grant.userId) ?? new Set<string>();
      keys.add(grant.key);
      keysByUser.set(grant.userId, keys);
      if (grant.key === BOARD_MEMBER_PERMISSION) agentIdsByUser.set(grant.userId, boardAgentIdsFromScope(grant.scope));
    }
    return memberships.map((member) => {
      const standing = standingFrom(member.role, keysByUser.get(member.userId) ?? new Set());
      return {
        userId: member.userId,
        name: member.name ?? null,
        email: member.email ?? null,
        role: member.role ?? "operator",
        isBoardMember: standing.isBoardMember,
        isChair: standing.isChair,
        agentIds: standing.isBoardMember ? agentIdsByUser.get(member.userId) ?? [] : [],
      };
    });
  }

  /**
   * Replaces the board: listed viewers become board members, the one marked
   * chair also gets the chair right. A company owner may be listed only as the
   * chair (owners are on the board already). Other roles are refused, so a
   * board member is always read-only outside the board actions.
   */
  async function setMembers(companyId: string, input: SetStrategyBoardMembers, grantedByUserId: string | null) {
    const members = await listMembers(companyId);
    const byId = new Map(members.map((member) => [member.userId, member]));
    for (const entry of input.members) {
      const member = byId.get(entry.userId);
      if (!member) throw unprocessable("Only active company members can sit on the board", { code: "board_member_not_found", userId: entry.userId });
      if (member.role === "owner" && !entry.chair) {
        throw unprocessable("Company owners are on the board already; list an owner only to make them chair", { code: "board_owner_not_chair", userId: entry.userId });
      }
      if (member.role !== "viewer" && member.role !== "owner") {
        throw unprocessable(
          "A board member must have the Viewer role, so they cannot edit goals, run agents or change settings. Change their role to Viewer first.",
          { code: "board_member_must_be_viewer", userId: entry.userId },
        );
      }
    }
    const keptScope = new Map(members.filter((member) => member.isBoardMember).map((member) => [member.userId, member.agentIds]));
    await db.transaction(async (tx) => {
      await tx
        .delete(principalPermissionGrants)
        .where(
          and(
            eq(principalPermissionGrants.companyId, companyId),
            eq(principalPermissionGrants.principalType, "user"),
            inArray(principalPermissionGrants.permissionKey, BOARD_PERMISSIONS),
          ),
        );
      const rows = input.members.flatMap((entry) => {
        const role = byId.get(entry.userId)!.role;
        const keys = [
          ...(role === "viewer" ? [BOARD_MEMBER_PERMISSION] : []),
          ...(entry.chair ? [BOARD_CHAIR_PERMISSION] : []),
        ];
        // A member who stays on the board keeps the agents they may ask (GRE-1186).
        const agentIds = keptScope.get(entry.userId) ?? [];
        return keys.map((permissionKey) => ({
          companyId,
          principalType: "user",
          principalId: entry.userId,
          permissionKey,
          scope: permissionKey === BOARD_MEMBER_PERMISSION && agentIds.length ? { agentIds } : null,
          grantedByUserId,
        }));
      });
      if (rows.length) await tx.insert(principalPermissionGrants).values(rows);
    });
    return listMembers(companyId);
  }

  return {
    getStanding,
    findChairUserId,
    buildBoard,
    companyLink,
    summary,
    kpiView,
    evaluateAlerts,
    runPeriodSweep,
    loadPeriod,
    listAlerts,
    createWhyRequest,
    answerWhyRequest,
    getWhyRequest: (id: string) =>
      db
        .select()
        .from(goalWhyRequests)
        .where(eq(goalWhyRequests.id, id))
        .then((rows) => (rows[0] ? toWhyRequest(rows[0]) : null)),
    listWhyRequests: (goalId: string) =>
      db
        .select()
        .from(goalWhyRequests)
        .where(eq(goalWhyRequests.goalId, goalId))
        .orderBy(desc(goalWhyRequests.createdAt), desc(goalWhyRequests.id))
        .then((rows) => rows.map(toWhyRequest)),
    createPack,
    acceptPack,
    listPacks: (companyId: string): Promise<StrategyBoardPackListItem[]> =>
      db
        .select({
          id: strategyBoardPacks.id,
          companyId: strategyBoardPacks.companyId,
          title: strategyBoardPacks.title,
          periodStart: strategyBoardPacks.periodStart,
          periodEnd: strategyBoardPacks.periodEnd,
          status: strategyBoardPacks.status,
          createdByUserId: strategyBoardPacks.createdByUserId,
          createdByAgentId: strategyBoardPacks.createdByAgentId,
          acceptedByUserId: strategyBoardPacks.acceptedByUserId,
          acceptedAt: strategyBoardPacks.acceptedAt,
          createdAt: strategyBoardPacks.createdAt,
        })
        .from(strategyBoardPacks)
        .where(eq(strategyBoardPacks.companyId, companyId))
        .orderBy(desc(strategyBoardPacks.createdAt), desc(strategyBoardPacks.id))
        .then((rows) => rows.map((row) => ({ ...row, status: row.status as StrategyBoardPackStatus }))),
    getPack: (id: string) =>
      db
        .select()
        .from(strategyBoardPacks)
        .where(eq(strategyBoardPacks.id, id))
        .then((rows) => (rows[0] ? toPack(rows[0]) : null)),
    listMembers,
    setMembers,
  };
}

const ALERT_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
let lastAlertSweepAt = 0;

/**
 * Hourly: a KPI can turn red with no new reading (its deadline passes), so
 * every company's KPIs are checked once an hour while the switch is on. The
 * same sweep does the board period work (GRE-3472); it is safe to repeat, so
 * the daily rollover and reading tasks happen on the first sweep of the day.
 */
export async function runScheduledStrategyBoardAlerts(db: Db, now = Date.now()) {
  if (now - lastAlertSweepAt < ALERT_SWEEP_INTERVAL_MS) return;
  lastAlertSweepAt = now;
  if (!(await isEntitled(db, "enableStrategyBoard"))) return;
  const companyRows = await db.selectDistinct({ companyId: goals.companyId }).from(goals).where(eq(goals.kind, "kpi"));
  const svc = strategyBoardService(db);
  for (const { companyId } of companyRows) {
    try {
      await svc.runPeriodSweep(companyId, new Date(now).toISOString().slice(0, 10));
    } catch (err) {
      logger.error({ err, companyId }, "strategy board: KPI alert sweep failed for a company");
    }
  }
}

