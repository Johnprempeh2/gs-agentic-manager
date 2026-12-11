import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { approvals, authUsers, issueComments, issues } from "@greatstone/db";

/**
 * What lands (ideas lab, 11 Dec 2026). Everest messages people first; this
 * tells it which of those messages people act on, per person: how often they
 * reply and how fast, by hour of day, by length, by priority, and whether
 * the approvals it sent were decided. The routines read it before writing,
 * so Everest's habits follow what each person actually responds to.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const REPLY_WINDOW_MS = 12 * 60 * 60 * 1000;

export interface OutreachMessage {
  id: string;
  issueId: string;
  personId: string;
  sentAt: Date;
  length: number;
  priority: string | null;
  approvalId: string | null;
  /** When the person next wrote in that chat, if they did. */
  repliedAt: Date | null;
  approvalStatus: string | null;
}

interface Bucket {
  sent: number;
  replied: number;
}

export interface OutreachPersonInsight {
  userId: string;
  name: string | null;
  sent: number;
  replyRate: number;
  medianReplyMinutes: number | null;
  approvals: { sent: number; decided: number; approved: number };
  byTimeOfDay: Record<"morning" | "afternoon" | "evening" | "night", Bucket>;
  byLength: Record<"short" | "medium" | "long", Bucket>;
  byPriority: Record<string, Bucket>;
  /** Plain advice for the next message, from the numbers above. */
  advice: string[];
}

export interface OutreachInsights {
  days: number;
  people: OutreachPersonInsight[];
}

