import { z } from "zod";
import { createAgentWatchSchema, mcpToolHints } from "@greatstone/shared";
import type { PaperclipApiClient } from "./client.js";
import { makeTool, type ToolDefinition } from "./tools.js";

// Watches (ideas lab, 11 Dec 2026). Kept out of tools.ts so the frozen legacy
// capability inventory and its source anchors are unchanged.

const WATCH_DESCRIPTION = [
  "Keep an eye on something for a person and hear back only when it changes. Use it whenever someone says 'tell me when', 'let me know if', 'keep an eye on' or 'watch'.",
  "The server checks it on a schedule with plain code (no AI cost); you are woken with what changed, or with onChange 'message' the person gets a short note straight away.",
  "kind 'page': target { url, contains? } for a public web page, such as a flight status page with contains 'Landed', a competitor's pricing page, or a government visa status page. With contains it fires when that text appears; without it, on any change to the visible text.",
  "kind 'task': target { issueId } fires when the task's status changes or someone else comments, as in 'tell me when Mica finishes'.",
  "kind 'deal': target { caseId } fires when a CRM deal changes stage or has new activity.",
  "instructions: what you will do when it fires (it is handed back to you). once: stop after the first change. everyMinutes: 5 to 1440 (pages at least 10). Watches end after 14 days unless expiresAt says otherwise.",
  "Tell the person you have set it, in one line.",
].join(" ");

export function watchTools(client: PaperclipApiClient): ToolDefinition[] {
  return [
    makeTool(
      "watch_create",
      WATCH_DESCRIPTION,
      mcpToolHints("write"),
      createAgentWatchSchema,
      async (input) => client.requestJson("POST", "/agents/me/watches", { body: input }),
    ),
    makeTool(
      "watch_list",
      "List the watches you have running (all: true includes finished and cancelled ones).",
      mcpToolHints("read"),
      z.object({ all: z.boolean().optional() }),
      async ({ all }) => client.requestJson("GET", `/agents/me/watches${all ? "?all=true" : ""}`),
    ),
    makeTool(
      "watch_cancel",
      "Stop a watch you set, once it has done its job or the person no longer needs it.",
      mcpToolHints("write"),
      z.object({ watchId: z.string().uuid() }),
      async ({ watchId }) => client.requestJson("DELETE", `/agents/me/watches/${encodeURIComponent(watchId)}`),
    ),
  ];
}
