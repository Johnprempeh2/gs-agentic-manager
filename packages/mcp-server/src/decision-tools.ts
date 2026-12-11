import { z } from "zod";
import { logAgentDecisionSchema, mcpToolHints, reviewAgentDecisionSchema } from "@greatstone/shared";
import type { PaperclipApiClient } from "./client.js";
import { makeTool, type ToolDefinition } from "./tools.js";

// Decision journal (ideas lab, 11 Dec 2026). Kept out of tools.ts so the frozen
// legacy capability inventory and its source anchors are unchanged.

export function decisionTools(client: PaperclipApiClient): ToolDefinition[] {
  return [
    makeTool(
      "decision_log",
      [
        "Write down a real decision a person just made (a price, a hire, a client, a bet, a spend, a strategy call), with their reasoning in their words and what they expect to happen.",
        "Not for small chores. Add confidence (0 to 100) if they said how sure they were, and a short category such as pricing, hiring, client, product or money.",
        "The server sends them one short message at 30 days (and at 90 unless it clearly went well) asking how it turned out. When they reply, record it with decision_review.",
        "Tell them in a few words that you have noted it and will check back.",
      ].join(" "),
      mcpToolHints("write"),
      logAgentDecisionSchema,
      async (input) => client.requestJson("POST", "/agents/me/decisions", { body: input }),
    ),
    makeTool(
      "decision_list",
      "List decisions in your journal. awaiting: true gives the ones you have asked about and not yet heard back on, which is what a 'good', 'mixed' or 'bad' reply in the chat is most likely about.",
      mcpToolHints("read"),
      z.object({ userId: z.string().optional(), awaiting: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() }),
      async ({ userId, awaiting, limit }) => {
        const query = new URLSearchParams();
        if (userId) query.set("userId", userId);
        if (awaiting) query.set("awaiting", "true");
        if (limit) query.set("limit", String(limit));
        const qs = query.toString();
        return client.requestJson("GET", `/agents/me/decisions${qs ? `?${qs}` : ""}`);
      },
    ),
    makeTool(
      "decision_review",
      "Record how a logged decision turned out: outcome good, mixed or bad, and a note in their words on what happened and what they would do differently.",
      mcpToolHints("write"),
      reviewAgentDecisionSchema.extend({ decisionId: z.string().uuid() }),
      async ({ decisionId, ...body }) => client.requestJson("POST", `/agents/me/decisions/${encodeURIComponent(decisionId)}/review`, { body }),
    ),
    makeTool(
      "decision_lessons",
      "What a person's reviewed decisions say about their judgement: how often their calls work out, whether their confident calls hold up, which kinds of decision go well or badly, and the lessons they noted. Read it before you pre-decide something small for them, before a big approval, and for the Sunday memo.",
      mcpToolHints("read"),
      z.object({ userId: z.string().optional() }),
      async ({ userId }) => client.requestJson("GET", `/agents/me/decisions/lessons${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`),
    ),
  ];
}
