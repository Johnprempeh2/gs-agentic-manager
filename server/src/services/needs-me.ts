import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { inboxDismissals, issues, issueThreadInteractions } from "@greatstone/db";
import type { NeedsMe, NeedsMeBlockingTask, NeedsMeExpiredCard, NeedsMeOverdueWait } from "@greatstone/shared";
import type { AttentionServiceOptions } from "./attention.js";
import { viewerPrincipalUserIds } from "./board-identity.js";
import { decisionsFeedService } from "./decisions-feed.js";
import { executionIssueCondition } from "./issue-visibility.js";
import { subscribeAllCompanyLiveEvents } from "./live-events.js";
import { isReleaseTask } from "./release-task.js";
import {
  humanWaitAgeMs,
  humanWaitRecheckCutoff,
  isHumanWaitOwnedBy,
  isOverdueHumanWait,
} from "./recovery/human-wait-deadline.js";

const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];
/** How far back an expired question still shows in Needs you. */
const EXPIRED_CARD_LOOKBACK_MS = 48 * 60 * 60 * 1000;
const EXPIRED_CARD_LIMIT = 20;
// ponytail: fixed 7-day window for "due"; make it a setting if John wants another.
const BLOCKING_DUE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type NeedsMeOptions = { userId: string; asMember?: boolean; now?: Date };

/**
 * One build per viewer at a time (GRE-8198). A page load asks for this list
 * twice at once (needs-me and sidebar-badges), and every live event asks
 * again from both. A caller that arrives while a build for the same company
 * and viewer is running shares it, unless the company has published a live
 * event since that build started: then it starts a fresh one, so a change
 * the browser was told about is never answered from an older read. Nothing
 * is kept once a build settles.
 */
const companyEventCounts = new Map<string, number>();
let countingCompanyEvents = false;
const runningBuilds = new WeakMap<Db, Map<string, { eventCount: number; promise: Promise<NeedsMe> }>>();

function companyEventCount(companyId: string) {
  if (!countingCompanyEvents) {
    countingCompanyEvents = true;
    subscribeAllCompanyLiveEvents((event) => {
      companyEventCounts.set(event.companyId, (companyEventCounts.get(event.companyId) ?? 0) + 1);
    });
  }
  return companyEventCounts.get(companyId) ?? 0;
}

function sharedBuild(db: Db, companyId: string, options: NeedsMeOptions, build: () => Promise<NeedsMe>) {
  const key = `${companyId}\n${options.userId}\n${options.asMember ? "member" : "self"}`;
  const eventCount = companyEventCount(companyId);
  let builds = runningBuilds.get(db);
  if (!builds) runningBuilds.set(db, builds = new Map());
  const running = builds.get(key);
  if (running && running.eventCount === eventCount) return running.promise;
  const entry = { eventCount, promise: build() };
  builds.set(key, entry);
  const forget = () => {
    if (builds.get(key) === entry) builds.delete(key);
  };
  entry.promise.then(forget, forget);
  return entry.promise;
}

/**
 * One "needs me" list for the board user (GRE-355): the Decisions feed plus
 * open tasks assigned to the user. Created-by or commented-on alone does not
 * count; that is what made Inbox "Mine" disagree with Decisions. Waits on the
 * user or the board older than 24h are listed here too, with their age
 * (GRE-500).
 */
