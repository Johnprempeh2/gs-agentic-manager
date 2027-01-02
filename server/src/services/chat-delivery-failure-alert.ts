import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { chatConversations, chatEndpoints, chatPublications, issues } from "@greatstone/db";
import { logger } from "../middleware/logger.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "./issue-assignment-wakeup.js";
import { issueService } from "./issues.js";
import { findLeadAgentId } from "./looks-finished.js";

// A person's chat can stop working while the channel itself looks healthy: each
// message fails on its own and nobody is told (GRE-10746). When two messages in
// a row fail, the lead agent gets one task in the app. The person gets nothing,
// and later failures add nothing until a message is delivered again.

export const CHAT_DELIVERY_FAILURE_ORIGIN_KIND = "chat_delivery_failure";
const FAILURES_IN_A_ROW = 2;
const NOT_DELIVERED = ["failed", "delivery_unknown"] as const;

export function chatDeliveryFailureDescription(input: {
  chat: string;
  provider: string;
  failures: number;
  since: Date;
  reason: string | null;
  providerError: object | undefined;
}) {
  return [
    `The last ${input.failures} messages to the person in ${input.chat} did not go through on ${input.provider}. The person has not been told.`,
    "",
    `- First failure in this row: ${input.since.toISOString()}`,
    `- Error: ${input.reason ?? "unknown"}`,
    ...(input.providerError ? [`- Provider error: \`${JSON.stringify(input.providerError)}\``] : []),
    "",
    "Find out why, or give this task to the agent who can. Use another way to reach the person if something is urgent.",
    "Do not send the old messages again. When the channel works, write one short catch-up.",
    "",
    "This alert is raised once. Later failures add nothing until a message is delivered. Close it when a message shows as sent.",
  ].join("\n");
}

/** Call after a publication settles as not delivered. Returns the new task, or null when none is due. */
export async function raiseChatDeliveryFailureAlert(
  db: Db,
  deps: { heartbeat?: IssueAssignmentWakeupDeps },
  input: { conversationId: string; reason: string | null; providerError?: object },
) {
  const [chat] = await db
    .select({
      companyId: chatConversations.companyId,
      endpointId: chatConversations.endpointId,
      externalConversationId: chatConversations.externalConversationId,
      isDirectMessage: chatConversations.isDirectMessage,
      provider: chatEndpoints.provider,
      identifier: issues.identifier,
    })
    .from(chatConversations)
    .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatConversations.endpointId))
    .innerJoin(issues, eq(issues.id, chatConversations.issueId))
    .where(eq(chatConversations.id, input.conversationId));
  if (!chat?.isDirectMessage) return null;

  const created = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`chat-delivery-failure:${chat.endpointId}:${chat.externalConversationId}`}, 0))`,
    );
    // A new task in the same chat starts a new conversation row for the same person.
    const conversationIds = (
      await tx
        .select({ id: chatConversations.id })
        .from(chatConversations)
        .where(
          and(
            eq(chatConversations.endpointId, chat.endpointId),
            eq(chatConversations.externalConversationId, chat.externalConversationId),
          ),
        )
    ).map((row) => row.id);
    const [delivered] = await tx
      .select({ createdAt: chatPublications.createdAt, publishedAt: chatPublications.publishedAt })
      .from(chatPublications)
      .where(and(inArray(chatPublications.conversationId, conversationIds), eq(chatPublications.state, "published")))
      .orderBy(desc(chatPublications.createdAt))
      .limit(1);
    // One message can be several publications, so count comments, not rows.
    const [row] = await tx
      .select({
        failures: sql<number>`count(distinct coalesce(${chatPublications.commentId}, ${chatPublications.id}))::int`,
        since: sql<string | null>`min(${chatPublications.createdAt})`,
      })
      .from(chatPublications)
      .where(
        and(
          inArray(chatPublications.conversationId, conversationIds),
          inArray(chatPublications.state, [...NOT_DELIVERED]),
          delivered ? gt(chatPublications.createdAt, delivered.createdAt) : undefined,
        ),
      );
    if (!row?.since || row.failures < FAILURES_IN_A_ROW) return null;
    const [raised] = await tx
      .select({ id: issues.id })
      .from(issues)
      .where(
        and(
          eq(issues.companyId, chat.companyId),
          eq(issues.originKind, CHAT_DELIVERY_FAILURE_ORIGIN_KIND),
          inArray(issues.originId, conversationIds),
          delivered ? gt(issues.createdAt, delivered.publishedAt ?? delivered.createdAt) : undefined,
        ),
      )
      .limit(1);
    if (raised) return null;
    const leadAgentId = await findLeadAgentId(tx as unknown as Db, chat.companyId);
    if (!leadAgentId) logger.warn({ companyId: chat.companyId }, "chat delivery failure alert has no lead agent to go to");
    const label = chat.identifier ?? "a chat";
    return issueService(tx as unknown as Db).create(chat.companyId, {
      title: `Messages to ${label} are not reaching the person`,
      description: chatDeliveryFailureDescription({
        chat: label,
        provider: chat.provider,
        failures: row.failures,
        since: new Date(row.since),
        reason: input.reason,
        providerError: input.providerError,
      }),
      status: "todo",
      priority: "high",
      assigneeAgentId: leadAgentId,
      originKind: CHAT_DELIVERY_FAILURE_ORIGIN_KIND,
      originId: input.conversationId,
    });
  });
  if (created && deps.heartbeat) {
    await queueIssueAssignmentWakeup({
      heartbeat: deps.heartbeat,
      issue: created,
      reason: CHAT_DELIVERY_FAILURE_ORIGIN_KIND,
      mutation: "create",
      contextSource: "chat_delivery_failure_alert",
      requestedByActorType: "system",
    });
  }
  return created;
}
