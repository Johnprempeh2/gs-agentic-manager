import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents, alertRules, authUsers, companies, companyMemberships, issues, type AlertRulePendingEvent } from "@greatstone/db";
import {
  ALERT_ACTION_GROUPS,
  ALERT_RULE_THROTTLE_DEFAULT_MINUTES,
  type AlertActionGroup,
  type AlertRuleSummary,
  type CreateAlertRule,
  type UpdateAlertRule,
} from "@greatstone/shared";
import { notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity, type ActivityPublication } from "./activity-log.js";
import { agentMessageService, resolveExecutives } from "./agent-messages.js";
import { publicChatBaseUrl } from "./chat-task-url.js";
import { notificationPreferencesService } from "./notification-preferences.js";
import { pushNotificationService } from "./push-notifications.js";

/**
 * Alert rules (GRE-8627, John 14 Dec 2026: "build a proper alert system, don't
 * do it as an hourly check"). A board user says "tell me when Ben answers an
 * approval or touches money". Each new activity-log row is checked against the
 * rules as it is published, in process, so an alert costs no agent run and no
 * AI. The note goes to the person's direct chat with the lead agent (which
 * reaches their phone) and as a push notification.
 *
 * Bursts are grouped: the first match sends at once, later matches inside the
 * rule's window wait in `pending_events` and go out together when it ends.
 */

const MAX_PENDING = 20;

type RuleRow = typeof alertRules.$inferSelect;

