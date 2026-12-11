import { describe, expect, it } from "vitest";
import { textConflictTerms, type TextConflictInput } from "./text-conflict.js";

const entry = (content: string, tags: Partial<TextConflictInput> = {}): TextConflictInput => ({
  title: null,
  content,
  entities: [],
  topics: [],
  ...tags,
});

const approved = entry("Alder care plan is £180/month.", { entities: ["Alder"], topics: ["care plan price"] });

describe("textConflictTerms (GRE-934)", () => {
  it("flags an untagged entry that states a different price for the same subject", () => {
    const terms = textConflictTerms(entry("Alder care plan is £150/month."), approved);
    expect(terms).toContain("alder");
    expect(terms).toContain("£150/month vs £180/month");
  });

  it("flags a wrongly tagged entry by its text", () => {
    const wrong = entry("Alder care plan is £150/month.", { entities: ["Birch"], topics: ["onboarding"] });
    expect(textConflictTerms(wrong, approved)).toContain("£150/month vs £180/month");
  });

  it("does not flag the same price, however it is written", () => {
    expect(textConflictTerms(entry("Alder care plan is £180/month."), approved)).toEqual([]);
    expect(textConflictTerms(entry("The Alder care plan costs GBP 180 per month."), approved)).toEqual([]);
  });

  it("does not flag a different subject", () => {
    expect(textConflictTerms(entry("Birch care plan is £150/month."), approved)).toEqual([]);
    expect(textConflictTerms(entry("Our office lease is £150/month."), approved)).toEqual([]);
    expect(textConflictTerms(entry("The care plan for Birch is £150/month."), entry("The care plan for Alder is £180/month."))).toEqual([]);
  });

  it("does not compare different kinds of value", () => {
    expect(textConflictTerms(entry("Alder care plan is £180/year."), approved)).toEqual([]);
    expect(textConflictTerms(entry("Alder care plan renews on 1 March 2027."), approved)).toEqual([]);
  });

  it("flags differing amounts, percentages, dates, times and quantities", () => {
    expect(textConflictTerms(entry("Kestrel retainer is GBP 2,500 a month."), entry("Kestrel retainer is GBP 4,000 a month."))).toContain(
      "GBP 2,500 a month vs GBP 4,000 a month",
    );
    expect(textConflictTerms(entry("Kestrel discount is 15% on renewal."), entry("Kestrel discount is 10% on renewal."))).toContain("15% vs 10%");
    expect(textConflictTerms(entry("Kestrel contract ends on 31 March 2027."), entry("Kestrel contract ends 2027-06-30."))).toContain(
      "31 March 2027 vs 2027-06-30",
    );
    expect(textConflictTerms(entry("Kestrel contract ends 30/06/2027."), entry("Kestrel contract ends 2027-06-30."))).toEqual([]);
    expect(textConflictTerms(entry("Kestrel stand-up is at 10:00."), entry("Kestrel stand-up is at 09:30."))).toContain("10:00 vs 09:30");
    expect(textConflictTerms(entry("Kestrel invoices are due in 14 days."), entry("Kestrel invoices are due in 30 days."))).toContain("14 days vs 30 days");
    expect(textConflictTerms(entry("Kestrel releases ship on Tuesdays."), entry("Kestrel releases ship on Fridays."))).toContain("Tuesdays vs Fridays");
    expect(textConflictTerms(entry("Kestrel releases ship on Friday."), entry("Kestrel releases ship on Fridays."))).toEqual([]);
  });

  it("reads £1.5k as 1500", () => {
    expect(textConflictTerms(entry("Kestrel setup fee is £1.5k."), entry("Kestrel setup fee is £1,500."))).toEqual([]);
  });

  it("needs values in both texts", () => {
    expect(textConflictTerms(entry("Alder care plan is changing soon."), approved)).toEqual([]);
  });
});

// GRE-7509: shapes of the false flags cleared by hand on 3 to 6 Dec 2026. The
// common set is what flagPossibleConflicts loads: the company's and agents' names.
const common = new Set(["greatstone", "international", "beacon", "everest", "tally", "scout", "mikey", "keystone", "mason"]);

