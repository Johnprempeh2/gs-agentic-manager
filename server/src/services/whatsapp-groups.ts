import { timingSafeEqual } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { and, asc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@greatstone/db";
import { agents, authUsers, issueComments, issues } from "@greatstone/db";
import {
  TEAM_CHAT_ORIGIN_KIND,
  parseTeamChatGuest,
  teamChatGuestBody,
  teamChatWhatsAppText,
} from "@greatstone/shared";
import { logger } from "../middleware/logger.js";
import { teamChatService } from "./team-chats.js";

/**
 * Everest in real WhatsApp groups (John, 12 Dec 2026). A relay on the PC holds
 * Everest's own WhatsApp number as a linked device. Each group the owner lists
 * in the private config is bridged to one GSAM group chat: guests' messages
 * come in as "**Name** · WhatsApp" messages, and everything GSAM members and
 * agents say in the chat goes back out to the group from Everest's number.
 * Guests are outside GSAM, so their words are conversation, never authority.
 */

const phone = z.string().regex(/^[1-9]\d{7,14}$/);
const groupJid = z.string().regex(/^\d{5,40}(?:-\d{5,20})?@g\.us$/);
const providerId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
// The relay runs beside GSAM on the same machine (loopback) or elsewhere on the tailnet (HTTPS).
const privateOrigin = z.url().transform((value) => new URL(value)).refine((url) =>
  ((url.protocol === "https:" && /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(url.hostname)) ||
    (url.protocol === "http:" && url.hostname === "127.0.0.1"))
  && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash,
);

const configSchema = z.object({
  companyId: z.uuid(),
  /** A GSAM member of every bridged chat; guest turns run on their behalf. */
  ownerUserId: z.string().min(1).max(128),
  /** The agent that speaks as the WhatsApp number (Everest): its messages go out without a name. */
  agentId: z.uuid(),
  bot: phone,
  ingressOrigin: privateOrigin,
  relayOrigin: privateOrigin,
  ingressKey: z.string().regex(/^[a-f0-9]{64}$/),
  replyKey: z.string().regex(/^[a-f0-9]{64}$/),
  groups: z.array(z.object({ jid: groupJid, chatId: z.uuid() }).strict()).min(1).max(50),
}).strict().refine((config) =>
  config.ingressKey !== config.replyKey &&
  new Set(config.groups.map((group) => group.jid)).size === config.groups.length &&
  new Set(config.groups.map((group) => group.chatId)).size === config.groups.length,
);

export type WhatsAppGroupsConfig = z.infer<typeof configSchema>;

export function parseWhatsAppGroupsConfig(value: unknown): WhatsAppGroupsConfig | null {
  const parsed = configSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The private config file, owner-only (mode 0600), or null when groups are off. */
export function whatsappGroupsConfig(path = process.env.GSAM_WHATSAPP_GROUPS_CONFIG_FILE): WhatsAppGroupsConfig | null {
  if (!path) return null;
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid?.() || info.size > 16_384) return null;
    return parseWhatsAppGroupsConfig(JSON.parse(readFileSync(fd, "utf8")));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export const whatsappGroupInboundSchema = z.object({
  id: providerId,
  bot: phone,
  group: groupJid,
  /** The guest's number (digits) and the name WhatsApp shows for them. */
  from: z.string().regex(/^\d{5,20}$/),
  name: z.string().trim().max(80).optional(),
  text: z.string().trim().min(1).max(4000),
}).strict();
export type WhatsAppGroupInbound = z.infer<typeof whatsappGroupInboundSchema>;

export function authorizedWhatsAppGroupsIngress(origin: string, header: string | undefined, config: WhatsAppGroupsConfig) {
  if (origin !== config.ingressOrigin.origin) return false;
  const expected = Buffer.from(`Bearer ${config.ingressKey}`);
  const provided = Buffer.from(header ?? "");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

type Wake = (agentId: string, input: { chat: { id: string; companyId: string }; commentId: string; requestedByUserId: string; listen: boolean }) => Promise<unknown>;

/** How far back the first sweep after a start looks; the relay drops repeats by message id. */
const RESEND_WINDOW_MS = 10 * 60 * 1000;

export function whatsappGroupService(
  db: Db,
  config: WhatsAppGroupsConfig,
  options: {
    wake: Wake;
    send?: typeof fetch;
    now?: () => number;
    chats?: ReturnType<typeof teamChatService>;
  },
) {
  const chats = options.chats ?? teamChatService(db);
  const send = options.send ?? fetch;
  const now = options.now ?? Date.now;
  const chatByGroup = new Map(config.groups.map((group) => [group.jid, group.chatId]));
  const groupByChat = new Map(config.groups.map((group) => [group.chatId, group.jid]));
  const cursor = new Map<string, Date>();

  async function loadChat(chatId: string) {
    const [chat] = await db
      .select({ id: issues.id, companyId: issues.companyId, originKind: issues.originKind, originId: issues.originId, identifier: issues.identifier, title: issues.title })
      .from(issues)
      .where(and(eq(issues.id, chatId), eq(issues.companyId, config.companyId), eq(issues.originKind, TEAM_CHAT_ORIGIN_KIND), isNull(issues.hiddenAt)));
    return chat ?? null;
  }

  return {
    /** A guest's message from a bridged group: saved in the chat, then handled like a person's message. */
    async receive(input: WhatsAppGroupInbound): Promise<"saved" | "duplicate" | "unknown_group"> {
      if (input.bot !== config.bot) return "unknown_group";
      const chatId = chatByGroup.get(input.group);
      if (!chatId) return "unknown_group";
      const chat = await loadChat(chatId);
      if (!chat || !(await chats.isParticipant(chat.id, { type: "user", id: config.ownerUserId }))) return "unknown_group";
      const [seen] = await db
        .select({ id: issueComments.id })
        .from(issueComments)
        .where(and(eq(issueComments.issueId, chat.id), sql`${issueComments.metadata}->'whatsappGroup'->>'messageId' = ${input.id}`))
        .limit(1);
      if (seen) return "duplicate";
      const body = teamChatGuestBody(input.name || `+${input.from}`, input.text);
      const [comment] = await db
        .insert(issueComments)
        .values({
          companyId: chat.companyId,
          issueId: chat.id,
          authorType: "system",
          body,
          metadata: { version: 1, sections: [], whatsappGroup: { messageId: input.id, group: input.group, from: input.from } },
        })
        .returning({ id: issueComments.id, body: issueComments.body });
      await db.update(issues).set({ updatedAt: new Date() }).where(eq(issues.id, chat.id));
      void chats.notifyPeople(chat, comment!, { type: "user", id: "" });
      // A guest's plain words can ask a member agent by name, like a person's.
      const asked = await chats.agentsToWake(chat, input.text, { type: "user", id: config.ownerUserId });
      for (const agentId of asked) {
        await options.wake(agentId, { chat, commentId: comment!.id, requestedByUserId: config.ownerUserId, listen: false });
      }
      chats.scheduleListen(
        chat,
        { author: { type: "user", id: config.ownerUserId }, commentId: comment!.id, wokeAgents: asked.length > 0 },
        (agentId, look) => options.wake(agentId, { chat, commentId: look.commentId, requestedByUserId: look.requestedByUserId, listen: true }),
      );
      return "saved";
    },

    /**
     * Send what members and agents said in each bridged chat since the last
     * sweep. Stops at the first failure so order holds; the next sweep retries.
     */
    async sweep(limit = 20): Promise<number> {
      let sent = 0;
      for (const [chatId, group] of groupByChat) {
        const since = cursor.get(chatId) ?? new Date(now() - RESEND_WINDOW_MS);
        const rows = await db
          .select({
            id: issueComments.id,
            body: issueComments.body,
            createdAt: issueComments.createdAt,
            authorAgentId: issueComments.authorAgentId,
            authorUserId: issueComments.authorUserId,
            agentName: agents.name,
            userName: authUsers.name,
          })
          .from(issueComments)
          .leftJoin(agents, eq(agents.id, issueComments.authorAgentId))
          .leftJoin(authUsers, eq(authUsers.id, issueComments.authorUserId))
          .where(and(
            eq(issueComments.issueId, chatId),
            eq(issueComments.companyId, config.companyId),
            isNull(issueComments.deletedAt),
            gt(issueComments.createdAt, since),
            ne(issueComments.authorType, "system"),
          ))
          .orderBy(asc(issueComments.createdAt))
          .limit(limit);
        for (const row of rows) {
          if (parseTeamChatGuest(row.body)) {
            cursor.set(chatId, row.createdAt);
            continue;
          }
          const words = teamChatWhatsAppText(row.body);
          const speaker = row.authorAgentId === config.agentId ? null : row.authorAgentId ? row.agentName ?? "Agent" : row.userName ?? "Someone";
          const text = speaker ? `*${speaker}*: ${words}` : words;
          if (!words) {
            cursor.set(chatId, row.createdAt);
            continue;
          }
          try {
            const response = await send(new URL("/v1/whatsapp-groups/messages", config.relayOrigin), {
              method: "POST",
              headers: { authorization: `Bearer ${config.replyKey}`, "content-type": "application/json" },
              body: JSON.stringify({ id: row.id, bot: config.bot, group, text: text.length <= 3900 ? text : `${Array.from(text).slice(0, 1900).join("")}\n\n(Shortened. The full message is in GSAM.)` }),
              redirect: "error",
              signal: AbortSignal.timeout(10_000),
            });
            if (!response.ok) {
              logger.warn({ chatId, status: response.status }, "WhatsApp group relay refused a message");
              break;
            }
          } catch (err) {
            logger.warn({ err, chatId }, "WhatsApp group relay unavailable");
            break;
          }
          cursor.set(chatId, row.createdAt);
          sent += 1;
        }
        if (!rows.length && !cursor.has(chatId)) cursor.set(chatId, since);
      }
      return sent;
    },
  };
}
