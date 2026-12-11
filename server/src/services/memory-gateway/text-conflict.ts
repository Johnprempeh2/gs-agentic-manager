/**
 * Text check for possible conflicts (GRE-934, John 5 Oct). Runs when the tags
 * on a new entry do not match an approved record, so a wrongly tagged or
 * untagged entry is still compared. Two records are a lead for a reviewer when
 * their text speaks about the same subject and states a different price,
 * amount, percentage, date, time, weekday or quantity of the same kind.
 *
 * Pattern-based and local: no engine model call and no outbound traffic. It
 * misses things and marks harmless pairs; callers get MEMORY_CONFLICT_NOTE.
 *
 * GRE-7509: issue keys, platform words and the company's own names say
 * nothing about which subject a record is on, and a date or time counts only
 * when both texts put the same words just before it ("contract ends on").
 *
 * GRE-7824: the contribution check also asks `differingValues` when two
 * records share one topic tag and nothing else, so a weekday is a value too.
 *
 * GRE-8255: a percentage, quantity or weekday counts only against one with a
 * word in common just around it ("35% slower" is not "98% full").
 */

export type TextConflictInput = {
  title: string | null;
  content: string | null;
  entities: string[];
  topics: string[];
};

/**
 * `label`: the last few words before the value in its clause, which say what
 * the value is of. `after`: the first words after it ("98% full").
 */
type StatedValue = { key: string; value: string; display: string; label: string[]; after: string[] };

/** Issue and pull request references, such as GRE-562 or PR #1253. */
const ISSUE_REF = /\b[A-Z][A-Z0-9]{1,9}-\d+\b|\bPR\s?#\d+\b|#\d+\b/gi;

/**
 * Words on most platform records, from the false flags of 3 to 6 Dec 2026
 * (GRE-7509). The caller adds the company's name and its agents' names.
 */
const GENERIC_TERMS = new Set(
  (
    "gsam paperclip greatstone website site web test tests testing release releases page pages src status state " +
    "agent agents issue issues task tasks ticket tickets upstream run runs pr prs pull request requests work " +
    "current update updated note notes live open set never still lead review main branch repo code file files " +
    "doc docs ui api app server today yesterday tomorrow date dated"
  ).split(" "),
);

/** A word or tag that does not show two records are on the same subject. */
export function isCommonTerm(term: string, common: ReadonlySet<string> = new Set()) {
  const value = term.trim().toLowerCase();
  if (!value || value.replace(ISSUE_REF, "").trim() === "") return true;
  const parts = value.split(/[^a-z0-9]+/).filter(Boolean);
  return parts.length > 0 && parts.every((part) => GENERIC_TERMS.has(part) || common.has(part) || /^\d+$/.test(part));
}

/** Kinds whose value is a point in time: they need the same label to count. */
const WHEN_KEYS = new Set(["date", "time"]);
const MONEY_KEY = /^money:/;

/** Words that say when or by whom something was written, not what a date is of. */
const STAMP_WORDS = new Set(
  (
    "approved decided agreed confirmed said says written wrote added noted recorded checked verified reviewed " +
    "merged created changed corrected correction source comment comments seen found reported asked told"
  ).split(" "),
);

/**
 * The last three words before a value in its clause, which say what the value
 * is of ("contract ends on"). Words that say who wrote it are left out here,
 * and names when the texts are compared: "John on 3 Oct" is who, not what.
 */
function labelBefore(text: string) {
  const clause = text.split(/[.;:!?()[\]\n,]/).pop() ?? "";
  return words(clause)
    .filter((word) => !STAMP_WORDS.has(word))
    .slice(-3);
}

/** The first two words after a value in its clause ("35% slower", "38% of watchlist rows"). */
function labelAfter(text: string) {
  const clause = text.split(/[.;:!?()[\]\n,]/)[0] ?? "";
  return words(clause)
    .filter((word) => !STAMP_WORDS.has(word))
    .slice(0, 2);
}

