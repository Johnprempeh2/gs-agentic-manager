import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { issueComments } from "@greatstone/db";
import { issueCommentReplyExcerpt, type IssueCommentReplyTo } from "@greatstone/shared";
import { redactQuarantinedBodyForHigherTrust } from "./source-trust.js";

type DbOrTx = Pick<Db, "select">;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The message a new chat message may reply to. It must be a live message on
 * the same task; anything else (gone, deleted, another chat) gives null, so
 * the new message is saved as a plain message without an error.
 */
export async function resolveReplyToCommentId(
  db: DbOrTx,
  input: { companyId: string; issueId: string; replyToCommentId: string | null | undefined },
): Promise<string | null> {
  const id = input.replyToCommentId?.trim();
  if (!id || !UUID_RE.test(id)) return null;
  const [row] = await db
    .select({ id: issueComments.id })
    .from(issueComments)
    .where(
      and(
        eq(issueComments.id, id),
        eq(issueComments.companyId, input.companyId),
        eq(issueComments.issueId, input.issueId),
        isNull(issueComments.deletedAt),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

/**
 * Short quotes of the messages these comments reply to, by quoted comment id.
 * `hideQuarantined` swaps a quarantined guest message for the standard notice,
 * as an agent's wake does for the message itself.
 */
export async function loadCommentReplyTargets(
  db: DbOrTx,
  comments: ReadonlyArray<{ companyId: string; replyToCommentId?: string | null }>,
  options: { hideQuarantined?: boolean } = {},
): Promise<Map<string, IssueCommentReplyTo>> {
  const targets = new Map<string, IssueCommentReplyTo>();
  const first = comments.find((comment) => comment.replyToCommentId);
  if (!first) return targets;
  const ids = [...new Set(comments.map((comment) => comment.replyToCommentId).filter((id): id is string => !!id))];
  const rows = await db
    .select({
      id: issueComments.id,
      authorType: issueComments.authorType,
      authorAgentId: issueComments.authorAgentId,
      authorUserId: issueComments.authorUserId,
      body: issueComments.body,
      sourceTrust: issueComments.sourceTrust,
    })
    .from(issueComments)
    .where(
      and(
        inArray(issueComments.id, ids),
        eq(issueComments.companyId, first.companyId),
        isNull(issueComments.deletedAt),
      ),
    );
  for (const row of rows) {
    targets.set(row.id, {
      commentId: row.id,
      authorType: row.authorType ?? (row.authorAgentId ? "agent" : row.authorUserId ? "user" : "system"),
      authorAgentId: row.authorAgentId,
      authorUserId: row.authorUserId,
      excerpt: issueCommentReplyExcerpt(
        options.hideQuarantined ? redactQuarantinedBodyForHigherTrust(row).body : row.body,
      ),
    });
  }
  return targets;
}

/** The quote for one comment, or null when it is not a reply or the quoted message is gone. */
export function replyTargetFor(
  comment: { replyToCommentId?: string | null },
  targets: Map<string, IssueCommentReplyTo>,
): IssueCommentReplyTo | null {
  if (!comment.replyToCommentId) return null;
  return targets.get(comment.replyToCommentId) ?? null;
}
