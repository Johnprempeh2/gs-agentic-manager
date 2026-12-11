/**
 * A small iCalendar reader for private calendar links (Google "secret address
 * in iCal format", Outlook "publish calendar" ICS, Apple public calendars).
 * Reads events, their times in any time zone, and common repeat rules, enough
 * to know "what is on in the next day or so". No network, no dependencies.
 */

export interface IcsAttendee {
  name: string | null;
  email: string | null;
}

export interface IcsEvent {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location: string | null;
  url: string | null;
  description: string | null;
  organizer: IcsAttendee | null;
  attendees: IcsAttendee[];
  cancelled: boolean;
}

interface Wall { y: number; m: number; d: number; hh: number; mm: number; ss: number }

interface RawProp { name: string; params: Record<string, string>; value: string }

interface RawEvent {
  props: RawProp[];
}

const WINDOWS_ZONES: Record<string, string> = {
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Africa/Abidjan",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Bucharest",
  "FLE Standard Time": "Europe/Kiev",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "W. Central Africa Standard Time": "Africa/Lagos",
  "South Africa Standard Time": "Africa/Johannesburg",
  "E. Africa Standard Time": "Africa/Nairobi",
  "Arabian Standard Time": "Asia/Dubai",
  "India Standard Time": "Asia/Kolkata",
  "Singapore Standard Time": "Asia/Singapore",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "AUS Eastern Standard Time": "Australia/Sydney",
  UTC: "UTC",
  "Coordinated Universal Time": "UTC",
};

/** An IANA zone Intl accepts, or UTC. */
export function resolveZone(tzid: string | undefined): string {
  if (!tzid) return "UTC";
  const cleaned = tzid.replace(/^\/+/, "").replace(/^"|"$/g, "");
  const candidate = WINDOWS_ZONES[cleaned] ?? cleaned;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function zoneOffsetMs(utcMs: number, zone: string): number {
  if (zone === "UTC") return 0;
  let fmt = formatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(zone, fmt);
  }
  const parts: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - Math.floor(utcMs / 1000) * 1000;
}

/** The UTC instant of a wall-clock time in a zone (DST gaps resolve forward). */
export function wallToUtc(wall: Wall, zone: string): Date {
  const guess = Date.UTC(wall.y, wall.m - 1, wall.d, wall.hh, wall.mm, wall.ss);
  const first = guess - zoneOffsetMs(guess, zone);
  const second = guess - zoneOffsetMs(first, zone);
  return new Date(second);
}

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function parseLine(line: string): RawProp | null {
  // NAME;PARAM=a;PARAM="b:c":VALUE  (a colon inside a quoted param is not the separator)
  let inQuote = false;
  let split = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\"") inQuote = !inQuote;
    else if (ch === ":" && !inQuote) { split = i; break; }
  }
  if (split < 0) return null;
  const head = line.slice(0, split);
  const value = line.slice(split + 1);
  const [name, ...rawParams] = head.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const params: Record<string, string> = {};
  for (const param of rawParams) {
    const eq = param.indexOf("=");
    if (eq > 0) params[param.slice(0, eq).toUpperCase()] = param.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name!.toUpperCase(), params, value };
}

function unescapeText(value: string): string {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
}

function parseWall(value: string): { wall: Wall; utc: boolean; dateOnly: boolean } | null {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!match) return null;
  return {
    wall: { y: +match[1]!, m: +match[2]!, d: +match[3]!, hh: +(match[4] ?? 0), mm: +(match[5] ?? 0), ss: +(match[6] ?? 0) },
    utc: match[7] === "Z",
    dateOnly: match[4] === undefined,
  };
}

function toInstant(prop: RawProp | undefined, defaultZone: string): { at: Date; wall: Wall; zone: string; dateOnly: boolean } | null {
  if (!prop) return null;
  const parsed = parseWall(prop.value);
  if (!parsed) return null;
  const zone = parsed.utc ? "UTC" : parsed.dateOnly ? defaultZone : resolveZone(prop.params.TZID ?? defaultZone);
  return { at: wallToUtc(parsed.wall, zone), wall: parsed.wall, zone, dateOnly: parsed.dateOnly };
}

function parseDuration(value: string): number | null {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!match) return null;
  const ms = ((+(match[2] ?? 0) * 7 + +(match[3] ?? 0)) * 86_400 + +(match[4] ?? 0) * 3600 + +(match[5] ?? 0) * 60 + +(match[6] ?? 0)) * 1000;
  return match[1] === "-" ? -ms : ms;
}

