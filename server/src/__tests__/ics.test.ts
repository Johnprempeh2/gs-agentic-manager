import { describe, expect, it } from "vitest";
import { icsOccurrences, resolveZone, wallToUtc } from "../services/ics.js";

const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-TIMEZONE:Europe/London", ...events, "END:VCALENDAR"].join("\r\n");
const iso = (events: ReturnType<typeof icsOccurrences>) => events.map((e) => `${e.title} ${e.start.toISOString()}`);

describe("ics reader", () => {
  it("converts wall times in a zone, across summer time", () => {
    expect(wallToUtc({ y: 2026, m: 12, d: 11, hh: 9, mm: 0, ss: 0 }, "Europe/London").toISOString()).toBe("2026-12-11T09:00:00.000Z");
    expect(wallToUtc({ y: 2026, m: 7, d: 1, hh: 9, mm: 0, ss: 0 }, "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(resolveZone("GMT Standard Time")).toBe("Europe/London");
    expect(resolveZone("Nowhere/Land")).toBe("UTC");
  });

  it("reads single events with zones, folded lines, escapes and attendees", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:a1",
      "DTSTART;TZID=Europe/London:20261211T143000",
      "DTEND;TZID=Europe/London:20261211T150000",
      "SUMMARY:Acme\\, intro call",
      "DESCRIPTION:Agenda:\\nPricing and next ",
      " steps",
      "ORGANIZER;CN=John Prempeh:mailto:john@example.com",
      "ATTENDEE;CN=\"Ben: Acme\";PARTSTAT=ACCEPTED:mailto:Ben@Acme.com",
      "LOCATION:https://meet.google.com/abc",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:a2",
      "DTSTART;VALUE=DATE:20261211",
      "DTEND;VALUE=DATE:20261212",
      "SUMMARY:Fly to Accra",
      "END:VEVENT",
    );
    const events = icsOccurrences(text, new Date("2026-12-11T00:00:00Z"), new Date("2026-12-12T00:00:00Z"));
    expect(iso(events)).toEqual(["Fly to Accra 2026-12-11T00:00:00.000Z", "Acme, intro call 2026-12-11T14:30:00.000Z"]);
    const call = events[1]!;
    expect(call.description).toBe("Agenda:\nPricing and next steps");
    expect(call.attendees).toEqual([{ name: "Ben: Acme", email: "ben@acme.com" }]);
    expect(call.organizer).toEqual({ name: "John Prempeh", email: "john@example.com" });
    expect(call.end.toISOString()).toBe("2026-12-11T15:00:00.000Z");
    expect(events[0]!.allDay).toBe(true);
  });

  it("expands weekly repeats with exceptions, moved occurrences and an end", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:standup",
      "DTSTART;TZID=Europe/London:20261102T090000",
      "DURATION:PT15M",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TH;UNTIL=20261231T235959Z",
      "EXDATE;TZID=Europe/London:20261207T090000",
      "SUMMARY:Stand-up",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:standup",
      "RECURRENCE-ID;TZID=Europe/London:20261210T090000",
      "DTSTART;TZID=Europe/London:20261210T110000",
      "DTEND;TZID=Europe/London:20261210T111500",
      "SUMMARY:Stand-up (moved)",
      "END:VEVENT",
    );
    const events = icsOccurrences(text, new Date("2026-12-07T00:00:00Z"), new Date("2026-12-15T00:00:00Z"));
    expect(iso(events)).toEqual([
      "Stand-up (moved) 2026-12-10T11:00:00.000Z",
      "Stand-up 2026-12-14T09:00:00.000Z",
    ]);
    expect(icsOccurrences(text, new Date("2027-01-01T00:00:00Z"), new Date("2027-01-10T00:00:00Z"))).toEqual([]);
  });

  it("handles daily counts and monthly nth weekdays", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:d",
      "DTSTART:20261209T080000Z",
      "DTEND:20261209T083000Z",
      "RRULE:FREQ=DAILY;COUNT=3",
      "SUMMARY:Daily",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:m",
      "DTSTART;TZID=Europe/London:20260904T160000",
      "DTEND;TZID=Europe/London:20260904T170000",
      "RRULE:FREQ=MONTHLY;BYDAY=1FR",
      "SUMMARY:Board",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:x",
      "STATUS:CANCELLED",
      "DTSTART:20261211T100000Z",
      "SUMMARY:Gone",
      "END:VEVENT",
    );
    const events = icsOccurrences(text, new Date("2026-12-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z"));
    expect(iso(events)).toEqual([
      "Board 2026-12-04T16:00:00.000Z",
      "Daily 2026-12-09T08:00:00.000Z",
      "Daily 2026-12-10T08:00:00.000Z",
      "Daily 2026-12-11T08:00:00.000Z",
      "Gone 2026-12-11T10:00:00.000Z",
    ]);
    expect(events.find((e) => e.title === "Gone")!.cancelled).toBe(true);
  });
});
