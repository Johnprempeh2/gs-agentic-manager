import { z } from "zod";

/**
 * A chat as its own record (GRE-8959, step 1 of the chat redesign on GRE-296).
 * It sits on top of the chat's issue for now: messages, cards and files are
 * still read and written through `issueId`.
 */
export const CHAT_KINDS = ["personal", "team", "board_question"] as const;
export type ChatKind = (typeof CHAT_KINDS)[number];

/** "owner" and "agent" may write in the chat; "reader" is an admin looking in, read only. */
export type ChatAccess = "owner" | "agent" | "reader";

export interface Chat {
  id: string;
  companyId: string;
  kind: ChatKind;
  ownerUserId: string | null;
  agentId: string | null;
  issueId: string;
  /** As this viewer reads it: "Your chat with Everest" or "Ben's chat with Everest". */
  title: string;
  access: ChatAccess;
  createdAt: string;
  lastMessageAt: string | null;
  /** Hidden from the owner's list until a new message arrives. Cards stay open. */
  archivedAt: string | null;
}

/** `GET /api/chats/:chatId`: the chat and the issue that holds its messages. */
export interface ChatDetail<TIssue = unknown> {
  chat: Chat;
  issue: TIssue;
}

export const updateChatSchema = z.object({ archived: z.boolean() }).strict();
export type UpdateChat = z.infer<typeof updateChatSchema>;
