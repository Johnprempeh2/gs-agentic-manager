/**
 * GRE-10386: a plain-code freshness check for a dated log document (for
 * example Meter's `cost-log` on GRE-5107). A log is fresh when its newest
 * dated line is today or yesterday in the given time zone. The check runs in
 * the routine scheduler, so it does not depend on an agent remembering to run it.
 */

// A dated line starts with a YYYY-MM-DD date, as a markdown table cell
// (`| 2026-12-30 | ...`), a list item (`- 2026-12-30: ...`) or bare text.
const DATED_LINE = /^[ \t]*(?:\|[ \t]*|[-*][ \t]+)?(\d{4}-\d{2}-\d{2})(?![\d-])/gm;

export type DocumentFreshnessVerdict = "fresh" | "stale" | "no_dates";

export interface DocumentFreshness {
  verdict: DocumentFreshnessVerdict;
  newestDate: string | null;
  today: string;
  yesterday: string;
}

export function localDateString(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function isRealDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function previousDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() - 1);
  return parsed.toISOString().slice(0, 10);
}

/**
 * The newest date that starts a line, ignoring dates after `today` so a typo
 * in the future cannot hide a gap. Lines need not be in date order.
 */
export function newestDatedLine(body: string, today: string): string | null {
  let newest: string | null = null;
  for (const match of body.matchAll(DATED_LINE)) {
    const date = match[1]!;
    if (!isRealDate(date) || date > today) continue;
    if (newest === null || date > newest) newest = date;
  }
  return newest;
}

export function evaluateDocumentFreshness(input: { body: string; now: Date; timeZone: string }): DocumentFreshness {
  const today = localDateString(input.now, input.timeZone);
  const yesterday = previousDate(today);
  const newestDate = newestDatedLine(input.body, today);
  if (newestDate === null) return { verdict: "no_dates", newestDate, today, yesterday };
  return { verdict: newestDate >= yesterday ? "fresh" : "stale", newestDate, today, yesterday };
}
