import { z } from "zod";
import { mcpToolHints, sendAgentMessageSchema } from "@greatstone/shared";
import type { PaperclipApiClient } from "./client.js";
import { makeTool, type ToolDefinition } from "./tools.js";

// Agent messages (John, 6 Dec 2026): Everest and the executive agents message
// people first. Kept out of tools.ts so the frozen legacy capability inventory
// and its source anchors are unchanged.

const MESSAGE_PERSON_DESCRIPTION = [
  "Message a person first, without waiting for them to write. Only Everest (the lead), the C-suite and team leads (agents with reports) may;",
  "other agents get a 403 naming the executive to report to instead.",
  "Send what the person needs to know or decide, when it matters: a decision waiting on them, work ready for their review, something broken, a result they asked for.",
  "Every message notifies their phone, so lead with the point in one or two sentences.",
  "priority: urgent (blocking work, a client waiting, something broken), normal (default), fyi (progress nobody is waiting on).",
  "subjectKey: what it is about, such as a task identifier; a second message on the same subject within the hour updates the first instead of adding another.",
  "chatId: post in a group chat you and the person are both in (messaging_list_chats) when the subject belongs to that room; leave it out for your direct chat with them.",
  "approvalId: when the message asks the person to approve something, pass the pending approval's id (GET /companies/{companyId}/approvals?status=pending) and they get Approve and Reject buttons right in the chat.",
  "Before messaging, check memory for what this person has said they want to hear about, and save any new preference they state in conversation (for example 'always tell me about new leads').",
].join(" ");

export function messagingTools(client: PaperclipApiClient): ToolDefinition[] {
  return [
    makeTool(
      "messaging_list_people",
      "List the people you may message first (userId and name). Only Everest, the C-suite and team leads may message people.",
      mcpToolHints("read"),
      z.object({}),
      async () => client.requestJson("GET", "/agents/me/messages/people"),
    ),
    makeTool(
      "messaging_list_chats",
      "List where you can reach one person: your direct chat with them first, then group chats you are both in, newest first. Use a group's issueId as chatId in messaging_send.",
      mcpToolHints("read"),
      z.object({ userId: z.string().trim().min(1).max(128) }),
      async ({ userId }) => client.requestJson("GET", `/agents/me/messages/chats?userId=${encodeURIComponent(userId)}`),
    ),
    makeTool(
      "messaging_send",
      MESSAGE_PERSON_DESCRIPTION,
      mcpToolHints("write"),
      sendAgentMessageSchema,
      async (input) => client.requestJson("POST", "/agents/me/messages", { body: input }),
    ),
  ];
}
