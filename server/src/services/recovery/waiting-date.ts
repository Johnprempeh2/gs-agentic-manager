import {
  utcCalendarDay,
  type IssueUnblockDescriptor,
} from "@greatstone/shared";

/**
 * "Waiting on someone outside, until a date": a blocked task can name who it
 * waits on (a client, the board, someone outside the company) and the day it
 * expects to hear back by. Once that day is over, its unblock owner (or, when
 * the owner is not an agent, its assignee) is woken once to chase the person
 * or set a new date.
 *
 * GRE-9026 (register row 320): a task with no `expectedBy` can still name a
 * recheck date in its unblock note ("recheck 2 Nov"). GRE-3364 kept one for
 * 33 days with nobody told. That date gets the same single wake.
 *
 * `unblockDescriptor.expectedByWokenFor` records the date the wake fired for.
 * It is server-owned: a client value is ignored, and it survives a rewrite of
 * the descriptor only while the recheck date stays the same, so a new date
 * gets a new wake and the same date never gets a second one.
 */
export const WAITING_DATE_PASSED_WAKE_REASON = "waiting_date_passed";
/** Activity row the sweep writes once per date; outlives the descriptor. */
export const WAITING_DATE_PASSED_ACTIVITY_ACTION = "issue.waiting_date_passed_woken";

export type RecheckDateSource = "expected_by" | "note";

export type WaitingDateIssue = {
  status: string;
  hiddenAt?: Date | null;
  assigneeAgentId?: string | null;
  unblockDescriptor?: IssueUnblockDescriptor | null;
  blockedTransitionAt?: Date | null;
  createdAt?: Date | null;
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_INDEX = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NOTE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const NOTE_DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b\\.?(?:,?\\s+(\\d{4})\\b)?`, "gi");
// The day must not run into a time: "21 December 09:00" is not 9 December.
const NOTE_MONTH_DAY = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d)(?:,?\\s+(\\d{4})\\b)?`, "gi");

function validDay(year: number, monthIndex: number, day: number): number | null {
  const ms = Date.UTC(year, monthIndex, day);
  const date = new Date(ms);
  return date.getUTCFullYear() === year && date.getUTCMonth() === monthIndex && date.getUTCDate() === day ? ms : null;
}

/** A day with no year falls in the year that puts it nearest the reference. */
function nearestYear(monthIndex: number, day: number, reference: Date): number | null {
  const year = reference.getUTCFullYear();
  let best: number | null = null;
  for (const candidate of [year - 1, year, year + 1]) {
    const ms = validDay(candidate, monthIndex, day);
    if (ms === null) continue;
    if (best === null || Math.abs(ms - reference.getTime()) < Math.abs(best - reference.getTime())) best = ms;
  }
  return best;
}

/**
 * The recheck date an unblock note names, as "YYYY-MM-DD" (UTC), or null.
 * Reads "2026-11-02", "2 Nov", "2nd November 2026" and "Nov 2". Dates before
 * the reference day (when the task was blocked) say what already happened, so
 * they are skipped; of the rest, the latest wins.
 */
export function noteRecheckDate(note: string | null | undefined, reference: Date): string | null {
  if (!note) return null;
  const found: number[] = [];
  for (const match of note.matchAll(NOTE_ISO)) {
    const ms = validDay(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (ms !== null) found.push(ms);
  }
  const add = (monthText: string, dayText: string, yearText: string | undefined) => {
    const monthIndex = MONTH_INDEX.indexOf(monthText.slice(0, 3).toLowerCase());
    const day = Number(dayText);
    const ms = yearText ? validDay(Number(yearText), monthIndex, day) : nearestYear(monthIndex, day, reference);
    if (ms !== null) found.push(ms);
  };
  for (const match of note.matchAll(NOTE_DAY_MONTH)) add(match[2]!, match[1]!, match[3]);
  for (const match of note.matchAll(NOTE_MONTH_DAY)) {
    // "may 3" is more often a verb than a date; "May 3" is a date.
    if (match[1] === "may") continue;
    add(match[1]!, match[2]!, match[3]);
  }
  const fromDay = utcCalendarDay(reference);
  const days = found.map((ms) => utcCalendarDay(new Date(ms))).filter((day) => day >= fromDay).sort();
  return days.at(-1) ?? null;
}

/**
 * The date a blocked task said it would be rechecked by: the structured
 * `expectedBy` when set, else a date named in the unblock note.
 */
export function unblockRecheckDate(
  descriptor: IssueUnblockDescriptor | null | undefined,
  reference: Date,
): { date: string; source: RecheckDateSource } | null {
  if (!descriptor) return null;
  if (descriptor.expectedBy && ISO_DAY.test(descriptor.expectedBy)) {
    return { date: descriptor.expectedBy, source: "expected_by" };
  }
  if (descriptor.expectedBy) return null;
  const date = noteRecheckDate(descriptor.action, reference);
  return date ? { date, source: "note" } : null;
}

/** The day a note's dates are read against: when the task was blocked. */
export function waitingDateReference(issue: Pick<WaitingDateIssue, "blockedTransitionAt" | "createdAt">, now: Date) {
  return issue.blockedTransitionAt ?? issue.createdAt ?? now;
}

/** The agent the descriptor names as its unblock owner, if any. */
export function unblockOwnerAgentId(descriptor: IssueUnblockDescriptor | null | undefined) {
  const owner = descriptor?.owner;
  return owner && owner !== "board" && "agentId" in owner ? owner.agentId : null;
}

/** Pure selection rule for the sweep. */
export function needsWaitingDatePassedWake(issue: WaitingDateIssue, now: Date) {
  if (issue.status !== "blocked" || issue.hiddenAt) return false;
  if (!issue.assigneeAgentId && !unblockOwnerAgentId(issue.unblockDescriptor)) return false;
  const recheck = unblockRecheckDate(issue.unblockDescriptor, waitingDateReference(issue, now));
  if (!recheck || utcCalendarDay(now) <= recheck.date) return false;
  return issue.unblockDescriptor?.expectedByWokenFor !== recheck.date;
}

/**
 * Applies the server-owned marker to a descriptor written by a client: drops
 * the value sent, and keeps the stored one only while the recheck date is
 * unchanged. `reference` is when the task was blocked.
 */
export function carryWaitingDateMarker<T extends IssueUnblockDescriptor | null | undefined>(
  incoming: T,
  existing: IssueUnblockDescriptor | null | undefined,
  reference: Date = new Date(),
): T {
  if (!incoming) return incoming;
  const { expectedByWokenFor: _ignored, ...rest } = incoming as IssueUnblockDescriptor;
  const marker = existing?.expectedByWokenFor;
  const keep = marker && unblockRecheckDate(rest, reference)?.date === marker;
  return (keep ? { ...rest, expectedByWokenFor: marker } : rest) as T;
}

/**
 * The recheck date of a descriptor that names one but has no marker for it.
 * Leaving `blocked` drops the note and its marker (GRE-9839), so a writer that
 * gets a date back here must look it up in the sweep's activity rows before
 * trusting that no wake fired for it.
 */
export function unmarkedRecheckDate(
  descriptor: IssueUnblockDescriptor | null | undefined,
  reference: Date,
): string | null {
  if (!descriptor) return null;
  const date = unblockRecheckDate(descriptor, reference)?.date ?? null;
  return date && descriptor.expectedByWokenFor !== date ? date : null;
}

export function buildWaitingDatePassedIdempotencyKey(issueId: string, expectedBy: string) {
  return `${WAITING_DATE_PASSED_WAKE_REASON}:${issueId}:${expectedBy}`;
}