function person(prop: RawProp): IcsAttendee {
  const email = prop.value.replace(/^mailto:/i, "").trim();
  return { name: prop.params.CN ? unescapeText(prop.params.CN) : null, email: email.includes("@") ? email.toLowerCase() : null };
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

function addDaysWall(wall: Wall, days: number): Wall {
  const date = new Date(Date.UTC(wall.y, wall.m - 1, wall.d + days));
  return { ...wall, y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}
const weekday = (wall: Wall) => new Date(Date.UTC(wall.y, wall.m - 1, wall.d)).getUTCDay();
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const wallKey = (wall: Wall) => wall.y * 10_000 + wall.m * 100 + wall.d;

/** Dates in a month matching BYDAY entries such as MO, 1MO, -1FR. */
function monthByDay(y: number, m: number, byDay: string[]): number[] {
  const out: number[] = [];
  const total = daysInMonth(y, m);
  for (const entry of byDay) {
    const match = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(entry);
    if (!match) continue;
    const dow = WEEKDAYS.indexOf(match[2]!);
    const days = [];
    for (let d = 1; d <= total; d += 1) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === dow) days.push(d);
    if (!match[1]) out.push(...days);
    else {
      const n = Number(match[1]);
      const pick = n > 0 ? days[n - 1] : days[days.length + n];
      if (pick) out.push(pick);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/** Start wall times of a repeating event, in order, up to `until` (UTC) or the rule's own end. */
function* repeatStarts(rule: Record<string, string>, first: Wall, zone: string, until: Date): Generator<Wall> {
  const freq = rule.FREQ;
  const interval = Math.max(1, Number(rule.INTERVAL ?? 1) || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const ruleUntil = rule.UNTIL ? parseWall(rule.UNTIL) : null;
  const end = ruleUntil ? (ruleUntil.utc ? wallToUtc(ruleUntil.wall, "UTC") : wallToUtc(ruleUntil.dateOnly ? { ...ruleUntil.wall, hh: 23, mm: 59, ss: 59 } : ruleUntil.wall, zone)) : null;
  const byDay = rule.BYDAY ? rule.BYDAY.split(",").map((s) => s.trim().toUpperCase()) : null;
  const byMonthDay = rule.BYMONTHDAY ? rule.BYMONTHDAY.split(",").map(Number).filter(Number.isFinite) : null;
  let emitted = 0;
  const stop = (wall: Wall) => {
    const at = wallToUtc(wall, zone);
    return (end && at > end) || at > until;
  };
  const firstKey = wallKey(first);

  for (let period = 0, guard = 0; guard < 5000; period += 1, guard += 1) {
    let candidates: Wall[] = [];
    if (freq === "DAILY") {
      candidates = [addDaysWall(first, period * interval)];
    } else if (freq === "WEEKLY") {
      // Weeks start on Monday (WKST default); BYDAY lists the days in each.
      const monday = addDaysWall(first, -((weekday(first) + 6) % 7) + period * interval * 7);
      const days = byDay ? byDay.map((d) => WEEKDAYS.indexOf(d.slice(-2))).filter((d) => d >= 0) : [weekday(first)];
      candidates = days.map((dow) => addDaysWall(monday, (dow + 6) % 7)).sort((a, b) => wallKey(a) - wallKey(b));
    } else if (freq === "MONTHLY") {
      const monthIndex = first.m - 1 + period * interval;
      const y = first.y + Math.floor(monthIndex / 12);
      const m = (monthIndex % 12) + 1;
      const total = daysInMonth(y, m);
      const days = byDay ? monthByDay(y, m, byDay)
        : byMonthDay ? byMonthDay.map((d) => (d < 0 ? total + d + 1 : d)).filter((d) => d >= 1 && d <= total)
          : first.d <= total ? [first.d] : [];
      candidates = days.map((d) => ({ ...first, y, m, d }));
    } else if (freq === "YEARLY") {
      const y = first.y + period * interval;
      if (first.d <= daysInMonth(y, first.m)) candidates = [{ ...first, y }];
    } else {
      yield first;
      return;
    }
    for (const wall of candidates) {
      if (wallKey(wall) < firstKey) continue;
      if (stop(wall)) return;
      if (emitted >= count) return;
      emitted += 1;
      yield wall;
    }
  }
}

/** Parse a calendar and list the event occurrences that overlap [from, to]. */
export function icsOccurrences(text: string, from: Date, to: Date): IcsEvent[] {
  const lines = unfold(text);
  let calendarZone = "UTC";
  const events: RawEvent[] = [];
  let current: RawEvent | null = null;
  let depth = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const prop = parseLine(line);
    if (!prop) continue;
    if (prop.name === "BEGIN") {
      if (prop.value.toUpperCase() === "VEVENT" && depth === 0) current = { props: [] };
      else if (current) depth += 1;
      continue;
    }
    if (prop.name === "END") {
      if (current && depth > 0) depth -= 1;
      else if (current && prop.value.toUpperCase() === "VEVENT") { events.push(current); current = null; }
      continue;
    }
    if (current && depth === 0) current.props.push(prop);
    else if (!current && prop.name === "X-WR-TIMEZONE") calendarZone = resolveZone(prop.value.trim());
  }

  const out: IcsEvent[] = [];
  const overrides = new Map<string, true>();
  type Parsed = { uid: string; base: Omit<IcsEvent, "start" | "end">; start: NonNullable<ReturnType<typeof toInstant>>; durationMs: number; rule: Record<string, string> | null; exdates: Set<number>; recurrenceId: Date | null };
  const parsed: Parsed[] = [];
  for (const event of events) {
    const get = (name: string) => event.props.find((p) => p.name === name);
    const start = toInstant(get("DTSTART"), calendarZone);
    if (!start) continue;
    const endProp = toInstant(get("DTEND"), calendarZone);
    const duration = get("DURATION") ? parseDuration(get("DURATION")!.value) : null;
    const durationMs = endProp ? endProp.at.getTime() - start.at.getTime() : duration ?? (start.dateOnly ? 86_400_000 : 0);
    const uid = get("UID")?.value.trim() || `${start.at.toISOString()}-${get("SUMMARY")?.value ?? ""}`;
    const rruleProp = get("RRULE");
    const rule = rruleProp
      ? Object.fromEntries(rruleProp.value.split(";").map((part) => part.split("=")).filter((kv) => kv.length === 2).map(([k, v]) => [k!.toUpperCase(), v!]))
      : null;
    const exdates = new Set<number>();
    for (const prop of event.props.filter((p) => p.name === "EXDATE")) {
      for (const value of prop.value.split(",")) {
        const instant = toInstant({ ...prop, value }, start.zone);
        if (instant) exdates.add(instant.at.getTime());
      }
    }
    const recurrence = toInstant(get("RECURRENCE-ID"), start.zone);
    if (recurrence) overrides.set(`${uid}@${recurrence.at.getTime()}`, true);
    parsed.push({
      uid,
      start,
      durationMs: Math.max(0, durationMs),
      rule,
      exdates,
      recurrenceId: recurrence?.at ?? null,
      base: {
        uid,
        title: get("SUMMARY") ? unescapeText(get("SUMMARY")!.value) || "(no title)" : "(no title)",
        allDay: start.dateOnly,
        location: get("LOCATION") ? unescapeText(get("LOCATION")!.value) || null : null,
        url: get("URL")?.value.trim() || null,
        description: get("DESCRIPTION") ? unescapeText(get("DESCRIPTION")!.value).slice(0, 4000) || null : null,
        organizer: get("ORGANIZER") ? person(get("ORGANIZER")!) : null,
        attendees: event.props.filter((p) => p.name === "ATTENDEE").map(person),
        cancelled: (get("STATUS")?.value ?? "").trim().toUpperCase() === "CANCELLED",
      },
    });
  }

  const overlaps = (start: Date, durationMs: number) => start.getTime() < to.getTime() && start.getTime() + Math.max(durationMs, 1) > from.getTime();
  for (const event of parsed) {
    if (!event.rule || event.recurrenceId) {
      if (overlaps(event.start.at, event.durationMs)) out.push({ ...event.base, start: event.start.at, end: new Date(event.start.at.getTime() + event.durationMs) });
      continue;
    }
    for (const wall of repeatStarts(event.rule, event.start.wall, event.start.zone, to)) {
      const at = wallToUtc(wall, event.start.zone);
      if (event.exdates.has(at.getTime()) || overrides.has(`${event.uid}@${at.getTime()}`)) continue;
      if (overlaps(at, event.durationMs)) out.push({ ...event.base, start: at, end: new Date(at.getTime() + event.durationMs) });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title));
}