function str(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const ANSWER_ACTIONS = new Set([
  "approval.approved",
  "approval.rejected",
  "approval.revision_requested",
  "issue.thread_interaction_accepted",
  "issue.thread_interaction_answered",
  "issue.thread_interaction_rejected",
  "issue.thread_interaction_item_verdicts_submitted",
  "issue.agent_question_answered",
]);
const MONEY_PREFIXES = ["website.commerce_", "fleet.order.", "fleet.licence.", "fleet.billing.", "fleet.entitlement.", "budget.top_up_", "company.subscription_"];
const WEBSITE_PREFIXES = ["website.production_", "website.redirect_", "website.media_"];
const WEBSITE_ACTIONS = new Set([
  "website.publish_started",
  "website.rollback_started",
  "website.release_retried",
  "website.property_removed",
  "website.site_connected",
  "website.feature_switched_on",
  "website.feature_switched_off",
]);
const AGENT_CONNECTION_ACTIONS = new Set([
  "agent.created",
  "agent.hire_created",
  "agent.approved",
  "agent.terminated",
  "agent.deleted",
  "tool_connection.created",
  "tool_connection.archived",
  "tool_app.connected",
  "tool_app.oauth_connected",
  "connection_grant.created",
  "connection_grant.revoked",
  "mailbox.connected",
  "mailbox.removed",
  "chat_endpoint.created",
  "email.connection.created",
  "ai_connection.default_changed",
  "board_api_key.created",
]);
const OUTSIDE_ACTIONS = new Set(["email.queued", "email.sent", "fleet_support.reply_sent", "website.enquiry.pipedrive_copied"]);

function changed(details: Record<string, unknown>, key: string) {
  if (!(key in details)) return false;
  const previous = record(details._previous);
  return !(key in previous) || previous[key] !== details[key];
}

/** The kind of big action an activity is, or null when no rule cares about it. */
export function alertGroupForActivity(payload: Record<string, unknown>): AlertActionGroup | null {
  const action = str(payload.action);
  if (!action) return null;
  const details = record(payload.details);
  if (ANSWER_ACTIONS.has(action)) return "answers";
  if (action === "issue.deleted" || action === "issue.reassigned" || action === "project.deleted") return "tasks";
  if (action === "issue.updated") {
    return changed(details, "status") || changed(details, "assigneeAgentId") || changed(details, "assigneeUserId") ? "tasks" : null;
  }
  if (action === "project.updated") {
    const keys = Array.isArray(details.changedKeys) ? details.changedKeys : [];
    return keys.includes("status") || keys.includes("archivedAt") ? "tasks" : null;
  }
  if (MONEY_PREFIXES.some((prefix) => action.startsWith(prefix))) return "money";
  if (WEBSITE_ACTIONS.has(action) || WEBSITE_PREFIXES.some((prefix) => action.startsWith(prefix))) return "website";
  if (AGENT_CONNECTION_ACTIONS.has(action)) return "agents_connections";
  if (OUTSIDE_ACTIONS.has(action)) return "outside";
  return null;
}

const ACTION_WORDS: Record<string, string> = {
  "approval.approved": "approved",
  "approval.rejected": "rejected",
  "approval.revision_requested": "asked for changes on",
  "issue.thread_interaction_accepted": "accepted a card on",
  "issue.thread_interaction_answered": "answered a question on",
  "issue.thread_interaction_rejected": "turned down a card on",
  "issue.thread_interaction_item_verdicts_submitted": "gave verdicts on",
  "issue.agent_question_answered": "answered an agent's question on",
  "issue.deleted": "deleted",
  "issue.reassigned": "reassigned",
  "project.deleted": "deleted project",
  "project.updated": "changed project",
  "email.queued": "sent an email",
  "email.sent": "sent an email",
};

/** "website.redirect_saved" → "website redirect saved". */
function plainAction(action: string) {
  return action.replace(/[._]+/g, " ").trim();
}

export function groupedAlertText(personName: string, events: AlertRulePendingEvent[]): string {
  if (events.length === 1) {
    const [event] = events;
    return [`🔔 ${personName} ${event!.line} (${event!.at})`, ...(event!.link ? [event!.link] : [])].join("\n");
  }
  return [
    `🔔 ${personName} did ${events.length} things you asked to hear about:`,
    ...events.map((event) => `• ${event.line} (${event.at})${event.link ? ` ${event.link}` : ""}`),
  ].join("\n");
}

export interface AlertRuleDeps {
  /** Sends the note to the person; the default uses the lead agent's direct chat, then push. */
  notify?: (companyId: string, userId: string, body: string, link: string | null) => Promise<void>;
  /** Runs `flush` after `ms`; the default is an unref'd timer. */
  schedule?: (ms: number, flush: () => void) => void;
  now?: () => Date;
  publicBaseUrl?: string;
}

export function alertRuleService(db: Db, deps: AlertRuleDeps = {}) {
  const now = deps.now ?? (() => new Date());
  // Resolved at use time, like chat task links; a relative link is no use on a phone.
  const origin = () => (deps.publicBaseUrl || publicChatBaseUrl())?.trim().replace(/\/+$/, "") || null;
  const schedule = deps.schedule ?? ((ms: number, flush: () => void) => {
    setTimeout(flush, ms).unref?.();
  });
  const scheduled = new Set<string>();
  // One change at a time per rule, so two matches in the same instant do not both send.
  const queues = new Map<string, Promise<unknown>>();

  const notify = deps.notify ?? (async (companyId: string, userId: string, body: string, link: string | null) => {
    const chart = await db
      .select({ id: agents.id, name: agents.name, role: agents.role, title: agents.title, status: agents.status, reportsTo: agents.reportsTo, createdAt: agents.createdAt })
      .from(agents)
      .where(eq(agents.companyId, companyId));
    const { leadId } = resolveExecutives(chart);
    if (leadId) {
      // The chat message also sends the push notification.
      await agentMessageService(db).send(companyId, leadId, { userId, body, priority: "normal" });
      return;
    }
    await pushNotificationService(db).sendToUser(companyId, userId, {
      title: "Alert",
      body: body.slice(0, 180),
      url: link ?? "/",
      tag: `alert:${companyId}`,
    });
  });

  function summary(row: RuleRow): AlertRuleSummary {
    return {
      id: row.id,
      name: row.name,
      watchedUserId: row.watchedUserId,
      actionGroups: row.actionGroups.filter((group): group is AlertActionGroup =>
        (ALERT_ACTION_GROUPS as readonly string[]).includes(group),
      ),
      notifyUserId: row.notifyUserId,
      throttleMinutes: row.throttleMinutes,
      enabled: !row.disabledAt,
      pendingCount: row.pendingEvents.length,
      lastNotifiedAt: row.lastNotifiedAt?.toISOString() ?? null,
      notifyCount: row.notifyCount,
      lastError: row.lastError,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async function getRow(companyId: string, ruleId: string) {
    const row = await db
      .select()
      .from(alertRules)
      .where(and(eq(alertRules.id, ruleId), eq(alertRules.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw notFound("Alert rule not found");
    return row;
  }

  /** Throws 422 unless the user is an active member of this company. */
  async function assertMember(companyId: string, userId: string, role: string) {
    const [member] = await db
      .select({ id: companyMemberships.id })
      .from(companyMemberships)
      .where(and(
        eq(companyMemberships.companyId, companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.principalId, userId),
        eq(companyMemberships.status, "active"),
      ));
    if (!member) throw unprocessable(`The ${role} must be an active member of this company`);
  }

  async function personName(userId: string) {
    const [user] = await db.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId));
    return user?.name?.trim() || "A team member";
  }

  /** Plain line, link and time for one activity. */
  async function describe(companyId: string, payload: Record<string, unknown>, timeZone: string): Promise<AlertRulePendingEvent> {
    const action = str(payload.action) ?? "unknown";
    const details = record(payload.details);
    const [company] = await db.select({ prefix: companies.issuePrefix }).from(companies).where(eq(companies.id, companyId));
    const prefix = company?.prefix ?? "";
    const issueId = payload.entityType === "issue" ? str(payload.entityId) : str(details.issueId);
    let subject: string | null = null;
    let path: string | null = null;
    if (issueId) {
      const [issue] = await db
        .select({ identifier: issues.identifier, title: issues.title })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)));
      const ref = issue?.identifier ?? str(details.identifier);
      if (ref || issue) {
        subject = [ref, issue ? `"${issue.title}"` : null].filter(Boolean).join(" ");
        if (ref) path = `/${prefix}/issues/${ref}`;
      }
    }
    if (!subject) subject = str(details.title) ?? str(details.name) ?? str(details.identifier);

    let words = ACTION_WORDS[action] ?? plainAction(action);
    if (action === "issue.updated") {
      const parts: string[] = [];
      if (changed(details, "status")) parts.push(`moved to ${String(details.status)}`);
      if (changed(details, "assigneeAgentId") || changed(details, "assigneeUserId")) parts.push("reassigned");
      words = parts.length ? `${parts.join(" and ")}:` : "changed";
    }
    const at = now().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
    return {
      action,
      group: alertGroupForActivity(payload) ?? "unknown",
      line: subject ? `${words} ${subject}` : words,
      link: path && origin() ? `${origin()}${path}` : null,
      at,
    };
  }

  function enqueue(ruleId: string, work: () => Promise<void>) {
    const previous = queues.get(ruleId) ?? Promise.resolve();
    const next = previous.then(work, work).catch((err) => {
      logger.warn({ err, ruleId }, "alert rule step failed");
    });
    queues.set(ruleId, next);
    void next.finally(() => {
      if (queues.get(ruleId) === next) queues.delete(ruleId);
    });
    return next;
  }

  async function send(row: RuleRow, events: AlertRulePendingEvent[]) {
    const at = now();
    const body = groupedAlertText(await personName(row.watchedUserId), events);
    let error: string | null = null;
    try {
      await notify(row.companyId, row.notifyUserId, body, events[events.length - 1]?.link ?? null);
    } catch (err) {
      error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      logger.warn({ err, ruleId: row.id }, "alert rule could not send its message");
    }
    await db
      .update(alertRules)
      .set({
        pendingEvents: [],
        lastNotifiedAt: at,
        notifyCount: sql`${alertRules.notifyCount} + 1`,
        lastError: error,
        updatedAt: at,
      })
      .where(eq(alertRules.id, row.id));
    await logActivity(db, {
      companyId: row.companyId,
      actorType: "system",
      actorId: "alert_rules",
      action: error ? "alert_rule.notify_failed" : "alert_rule.notified",
      entityType: "alert_rule",
      entityId: row.id,
      details: { notifyUserId: row.notifyUserId, watchedUserId: row.watchedUserId, events: events.length, actions: events.map((event) => event.action), ...(error ? { error } : {}) },
    });
  }

  function windowEnd(row: RuleRow) {
    return row.lastNotifiedAt ? row.lastNotifiedAt.getTime() + row.throttleMinutes * 60_000 : 0;
  }

  function scheduleFlush(row: RuleRow) {
    if (scheduled.has(row.id)) return;
    scheduled.add(row.id);
    schedule(Math.max(0, windowEnd(row) - now().getTime()), () => {
      scheduled.delete(row.id);
      void enqueue(row.id, () => flushRule(row.companyId, row.id));
    });
  }

  /** Sends what is waiting for this rule if its window has ended. */
  async function flushRule(companyId: string, ruleId: string) {
    const row = await db
      .select()
      .from(alertRules)
      .where(and(eq(alertRules.id, ruleId), eq(alertRules.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row || row.disabledAt || row.pendingEvents.length === 0) return;
    if (windowEnd(row) > now().getTime()) {
      scheduleFlush(row);
      return;
    }
    await send(row, row.pendingEvents);
  }

  async function onMatch(ruleId: string, event: AlertRulePendingEvent) {
    const row = await db.select().from(alertRules).where(eq(alertRules.id, ruleId)).then((rows) => rows[0] ?? null);
    if (!row || row.disabledAt) return;
    const pending = [...row.pendingEvents, event].slice(-MAX_PENDING);
    if (windowEnd(row) <= now().getTime()) {
      await send(row, pending);
      return;
    }
    await db.update(alertRules).set({ pendingEvents: pending, updatedAt: now() }).where(eq(alertRules.id, row.id));
    scheduleFlush(row);
  }

  return {
    summary,

    async list(companyId: string): Promise<AlertRuleSummary[]> {
      const rows = await db.select().from(alertRules).where(eq(alertRules.companyId, companyId)).orderBy(alertRules.createdAt);
      return rows.map(summary);
    },

    async create(companyId: string, input: CreateAlertRule, createdByUserId: string | null): Promise<AlertRuleSummary> {
      await assertMember(companyId, input.watchedUserId, "person you watch");
      await assertMember(companyId, input.notifyUserId, "person you notify");
      const [row] = await db
        .insert(alertRules)
        .values({
          companyId,
          name: input.name,
          watchedUserId: input.watchedUserId,
          actionGroups: [...new Set(input.actionGroups)],
          notifyUserId: input.notifyUserId,
          throttleMinutes: input.throttleMinutes ?? ALERT_RULE_THROTTLE_DEFAULT_MINUTES,
          createdByUserId,
        })
        .returning();
      return summary(row!);
    },

    async update(companyId: string, ruleId: string, input: UpdateAlertRule): Promise<AlertRuleSummary> {
      const row = await getRow(companyId, ruleId);
      if (input.watchedUserId) await assertMember(companyId, input.watchedUserId, "person you watch");
      if (input.notifyUserId) await assertMember(companyId, input.notifyUserId, "person you notify");
      const { enabled, actionGroups, ...rest } = input;
      const [updated] = await db
        .update(alertRules)
        .set({
          ...rest,
          ...(actionGroups ? { actionGroups: [...new Set(actionGroups)] } : {}),
          ...(enabled === undefined ? {} : { disabledAt: enabled ? null : (row.disabledAt ?? now()) }),
          ...(enabled === false ? { pendingEvents: [] } : {}),
          updatedAt: now(),
        })
        .where(eq(alertRules.id, row.id))
        .returning();
      return summary(updated!);
    },

    async remove(companyId: string, ruleId: string) {
      const row = await getRow(companyId, ruleId);
      await db.delete(alertRules).where(eq(alertRules.id, row.id));
      return summary(row);
    },

    /** Checks one published activity against the company's rules. */
    async handleActivity(publication: ActivityPublication) {
      const payload = publication.payload;
      if (payload.actorType !== "user") return;
      const actorId = str(payload.actorId);
      if (!actorId) return;
      const group = alertGroupForActivity(payload);
      if (!group) return;
      const rules = (await db
        .select()
        .from(alertRules)
        .where(and(eq(alertRules.companyId, publication.companyId), eq(alertRules.watchedUserId, actorId))))
        .filter((row) => !row.disabledAt && row.actionGroups.includes(group));
      if (!rules.length) return;
      const zones = new Map<string, Promise<AlertRulePendingEvent>>();
      const prefs = notificationPreferencesService(db);
      await Promise.all(rules.map(async (row) => {
        let event = zones.get(row.notifyUserId);
        if (!event) {
          event = prefs.get(row.companyId, row.notifyUserId).then((p) => describe(publication.companyId, payload, p.timeZone || "Europe/London"));
          zones.set(row.notifyUserId, event);
        }
        const described = await event;
        await enqueue(row.id, () => onMatch(row.id, described));
      }));
    },

    /** After a restart: send grouped matches that were waiting when the server stopped. */
    async resumePending() {
      const rows = await db
        .select()
        .from(alertRules)
        .where(sql`jsonb_array_length(${alertRules.pendingEvents}) > 0 and ${alertRules.disabledAt} is null`);
      for (const row of rows) scheduleFlush(row);
      return rows.length;
    },
  };
}

let stopDispatch: (() => void) | null = null;

/** Wires alert rules to the activity log, replacing any earlier wiring. Returns an unsubscribe. */
export function startAlertRuleDispatch(
  db: Db,
  addListener: (listener: (publication: ActivityPublication) => void) => () => void,
  deps: AlertRuleDeps = {},
) {
  stopDispatch?.();
  const service = alertRuleService(db, deps);
  stopDispatch = addListener((publication) => {
    // Cheap checks first: most activity is by agents or is not a big action.
    if (publication.payload.actorType !== "user" || !alertGroupForActivity(publication.payload)) return;
    void service.handleActivity(publication).catch((err) => {
      logger.warn({ err, companyId: publication.companyId }, "alert rule dispatch failed");
    });
  });
  void service.resumePending().catch((err) => logger.warn({ err }, "could not resume pending alert rules"));
  return stopDispatch;
}
