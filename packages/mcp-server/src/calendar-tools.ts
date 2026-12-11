import { z } from "zod";
import { connectPersonCalendarSchema, mcpToolHints } from "@greatstone/shared";
import type { PaperclipApiClient } from "./client.js";
import { makeTool, type ToolDefinition } from "./tools.js";

// Meeting autopilot (ideas lab, 11 Dec 2026). Kept out of tools.ts so the
// frozen legacy capability inventory and its source anchors are unchanged.

export function calendarTools(client: PaperclipApiClient): ToolDefinition[] {
  return [
    makeTool(
      "calendar_connect",
      [
        "Read a person's calendar from its private iCal link (Google Calendar: Settings, the calendar, 'Secret address in iCal format'; Outlook: Settings, Shared calendars, Publish, ICS link; or any webcal:// link).",
        "From then on the server checks it every 15 minutes with no AI cost, and wakes you shortly before each meeting to send them a brief, and just after it to offer the follow-up.",
        "The link is a secret: never repeat it in a message, a task or memory. leadMinutes sets how early the brief comes (default 15).",
      ].join(" "),
      mcpToolHints("write"),
      connectPersonCalendarSchema,
      async (input) => client.requestJson("POST", "/agents/me/calendars", { body: input }),
    ),
    makeTool(
      "calendar_upcoming",
      "Meetings in the next hours (default 24, up to 36) for the people whose calendars you read, with guests, times and notes. Use it to prepare someone's day or answer 'what's on today?'.",
      mcpToolHints("read"),
      z.object({ userId: z.string().optional(), hours: z.number().int().min(1).max(36).optional() }),
      async ({ userId, hours }) => {
        const query = new URLSearchParams();
        if (userId) query.set("userId", userId);
        if (hours) query.set("hours", String(hours));
        const qs = query.toString();
        return client.requestJson("GET", `/agents/me/calendars/upcoming${qs ? `?${qs}` : ""}`);
      },
    ),
    makeTool(
      "calendar_list",
      "List the calendars you read for people, with when each was last read and any error.",
      mcpToolHints("read"),
      z.object({}),
      async () => client.requestJson("GET", "/agents/me/calendars"),
    ),
    makeTool(
      "calendar_disconnect",
      "Stop reading a person's calendar, when they ask or the link stops working.",
      mcpToolHints("write"),
      z.object({ calendarId: z.string().uuid() }),
      async ({ calendarId }) => client.requestJson("DELETE", `/agents/me/calendars/${encodeURIComponent(calendarId)}`),
    ),
  ];
}
