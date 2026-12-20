import { describe, expect, it } from "vitest";
import { upsertIssueDocumentSchema } from "./issue.js";
import { normalizeEscapedLineBreaks } from "./text.js";

describe("normalizeEscapedLineBreaks", () => {
  it("turns literal escapes in plain text into real line breaks", () => {
    expect(normalizeEscapedLineBreaks("Line 1\\n\\nLine 2")).toBe("Line 1\n\nLine 2");
    expect(normalizeEscapedLineBreaks("A\\r\\nB\\rC")).toBe("A\nB\nC");
    expect(normalizeEscapedLineBreaks("No escapes\nhere")).toBe("No escapes\nhere");
  });

  it("keeps escapes inside a backtick fenced block", () => {
    const body = [
      "Script:\\n",
      "```python",
      "start = reg.index('\\n## ')",
      "print('a\\r\\nb')",
      "```",
      "After\\nfence",
    ].join("\n");

    expect(normalizeEscapedLineBreaks(body)).toBe([
      "Script:\n",
      "```python",
      "start = reg.index('\\n## ')",
      "print('a\\r\\nb')",
      "```",
      "After\nfence",
    ].join("\n"));
  });

  it("keeps escapes inside a tilde fenced block", () => {
    const body = "~~~js\r\nconst nl = '\\n';\r\n~~~\r\nDone\\n";
    expect(normalizeEscapedLineBreaks(body)).toBe("~~~js\r\nconst nl = '\\n';\r\n~~~\r\nDone\n");
  });

  it("only closes a fence with the same marker of at least the same length", () => {
    const body = "````\n```\nx = '\\n'\n~~~\n````\ny\\nz";
    expect(normalizeEscapedLineBreaks(body)).toBe("````\n```\nx = '\\n'\n~~~\n````\ny\nz");
  });

  it("keeps fences indented in list items and blockquotes", () => {
    const body = "- step\n  ```sh\n  printf 'a\\n'\n  ```\n> ```\n> echo '\\n'\n> ```";
    expect(normalizeEscapedLineBreaks(body)).toBe(body);
  });

  it("treats an unclosed fence as code to the end of the text", () => {
    const body = "Intro\\n\n```\nsplit('\\n')\nmore('\\r')";
    expect(normalizeEscapedLineBreaks(body)).toBe("Intro\n\n```\nsplit('\\n')\nmore('\\r')");
  });

  it("keeps escapes inside inline code spans", () => {
    expect(normalizeEscapedLineBreaks("Use `split('\\n')` here\\nthen ``a`\\nb`` too"))
      .toBe("Use `split('\\n')` here\nthen ``a`\\nb`` too");
  });

  it("normalizes text after an unmatched backtick", () => {
    expect(normalizeEscapedLineBreaks("A stray ` tick\\nnext")).toBe("A stray ` tick\nnext");
  });

  it("does not pair inline backticks across real line breaks", () => {
    expect(normalizeEscapedLineBreaks("open `\nnot code\\n `close"))
      .toBe("open `\nnot code\n `close");
  });

  it("still expands a fully escaped one-line fenced block", () => {
    expect(normalizeEscapedLineBreaks("Run:\\n```sh\\nls\\n```"))
      .toBe("Run:\n```sh\nls\n```");
  });

  it("stores a document body with code exactly as sent", () => {
    const body = "# Tidy script\n\n```python\nstart = reg.index('\\n## ')\n```\n";
    expect(upsertIssueDocumentSchema.parse({ format: "markdown", body }).body).toBe(body);
  });
});
