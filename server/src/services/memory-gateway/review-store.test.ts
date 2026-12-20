import { describe, expect, it } from "vitest";
import { contributionConflictTerms, possibleConflictTerms } from "./review-store.js";

const card = (tags: { entities?: string[]; topics?: string[]; title?: string }) => ({
  title: tags.title ?? null,
  entities: tags.entities ?? [],
  topics: tags.topics ?? [],
});

const common = new Set(["greatstone", "international", "beacon", "everest", "mason"]);

describe("possibleConflictTerms: plain words are not a conflict (GRE-7509)", () => {
  it("does not flag a shared generic topic alone", () => {
    expect(possibleConflictTerms(card({ topics: ["website", "motion", "home page"] }), card({ topics: ["website", "front door"] }), common)).toEqual([]);
    expect(possibleConflictTerms(card({ topics: ["upstream", "sync", "status"] }), card({ topics: ["client-instances", "status"] }), common)).toEqual([]);
    expect(possibleConflictTerms(card({ topics: ["greatstone-website", "staging"] }), card({ topics: ["greatstone-website"] }), common)).toEqual([]);
  });

  it("does not flag a shared issue key or agent name alone", () => {
    expect(possibleConflictTerms(card({ entities: ["GRE-124"] }), card({ entities: ["GRE-124", "John"], topics: ["naming"] }), common)).toEqual([]);
    expect(possibleConflictTerms(card({ entities: ["Beacon"] }), card({ entities: ["Beacon", "Delta"], topics: ["roles"] }), common)).toEqual([]);
  });

  it("still flags the MT-10 price conflict on its tags (GRE-888)", () => {
    const r101 = card({ entities: ["Alder Bakery"], topics: ["care plan price"] });
    expect(possibleConflictTerms(card({ entities: ["Alder Bakery"], topics: ["care plan price"] }), r101, common)).toEqual(["care plan price", "alder bakery"]);
  });

  it("keeps the specific terms next to a generic one", () => {
    expect(possibleConflictTerms(card({ topics: ["website", "front door"] }), card({ topics: ["website", "front door"] }), common)).toEqual(["front door"]);
  });
});

const entry = (content: string, tags: { entities?: string[]; topics?: string[]; title?: string } = {}) => ({ ...card(tags), content });

