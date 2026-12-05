import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_PALETTE_GROUPS, AGENT_PALETTE_IDS, GREATSTONE_AGENT_PALETTE_IDS, LEGACY_AGENT_PALETTE_IDS, agentAppearanceSchema,
  agentPaletteLabel, appearanceForPalette, isGreatstoneAgentPalette, legacyAgentAppearance, randomAgentAppearance,
  resolveAgentAppearance, agentAvatarUrl, AGENT_GEM_CUTS, AGENT_GEM_STYLES, CHARACTER_STATES, agentAppearanceEquals, defaultGemCut, toGemAppearance,
  gemAppearance, withAgentPalette,
} from "./agent-appearance.js";
import { renderGemSvg } from "./gem-avatar.js";
import { CAP_V1_COLORS } from "./cliplab/palette-tokens.js";
import { renderAgentSvg } from "./cliplab/static.js";

const MIGRATION_0280 = readFileSync(new URL("../../db/src/migrations/0280_unique_genesis.sql", import.meta.url), "utf8");

describe("agent palettes", () => {
  it("keeps the legacy list identical to the one migration 0280 hashed over", () => {
    const array = /ARRAY\[([^\]]+)\]/.exec(MIGRATION_0280)?.[1];
    const modulo = /\)\)\s*%\s*(\d+)/.exec(MIGRATION_0280)?.[1];
    expect(array).toBeDefined();
    expect(array!.split(",").map(id => id.trim().replace(/^'|'$/g, ""))).toEqual([...LEGACY_AGENT_PALETTE_IDS]);
    expect(Number(modulo)).toBe(LEGACY_AGENT_PALETTE_IDS.length);
    expect(LEGACY_AGENT_PALETTE_IDS).toHaveLength(17);
  });
  it("pins the legacy id to palette mapping so adding palettes can never re-colour existing agents", () => {
    // Recorded from the original 17-palette implementation. If any of these
    // change, agents with no stored appearance change colour: do not update
    // these values, fix the hash instead.
    const pinned: Record<string, string> = {
      "": "bubblegum-sky",
      "a": "electric-grove",
      "agent": "deep-tide",
      "agent-1": "coral-mint",
      "00000000-0000-0000-0000-000000000000": "ultraviolet-tide",
      "34dad57e-b5ad-4a72-9400-9eba645c99f6": "tangerine-cobalt",
      "7c9e6679-7425-40de-944b-e07fc1f90ae7": "deep-tide",
      "f47ac10b-58cc-4372-a567-0e02b2c3d479": "turquoise-cherry",
      "123e4567-e89b-12d3-a456-426614174000": "electric-grove",
    };
    for (const [id, paletteId] of Object.entries(pinned)) expect(legacyAgentAppearance(id).paletteId, id).toBe(paletteId);
    for (let i = 0; i < 200; i++) {
      expect(LEGACY_AGENT_PALETTE_IDS).toContain(legacyAgentAppearance(`agent-${i}`).paletteId);
    }
  });
  it("adds the Greatstone set after the legacy ids, with no duplicates and tokens for every palette", () => {
    expect(AGENT_PALETTE_IDS.slice(0, LEGACY_AGENT_PALETTE_IDS.length)).toEqual([...LEGACY_AGENT_PALETTE_IDS]);
    expect(AGENT_PALETTE_IDS.slice(LEGACY_AGENT_PALETTE_IDS.length)).toEqual([...GREATSTONE_AGENT_PALETTE_IDS]);
    expect(new Set(AGENT_PALETTE_IDS).size).toBe(AGENT_PALETTE_IDS.length);
    expect(GREATSTONE_AGENT_PALETTE_IDS.length).toBeGreaterThanOrEqual(6);
    expect(GREATSTONE_AGENT_PALETTE_IDS.every(id => id.startsWith("gs-"))).toBe(true);
    for (const id of AGENT_PALETTE_IDS) {
      const colors = (CAP_V1_COLORS as Record<string, { a: string; b: string }>)[id];
      expect(colors?.a, id).toMatch(/^#[0-9a-f]{6}$/);
      expect(colors?.b, id).toMatch(/^#[0-9a-f]{6}$/);
      expect(agentAppearanceSchema.safeParse(appearanceForPalette(id)).success).toBe(true);
    }
  });
  it("groups Greatstone first and labels palettes in plain words", () => {
    expect(AGENT_PALETTE_GROUPS.map(group => group.id)).toEqual(["greatstone", "classic"]);
    expect(AGENT_PALETTE_GROUPS.flatMap(group => [...group.paletteIds]).sort()).toEqual([...AGENT_PALETTE_IDS].sort());
    expect(agentPaletteLabel("gs-lime")).toBe("Lime");
    expect(agentPaletteLabel("bubblegum-sky")).toBe("Bubblegum sky");
    expect(isGreatstoneAgentPalette("gs-tide")).toBe(true);
    expect(isGreatstoneAgentPalette("deep-tide")).toBe(false);
  });
});

