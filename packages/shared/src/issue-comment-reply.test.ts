import { describe, expect, it } from "vitest";
import { ISSUE_COMMENT_REPLY_EXCERPT_MAX, issueCommentReplyExcerpt } from "./issue-comment-reply.js";

describe("issueCommentReplyExcerpt", () => {
  it("puts a message on one line", () => {
    expect(issueCommentReplyExcerpt("  First line\n\n- second   line  ")).toBe("First line - second line");
  });

  it("cuts a long message at the limit with an ellipsis", () => {
    const excerpt = issueCommentReplyExcerpt("word ".repeat(200));
    expect(excerpt.length).toBeLessThanOrEqual(ISSUE_COMMENT_REPLY_EXCERPT_MAX);
    expect(excerpt.endsWith("…")).toBe(true);
  });
});