// GRE-7824: shapes of the 79 flags cleared by hand on 8 Dec 2026 (GRE-7823). Each
// pair shares one topic tag and nothing else, and no stated value differs.
describe("contributionConflictTerms: one shared topic alone is not a conflict (GRE-7824)", () => {
  const cases: Array<[string, ReturnType<typeof entry>, ReturnType<typeof entry>]> = [
    [
      "greatstone-deck",
      entry("Restart the PC voice service after releases that change voice. Source: messaging-hub-direction.md", {
        title: "Restart the PC voice service after releases that change voice",
        topics: ["greatstone-deck", "voice service"],
      }),
      entry("The Greatstone deck uses the 16:9 master slides and the brand fonts.", { title: "Deck slide master", topics: ["greatstone-deck", "slides"] }),
    ],
    [
      "voice calls",
      entry("GSAM agent voice calls (PR #1355) were merged to main on 7 Dec 2026 and go live with the next release. Every agent chat has a Call button.", {
        title: "Agent voice calls merged to main (PR #1355)",
        topics: ["GSAM", "voice calls"],
      }),
      entry("Voice calls with GSAM agents are built in PR #1355 (not yet released as of 7 Dec 2026). Each install chooses its speech provider in Settings.", {
        title: "Agent voice calls: built in PR #1355",
        topics: ["voice calls", "GSAM"],
      }),
    ],
    [
      "messaging",
      entry("The route for connecting Everest to WhatsApp/iMessage is still open (as of 7 Dec 2026).", {
        entities: ["Everest", "WhatsApp", "iMessage"],
        topics: ["messaging", "Everest", "WhatsApp"],
      }),
      entry("In GSAM Messages, only Everest and the executive agents talk to people (6 Dec 2026). John refined this on 7 Dec 2026.", {
        entities: ["Everest", "Mica"],
        topics: ["GSAM Messages", "messaging", "chain of command"],
      }),
    ],
    [
      "gsam messages",
      entry("GSAM PR #1378 fixes iMessage sync for older phone chats. It was merged to main on 7 Dec 2026 and is waiting for release.", {
        topics: ["GSAM Messages", "iMessage", "releases"],
      }),
      entry("In GSAM Messages, only Everest and the executive agents talk to people (6 Dec 2026). John refined this on 7 Dec 2026.", {
        entities: ["Everest", "Mica"],
        topics: ["GSAM Messages", "chain of command"],
      }),
    ],
    [
      "sandbox",
      entry("Sandbox from an agent run: pass GSAM_SANDBOX_AGENT_ID so the sandbox signs in as that agent (20 Nov 2026).", { topics: ["sandbox", "agent runs"] }),
      entry("Harnesses run only against local or sandbox instances, never the live app on port 3100.", { topics: ["harness", "sandbox"] }),
    ],
    [
      "board-access",
      entry("The live app (port 3100) also enforces local-agent board-access on every route.", { topics: ["board-access", "live app"] }),
      entry("The named-gateway resources/read live check needs board access for 2 agents.", { topics: ["board-access", "gateway"] }),
    ],
  ];

  for (const [topic, candidate, approved] of cases) {
    it(`does not flag a shared "${topic}" topic with nothing else`, () => {
      expect(possibleConflictTerms(candidate, approved, common)).toEqual([topic]);
      expect(contributionConflictTerms(candidate, approved, common)).toEqual([]);
    });
  }

  it("flags one shared topic when the texts state a different value of the same kind", () => {
    const fridays = entry("Releases run on Fridays.", { topics: ["release day"] });
    expect(contributionConflictTerms(entry("From 1 Nov, releases run on Tuesdays.", { topics: ["release day"] }), fridays, common)).toEqual([
      "release day",
      "Tuesdays vs Fridays",
    ]);
    const terms = entry("Kestrel pays in 30 days.", { topics: ["terms"] });
    expect(contributionConflictTerms(entry("Kestrel asked for 45 days.", { topics: ["terms"] }), terms, common)).toEqual(["terms", "45 days vs 30 days"]);
  });

  it("flags a shared topic with a shared entity, two shared topics or the same title when a value differs (MT-10, GRE-888)", () => {
    const r101 = entry("Alder care plan is £180/month.", { entities: ["Alder Bakery"], topics: ["care plan price"] });
    expect(contributionConflictTerms(entry("Alder care plan is £150/month.", { entities: ["Alder Bakery"], topics: ["care plan price"] }), r101, common)).toEqual([
      "care plan price",
      "alder bakery",
      "£150/month vs £180/month",
    ]);
    expect(
      contributionConflictTerms(
        entry("Memory review runs on Mondays.", { topics: ["organisation memory", "working rules"] }),
        entry("Memory review runs on Fridays.", { topics: ["working rules", "organisation memory"] }),
        common,
      ),
    ).toEqual(["organisation memory", "working rules", "Mondays vs Fridays"]);
    expect(
      contributionConflictTerms(entry("Kestrel retainer is £900/month.", { title: "Kestrel retainer", topics: ["retainer"] }), entry("Kestrel retainer is £750/month.", { title: "Kestrel retainer", topics: ["retainer"] }), common),
    ).toEqual(["retainer", "kestrel retainer", "£900/month vs £750/month"]);
  });

  it("still flags a wrongly tagged price by its text (MT-10c/d, GRE-934)", () => {
    const r110 = entry("Alder care plan is £180/month.", { entities: ["Alder Bakery"], topics: ["care plan pricing"] });
    expect(contributionConflictTerms(entry("Alder care plan is £150/month.", { entities: ["Birch"], topics: ["onboarding"] }), r110, common)).toContain(
      "£150/month vs £180/month",
    );
  });
});