describe("agent appearance", () => {
  it("assigns new hires a Greatstone palette by default", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const { paletteId } = randomAgentAppearance();
      expect(GREATSTONE_AGENT_PALETTE_IDS).toContain(paletteId);
      seen.add(paletteId);
    }
    // 400 draws over 8 palettes: missing one is a ~1e-22 event, so this catches a stuck generator.
    expect(seen.size).toBe(GREATSTONE_AGENT_PALETTE_IDS.length);
    for (let i = 0; i < 50; i++) expect(LEGACY_AGENT_PALETTE_IDS).toContain(randomAgentAppearance(LEGACY_AGENT_PALETTE_IDS).paletteId);
    expect(agentAppearanceSchema.safeParse({ schemaVersion: 1, characterVersion: "cap-v1", paletteId: "muted-dream" }).success).toBe(false);
  });
  it("shows a saved character as a gem in its colour and resolves legacy IDs deterministically", () => {
    const appearance = appearanceForPalette("deep-tide");
    expect(resolveAgentAppearance(appearance, "agent-7")).toEqual(gemAppearance("deep-tide", "refined", defaultGemCut("agent-7")));
    expect(resolveAgentAppearance(null, "agent-1")).toEqual(legacyAgentAppearance("agent-1"));
    expect(legacyAgentAppearance("agent-1")).toEqual(legacyAgentAppearance("agent-1"));
    expect(legacyAgentAppearance("agent-1").characterVersion).toBe("gem-v1");
    expect(randomAgentAppearance().characterVersion).toBe("gem-v1");
    expect(toGemAppearance(gemAppearance("gs-lime", "flat", "heart"), "x")).toEqual(gemAppearance("gs-lime", "flat", "heart"));
    expect(agentAvatarUrl(appearance, 24, 2)).toBe("/api/agent-avatars/cap-v1/deep-tide/rest.png?size=24&scale=2");
  });
  it("renders without a browser and preserves logical-size detail at high density", () => {
    const appearance = appearanceForPalette("bubblegum-sky");
    // ClipLab v0.2.0 draws an enlarged compact face from 16px; only 12px and
    // below (not a logical size) is body-only.
    const small = renderAgentSvg(appearance, 16, 2);
    expect(small).toContain('width="32"');
    expect(small).toContain('id="agent-face-visible"');
    const eyes = renderAgentSvg(appearance, 24, 2);
    expect(eyes).toContain('width="48"');
    expect(eyes).toContain('id="agent-face-visible"');
    expect(eyes).not.toContain('id="agent-candle-light"');
    expect(renderAgentSvg(appearance, 48, 1)).toContain('id="agent-candle-light"');
    expect(renderAgentSvg(appearance, 24, 2)).toBe(eyes);
  });
});

describe("gem avatars", () => {
  it("accepts a gem look alongside the character and rejects incomplete ones", () => {
    expect(agentAppearanceSchema.parse(gemAppearance("gs-tide", "glass", "oval"))).toEqual({ schemaVersion: 1, characterVersion: "gem-v1", paletteId: "gs-tide", gemStyle: "glass", gemCut: "oval" });
    expect(agentAppearanceSchema.safeParse({ schemaVersion: 1, characterVersion: "gem-v1", paletteId: "gs-tide" }).success).toBe(false);
    expect(agentAppearanceSchema.safeParse({ ...appearanceForPalette("gs-tide"), gemStyle: "glass" }).success).toBe(false);
    expect(resolveAgentAppearance(gemAppearance("gs-lime", "flat", "heart"), "x")).toEqual(gemAppearance("gs-lime", "flat", "heart"));
  });
  it("puts the style and cut in the avatar URL", () => {
    expect(agentAvatarUrl(gemAppearance("gs-orchid", "badge", "emerald"), 40, 2, "working")).toBe("/api/agent-avatars/gem-v1/gs-orchid/badge.emerald.working.png?size=40&scale=2");
    expect(agentAvatarUrl(gemAppearance("gs-orchid"), 40, 1, "rest", true)).toBe("/api/agent-avatars/gem-v1/muted-dream/refined.brilliant.rest.png?size=40&scale=1");
  });
  it("keeps the look when the colour changes and compares looks", () => {
    const gem = gemAppearance("gs-lime", "obsidian", "round");
    expect(withAgentPalette(gem, "gs-tide")).toEqual(gemAppearance("gs-tide", "obsidian", "round"));
    expect(agentAppearanceEquals(gem, gemAppearance("gs-lime", "obsidian", "round"))).toBe(true);
    expect(agentAppearanceEquals(gem, gemAppearance("gs-lime", "glass", "round"))).toBe(false);
    expect(agentAppearanceEquals(gem, appearanceForPalette("gs-lime"))).toBe(false);
    expect(AGENT_GEM_CUTS).toContain(defaultGemCut("Everest"));
  });
  it("draws every style, cut and mood as standalone SVG", () => {
    for (const style of AGENT_GEM_STYLES) for (const cut of AGENT_GEM_CUTS) for (const pose of CHARACTER_STATES) {
      const svg = renderGemSvg(gemAppearance("gs-lagoon", style, cut), 48, 2, pose);
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"')).toBe(true);
      expect(svg).not.toMatch(/NaN|undefined|var\(/);
    }
    expect(renderGemSvg(gemAppearance("gs-lagoon"), 20, 1)).toContain('width="20"');
  });
  it("draws a live gem with its own ids and pointer hooks", () => {
    const live = renderGemSvg(gemAppearance("gs-lagoon"), 48, 1, "rest", false, { idPrefix: "a1", live: true });
    expect(live).toContain('id="a1-fill"');
    expect(live).toContain("var(--gem-gx");
    expect(live).toContain('aria-hidden="true"');
    expect(live).not.toContain('id="gem-fill"');
  });
});
