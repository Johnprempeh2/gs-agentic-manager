import { z } from "zod";
import { createStandingOrderSchema, mcpToolHints, proposeMissionSchema, sendAgentMessageSchema, updateMissionSchema } from "@greatstone/shared";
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
  "sendAt: send it later, as an ISO 8601 time with offset (in the person's time zone, London unless you know otherwise). Use it whenever you promise to come back: 'remind me at 5', 'check in Friday morning', 'chase Ben if no reply by Tuesday'. Write the body as it should read when it arrives, with what to do next. Confirm the time back to them in your reply.",
  "voice: also send it as a spoken voice note (the text stays as its transcript); use it for the morning update, a quick personal check-in, or whenever the person prefers voice notes. The result says whether the voice note went.",
].join(" ");

// Missions (John, 11 Dec 2026): a goal or errand someone mentions becomes a plan card; their yes sets it up.
const MISSION_PROPOSE_DESCRIPTION = [
  "Propose a mission to a person: turn a goal or errand they mentioned (a visa, a move, a trip, a hire, a filing, an event) into a ready plan they approve with one tap, or APPROVE by text.",
  "Research first from official sources, then give: title, outcome (what done looks like), targetDate, 3 to 12 steps (key, title, detail, dueDate, owner agent or person, after for order),",
  "checklist of documents and things to gather, notes with sources, costs and risks, checkIn cadence, and message in your own voice.",
  "On their yes GSAM creates the mission task you own, a task per step and scheduled check-ins, and wakes you to start. Executives only.",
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
    makeTool(
      "messaging_list_scheduled",
      "List the reminders and follow-up messages you have scheduled (pending only unless all is true), soonest first. Check before scheduling another on the same subject.",
      mcpToolHints("read"),
      z.object({ userId: z.string().trim().min(1).max(128).optional(), all: z.boolean().optional() }),
      async ({ userId, all }) => {
        const query = new URLSearchParams();
        if (userId) query.set("userId", userId);
        if (all) query.set("all", "true");
        const suffix = query.toString() ? `?${query}` : "";
        return client.requestJson("GET", `/agents/me/messages/scheduled${suffix}`);
      },
    ),
    makeTool(
      "messaging_cancel_scheduled",
      "Cancel a scheduled message that has not gone out, for example when the person says the reminder is no longer needed.",
      mcpToolHints("write"),
      z.object({ id: z.string().uuid() }),
      async ({ id }) => client.requestJson("DELETE", `/agents/me/messages/scheduled/${encodeURIComponent(id)}`),
    ),
    makeTool(
      "missions_propose",
      MISSION_PROPOSE_DESCRIPTION,
      mcpToolHints("write"),
      proposeMissionSchema,
      async (input) => client.requestJson("POST", "/agents/me/missions", { body: input }),
    ),
    makeTool(
      "missions_start_from_reply",
      "When the person answers a mission plan card in words with a clear yes (\"yes\", \"go ahead\", \"do it\", a thumbs up), for example by text, start it from their message: pass the plan's approvalId and their message's commentId. A reply that asks, hedges or changes the plan is refused; answer it and propose again if needed.",
      mcpToolHints("write"),
      z.object({ approvalId: z.string().uuid(), commentId: z.string().uuid() }),
      async ({ approvalId, commentId }) => client.requestJson("POST", `/agents/me/missions/${encodeURIComponent(approvalId)}/start`, { body: { commentId } }),
    ),
    makeTool(
      "missions_update",
      "When the person asks to change a running mission in words, do it: action pause (until: a date to restart by itself, or leave out to pause until they say), resume, cancel (closes the mission and its open steps), or check_in with a new checkIn cadence. Add reason in their words. Confirm back in one line.",
      mcpToolHints("write"),
      z.object({ approvalId: z.string().uuid(), ...updateMissionSchema.shape }),
      async ({ approvalId, ...body }) => client.requestJson("PATCH", `/agents/me/missions/${encodeURIComponent(approvalId)}`, { body }),
    ),
    makeTool(
      "missions_list",
      "List the missions you run or proposed (open ones; all: true includes closed), with each step's task and status. Check it before proposing so you never send a duplicate.",
      mcpToolHints("read"),
      z.object({ userId: z.string().trim().min(1).max(128).optional(), all: z.boolean().optional() }),
      async ({ userId, all }) => {
        const params = new URLSearchParams();
        if (userId) params.set("userId", userId);
        if (all) params.set("all", "true");
        const query = params.toString();
        return client.requestJson("GET", `/agents/me/missions${query ? `?${query}` : ""}`);
      },
    ),
    makeTool(
      "standing_orders_create",
      [
        "Set up a standing order when a person asks for something on a schedule (\"every Friday at 5 send me new leads\", \"each morning check visa slots and tell me when one opens\").",
        "Give title (the name they would use to stop it), instructions (everything a future run needs), kind (report: always send; watch: only when the condition is met),",
        "cron (five fields) in their timezone, and scheduleLabel as they would say it. Each run sends its result to their chat. Executives only.",
      ].join(" "),
      mcpToolHints("write"),
      createStandingOrderSchema,
      async (input) => client.requestJson("POST", "/agents/me/standing-orders", { body: input }),
    ),
    makeTool(
      "standing_orders_list",
      "List the standing orders you run (optionally for one person). Check it before setting one up, and when someone asks what you do for them on a schedule.",
      mcpToolHints("read"),
      z.object({ userId: z.string().trim().min(1).max(128).optional() }),
      async ({ userId }) => client.requestJson("GET", `/agents/me/standing-orders${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`),
    ),
    makeTool(
      "standing_orders_stop",
      "Stop a standing order you run, when the person asks (\"stop the Friday summary\"). Find its routineId with standing_orders_list.",
      mcpToolHints("write"),
      z.object({ routineId: z.string().uuid() }),
      async ({ routineId }) => client.requestJson("DELETE", `/agents/me/standing-orders/${encodeURIComponent(routineId)}`),
    ),
  ];
}
