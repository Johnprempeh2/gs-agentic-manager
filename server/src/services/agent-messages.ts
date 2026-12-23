import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  agentScheduledMessages,
  agents,
  approvals,
  authUsers,
  companies,
  companyMemberships,
  issueComments,
  issueParticipants,
  issues,
  principalPermissionGrants,
  type Db,
} from "@greatstone/db";
import {
  AGENT_MESSAGE_HOURLY_SAFETY_LIMIT,
  AGENT_MESSAGE_SUBJECT_WINDOW_MS,
  TEAM_CHAT_ORIGIN_KIND,
  agentAvatarUrl,
  normalizeAgentUrlKey,
  resolveAgentAppearance,
  teamChatSnippet,
  type AgentMessageChat,
  type AgentMessagePerson,
  type AgentMessageResult,
  type AgentMessageScheduledResult,
  type AgentScheduledMessage,
  type IssueCommentMetadata,
  type SendAgentMessage,
} from "@greatstone/shared";
import { forbidden, notFound, tooManyRequests, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import { issueService } from "./issues.js";
import { pushNotificationService } from "./push-notifications.js";
import { getStorageService } from "../storage/index.js";
import type { StorageService } from "../storage/types.js";
import { instanceSettingsService } from "./instance-settings.js";
import { resolveVoiceCallSettings, speechClientFor } from "./voice-calls/calls.js";
import { synthesizeVoiceNote } from "./voice-calls/voice-notes.js";
import { claudeSpokenRewriteRunner, rewriteForSpeech } from "./voice-calls/spoken-rewrite.js";
import { teamChatService } from "./team-chats.js";
import { personalChatTitleFor } from "./personal-chat-title.js";

/**
 * Agent messages (John, 6 Dec 2026): Everest and the executive agents message
 * people first; agents below them report up. Executives = the company lead
 * plus the agents reporting straight to it, so the org chart decides who
 * speaks. Messages land in the agent's direct chat with the person, or in a
 * group chat both are members of when the agent names it.
 */

const DEAD_AGENT_STATUSES = ["terminated", "pending_approval"];
const HOUR_MS = 60 * 60_000;

type OrgRow = { id: string; name: string; role: string; title?: string | null; status: string; reportsTo: string | null; createdAt: Date };

const C_SUITE_ROLES = new Set(["ceo", "cto", "cmo", "cfo"]);
/** "Chief Marketing Officer", "CMO", "COO, Operations" and the like. */
const C_SUITE_TITLE = /\bchief\b/i;
const C_SUITE_ACRONYM = /\bC[A-Z]{1,2}O\b/;

export function isCSuite(row: Pick<OrgRow, "role" | "title">): boolean {
  return C_SUITE_ROLES.has(row.role) || (row.title ? C_SUITE_TITLE.test(row.title) || C_SUITE_ACRONYM.test(row.title) : false);
}

/**
 * The lead and the executives under it. Mirrors the UI's resolveLeadAgent: a
 * `ceo` agent if there is one, else the top of the chart with the most direct
 * reports, else the oldest agent with no manager.
 */
export function resolveExecutives(rows: readonly OrgRow[]): { leadId: string | null; executiveIds: Set<string> } {
  const active = rows.filter((row) => !DEAD_AGENT_STATUSES.includes(row.status));
  const reports = new Map<string, number>();
  for (const row of active) if (row.reportsTo) reports.set(row.reportsTo, (reports.get(row.reportsTo) ?? 0) + 1);
  const roots = active
    .filter((row) => !row.reportsTo)
    .sort((a, b) => (reports.get(b.id) ?? 0) - (reports.get(a.id) ?? 0) || a.createdAt.getTime() - b.createdAt.getTime());
  const lead = active.find((row) => row.role === "ceo") ?? roots[0] ?? null;
  if (!lead) return { leadId: null, executiveIds: new Set() };
  // Who may message people (John, 7 Dec): the lead, the C-suite, and any agent that leads a team.
  // Everyone else reports to their manager, so the lead shapes the chain of command through the org chart.
  const executiveIds = new Set<string>([lead.id]);
  for (const row of active) if (isCSuite(row) || (reports.get(row.id) ?? 0) > 0) executiveIds.add(row.id);
  return { leadId: lead.id, executiveIds };
}

/** The executive an agent reports up to (walking the chart), for the refusal message. */
export function executiveAbove(rows: readonly OrgRow[], agentId: string, executiveIds: Set<string>): OrgRow | null {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const seen = new Set<string>();
  let current = byId.get(agentId)?.reportsTo ?? null;
  while (current && !seen.has(current)) {
    if (executiveIds.has(current)) return byId.get(current) ?? null;
    seen.add(current);
    current = byId.get(current)?.reportsTo ?? null;
  }
  return null;
}

export function agentMessageService(
  db: Db,
  options: {
    push?: Pick<ReturnType<typeof pushNotificationService>, "sendToUser">;
    chats?: Pick<ReturnType<typeof teamChatService>, "notifyPeople">;
    now?: () => Date;
    /** Speaks a message as a voice note (CAF); the default uses the voice call speech settings. */
    voiceNote?: (text: string) => Promise<Buffer>;
    storage?: StorageService;
  } = {},
) {
  const issuesSvc = issueService(db);
  // Approvals already tried on the phone in this process, so a refused send is not retried every sweep.
  const phoneApprovalAttempts = new Set<string>();
  const voiceNote = options.voiceNote ?? (async (text: string) => {
    const settings = resolveVoiceCallSettings(process.env, (await instanceSettingsService(db).getGeneral()).voiceCalls);
    const speech = speechClientFor(settings);
    if (!speech) throw new Error("speech is not set up (Settings > Organisation > Voice calls)");
    const health = await speech.health();
    if (!health.ok) throw new Error(health.detail ?? "the voice service is not running");
    // Said the way a person would say it, not the written message read out
    // (John, 23 Dec 2026): morning briefs were spoken word for word, task
    // codes, colons and all, which is much of why they sounded robotic.
    const spoken = await rewriteForSpeech(text, {
      run: process.env.GSAM_PHONE_VOICE_REWRITE === "off"
        ? null
        : claudeSpokenRewriteRunner({ command: settings.brainCommand, model: "haiku", allowApiKey: settings.allowHostApiKey }),
      signal: AbortSignal.timeout(45_000),
      onError: (error) => logger.warn({ error: error instanceof Error ? error.message : String(error) }, "spoken rewrite failed; speaking the tidied message"),
    });
    return synthesizeVoiceNote(speech, spoken.text, AbortSignal.timeout(120_000));
  });
  const push = options.push ?? pushNotificationService(db);
  const chats = options.chats ?? teamChatService(db);
  const now = options.now ?? (() => new Date());

  async function orgChart(companyId: string): Promise<OrgRow[]> {
    return db
      .select({ id: agents.id, name: agents.name, role: agents.role, title: agents.title, status: agents.status, reportsTo: agents.reportsTo, createdAt: agents.createdAt })
      .from(agents)
      .where(eq(agents.companyId, companyId));
  }

  /**
   * Throws 403 unless the agent may message people; returns its row.
   * `action` names what a read-only route was asked to do (for example
   * "read the money radar"), so its 403 reads as an access rule, not a fault.
   */
  async function assertExecutive(companyId: string, agentId: string, action?: string): Promise<OrgRow> {
    const rows = await orgChart(companyId);
    const self = rows.find((row) => row.id === agentId);
    if (!self || DEAD_AGENT_STATUSES.includes(self.status)) throw forbidden("This agent is not active");
    const { executiveIds } = resolveExecutives(rows);
    if (executiveIds.has(agentId)) return self;
    if (action) throw forbidden(`Only Everest, the C-suite and team leads may ${action}. This is an access rule, not a fault.`);
    const above = executiveAbove(rows, agentId, executiveIds);
    throw forbidden(
      above
        ? `Only Everest, the C-suite and team leads message people directly. Report this to ${above.name} instead, who decides what reaches them.`
        : "Only Everest, the C-suite and team leads message people directly. Report this to your manager instead.",
    );
  }

  /** Active company members, minus people whose owner limited them to other agents. */
  async function people(companyId: string, agentId: string): Promise<AgentMessagePerson[]> {
    const rows = await db
      .select({ userId: companyMemberships.principalId, name: authUsers.name })
      .from(companyMemberships)
      .innerJoin(authUsers, eq(authUsers.id, companyMemberships.principalId))
      .where(and(
        eq(companyMemberships.companyId, companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.status, "active"),
      ));
    if (!rows.length) return [];
    const limits = await db
      .select({ principalId: principalPermissionGrants.principalId, scope: principalPermissionGrants.scope })
      .from(principalPermissionGrants)
      .where(and(
        eq(principalPermissionGrants.companyId, companyId),
        eq(principalPermissionGrants.principalType, "user"),
        eq(principalPermissionGrants.permissionKey, "agents:allowlist"),
        inArray(principalPermissionGrants.principalId, rows.map((row) => row.userId)),
      ));
    const barred = new Set(limits
      .filter((grant) => {
        const ids = (grant.scope as { agentIds?: unknown } | null)?.agentIds;
        return !(Array.isArray(ids) && ids.includes(agentId));
      })
      .map((grant) => grant.principalId));
    return rows
      .filter((row) => !barred.has(row.userId))
      .map((row) => ({ userId: row.userId, name: row.name ?? "Team member" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async function sharedGroups(companyId: string, agentId: string, userId: string) {
    const agentChats = db
      .select({ issueId: issueParticipants.issueId })
      .from(issueParticipants)
      .where(and(eq(issueParticipants.principalType, "agent"), eq(issueParticipants.principalId, agentId)));
    return db
      .select({ id: issues.id, title: issues.title, originId: issues.originId, updatedAt: issues.updatedAt })
      .from(issues)
      .innerJoin(issueParticipants, and(
        eq(issueParticipants.issueId, issues.id),
        eq(issueParticipants.principalType, "user"),
        eq(issueParticipants.principalId, userId),
      ))
      .where(and(
        eq(issues.companyId, companyId),
        eq(issues.originKind, TEAM_CHAT_ORIGIN_KIND),
        isNull(issues.hiddenAt),
        inArray(issues.id, agentChats),
      ))
      .orderBy(desc(issues.updatedAt));
  }

  async function assertMayMessage(companyId: string, agentId: string, userId: string) {
    const allowed = await people(companyId, agentId);
    if (!allowed.some((person) => person.userId === userId)) {
      throw notFound("No active person with that id you may message in this company");
    }
  }

  return {
    assertExecutive,

    async listPeople(companyId: string, agentId: string) {
      await assertExecutive(companyId, agentId);
      return people(companyId, agentId);
    },

    /** Where the agent can reach this person: its direct chat, then shared group chats, newest first. */
    async listChats(companyId: string, agentId: string, userId: string): Promise<AgentMessageChat[]> {
      const self = await assertExecutive(companyId, agentId);
      await assertMayMessage(companyId, agentId, userId);
      const direct = await issuesSvc.getConversation(companyId, agentId, userId);
      const groups = await sharedGroups(companyId, agentId, userId);
      return [
        {
          kind: "direct",
          issueId: direct && !direct.hiddenAt ? direct.id : null,
          title: direct && !direct.hiddenAt ? direct.title : await personalChatTitleFor(db, userId, self.name),
          lastActivityAt: direct && !direct.hiddenAt ? direct.updatedAt.toISOString() : null,
        },
        ...groups.map((group) => ({
          kind: "group" as const,
          issueId: group.id,
          title: group.title,
          lastActivityAt: group.updatedAt.toISOString(),
        })),
      ];
    },

    async send(
      companyId: string,
      agentId: string,
      input: SendAgentMessage,
      meta: { runId?: string | null } = {},
    ): Promise<AgentMessageResult> {
      const self = await assertExecutive(companyId, agentId);
      await assertMayMessage(companyId, agentId, input.userId);
      const at = now();
      if (input.approvalId) {
        // An approval card in the chat (John, 7 Dec): only one of this company's open approvals.
        const [approval] = await db
          .select({ status: approvals.status })
          .from(approvals)
          .where(and(eq(approvals.id, input.approvalId), eq(approvals.companyId, companyId)));
        if (!approval) throw unprocessable("No approval with that id in this company. List them with GET /api/companies/{companyId}/approvals?status=pending.");
        if (approval.status !== "pending" && approval.status !== "revision_requested") {
          throw unprocessable(`That approval is already ${approval.status}. Send the message without approvalId.`);
        }
      }

      // Pick the chat: a named group both are in, else the direct chat (opened on first use).
      let chat: { id: string; identifier: string | null; title: string; originKind: string | null; originId: string | null; kind: "direct" | "group" };
      if (input.chatId) {
        const group = (await sharedGroups(companyId, agentId, input.userId)).find((row) => row.id === input.chatId);
        if (!group) throw unprocessable("That chat does not have both you and this person in it. Leave chatId out to use your direct chat.");
        chat = { id: group.id, identifier: null, title: group.title, originKind: TEAM_CHAT_ORIGIN_KIND, originId: group.originId, kind: "group" };
      } else {
        let direct = await issuesSvc.getConversation(companyId, agentId, input.userId);
        if (direct?.hiddenAt) throw unprocessable("This person has closed their chat with you. Use a shared group chat instead.");
        if (!direct) {
          direct = await issuesSvc.create(companyId, {
            title: await personalChatTitleFor(db, input.userId, self.name),
            assigneeAgentId: agentId,
            conversationAgentId: agentId,
            conversationUserId: input.userId,
            conversationState: "waiting",
            status: "in_review",
            createdByUserId: input.userId,
          } as never) as NonNullable<typeof direct>;
          await logActivity(db, {
            companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
            action: "issue.conversation_opened", entityType: "issue", entityId: direct.id,
            details: { agentId, userId: input.userId, openedBy: "agent_message" },
          });
        }
        chat = { id: direct.id, identifier: direct.identifier ?? null, title: direct.title, originKind: direct.originKind ?? null, originId: direct.originId ?? null, kind: "direct" };
      }

      // Loop guard (not a quota).
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(issueComments)
        .where(and(
          eq(issueComments.issueId, chat.id),
          eq(issueComments.authorAgentId, agentId),
          gte(issueComments.createdAt, new Date(at.getTime() - HOUR_MS)),
          sql`${issueComments.metadata} -> 'outreach' is not null`,
        ));
      if (count >= AGENT_MESSAGE_HOURLY_SAFETY_LIMIT) {
        throw tooManyRequests(`You have sent ${count} messages to this person in the last hour. Wait, or put the rest in one message.`);
      }

      const outreach: NonNullable<IssueCommentMetadata["outreach"]> = {
        priority: input.priority,
        subjectKey: input.subjectKey ?? null,
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
      };
      // The comment service rebuilds an agent comment's metadata, so the
      // outreach marker is set on the saved row afterwards.
      const markOutreach = async (id: string, existing: IssueCommentMetadata | null) => {
        await db
          .update(issueComments)
          .set({ metadata: { ...(existing ?? { version: 1 as const, sections: [] }), outreach } })
          .where(eq(issueComments.id, id));
      };

      // Same subject inside the hour: update the earlier message instead of adding another.
      let updated = false;
      let commentId: string;
      let voiceStatus: string | undefined;
      const earlier = input.subjectKey
        ? (await db
          .select({ id: issueComments.id, metadata: issueComments.metadata })
          .from(issueComments)
          .where(and(
            eq(issueComments.issueId, chat.id),
            eq(issueComments.authorAgentId, agentId),
            isNull(issueComments.deletedAt),
            gte(issueComments.createdAt, new Date(at.getTime() - AGENT_MESSAGE_SUBJECT_WINDOW_MS)),
            sql`${issueComments.metadata} -> 'outreach' ->> 'subjectKey' = ${input.subjectKey}`,
          ))
          .orderBy(desc(issueComments.createdAt))
          .limit(1))[0]
        : undefined;
      if (earlier) {
        await db.update(issueComments).set({ body: input.body, updatedAt: at }).where(eq(issueComments.id, earlier.id));
        await markOutreach(earlier.id, earlier.metadata);
        await db.update(issues).set({ updatedAt: at }).where(eq(issues.id, chat.id));
        commentId = earlier.id;
        updated = true;
      } else {
        // A voice note (John, 11 Dec 2026): spoken first, then the comment and
        // its audio are saved together, so the phone never gets one without the other.
        let audio: Buffer | null = null;
        if (input.voice) {
          try {
            audio = await voiceNote(input.body);
          } catch (err) {
            voiceStatus = `not sent: ${err instanceof Error ? err.message : "speech failed"}`;
            logger.warn({ err, agentId }, "agent message voice note failed; sending text only");
          }
        }
        if (audio) {
          const stored = await (options.storage ?? getStorageService()).putFile({
            companyId,
            namespace: `issues/${chat.id}`,
            originalFilename: "voice-note.caf",
            contentType: "audio/x-caf",
            body: audio,
          });
          commentId = await db.transaction(async (tx) => {
            const comment = await issuesSvc.addComment(chat.id, input.body, { agentId }, { authorType: "agent" }, tx);
            await tx
              .update(issueComments)
              .set({ metadata: { ...(comment.metadata ?? { version: 1 as const, sections: [] }), outreach } })
              .where(eq(issueComments.id, comment.id));
            await issueService(tx as unknown as Db).createAttachment({
              issueId: chat.id,
              issueCommentId: comment.id,
              provider: stored.provider,
              objectKey: stored.objectKey,
              contentType: stored.contentType,
              byteSize: stored.byteSize,
              sha256: stored.sha256,
              originalFilename: stored.originalFilename,
            });
            return comment.id;
          });
          voiceStatus = "attached";
        } else {
          const comment = await issuesSvc.addComment(chat.id, input.body, { agentId }, { authorType: "agent" });
          await markOutreach(comment.id, comment.metadata);
          commentId = comment.id;
        }
      }

      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "agent.message_sent", entityType: "issue", entityId: chat.id,
        details: { toUserId: input.userId, commentId, chatKind: chat.kind, priority: input.priority, subjectKey: input.subjectKey ?? null, approvalId: input.approvalId ?? null, updated },
      });

      // Every message notifies; the person's own quiet hours and pause still apply.
      try {
        if (chat.kind === "group") {
          await chats.notifyPeople(
            { id: chat.id, companyId, identifier: chat.identifier, title: chat.title, originKind: chat.originKind, originId: chat.originId },
            { id: commentId, body: input.body },
            { type: "agent", id: agentId },
          );
        } else {
          const [company] = await db.select({ prefix: companies.issuePrefix }).from(companies).where(eq(companies.id, companyId));
          const ref = normalizeAgentUrlKey(self.name) ?? agentId;
          const [look] = await db.select({ appearance: agents.appearance }).from(agents).where(eq(agents.id, agentId));
          await push.sendToUser(companyId, input.userId, {
            title: input.priority === "urgent" ? `${self.name}: urgent` : self.name,
            body: teamChatSnippet(input.body),
            url: `/${company?.prefix ?? ""}/chats/${encodeURIComponent(ref)}#comment-${commentId}`,
            tag: `chat:${chat.id}`,
            // The phone asks for the gem at 96pt, 2x (as the app does).
            sender: { name: self.name, agentId, avatarUrl: agentAvatarUrl(resolveAgentAppearance(look?.appearance, agentId), 96, 2) },
          });
        }
      } catch (err) {
        logger.warn({ err, issueId: chat.id }, "agent message push failed");
      }

      if (input.voice && !voiceStatus) voiceStatus = "not sent: an update to an earlier message on the same subject is text only";
      return { issueId: chat.id, commentId, chat: { kind: chat.kind, title: chat.title }, updated, ...(voiceStatus ? { voiceNote: voiceStatus } : {}) };
    },

    /**
     * Sends now, or keeps the message for sendAt when that is more than a
     * minute away (John, 11 Dec 2026: "remind me at 5" from the phone).
     */
    async sendOrSchedule(
      companyId: string,
      agentId: string,
      input: SendAgentMessage,
      meta: { runId?: string | null } = {},
    ): Promise<AgentMessageResult | AgentMessageScheduledResult> {
      const sendAt = input.sendAt ? new Date(input.sendAt) : null;
      const at = now();
      if (!sendAt || sendAt.getTime() <= at.getTime() + SCHEDULE_MIN_AHEAD_MS) {
        const { sendAt: _ignored, ...rest } = input;
        return this.send(companyId, agentId, rest, meta);
      }
      if (sendAt.getTime() > at.getTime() + SCHEDULE_MAX_AHEAD_MS) {
        throw unprocessable("A scheduled message can be at most a year ahead.");
      }
      if (input.approvalId) throw unprocessable("Send an approval request now, not later: leave sendAt out.");
      await assertExecutive(companyId, agentId);
      await assertMayMessage(companyId, agentId, input.userId);
      if (input.chatId) {
        const group = (await sharedGroups(companyId, agentId, input.userId)).find((row) => row.id === input.chatId);
        if (!group) throw unprocessable("That chat does not have both you and this person in it. Leave chatId out to use your direct chat.");
      }
      const [{ pending }] = await db
        .select({ pending: sql<number>`count(*)::int` })
        .from(agentScheduledMessages)
        .where(and(eq(agentScheduledMessages.companyId, companyId), eq(agentScheduledMessages.agentId, agentId), eq(agentScheduledMessages.status, "pending")));
      if (pending >= SCHEDULED_PENDING_LIMIT) {
        throw tooManyRequests(`You already have ${pending} messages waiting to send. Cancel some first (GET /api/agents/me/messages/scheduled).`);
      }
      const [row] = await db
        .insert(agentScheduledMessages)
        .values({
          companyId,
          agentId,
          userId: input.userId,
          chatId: input.chatId ?? null,
          body: input.body,
          priority: input.priority,
          subjectKey: input.subjectKey ?? null,
          voice: input.voice ?? false,
          sendAt,
          createdByRunId: meta.runId ?? null,
        })
        .returning();
      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "agent.message_scheduled", entityType: "agent", entityId: agentId,
        details: { scheduledMessageId: row.id, toUserId: input.userId, sendAt: sendAt.toISOString() },
      });
      return { scheduled: true, message: scheduledView(row) };
    },

    /** This agent's scheduled messages, soonest first; pending only unless all is asked for. */
    async listScheduled(companyId: string, agentId: string, filter: { userId?: string; all?: boolean } = {}): Promise<AgentScheduledMessage[]> {
      const rows = await db
        .select()
        .from(agentScheduledMessages)
        .where(and(
          eq(agentScheduledMessages.companyId, companyId),
          eq(agentScheduledMessages.agentId, agentId),
          filter.userId ? eq(agentScheduledMessages.userId, filter.userId) : undefined,
          filter.all ? undefined : eq(agentScheduledMessages.status, "pending"),
        ))
        .orderBy(agentScheduledMessages.sendAt)
        .limit(200);
      return rows.map(scheduledView);
    },

    async cancelScheduled(companyId: string, agentId: string, id: string, meta: { runId?: string | null } = {}): Promise<AgentScheduledMessage> {
      const [row] = await db
        .update(agentScheduledMessages)
        .set({ status: "cancelled", updatedAt: now() })
        .where(and(
          eq(agentScheduledMessages.id, id),
          eq(agentScheduledMessages.companyId, companyId),
          eq(agentScheduledMessages.agentId, agentId),
          eq(agentScheduledMessages.status, "pending"),
        ))
        .returning();
      if (!row) throw notFound("No pending scheduled message with that id");
      await logActivity(db, {
        companyId, actorType: "agent", actorId: agentId, agentId, runId: meta.runId ?? null,
        action: "agent.message_schedule_cancelled", entityType: "agent", entityId: agentId,
        details: { scheduledMessageId: id },
      });
      return scheduledView(row);
    },

    /** Sends every scheduled message that is due. Called every half minute. */
    async sendDueScheduled(limit = 20): Promise<number> {
      const at = now();
      // A send that died mid-way (restart) is tried again after ten minutes.
      await db
        .update(agentScheduledMessages)
        .set({ status: "pending", updatedAt: at })
        .where(and(
          eq(agentScheduledMessages.status, "sending"),
          lt(agentScheduledMessages.updatedAt, new Date(at.getTime() - 10 * 60_000)),
        ));
      const claimed = await db.execute<{ id: string }>(sql`
        update agent_scheduled_messages set status = 'sending', updated_at = ${at.toISOString()}::timestamptz
        where id in (
          select id from agent_scheduled_messages
          where status = 'pending' and send_at <= ${at.toISOString()}::timestamptz
          order by send_at
          limit ${limit}
          for update skip locked
        )
        returning id
      `);
      let sent = 0;
      for (const { id } of claimed) {
        const [row] = await db.select().from(agentScheduledMessages).where(eq(agentScheduledMessages.id, id));
        if (!row) continue;
        try {
          const result = await this.send(row.companyId, row.agentId, {
            userId: row.userId,
            body: row.body,
            priority: row.priority as SendAgentMessage["priority"],
            ...(row.subjectKey ? { subjectKey: row.subjectKey } : {}),
            ...(row.chatId ? { chatId: row.chatId } : {}),
            ...(row.voice ? { voice: true } : {}),
          });
          await db
            .update(agentScheduledMessages)
            .set({ status: "sent", sentAt: now(), commentId: result.commentId, lastError: null, updatedAt: now() })
            .where(eq(agentScheduledMessages.id, id));
          sent += 1;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await db
            .update(agentScheduledMessages)
            .set({ status: "failed", lastError: message.slice(0, 500), updatedAt: now() })
            .where(eq(agentScheduledMessages.id, id));
          logger.warn({ err, scheduledMessageId: id }, "scheduled agent message could not be sent");
        }
      }
      return sent;
    },

    /**
     * Approvals reach the phone as soon as they are raised (John, 12 Dec 2026),
     * not only on the next round-up: each new pending approval for a person
     * whose Messages chat is mirrored to iMessage or WhatsApp is sent there by
     * the agent on that phone line, with its APPROVE/REJECT code. An approval
     * already sent to them (a mission card, a round-up) is not sent again.
     */
    async sendNewApprovalsToPhones(limit = 5): Promise<number> {
      const at = now();
      const rows = await db.execute<{
        approval_id: string; company_id: string; user_id: string; agent_id: string;
        title: string; requester: string | null;
      }>(sql`
        select a.id as approval_id, a.company_id, a.approver_user_id as user_id, e.assigned_agent_id as agent_id,
          coalesce(nullif(a.payload->>'title', ''), nullif(a.payload->>'summary', ''), nullif(a.payload->>'name', ''), replace(a.type, '_', ' ')) as title,
          req.name as requester
        from approvals a
        join issues i on i.company_id = a.company_id and i.conversation_user_id = a.approver_user_id
        join chat_conversations conv on conv.issue_id = i.id and conv.company_id = i.company_id
          and conv.state in ('active', 'waiting')
        join chat_endpoints e on e.id = conv.endpoint_id and e.company_id = conv.company_id
          and e.status in ('active', 'verifying') and e.provider in ('imessage-photon', 'whatsapp-web')
          and e.publication_mode = 'automatic' and i.conversation_agent_id = e.assigned_agent_id
        left join agents req on req.id = a.requested_by_agent_id
        where a.status = 'pending' and a.approver_user_id is not null
          and a.created_at > ${new Date(at.getTime() - PHONE_APPROVAL_WINDOW_MS).toISOString()}::timestamptz
          and a.created_at < ${new Date(at.getTime() - PHONE_APPROVAL_GRACE_MS).toISOString()}::timestamptz
          and not exists (select 1 from issue_comments c where c.company_id = a.company_id
            and c.metadata->'outreach'->>'approvalId' = a.id::text)
        order by a.created_at asc
        limit ${limit * 4}
      `);
      let sent = 0;
      const seen = new Set<string>();
      for (const row of rows) {
        if (sent >= limit) break;
        if (seen.has(row.approval_id) || phoneApprovalAttempts.has(row.approval_id)) continue;
        seen.add(row.approval_id);
        phoneApprovalAttempts.add(row.approval_id);
        try {
          await this.send(row.company_id, row.agent_id, {
            userId: row.user_id,
            // The phone adds "Approval needed: <title>" and the reply code; the card in Messages shows the title.
            body: row.requester ? `${row.requester} needs your go-ahead on this one.` : "This one needs your go-ahead.",
            priority: "normal",
            approvalId: row.approval_id,
            subjectKey: `approval-${row.approval_id}`,
          });
          sent += 1;
        } catch (err) {
          logger.warn({ err, approvalId: row.approval_id }, "approval could not be sent to the phone");
        }
      }
      return sent;
    },
  };
}

/** New approvals sent to the phone: raised in the last day, and over a minute ago so the agent's own card goes first. */
const PHONE_APPROVAL_WINDOW_MS = 24 * 60 * 60_000;
const PHONE_APPROVAL_GRACE_MS = 60_000;

const SCHEDULE_MIN_AHEAD_MS = 60_000;
const SCHEDULE_MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;
const SCHEDULED_PENDING_LIMIT = 200;

function scheduledView(row: typeof agentScheduledMessages.$inferSelect): AgentScheduledMessage {
  return {
    id: row.id,
    userId: row.userId,
    chatId: row.chatId,
    body: row.body,
    priority: row.priority as AgentScheduledMessage["priority"],
    subjectKey: row.subjectKey,
    voice: row.voice,
    sendAt: row.sendAt.toISOString(),
    status: row.status as AgentScheduledMessage["status"],
    lastError: row.lastError,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type AgentMessageService = ReturnType<typeof agentMessageService>;