// GRE-8255: shapes of the flags cleared by hand on 11 Dec 2026. Record 5df5aab3
// has no topics, so one shared entity ("John") was enough on its own.
describe("contributionConflictTerms: one shared name alone is not a conflict (GRE-8255)", () => {
  const direction = entry(
    "John's direction (11 Dec 2026): Everest on iMessage should become a proper proactive assistant and send voice notes.",
    { title: "Everest on iMessage to become a full proactive assistant", entities: ["Everest", "John", "iMessage", "GSAM Messages"] },
  );
  const approved = [
    entry("Mica was hired on 27 Sep from GRE-30, on John's choice to have one agent own all UI fixes.", { entities: ["Mica", "John"], topics: ["history", "roles"] }),
    entry("In the growth push (GRE-296, 2 Oct) John set four goals; Mica owns mobile layout at 390 px.", { entities: ["Mica", "John"], topics: ["goals", "mobile"] }),
    entry("Slate hands each draft pack to Mikey; Mikey takes approved work to John (John, 4 Oct, GRE-612).", { entities: ["Slate", "Mikey", "John"], topics: ["marketing", "review"] }),
    entry("Release channels are Stable, Beta and Dev (John, 28 Sep 2026, GRE-124).", { entities: ["John", "GRE-124"], topics: ["naming", "release channels"] }),
    entry("John decided on 5 Oct 2026 (GRE-934) that the memory conflict check adds a text comparison with no model cost.", {
      entities: ["John", "Mason"],
      topics: ["organisation memory", "conflict check"],
    }),
  ];

  for (const other of approved) {
    it(`does not flag "john" alone against "${other.content.slice(0, 40)}..."`, () => {
      expect(possibleConflictTerms(direction, other, common)).toEqual(["john"]);
      expect(contributionConflictTerms(direction, other, common)).toEqual([]);
    });
  }

  it("flags one shared entity when the texts state a different value of the same kind", () => {
    const terms = entry("Heron pays invoices in 30 days.", { entities: ["Heron"], topics: ["payment terms"] });
    expect(contributionConflictTerms(entry("Heron pays invoices in 45 days.", { entities: ["Heron"] }), terms, common)).toEqual(["heron", "45 days vs 30 days"]);
  });
});

// GRE-9231: shapes of the flags cleared by hand on 19 Dec 2026 (GRE-9230). Each
// pair shares two topic tags and states no contradicting value.
describe("contributionConflictTerms: shared tags alone are not a conflict (GRE-9231)", () => {
  const cases: Array<[string[], ReturnType<typeof entry>, ReturnType<typeof entry>]> = [
    [
      ["upstream-sync", "security"],
      entry("Upstream sync on 15 Dec 2026 took the SSRF fix: an IPv6 literal with a port is now refused by the URL guard.", {
        title: "SSRF guard refuses IPv6 literals with a port",
        topics: ["upstream-sync", "security", "ssrf"],
      }),
      entry("Upstream sync on 8 Dec 2026 took the tar fix: a nested .git folder in an uploaded archive is skipped on extract.", {
        title: "Archive extract skips nested .git folders",
        topics: ["upstream-sync", "security", "archives"],
      }),
    ],
    [
      ["mcp", "security"],
      entry("The agent CLI loads MCP servers only from the run's own config file, not from the user's home folder (18 Dec 2026).", {
        title: "Agent CLI MCP loading",
        topics: ["mcp", "security", "agent cli"],
      }),
      entry("Codex runs read the MCP bearer token from the launch env; argv shows only the placeholder (20 Nov 2026).", {
        title: "Codex MCP bearer token in env",
        topics: ["mcp", "security", "codex"],
      }),
    ],
    [
      ["flaky tests", "ci"],
      entry("The preview test failed 3 times this week on a race between the iframe load and the first screenshot.", {
        title: "Flaky preview test: iframe load race",
        topics: ["flaky tests", "ci", "preview"],
      }),
      entry("Server tests flake when two suites share one embedded Postgres port; give each suite its own port.", {
        title: "Flaky server tests: shared Postgres port",
        topics: ["flaky tests", "ci", "server"],
      }),
    ],
    [
      ["sandbox", "dev:once"],
      entry("A sandbox signs agent calls in with an agent key when GSAM_SANDBOX_AGENT_ID is set (16 Dec 2026).", {
        title: "Sandbox agent-key auth",
        topics: ["sandbox", "dev:once", "auth"],
      }),
      entry("Flint's sandbox recipe: pnpm dev:once --data-dir ./tmp/sandbox, wait 40 seconds, then seed.", {
        title: "Flint sandbox recipe",
        topics: ["sandbox", "dev:once", "release checks"],
      }),
    ],
  ];

  for (const [shared, candidate, approved] of cases) {
    it(`does not flag "${shared.join('" and "')}" with no differing value`, () => {
      expect(possibleConflictTerms(candidate, approved, common)).toEqual(shared);
      expect(contributionConflictTerms(candidate, approved, common)).toEqual([]);
      expect(contributionConflictTerms(approved, candidate, common)).toEqual([]);
    });
  }

  it("still flags shared tags when the texts state a different value of the same kind", () => {
    const approved = entry("MCP bearer tokens for agent runs expire after 24 hours.", { title: "MCP token lifetime", topics: ["mcp", "security"] });
    const candidate = entry("MCP bearer tokens for agent runs now expire after 12 hours.", { title: "MCP token lifetime", topics: ["mcp", "security"] });
    expect(contributionConflictTerms(candidate, approved, common)).toEqual(["mcp", "security", "mcp token lifetime", "12 hours vs 24 hours"]);
  });
});
