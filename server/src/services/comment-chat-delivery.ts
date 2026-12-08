import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { chatEndpoints, chatPublications } from "@greatstone/db";
import type {
  ChatProvider,
  ChatPublicationState,
  IssueCommentChatDelivery,
  IssueCommentChatDeliveryState,
} from "@greatstone/shared";

const DELIVERY_STATE: Record<ChatPublicationState, IssueCommentChatDeliveryState> = {
  pending: "sending",
  retry: "sending",
  streaming: "sending",
  awaiting_consent: "sending",
  published: "sent",
  failed: "failed",
  delivery_unknown: "delivery_unknown",
  cancelled: "cancelled",
};

// Higher ranks win, so one failed file part is not hidden by its sent text.
const RANK: Record<IssueCommentChatDeliveryState, number> = {
  sent: 0,
  cancelled: 1,
  sending: 2,
  delivery_unknown: 3,
  failed: 4,
};

/**
 * Projects each comment's external chat publications into one delivery state,
 * so the replying agent and the board can see a reply that never reached the
 * person (GRE-7898). Comments without a publication are absent from the map.
 */
export async function loadCommentChatDeliveries(
  db: Db,
  companyId: string,
  commentIds: string[],
): Promise<Map<string, IssueCommentChatDelivery>> {
  const deliveries = new Map<string, IssueCommentChatDelivery>();
  if (commentIds.length === 0) return deliveries;
  const rows = await db
    .select({
      commentId: chatPublications.commentId,
      state: chatPublications.state,
      redactedError: chatPublications.redactedError,
      updatedAt: chatPublications.updatedAt,
      provider: chatEndpoints.provider,
    })
    .from(chatPublications)
    .innerJoin(
      chatEndpoints,
      and(
        eq(chatEndpoints.companyId, chatPublications.companyId),
        eq(chatEndpoints.id, chatPublications.endpointId),
      ),
    )
    .where(
      and(
        eq(chatPublications.companyId, companyId),
        inArray(chatPublications.commentId, commentIds),
      ),
    );
  for (const row of rows) {
    if (!row.commentId) continue;
    const state = DELIVERY_STATE[row.state];
    const current = deliveries.get(row.commentId);
    if (current && RANK[current.state] >= RANK[state]) continue;
    deliveries.set(row.commentId, {
      provider: row.provider as ChatProvider,
      state,
      error:
        state === "failed" || state === "delivery_unknown"
          ? row.redactedError
          : null,
      updatedAt: row.updatedAt,
    });
  }
  return deliveries;
}
