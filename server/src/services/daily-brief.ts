import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { heartbeatRuns, issues, notificationPreferences } from "@greatstone/db";
import type { DailyBrief, NeedsMe } from "@greatstone/shared";
import { needsYouItems, userWork } from "./morning-summary.js";
import { needsMeService } from "./needs-me.js";
import { localClock, notificationPreferencesService } from "./notification-preferences.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NEEDS_YOU_LIMIT = 3;
const FINISHED_LIMIT = 5;
const STUCK_LIMIT = 3;

/** The stored per-person state the brief reads, or nulls for someone who never opened the app. */
interface BriefState {
  lastAppOpenedAt: Date | null;
  dailyBriefOn: string | null;
  dailyBriefSince: Date | null;
  dailyBriefDismissedOn: string | null;
}

/**
 * Which open today's brief counts from. The first open of a local day fixes
 * it to the open before; later opens that day keep it, so reloading the app
 * does not empty "Finished".
 */
export function dailyBriefWindow(state: BriefState, today: string, now: Date): { since: Date; isNewDay: boolean } {
  if (state.dailyBriefOn === today && state.dailyBriefSince) return { since: state.dailyBriefSince, isNewDay: false };
  return { since: state.lastAppOpenedAt ?? new Date(now.getTime() - DAY_MS), isNewDay: true };
}

/**
 * The daily brief on the phone (GRE-9022): what needs you, what finished
 * since you last opened the app, what is stuck. Opening the app records the
 * open; dismissing hides the brief until the person's next local day.
 */
export function dailyBriefService(db: Db, options: { buildNeedsMe?: (companyId: string, userId: string) => Promise<NeedsMe> } = {}) {
  const needsMe = needsMeService(db);
  const buildNeedsMe = options.buildNeedsMe ?? ((companyId: string, userId: string) => needsMe.build(companyId, { userId }));
  const preferences = notificationPreferencesService(db);

  async function state(companyId: string, userId: string): Promise<BriefState> {
    const [row] = await db
      .select({
        lastAppOpenedAt: notificationPreferences.lastAppOpenedAt,
        dailyBriefOn: notificationPreferences.dailyBriefOn,
        dailyBriefSince: notificationPreferences.dailyBriefSince,
        dailyBriefDismissedOn: notificationPreferences.dailyBriefDismissedOn,
      })
      .from(notificationPreferences)
      .where(and(eq(notificationPreferences.companyId, companyId), eq(notificationPreferences.userId, userId)));
    return row ?? { lastAppOpenedAt: null, dailyBriefOn: null, dailyBriefSince: null, dailyBriefDismissedOn: null };
  }

  async function sections(companyId: string, userId: string, since: Date, now: Date): Promise<NonNullable<DailyBrief["brief"]>> {
    const finished = and(eq(issues.companyId, companyId), eq(issues.status, "done"), gte(issues.completedAt, since), userWork());
    // Blocked, or in progress with no change for a day and no run working on it now.
    const stuck = and(
      eq(issues.companyId, companyId),
      userWork(),
      or(
        eq(issues.status, "blocked"),
        and(
          eq(issues.status, "in_progress"),
          lt(issues.updatedAt, new Date(now.getTime() - DAY_MS)),
          sql`not exists (select 1 from ${heartbeatRuns} where ${heartbeatRuns.id} = ${issues.executionRunId} and ${inArray(heartbeatRuns.status, ["running", "queued"])})`,
        ),
      ),
    );
    const task = { id: issues.id, identifier: issues.identifier, title: issues.title };
    const count = { count: sql<number>`count(*)::int` };
    const [mine, finishedRows, [finishedCount], stuckRows, [stuckCount]] = await Promise.all([
      buildNeedsMe(companyId, userId),
      db.select(task).from(issues).where(finished).orderBy(desc(issues.completedAt)).limit(FINISHED_LIMIT),
      db.select(count).from(issues).where(finished),
      db.select(task).from(issues).where(stuck).orderBy(desc(issues.updatedAt)).limit(STUCK_LIMIT),
      db.select(count).from(issues).where(stuck),
    ]);
    return {
      needsYou: { count: mine.decisionCount, items: needsYouItems(mine).slice(0, NEEDS_YOU_LIMIT) },
      finished: { count: finishedCount?.count ?? 0, items: finishedRows },
      stuck: { count: stuckCount?.count ?? 0, items: stuckRows },
    };
  }

  return {
    /** The person opened the app: record it and return today's brief (null brief when dismissed today). */
    async open(companyId: string, userId: string, now = new Date()): Promise<DailyBrief> {
      const [{ timeZone }, current] = await Promise.all([preferences.get(companyId, userId), state(companyId, userId)]);
      const { date: today } = localClock(timeZone, now);
      const window = dailyBriefWindow(current, today, now);
      const patch = {
        lastAppOpenedAt: now,
        ...(window.isNewDay ? { dailyBriefOn: today, dailyBriefSince: window.since } : {}),
      };
      await db
        .insert(notificationPreferences)
        .values({ companyId, userId, ...patch })
        .onConflictDoUpdate({
          target: [notificationPreferences.companyId, notificationPreferences.userId],
          set: { ...patch, updatedAt: now },
        });
      const dismissed = current.dailyBriefDismissedOn === today;
      return {
        companyId,
        localDate: today,
        since: window.since.toISOString(),
        brief: dismissed ? null : await sections(companyId, userId, window.since, now),
      };
    },

    /** Hide the brief until the person's next local day. */
    async dismiss(companyId: string, userId: string, now = new Date()): Promise<{ dismissedOn: string }> {
      const { timeZone } = await preferences.get(companyId, userId);
      const { date: today } = localClock(timeZone, now);
      await db
        .insert(notificationPreferences)
        .values({ companyId, userId, dailyBriefDismissedOn: today })
        .onConflictDoUpdate({
          target: [notificationPreferences.companyId, notificationPreferences.userId],
          set: { dailyBriefDismissedOn: today, updatedAt: now },
        });
      return { dismissedOn: today };
    },
  };
}
