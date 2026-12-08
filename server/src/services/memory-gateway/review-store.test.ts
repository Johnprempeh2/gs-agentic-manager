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
      expect(contributionConflictTerms(candidate, approved, common)).toEqual({ terms: [], byText: true });
    });
  }

  it("flags one shared topic when the texts state a different value of the same kind", () => {
    const fridays = entry("Releases run on Fridays.", { topics: ["release day"] });
    expect(contributionConflictTerms(entry("From 1 Nov, releases run on Tuesdays.", { topics: ["release day"] }), fridays, common)).toEqual({
      terms: ["release day", "Tuesdays vs Fridays"],
      byText: true,
    });
    const terms = entry("Kestrel pays in 30 days.", { topics: ["terms"] });
    expect(contributionConflictTerms(entry("Kestrel asked for 45 days.", { topics: ["terms"] }), terms, common).terms).toEqual(["terms", "45 days vs 30 days"]);
  });

  it("still flags a shared topic with a shared entity, two shared topics or the same title (MT-10, GRE-888)", () => {
    const r101 = entry("Alder care plan is £180/month.", { entities: ["Alder Bakery"], topics: ["care plan price"] });
    expect(contributionConflictTerms(entry("", { entities: ["Alder Bakery"], topics: ["care plan price"] }), r101, common)).toEqual({
      terms: ["care plan price", "alder bakery"],
      byText: false,
    });
    expect(
      contributionConflictTerms(entry("Save working rules.", { topics: ["organisation memory", "working rules"] }), entry("Agents read it.", { topics: ["working rules", "organisation memory"] }), common).terms,
    ).toEqual(["organisation memory", "working rules"]);
    expect(contributionConflictTerms(entry("A", { title: "Kestrel retainer", topics: ["retainer"] }), entry("B", { title: "Kestrel retainer", topics: ["retainer"] }), common).terms).toEqual([
      "retainer",
      "kestrel retainer",
    ]);
  });

  it("still flags a wrongly tagged price by its text (MT-10c/d, GRE-934)", () => {
    const r110 = entry("Alder care plan is £180/month.", { entities: ["Alder Bakery"], topics: ["care plan pricing"] });
    expect(contributionConflictTerms(entry("Alder care plan is £150/month.", { entities: ["Birch"], topics: ["onboarding"] }), r110, common).terms).toContain(
      "£150/month vs £180/month",
    );
  });
});
