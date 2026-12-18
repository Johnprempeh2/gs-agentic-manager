/** How much of a quoted message a chat reply shows and an agent's wake carries. */
export const ISSUE_COMMENT_REPLY_EXCERPT_MAX = 300;

/** One-line quote of a message body: whitespace collapsed, cut at the limit with "…". */
export function issueCommentReplyExcerpt(body: string, max = ISSUE_COMMENT_REPLY_EXCERPT_MAX): string {
  const flat = (body ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}
