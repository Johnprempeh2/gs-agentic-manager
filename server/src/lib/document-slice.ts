// Partial reads of a markdown document body (GRE-7728): one heading's section,
// or the lines that contain every search word. Line numbers are 1-based and
// always count from the top of the whole document.

const HEADING_RE = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const FENCE_RE = /^[ \t]{0,3}(```|~~~)/;

export interface DocumentHeading {
  level: number;
  text: string;
  line: number;
}

export interface DocumentLineMatch {
  line: number;
  text: string;
}

function splitLines(body: string): string[] {
  return body.split(/\r?\n/);
}

function normaliseHeading(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

export function listDocumentHeadings(body: string): DocumentHeading[] {
  const headings: DocumentHeading[] = [];
  let inFence = false;
  splitLines(body).forEach((raw, index) => {
    if (FENCE_RE.test(raw)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = HEADING_RE.exec(raw);
    if (!match) return;
    headings.push({ level: match[1]!.length, text: match[2]!.trim(), line: index + 1 });
  });
  return headings;
}

/**
 * The first heading whose text matches (case-insensitive, spacing ignored),
 * through to the line before the next heading of the same or higher level.
 * Returns null when no heading matches.
 */
export function extractDocumentSection(
  body: string,
  heading: string,
): { heading: DocumentHeading; startLine: number; endLine: number; body: string } | null {
  const wanted = normaliseHeading(heading);
  const headings = listDocumentHeadings(body);
  const index = headings.findIndex((h) => normaliseHeading(h.text) === wanted);
  if (index < 0) return null;
  const found = headings[index]!;
  const lines = splitLines(body);
  const next = headings
    .slice(index + 1)
    .find((h) => h.level <= found.level);
  let endLine = next ? next.line - 1 : lines.length;
  while (endLine > found.line && lines[endLine - 1]!.trim() === "") endLine -= 1;
  return {
    heading: found,
    startLine: found.line,
    endLine,
    body: lines.slice(found.line - 1, endLine).join("\n"),
  };
}

/** Lines that contain every whitespace-separated word, case-insensitive. */
export function grepDocumentLines(
  body: string,
  query: string,
  range?: { startLine: number; endLine: number },
): DocumentLineMatch[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = splitLines(body);
  const start = range?.startLine ?? 1;
  const end = range?.endLine ?? lines.length;
  const matches: DocumentLineMatch[] = [];
  for (let line = start; line <= end; line += 1) {
    const text = lines[line - 1] ?? "";
    const lower = text.toLowerCase();
    if (words.every((word) => lower.includes(word))) matches.push({ line, text });
  }
  return matches;
}