export function needsMeService(db: Db, serviceOptions: AttentionServiceOptions = {}) {
  const feeds = decisionsFeedService(db, serviceOptions);

  // A pinned clock or other custom options always build their own list.
  const shareable = Object.keys(serviceOptions).length === 0;

  async function buildFresh(companyId: string, options: NeedsMeOptions): Promise<NeedsMe> {
    const now = options.now ?? new Date();
    // An owner also answers for the legacy `local-board` user (board-identity.ts).
    const viewerUserIds = await viewerPrincipalUserIds(db, companyId, options.userId);
    const [feed, assigned, waits, expired] = await Promise.all([
      feeds.build(companyId, { ...options, viewerUserIds }),
      db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          priority: issues.priority,
          updatedAt: issues.updatedAt,
          dueDate: issues.dueDate,
          // Open tasks waiting on this one: the user is their blocker.
          blocksCount: sql<number>`(
            select count(*)::int from issue_relations as rel
            inner join issues as blocked on blocked.id = rel.related_issue_id
            where rel.issue_id = "issues"."id"
              and rel.type = 'blocks'
              and blocked.status not in ('done', 'cancelled')
          )`,
        })
        .from(issues)
        .where(and(
          eq(issues.companyId, companyId),
          inArray(issues.assigneeUserId, viewerUserIds),
          notInArray(issues.status, CLOSED_ISSUE_STATUSES),
          executionIssueCondition(),
        ))
        .orderBy(desc(issues.updatedAt)),
      db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          priority: issues.priority,
          updatedAt: issues.updatedAt,
          assigneeAgentId: issues.assigneeAgentId,
          unblockDescriptor: issues.unblockDescriptor,
          blockedTransitionAt: issues.blockedTransitionAt,
          blockedOwnerNotifiedAt: issues.blockedOwnerNotifiedAt,
        })
        .from(issues)
        .where(and(
          eq(issues.companyId, companyId),
          eq(issues.status, "blocked"),
          sql`${issues.unblockDescriptor} is not null`,
          lte(issues.blockedTransitionAt, humanWaitRecheckCutoff(now)),
          executionIssueCondition(),
        ))
        .orderBy(asc(issues.blockedTransitionAt)),
      // Questions agents asked people that expired unanswered on a task
      // that is still open. Agent-to-agent questions are left out.
      db
        .select({
          interactionId: issueThreadInteractions.id,
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          question: issueThreadInteractions.title,
          expiredAt: issueThreadInteractions.updatedAt,
        })
        .from(issueThreadInteractions)
        .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
        .where(and(
          eq(issueThreadInteractions.companyId, companyId),
          eq(issues.companyId, companyId),
          eq(issueThreadInteractions.status, "expired"),
          // A card closed because someone answered it in a comment, or because
          // the agent asked again, was not missed. Older rows keep the reason
          // in `outcome`, newer ones in `expirationReason`.
          sql`coalesce(${issueThreadInteractions.result} ->> 'expirationReason', ${issueThreadInteractions.result} ->> 'outcome', '')
            not in ('superseded_by_comment', 'superseded_by_newer_request')`,
          isNotNull(issueThreadInteractions.createdByAgentId),
          isNull(issueThreadInteractions.addresseeAgentId),
          or(
            isNull(issueThreadInteractions.addresseeUserId),
            inArray(issueThreadInteractions.addresseeUserId, viewerUserIds),
            sql`${issueThreadInteractions.resolverUserIds} && ARRAY[${sql.join(viewerUserIds.map((id) => sql`${id}`), sql`, `)}]::text[]`,
          ),
          gte(issueThreadInteractions.updatedAt, new Date(now.getTime() - EXPIRED_CARD_LOOKBACK_MS)),
          notInArray(issues.status, CLOSED_ISSUE_STATUSES),
          executionIssueCondition(),
          // A task whose agent has asked again shows the new card instead,
          // and once that newer card is answered nothing is left to do.
          sql`not exists (
            select 1 from ${issueThreadInteractions} as newer
            where newer.issue_id = ${issueThreadInteractions.issueId}
              and newer.id <> ${issueThreadInteractions.id}
              and (newer.status = 'pending' or newer.created_at > ${issueThreadInteractions.createdAt})
          )`,
          // The viewer cleared it from Needs you.
          sql`not exists (
            select 1 from ${inboxDismissals} as d
            where d.company_id = ${issueThreadInteractions.companyId}
              and d.user_id in (${sql.join(viewerUserIds.map((id) => sql`${id}`), sql`, `)})
              and d.item_key = 'interaction:' || ${issueThreadInteractions.id}::text
          )`,
        ))
        .orderBy(desc(issueThreadInteractions.updatedAt))
        .limit(EXPIRED_CARD_LIMIT * 3),
    ]);

    const overdueWaits: NeedsMeOverdueWait[] = waits
      .filter((wait) => !isReleaseTask(wait.title))
      .filter((wait) => viewerUserIds.some((id) => isHumanWaitOwnedBy(wait.unblockDescriptor, id)) && isOverdueHumanWait(wait, now))
      .map((wait) => ({
        id: wait.id,
        identifier: wait.identifier,
        title: wait.title,
        status: wait.status,
        priority: wait.priority,
        updatedAt: wait.updatedAt.toISOString(),
        assigneeAgentId: wait.assigneeAgentId,
        owner: wait.unblockDescriptor?.owner === "board" ? "board" : "user",
        action: wait.unblockDescriptor?.action ?? "",
        waitingSinceAt: wait.blockedTransitionAt!.toISOString(),
        waitingForMs: humanWaitAgeMs(wait, now) ?? 0,
        recheckWokenAt: wait.blockedOwnerNotifiedAt?.toISOString() ?? null,
      }));

    // A task with a decision card is counted once, as the card. An overdue
    // wait is listed once, as the wait.
    const cardTaskIds = new Set(feed.cards.map((card) => card.task?.id).filter(Boolean));
    const waitIds = new Set(overdueWaits.map((wait) => wait.id));
    const assignedTasks = assigned
      // Releases run from Claude, not from here (release-task.ts).
      .filter((task) => !cardTaskIds.has(task.id) && !waitIds.has(task.id) && !isReleaseTask(task.title))
      .map(({ dueDate: _dueDate, blocksCount: _blocksCount, ...task }) => ({ ...task, updatedAt: task.updatedAt.toISOString() }));
    // Assigned tasks where the user is genuinely the blocker (another open
    // task waits on it, or it is due within a week) are decisions, counted
    // once with the cards. Optional chores stay on the task list only.
    const dueCutoff = new Date(now.getTime() + BLOCKING_DUE_WINDOW_MS).toISOString().slice(0, 10);
    const assignedById = new Map(assigned.map((task) => [task.id, task]));
    const blockingTasks: NeedsMeBlockingTask[] = assignedTasks.flatMap((task) => {
      const row = assignedById.get(task.id)!;
      const blocks = Number(row.blocksCount ?? 0);
      const due = row.dueDate !== null && row.dueDate <= dueCutoff;
      return blocks > 0 || due ? [{ ...task, blocksCount: blocks, dueDate: row.dueDate }] : [];
    });
    const blockingIds = new Set(blockingTasks.map((task) => task.id));
    const otherAssigned = assignedTasks.filter((task) => !blockingIds.has(task.id));
    // A wait that already has a card is counted once, as the card. The
    // wait stays in `overdueWaits` for its age; lists skip it beside its card.
    const uncountedWaits = overdueWaits.filter((wait) => !cardTaskIds.has(wait.id));
    // One expired question per task, newest first, and none for a task
    // already listed above.
    const listedTaskIds = new Set<string>([
      ...cardTaskIds as Set<string>,
      ...waitIds,
      ...assignedTasks.map((task) => task.id),
    ]);
    const expiredCards: NeedsMeExpiredCard[] = [];
    for (const card of expired) {
      if (expiredCards.length >= EXPIRED_CARD_LIMIT) break;
      if (listedTaskIds.has(card.id) || isReleaseTask(card.title)) continue;
      listedTaskIds.add(card.id);
      expiredCards.push({
        interactionId: card.interactionId,
        id: card.id,
        identifier: card.identifier,
        title: card.title,
        question: card.question,
        expiredAt: card.expiredAt.toISOString(),
      });
    }

    // The one "needs you" number (22 Oct, "one count everywhere"): every
    // decision card, overdue wait and expired question. "At your desk"
    // cards stay out (GRE-450) and are shown apart, labelled as such.
    // Sidebar, phone tab, app icon, Dashboard, Desk, Needed from you,
    // Focus, push and the morning summary all show it.
    const decisionCount = feed.count + uncountedWaits.length + expiredCards.length + blockingTasks.length;
    return {
      companyId,
      generatedAt: feed.generatedAt,
      count: decisionCount + otherAssigned.length,
      decisionCount,
      assignedTaskCount: otherAssigned.length,
      decisions: feed.cards,
      assignedTasks,
      blockingTasks,
      overdueWaits,
      expiredCards,
    };
  }

  return {
    build: (companyId: string, options: NeedsMeOptions): Promise<NeedsMe> =>
      shareable && !options.now
        ? sharedBuild(db, companyId, options, () => buildFresh(companyId, options))
        : buildFresh(companyId, options),
  };
}
