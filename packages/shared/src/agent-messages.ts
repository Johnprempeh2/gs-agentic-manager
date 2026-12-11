import { z } from "zod";

/**
 * Agent messages (John, 6 Dec 2026): Everest and the executive agents may
 * message a person first, without waiting for that person to write. Agents
 * below the executives report up instead. There is no quota: every message
 * notifies, and the agent judges priority. A message lands in the agent's
 * direct chat with the person, or in a group chat both are members of.
 */
export const AGENT_MESSAGE_PRIORITIES = ["urgent", "normal", "fyi"] as const;
export type AgentMessagePriority = (typeof AGENT_MESSAGE_PRIORITIES)[number];

/** A second message on the same subject inside this window updates the first. */
export const AGENT_MESSAGE_SUBJECT_WINDOW_MS = 60 * 60_000;

/**
 * Loop guard, not a quota: one agent sending this many messages to one person
 * in an hour is a runaway, so the next is refused until the hour passes.
 */
export const AGENT_MESSAGE_HOURLY_SAFETY_LIMIT = 30;

export const sendAgentMessageSchema = z
  .object({
    /** The person to message (their user id, from GET /agents/me/messages/people). */
    userId: z.string().trim().min(1).max(128),
    body: z.string().trim().min(1).max(8000),
    priority: z.enum(AGENT_MESSAGE_PRIORITIES).default("normal"),
    /** What the message is about, such as a task id; a repeat within the hour updates the earlier message. */
    subjectKey: z.string().trim().min(1).max(200).optional(),
    /** A group chat to post in instead of the direct chat; both the agent and the person must be members. */
    chatId: z.string().uuid().optional(),
    /** A pending approval to show as a card the person can approve or reject from the chat. */
    approvalId: z.string().uuid().optional(),
    /**
     * Send later (ISO 8601 with a time zone offset, such as 2026-12-11T17:00:00+00:00):
     * a reminder or follow-up the agent promised. Within a minute of now it sends at once.
     */
    sendAt: z.string().datetime({ offset: true }).optional(),
    /** Also send it as a spoken voice note, with the text kept as its transcript. */
    voice: z.boolean().optional(),
  })
  .strict();

export type SendAgentMessage = z.infer<typeof sendAgentMessageSchema>;

export const AGENT_SCHEDULED_MESSAGE_STATUSES = ["pending", "sending", "sent", "cancelled", "failed"] as const;
export type AgentScheduledMessageStatus = (typeof AGENT_SCHEDULED_MESSAGE_STATUSES)[number];

export interface AgentScheduledMessage {
  id: string;
  userId: string;
  chatId: string | null;
  body: string;
  priority: AgentMessagePriority;
  subjectKey: string | null;
  voice: boolean;
  sendAt: string;
  status: AgentScheduledMessageStatus;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

/** What a send with a future sendAt returns: the message is stored and goes out at sendAt. */
export interface AgentMessageScheduledResult {
  scheduled: true;
  message: AgentScheduledMessage;
}

export interface AgentMessageChat {
  kind: "direct" | "group";
  /** The chat's issue id; null for a direct chat not opened yet (the first message opens it). */
  issueId: string | null;
  title: string;
  lastActivityAt: string | null;
}

export interface AgentMessagePerson {
  userId: string;
  name: string;
}

export interface AgentMessageResult {
  issueId: string;
  commentId: string;
  chat: { kind: "direct" | "group"; title: string };
  /** True when an earlier message on the same subject was updated instead of a new one sent. */
  updated: boolean;
  /** With voice: whether the voice note went with it, or why not. */
  voiceNote?: "attached" | string;
}

/** An executive agent starts a group chat with people (POST /agents/me/team-chats). */
export const createAgentTeamChatSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** People to bring in (user ids from GET /agents/me/messages/people). */
  userIds: z.array(z.string().trim().min(1).max(128)).min(1).max(20),
  /** Other agents to bring in. */
  agentIds: z.array(z.string().uuid()).max(10).default([]),
  /** The first message: why this group exists and what you need from whom. */
  body: z.string().trim().min(1).max(8000).optional(),
});
export type CreateAgentTeamChat = z.infer<typeof createAgentTeamChatSchema>;