const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
const SCALE = String.raw`(?:\s?(k|m|bn)\b)?`;
const CURRENCY_WORD = String.raw`(GBP|USD|EUR|pounds?|dollars?|euros?)`;
const PERIOD = /^\s*(?:\/|per\s+|an?\s+|each\s+)(month|mo|year|yr|annum|week|day|hour|hr|user|seat|head)s?\b/i;

const MONEY_PATTERNS: RegExp[] = [
  new RegExp(String.raw`([£$€])\s?${NUMBER}${SCALE}`, "gi"),
  new RegExp(String.raw`\b(GBP|USD|EUR)\s?${NUMBER}${SCALE}`, "gi"),
  new RegExp(String.raw`\b${NUMBER}${SCALE}\s?${CURRENCY_WORD}\b`, "gi"),
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;

const QUANTITY_UNITS: Record<string, string> = {
  day: "day", days: "day", week: "week", weeks: "week", month: "month", months: "month",
  year: "year", years: "year", hour: "hour", hours: "hour", hr: "hour", hrs: "hour",
  minute: "minute", minutes: "minute", min: "minute", mins: "minute",
  user: "user", users: "user", seat: "seat", seats: "seat", licence: "licence", licences: "licence",
  license: "licence", licenses: "licence", people: "person", staff: "person", employees: "person",
  gb: "gb", tb: "tb", call: "call", calls: "call", session: "session", sessions: "session",
  visit: "visit", visits: "visit",
};

const STOPWORDS = new Set(
  (
    "the and for are was were has have had but not you your our its it's this that these those with from into onto " +
    "will would should could can may must shall per each any all now new old then than there their they them what when " +
    "where which who why how also just only very more most less much many some such about after before over under " +
    "between again once here out off own same both few other does did doing being been is be at by in of on or to as a an " +
    "price prices cost costs rate rates amount fee fees total charge charged pay paid month monthly year yearly annual " +
    "annually week weekly day daily from until since"
  ).split(" "),
);

function currencyCode(raw: string) {
  const value = raw.toLowerCase();
  if (value === "£" || value === "gbp" || value.startsWith("pound")) return "GBP";
  if (value === "$" || value === "usd" || value.startsWith("dollar")) return "USD";
  return "EUR";
}

function amount(whole: string, fraction: string | undefined, scale: string | undefined) {
  const base = Number(`${whole.replace(/,/g, "")}${fraction ? `.${fraction}` : ""}`);
  const multiplier = { k: 1e3, m: 1e6, bn: 1e9 }[scale?.toLowerCase() ?? ""] ?? 1;
  return String(Math.round(base * multiplier * 100) / 100);
}

function normalisePeriod(raw: string) {
  const value = raw.toLowerCase();
  if (value === "mo") return "month";
  if (value === "yr" || value === "annum") return "year";
  if (value === "hr") return "hour";
  if (value === "head") return "user";
  return value;
}

function isoDate(year: string, month: number, day: string) {
  if (month < 1 || month > 12 || Number(day) < 1 || Number(day) > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Prices, amounts, percentages, dates, times and quantities stated in the text. Matched text is blanked out. */
function extractValues(text: string): { values: StatedValue[]; rest: string } {
  const values: StatedValue[] = [];
  let rest = text;
  // Each match is blanked out, so a later pattern never reads it again.
  const take = (pattern: RegExp, read: (match: RegExpMatchArray, after: string) => { key: string; value: string; extra?: number } | null) => {
    const spans: Array<[number, number]> = [];
    for (const match of rest.matchAll(pattern)) {
      const start = match.index!;
      const end = start + match[0].length;
      const found = read(match, rest.slice(end));
      if (!found) continue;
      const stop = end + (found.extra ?? 0);
      values.push({
        key: found.key,
        value: found.value,
        display: rest.slice(start, stop).trim(),
        label: labelBefore(rest.slice(0, start)),
        after: labelAfter(rest.slice(stop)),
      });
      spans.push([start, stop]);
    }
    for (const [start, stop] of spans) rest = rest.slice(0, start) + " ".repeat(stop - start) + rest.slice(stop);
  };

  MONEY_PATTERNS.forEach((pattern, index) => {
    take(pattern, (match, after) => {
      const [currency, whole, fraction, scale] = index < 2 ? [match[1], match[2], match[3], match[4]] : [match[4], match[1], match[2], match[3]];
      const period = PERIOD.exec(after);
      return {
        key: `money:${currencyCode(currency)}:${period ? normalisePeriod(period[1]) : ""}`,
        value: amount(whole, fraction, scale),
        extra: period?.[0].length ?? 0,
      };
    });
  });

  take(/\b(\d+(?:\.\d+)?)\s?(%|per\s?cent\b)/gi, (match) => ({ key: "percent", value: String(Number(match[1])) }));
  take(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (match) => {
    const value = isoDate(match[1], Number(match[2]), match[3]);
    return value ? { key: "date", value } : null;
  });
  take(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH}\.?,?\s+(\d{4})\b`, "gi"), (match) => {
    const value = isoDate(match[3], MONTHS.indexOf(match[2].slice(0, 3).toLowerCase()) + 1, match[1]);
    return value ? { key: "date", value } : null;
  });
  take(new RegExp(String.raw`\b${MONTH}\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, "gi"), (match) => {
    const value = isoDate(match[3], MONTHS.indexOf(match[1].slice(0, 3).toLowerCase()) + 1, match[2]);
    return value ? { key: "date", value } : null;
  });
  // Day first, as written in the UK.
  take(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (match) => {
    const value = isoDate(match[3], Number(match[2]), match[1]);
    return value ? { key: "date", value } : null;
  });
  take(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (match) => ({ key: "time", value: `${match[1].padStart(2, "0")}:${match[2]}` }));
  take(/\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b/gi, (match) => ({ key: "weekday", value: match[1].toLowerCase() }));
  take(/\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?([a-z]+)\b/gi, (match) => {
    const unit = QUANTITY_UNITS[match[2].toLowerCase()];
    return unit ? { key: `qty:${unit}`, value: String(Number(match[1].replace(/,/g, ""))) } : null;
  });
  return { values, rest };
}

/**
 * Prices, amounts, percentages, dates, times and quantities a record's text
 * states, keyed `kind=value` so equal values match. Value is how the text put it.
 */
export function statedValues(input: Pick<TextConflictInput, "title" | "content">): Map<string, string> {
  const text = [input.title, input.content].filter(Boolean).join(". ");
  const found = new Map<string, string>();
  for (const value of extractValues(text).values) {
    const key = `${value.key}=${value.value}`;
    if (!found.has(key)) found.set(key, value.display);
  }
  return found;
}

function words(text: string) {
  return (text.replace(ISSUE_REF, " ").toLowerCase().match(/[a-z][a-z'-]+/g) ?? [])
    .map((word) => word.replace(/'s$|[-']+$/, ""))
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

/**
 * Subject words of a record, and the capitalised names in its text. A name
 * mid-sentence is "strong"; a capitalised first word may be an ordinary word,
 * so it only helps a match. Tags count as subject words but never as strong
 * names, because a wrong tag must not hide a conflict.
 */
function subjectOf(input: TextConflictInput, common: ReadonlySet<string>) {
  const text = [input.title, input.content].filter(Boolean).join(". ");
  const { values, rest: withRefs } = extractValues(text);
  const rest = withRefs.replace(ISSUE_REF, (ref) => " ".repeat(ref.length));
  const subjectWords = (value: string) => words(value).filter((word) => !isCommonTerm(word, common));
  const tokens = new Set([...subjectWords(rest), ...input.entities.flatMap(subjectWords), ...input.topics.flatMap(subjectWords)]);
  const names = new Set<string>(input.entities.flatMap(subjectWords));
  const strongNames = new Set<string>();
  for (const match of rest.matchAll(/[A-Z][a-zA-Z'-]+/g)) {
    const word = match[0].toLowerCase().replace(/'s$|[-']+$/, "");
    if (word.length < 3 || STOPWORDS.has(word) || isCommonTerm(word, common)) continue;
    names.add(word);
    const before = rest.slice(0, match.index).trimEnd();
    if (before.length > 0 && !/[.!?:;\n]$/.test(before)) strongNames.add(word);
  }
  return { values, tokens, names, strongNames };
}

function intersect<T>(a: Set<T>, b: Set<T>) {
  return [...a].filter((value) => b.has(value));
}

type Subject = ReturnType<typeof subjectOf>;

/** Each value in `a` that differs from one of the same kind in `b`, as "a vs b"; empty when the texts name different things. */
function valueDifferences(a: Subject, b: Subject, common: ReadonlySet<string>) {
  if (a.values.length === 0 || b.values.length === 0) return [];
  // Different names in both texts mean different subjects.
  if (a.strongNames.size > 0 && b.strongNames.size > 0 && intersect(a.strongNames, b.strongNames).length === 0) return [];

  // Words that say what a value is of; names say who, not what. A date or time is
  // often just when the note was written, so it needs a specific word before it.
  // A percentage, quantity or weekday needs any shared word next to it, so two
  // unrelated percentages are not compared (GRE-8255). Money's kind already
  // names its currency and period.
  const about = (value: StatedValue) =>
    (WHEN_KEYS.has(value.key) ? value.label : [...value.label, ...value.after]).filter(
      (word) =>
        !(WHEN_KEYS.has(value.key) ? isCommonTerm(word, common) : common.has(word)) && !a.strongNames.has(word) && !b.strongNames.has(word),
    );

  const differences: string[] = [];
  for (const key of new Set(a.values.map((value) => value.key))) {
    const approvedValues = b.values.filter((value) => value.key === key);
    if (approvedValues.length === 0) continue;
    const known = new Set(approvedValues.map((value) => value.value));
    const differing = a.values.filter((value) => value.key === key && !known.has(value.value));
    for (const value of differing) {
      const of = about(value);
      const against = MONEY_KEY.test(key) ? approvedValues : approvedValues.filter((other) => about(other).some((word) => of.includes(word)));
      if (against.length === 0) continue;
      differences.push(`${value.display} vs ${[...new Set(against.map((other) => other.display))].join(" / ")}`);
    }
  }
  return differences;
}

/**
 * Values the candidate's text states that differ from one of the same kind in
 * the approved record's text, such as "£150/month vs £180/month". Does not
 * check the texts are on the same subject: the caller already knows they share a tag.
 */
export function differingValues(candidate: TextConflictInput, approved: TextConflictInput, common: ReadonlySet<string> = new Set()) {
  return valueDifferences(subjectOf(candidate, common), subjectOf(approved, common), common);
}

/**
 * Terms for a reviewer when the candidate's text states a different value of
 * the same kind as the approved record on the same subject; empty otherwise.
 */
export function textConflictTerms(
  candidate: TextConflictInput,
  approved: TextConflictInput,
  common: ReadonlySet<string> = new Set(),
): string[] {
  const a = subjectOf(candidate, common);
  const b = subjectOf(approved, common);
  const differences = valueDifferences(a, b, common);
  if (differences.length === 0) return [];

  const shared = intersect(a.tokens, b.tokens);
  const sharedNames = intersect(a.names, b.names);
  const sameSubject =
    sharedNames.length > 0
      ? shared.length >= 2
      : shared.length >= 3 && shared.length / Math.min(a.tokens.size, b.tokens.size) >= 0.5;
  if (!sameSubject) return [];
  const subject = [...sharedNames, ...shared.filter((word) => !sharedNames.includes(word))].slice(0, 4);
  return [...new Set([...subject, ...differences])];
}