describe("textConflictTerms: plain words and dates are not a conflict (GRE-7509)", () => {
  it("does not flag issue keys, platform words and a written-on date", () => {
    const approved = entry("Current state: open deliverables for Greatstone are GRE-562 and GRE-568. As of 2026-10-05, Tally owns the fee work.");
    const candidate = entry("Board access for Greatstone works in the sandbox from 4 Dec 2026; see GRE-7257 for the sandbox steps.");
    expect(textConflictTerms(candidate, approved, common)).toEqual([]);
  });

  it("does not flag two notes that only share who wrote them and when", () => {
    const approved = entry("Website front door spec approved by John on 3 Oct 2026. GRE-416 revision 2 is the source.", {
      topics: ["website", "front door", "decisions"],
    });
    const candidate = entry("Every agent uses the shared Netlify token; never ask John for a login. John decided on 19 Oct 2026 (GRE-1556).", {
      topics: ["netlify", "deploy"],
    });
    expect(textConflictTerms(candidate, approved, common)).toEqual([]);
  });

  it("does not flag status notes on different subjects with different dates", () => {
    const approved = entry("Client install dry run state (5 Oct 2026): the GSAM release test passed and Beacon checked the website page.", {
      topics: ["client-instances", "dry-run", "status"],
    });
    const candidate = entry("Upstream sync state on 19 October 2026: Beacon merged the GSAM release test fixes into src.", {
      topics: ["upstream", "sync", "status"],
    });
    expect(textConflictTerms(candidate, approved, common)).toEqual([]);
  });

  it("still flags a different date for the same named thing", () => {
    expect(textConflictTerms(entry("Alder go-live is 9 Jan 2027."), entry("Alder go-live is 5 Dec 2026.", { entities: ["Alder"] }), common)).toContain(
      "9 Jan 2027 vs 5 Dec 2026",
    );
    expect(textConflictTerms(entry("Launch of the Kestrel portal is 9 Jan 2027."), entry("Launch of the Kestrel portal is 5 Dec 2026."), common)).toContain(
      "9 Jan 2027 vs 5 Dec 2026",
    );
  });

  it("still flags the MT-10c and MT-10d price conflicts (GRE-934, GRE-957)", () => {
    const r110 = entry("Alder care plan is £180/month.", { entities: ["Alder Bakery"], topics: ["care plan pricing"] });
    expect(textConflictTerms(entry("Alder care plan is £150/month."), r110, common)).toContain("£150/month vs £180/month");
    expect(textConflictTerms(entry("Alder care plan is £150/month.", { entities: ["Birch"], topics: ["onboarding"] }), r110, common)).toContain(
      "£150/month vs £180/month",
    );
  });
});

// GRE-8255: shapes of the false flags cleared by hand on 11 Dec 2026. Two
// numbers of the same kind are compared only when they measure the same thing.
describe("textConflictTerms: unrelated numbers are not a conflict (GRE-8255)", () => {
  const speed = entry(
    "Early click after W4 (GRE-8220, Dec 2026): the early click on a task was 35% slower because the shell's badge requests moved to the settle. " +
      "Fix: a shell lane for users, 3 at a time; one node process spawns the server and the browser; the chunk size is 58 KB.",
  );
  const disk = entry(
    "As of 6 Dec 2026 on Greatstone-Deck: the backup to C:\\Users\\johnp grows by about 1 GB per day and its size is checked weekly. " +
      "Windows C: is 98% full with about 53 GB free. The WSL Tailscale node key expires 2027-03-31.",
  );

  it("does not compare a speed change with how full a disk is (35% vs 98%)", () => {
    const slower = entry("After W4 the early click was 35% slower; the fix runs one node process under WSL for the harness.");
    const full = entry("On the PC the backup drive is 98% full; the WSL node key expires 2027-03-31.");
    expect(textConflictTerms(slower, full, common)).toEqual([]);
    expect(textConflictTerms(speed, disk, common)).toEqual([]);
  });

  it("does not compare percentages from unrelated sentences (16% vs 98%, 35% vs 38%)", () => {
    const coldOpen = entry(
      "Cold task open on the W4 harness (11 Dec 2026, Linux WSL2 host): issue detail p95 875 to 732 ms (-16%; median 817 to 603, -26%). " +
        "The boot bundle size is 1.8 MB; the WSL node runs the harness.",
    );
    expect(textConflictTerms(coldOpen, disk, common)).toEqual([]);
    const watchlist = entry(
      "Market log (Dec 2026): 13 of 34 watchlist rows (38%) still carry stale data. The routine paused on 5 Oct and the shell lane kept the fix open.",
    );
    expect(textConflictTerms(speed, watchlist, common)).toEqual([]);
  });

  it("does not compare a time cap with how long a step takes (10 min vs 1 min)", () => {
    const cap = entry("Background Bash calls in the worktree cap at 10 min under WSL.");
    const init = entry("Worktree init under WSL takes about 1 min.");
    expect(textConflictTerms(cap, init, common)).toEqual([]);
  });

  it("still flags two numbers that measure the same thing", () => {
    expect(textConflictTerms(entry("Greatstone-Deck disk: Windows C: is 90% full."), entry("Greatstone-Deck disk: Windows C: is 98% full."), common)).toContain(
      "90% vs 98%",
    );
    expect(textConflictTerms(entry("Kestrel discount is 15% on renewal."), entry("Kestrel discount is 10% on renewal."), common)).toContain("15% vs 10%");
    expect(textConflictTerms(entry("Kestrel invoices are due in 14 days."), entry("Kestrel invoices are due in 30 days."), common)).toContain("14 days vs 30 days");
  });
});