function slotOf(date: Date, timeZone: string): "morning" | "afternoon" | "evening" | "night" {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(date));
  if (hour >= 6 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

function lengthOf(chars: number): "short" | "medium" | "long" {
  return chars < 200 ? "short" : chars <= 600 ? "medium" : "long";
}

const rate = (bucket: Bucket) => (bucket.sent ? bucket.replied / bucket.sent : 0);
const pct = (value: number) => `${Math.round(value * 100)}%`;

function best<K extends string>(buckets: Record<K, Bucket>, min = 3): [K, Bucket] | null {
  const entries = (Object.entries(buckets) as Array<[K, Bucket]>).filter(([, b]) => b.sent >= min);
  if (entries.length < 2) return null;
  return entries.sort((a, b) => rate(b[1]) - rate(a[1]))[0]!;
}

function worst<K extends string>(buckets: Record<K, Bucket>, min = 3): [K, Bucket] | null {
  const entries = (Object.entries(buckets) as Array<[K, Bucket]>).filter(([, b]) => b.sent >= min);
  if (entries.length < 2) return null;
  return entries.sort((a, b) => rate(a[1]) - rate(b[1]))[0]!;
}

/** The numbers and the advice, kept free of the database. */
export function summariseOutreach(messages: readonly OutreachMessage[], names: Map<string, string | null>, timeZone = "Europe/London"): OutreachPersonInsight[] {
  const byPerson = new Map<string, OutreachMessage[]>();
  for (const message of messages) {
    const list = byPerson.get(message.personId) ?? [];
    list.push(message);
    byPerson.set(message.personId, list);
  }
  const out: OutreachPersonInsight[] = [];
  for (const [userId, list] of byPerson) {
    const empty = (): Bucket => ({ sent: 0, replied: 0 });
    const byTimeOfDay = { morning: empty(), afternoon: empty(), evening: empty(), night: empty() };
    const byLength = { short: empty(), medium: empty(), long: empty() };
    const byPriority: Record<string, Bucket> = {};
    const replyMinutes: number[] = [];
    const approvalsSent = { sent: 0, decided: 0, approved: 0 };
    for (const message of list) {
      const replied = message.repliedAt !== null;
      for (const bucket of [byTimeOfDay[slotOf(message.sentAt, timeZone)], byLength[lengthOf(message.length)], (byPriority[message.priority ?? "normal"] ??= empty())]) {
        bucket.sent += 1;
        if (replied) bucket.replied += 1;
      }
      if (message.repliedAt) replyMinutes.push((message.repliedAt.getTime() - message.sentAt.getTime()) / 60_000);
      if (message.approvalId) {
        approvalsSent.sent += 1;
        if (message.approvalStatus && message.approvalStatus !== "pending") approvalsSent.decided += 1;
        if (message.approvalStatus === "approved") approvalsSent.approved += 1;
      }
    }
    replyMinutes.sort((a, b) => a - b);
    const replied = list.filter((m) => m.repliedAt).length;
    const replyRate = replied / list.length;
    const advice: string[] = [];
    const goodTime = best(byTimeOfDay);
    const badTime = worst(byTimeOfDay);
    if (goodTime && badTime && goodTime[0] !== badTime[0] && rate(goodTime[1]) - rate(badTime[1]) >= 0.2) {
      advice.push(`Message in the ${goodTime[0]} (${pct(rate(goodTime[1]))} answered) rather than the ${badTime[0]} (${pct(rate(badTime[1]))}).`);
    }
    const goodLength = best(byLength);
    const badLength = worst(byLength);
    if (goodLength && badLength && goodLength[0] !== badLength[0] && rate(goodLength[1]) - rate(badLength[1]) >= 0.2) {
      advice.push(`Keep it ${goodLength[0]}: ${pct(rate(goodLength[1]))} of ${goodLength[0]} messages get an answer, ${pct(rate(badLength[1]))} of ${badLength[0]} ones.`);
    }
    if (approvalsSent.sent >= 3 && approvalsSent.decided / approvalsSent.sent < 0.5) {
      advice.push(`Only ${approvalsSent.decided} of ${approvalsSent.sent} approvals you sent were decided: send fewer, with a clearer recommendation.`);
    }
    if (list.length >= 5 && replyRate < 0.25) {
      advice.push(`Most messages go unanswered (${pct(replyRate)}): send less, and only what needs them.`);
    }
    out.push({
      userId,
      name: names.get(userId) ?? null,
      sent: list.length,
      replyRate: Math.round(replyRate * 100) / 100,
      medianReplyMinutes: replyMinutes.length ? Math.round(replyMinutes[Math.floor(replyMinutes.length / 2)]!) : null,
      approvals: approvalsSent,
      byTimeOfDay,
      byLength,
      byPriority,
      advice,
    });
  }
  return out.sort((a, b) => b.sent - a.sent);
}

export function outreachInsightsService(db: Db) {
  return {
    async forAgent(companyId: string, agentId: string, opts: { days?: number; now?: Date } = {}): Promise<OutreachInsights> {
      const days = Math.max(1, Math.min(opts.days ?? 30, 120));
      const since = new Date((opts.now ?? new Date()).getTime() - days * DAY_MS);
      const sent = await db
        .select({
          id: issueComments.id,
          issueId: issueComments.issueId,
          body: issueComments.body,
          createdAt: issueComments.createdAt,
          priority: sql<string | null>`${issueComments.metadata} -> 'outreach' ->> 'priority'`,
          approvalId: sql<string | null>`${issueComments.metadata} -> 'outreach' ->> 'approvalId'`,
          personId: issues.conversationUserId,
        })
        .from(issueComments)
        .innerJoin(issues, eq(issues.id, issueComments.issueId))
        .where(and(
          eq(issueComments.companyId, companyId),
          eq(issueComments.authorAgentId, agentId),
          gte(issueComments.createdAt, since),
          sql`${issueComments.metadata} -> 'outreach' is not null`,
          eq(issues.conversationAgentId, agentId),
          isNotNull(issues.conversationUserId),
        ))
        .orderBy(asc(issueComments.createdAt))
        .limit(2000);
      if (!sent.length) return { days, people: [] };

      const issueIds = [...new Set(sent.map((row) => row.issueId))];
      const personComments = await db
        .select({ issueId: issueComments.issueId, authorUserId: issueComments.authorUserId, createdAt: issueComments.createdAt })
        .from(issueComments)
        .where(and(inArray(issueComments.issueId, issueIds), isNotNull(issueComments.authorUserId), gte(issueComments.createdAt, since)))
        .orderBy(asc(issueComments.createdAt));
      const approvalIds = sent.map((row) => row.approvalId).filter((id): id is string => Boolean(id && /^[0-9a-f-]{36}$/i.test(id)));
      const approvalStatus = new Map(
        approvalIds.length
          ? (await db.select({ id: approvals.id, status: approvals.status }).from(approvals).where(and(eq(approvals.companyId, companyId), inArray(approvals.id, approvalIds)))).map((row) => [row.id, row.status])
          : [],
      );

      const messages: OutreachMessage[] = sent.map((row) => {
        const reply = personComments.find((c) =>
          c.issueId === row.issueId && c.authorUserId === row.personId && c.createdAt > row.createdAt && c.createdAt.getTime() - row.createdAt.getTime() <= REPLY_WINDOW_MS);
        return {
          id: row.id,
          issueId: row.issueId,
          personId: row.personId!,
          sentAt: row.createdAt,
          length: row.body.length,
          priority: row.priority,
          approvalId: row.approvalId,
          repliedAt: reply?.createdAt ?? null,
          approvalStatus: row.approvalId ? approvalStatus.get(row.approvalId) ?? null : null,
        };
      });
      const personIds = [...new Set(messages.map((m) => m.personId))];
      const names = new Map(
        (await db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, personIds))).map((row) => [row.id, row.name]),
      );
      return { days, people: summariseOutreach(messages, names) };
    },
  };
}
