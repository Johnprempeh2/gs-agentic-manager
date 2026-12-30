import { describe, expect, it } from "vitest";
import { evaluateDocumentFreshness, localDateString, newestDatedLine } from "../services/document-freshness.js";

const LONDON = "Europe/London";

// A cost-log shaped document whose rows run from 12 Nov to `newest`. The 26 Nov
// row sits at the bottom, out of order, as it does in the real log.
function costLog(newest: string): string {
  const rows: string[] = [];
  for (let day = new Date("2026-11-12T00:00:00Z"); day.toISOString().slice(0, 10) <= newest; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    if (date !== "2026-11-26") rows.push(`| ${date} | ~15 est. | ~700 est. | ~900 est. | 500 | GREEN |`);
  }
  if (newest >= "2026-11-26") rows.push("", " | 2026-11-26 | ~30 est. | ~5,295 est. | ~6,350 est. | 500 | GREEN |");
  return [
    "# Cost log",
    "",
    "**Monthly Netlify credit allowance:** 15,000 credits/month (read 2026-11-12).",
    "",
    "| Date | Credits used (prev day) | Month to date | Month-end projection | Daily budget | Status |",
    "|---|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}

// The guard runs at 08:30 UK, after Meter's 08:00 routine has had time to write.
const at0830 = (date: string) => new Date(`${date}T08:30:00Z`);

describe("document freshness", () => {
  it("reads the newest dated line, wherever it sits in the document", () => {
    expect(newestDatedLine(costLog("2026-12-30"), "2026-12-30")).toBe("2026-12-30");
    expect(newestDatedLine("| 2026-12-02 |\n- 2026-12-05: note\n2026-12-04 plain", "2026-12-30")).toBe("2026-12-05");
  });

  it("ignores dates in the middle of a line, impossible dates and future dates", () => {
    const body = ["Read 2026-12-29 from the API.", "| 2026-02-30 | bad |", "| 2027-01-04 | typo |", "| 2026-12-20 | ok |"].join("\n");
    expect(newestDatedLine(body, "2026-12-30")).toBe("2026-12-20");
  });

  it("is fresh for today or yesterday and stale for anything older", () => {
    const now = at0830("2026-12-30");
    expect(evaluateDocumentFreshness({ body: costLog("2026-12-30"), now, timeZone: LONDON }).verdict).toBe("fresh");
    expect(evaluateDocumentFreshness({ body: costLog("2026-12-29"), now, timeZone: LONDON }).verdict).toBe("fresh");
    expect(evaluateDocumentFreshness({ body: costLog("2026-12-28"), now, timeZone: LONDON })).toEqual({
      verdict: "stale",
      newestDate: "2026-12-28",
      today: "2026-12-30",
      yesterday: "2026-12-29",
    });
  });

  it("reports a document with no dated lines", () => {
    expect(evaluateDocumentFreshness({ body: "# Cost log\n\nNothing yet.", now: at0830("2026-12-30"), timeZone: LONDON }))
      .toMatchObject({ verdict: "no_dates", newestDate: null });
  });

  it("uses the routine's time zone for today, across midnight and month ends", () => {
    // 23:30 UTC on 30 June is 00:30 on 1 July in London (summer time).
    const now = new Date("2026-06-30T23:30:00Z");
    expect(localDateString(now, LONDON)).toBe("2026-07-01");
    expect(evaluateDocumentFreshness({ body: "| 2026-06-30 |", now, timeZone: LONDON }).verdict).toBe("fresh");
    expect(evaluateDocumentFreshness({ body: "| 2026-06-29 |", now, timeZone: LONDON }).verdict).toBe("stale");
    expect(evaluateDocumentFreshness({ body: "| 2026-06-29 |", now, timeZone: "UTC" }).verdict).toBe("fresh");
  });

  // Replay of the cases named on GRE-10302. Each row gives the newest line the
  // real `cost-log` document held at 08:30 UK that day (from its revision history).
  describe("replay cases (GRE-10302)", () => {
    const replay: Array<{ case: string; day: string; newestInLog: string; flag: boolean }> = [
      // GRE-9074: the two gaps it cited. No rows landed 10-12 Dec or 17-21 Dec.
      { case: "GRE-9074 gap 1, day 1", day: "2026-12-10", newestInLog: "2026-12-09", flag: false },
      { case: "GRE-9074 gap 1, day 2", day: "2026-12-11", newestInLog: "2026-12-09", flag: true },
      { case: "GRE-9074 gap 1, day 3", day: "2026-12-12", newestInLog: "2026-12-09", flag: true },
      { case: "GRE-9074 gap 1, filled", day: "2026-12-13", newestInLog: "2026-12-13", flag: false },
      { case: "GRE-9074 gap 2, day 1", day: "2026-12-17", newestInLog: "2026-12-16", flag: false },
      { case: "GRE-9074 gap 2, day 2", day: "2026-12-18", newestInLog: "2026-12-16", flag: true },
      { case: "GRE-9074 gap 2, day 5", day: "2026-12-21", newestInLog: "2026-12-16", flag: true },
      // GRE-9898: 23 and 24 Dec rows went to a mis-keyed second document, so
      // the real log stopped at 22 Dec. The guard flags it on 24 Dec, a day
      // before Meter found it; after Meter's fix on 25 Dec it is fresh.
      { case: "GRE-9898 lead-up, day 1", day: "2026-12-23", newestInLog: "2026-12-22", flag: false },
      { case: "GRE-9898 lead-up, day 2", day: "2026-12-24", newestInLog: "2026-12-22", flag: true },
      { case: "GRE-9898 after its fix", day: "2026-12-25", newestInLog: "2026-12-25", flag: false },
      // GRE-10024 and GRE-10108: the log was current. No card.
      { case: "GRE-10024", day: "2026-12-26", newestInLog: "2026-12-26", flag: false },
      { case: "GRE-10108", day: "2026-12-27", newestInLog: "2026-12-27", flag: false },
      // GRE-10201: the real log held 27 Dec (no 28 Dec row until the 29th), so
      // it was fresh. The "gap since 24 Dec" was in the mis-keyed duplicate.
      { case: "GRE-10201", day: "2026-12-28", newestInLog: "2026-12-27", flag: false },
      { case: "GRE-10201 as Meter saw it", day: "2026-12-28", newestInLog: "2026-12-24", flag: true },
      { case: "day after GRE-10201", day: "2026-12-29", newestInLog: "2026-12-29", flag: false },
    ];

    it.each(replay)("$case ($day, newest $newestInLog): flag=$flag", ({ day, newestInLog, flag }) => {
      const result = evaluateDocumentFreshness({ body: costLog(newestInLog), now: at0830(day), timeZone: LONDON });
      expect(result.newestDate).toBe(newestInLog);
      expect(result.verdict === "stale").toBe(flag);
    });
  });
});
