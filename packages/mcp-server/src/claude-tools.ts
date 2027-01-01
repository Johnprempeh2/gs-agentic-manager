import { z } from "zod";
import { mcpToolHints } from "@greatstone/shared";
import type { PaperclipApiClient } from "./client.js";
import { makeTool, type ToolDefinition } from "./tools.js";

// Wake a Claude chat (John, 1 Jan 2027). Kept out of tools.ts so the frozen
// legacy capability inventory and its source anchors are unchanged.

export function claudeTools(client: PaperclipApiClient): ToolDefinition[] {
  return [
    makeTool(
      "claude_chat_wake",
      [
        "Open a new Claude chat for the person, with a brief from you, when work needs Claude itself: deep research, writing, code, or a long think the person may want to join.",
        "The chat runs on the person's own Claude plan and shows in their Claude app. You get its link back: put the link on the task in a comment and tell the person in a short line.",
        "Write the brief so it stands alone: the goal, what is known, what done looks like, and where the result should go. Never put keys, passwords or anything marked confidential in it.",
        "Use it sparingly: at most a few times a day, never in a loop. If it answers that waking is not set up, tell the person once and carry on without it.",
      ].join(" "),
      mcpToolHints("write"),
      z.object({
        text: z.string().min(1).max(20_000).describe("The brief for Claude."),
        link: z.string().url().optional().describe("A GSAM address the chat should know about, such as the task."),
        issueId: z.string().uuid().optional().describe("The task this is for, so the wake shows in its history."),
      }),
      async (input) => client.requestJson("POST", "/agents/me/claude-chats", { body: input }),
    ),
  ];
}
