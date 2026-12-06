import { describe, expect, it } from "vitest";
import { possibleConflictTerms } from "./review-store.js";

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
