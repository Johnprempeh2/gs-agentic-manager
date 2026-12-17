import { z } from "zod";

// A fence opener may sit inside list items or blockquotes, so allow any
// leading whitespace and quote markers. Over-matching only leaves text as sent.
const FENCE_OPEN_RE = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})(.*)$/;
const LINE_BREAK_SPLIT_RE = /(\r\n|\n|\r)/;

type OpenFence = { char: string; length: number };

function replaceEscapedLineBreaks(value: string): string {
  return value
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n");
}

function openingFence(line: string): OpenFence | null {
  const match = FENCE_OPEN_RE.exec(line);
  if (!match) return null;
  const marker = match[1]!;
  // CommonMark: a backtick fence's info string cannot contain backticks.
  if (marker[0] === "`" && match[2]!.includes("`")) return null;
  return { char: marker[0]!, length: marker.length };
}

function closesFence(line: string, fence: OpenFence): boolean {
  const match = FENCE_OPEN_RE.exec(line);
  if (!match) return false;
  const marker = match[1]!;
  return marker[0] === fence.char && marker.length >= fence.length && match[2]!.trim() === "";
}

function findClosingBacktickRun(line: string, from: number, length: number): number {
  const runs = /`+/g;
  runs.lastIndex = from;
  for (let match = runs.exec(line); match; match = runs.exec(line)) {
    if (match[0].length === length) return match.index;
  }
  return -1;
}

// Inline code spans stay on one real line and open with one or two backticks.
// Runs of three or more are left to the fence logic, so a fully escaped
// one-line fenced block (```js\n...\n```) is still turned into real lines.
function normalizeOutsideInlineCode(line: string): string {
  let result = "";
  let plainStart = 0;
  const runs = /`+/g;
  for (let match = runs.exec(line); match; match = runs.exec(line)) {
    const length = match[0].length;
    if (length > 2) continue;
    const closeIndex = findClosingBacktickRun(line, match.index + length, length);
    if (closeIndex < 0) continue;
    const spanEnd = closeIndex + length;
    result += replaceEscapedLineBreaks(line.slice(plainStart, match.index)) + line.slice(match.index, spanEnd);
    plainStart = spanEnd;
    runs.lastIndex = spanEnd;
  }
  return result + replaceEscapedLineBreaks(line.slice(plainStart));
}

/**
 * Turns literal "\n" / "\r" escapes (sent by agents that double-escape) into
 * real line breaks, but leaves Markdown code alone: fenced blocks (``` or ~~~,
 * an unclosed fence runs to the end of the text) and inline code spans keep
 * their backslash escapes exactly as sent.
 */
export function normalizeEscapedLineBreaks(value: string): string {
  if (!value.includes("\\")) return value;
  const parts = value.split(LINE_BREAK_SPLIT_RE);
  let fence: OpenFence | null = null;
  let result = "";
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index]!;
    const lineBreak = parts[index + 1] ?? "";
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      result += line + lineBreak;
      continue;
    }
    fence = openingFence(line);
    result += (fence ? line : normalizeOutsideInlineCode(line)) + lineBreak;
  }
  return result;
}

export const multilineTextSchema = z.string().transform(normalizeEscapedLineBreaks);
