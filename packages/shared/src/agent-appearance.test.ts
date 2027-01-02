import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_PALETTE_GROUPS, AGENT_PALETTE_IDS, GREATSTONE_AGENT_PALETTE_IDS, LEGACY_AGENT_PALETTE_IDS, agentAppearanceSchema,
  agentPaletteLabel, appearanceForPalette, isGreatstoneAgentPalette, legacyAgentAppearance, randomAgentAppearance,
  resolveAgentAppearance, agentAvatarUrl, AGENT_GEM_CUTS, AGENT_GEM_STYLES, CHARACTER_STATES, agentAppearanceEquals, defaultGemCut, toGemAppearance,
  gemAppearance, withAgentPalette, gemLook, agentPhoto, agentPictureUrl, withAgentPhoto, agentGemMarkLabel, AGENT_GEM_FACES, AGENT_GEM_MARKS, AGENT_GEM_SHAPES, AGENT_GEM_WEAR, agentGemWear,
  characterStateForAgent,
} from "./agent-appearance.js";
import { GEM_MAP_SIDE, colourGem, colourWear, renderGem3dSvg, renderGemFrontSvg, wearBox } from "./gem-art.js";
import { renderGemSvg } from "./gem-avatar.js";
import { CAP_V1_COLORS } from "./cliplab/palette-tokens.js";
import { renderAgentSvg } from "./cliplab/static.js";

const MIGRATION_0280 = readFileSync(new URL("../../db/src/migrations/0280_unique_genesis.sql", import.meta.url), "utf8");

describe("an agent's state", () => {
  it("sleeps while paused and worries when stuck", () => {
    expect(["running", "error", "paused", "terminated", "pending_approval", "idle", "active"].map(characterStateForAgent))
      .toEqual(["working", "confused", "sleepy", "rest", "rest", "idle", "idle"]);
  });
});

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
    expect(agentAvatarUrl(gemAppearance("gs-orchid", "badge", "emerald"), 40, 2, "working")).toBe("/api/agent-avatars/gem-v2/gs-orchid/badge.emerald.face.working.png?size=40&scale=2");
    expect(agentAvatarUrl(gemAppearance("gs-orchid"), 40, 1, "rest", true)).toBe("/api/agent-avatars/gem-v2/muted-dream/refined.brilliant.face.rest.png?size=40&scale=1");
  });
  it("keeps the flat style a flat drawing", () => {
    expect(agentAvatarUrl(gemAppearance("gs-orchid", "flat", "heart"), 40)).toBe("/api/agent-avatars/gem-v1/gs-orchid/flat.heart.rest.png?size=40&scale=1");
    expect(gemLook("gs-orchid", "flat", "stack", "grin")).toEqual(gemAppearance("gs-orchid", "flat", "brilliant"));
  });
  it("stores a newer shape, face or symbol, and a look older servers know in their form", () => {
    const look = gemLook("gs-tide", "glass", "pebble", "microscope");
    expect(look).toEqual({ schemaVersion: 1, characterVersion: "gem-v2", paletteId: "gs-tide", gemStyle: "glass", gemCut: "pebble", mark: "microscope" });
    expect(agentAppearanceSchema.parse(look)).toEqual(look);
    expect(resolveAgentAppearance(look, "x")).toEqual(look);
    expect(agentAvatarUrl(look, 96, 2)).toBe("/api/agent-avatars/gem-v2/gs-tide/glass.pebble.microscope.rest.png?size=96&scale=2");
    expect(gemLook("gs-tide", "glass", "oval", "face")).toEqual(gemAppearance("gs-tide", "glass", "oval"));
    for (const wrong of [{ gemStyle: "flat" }, { mark: "skull" }, { gemCut: "teapot" }, { paletteId: "muted-dream" }]) {
      expect(agentAppearanceSchema.safeParse({ ...look, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
    // The same gem stored both ways is the same look.
    expect(agentAppearanceEquals(gemAppearance("gs-tide"), { schemaVersion: 1, characterVersion: "gem-v2", paletteId: "gs-tide", gemStyle: "refined", gemCut: "brilliant", mark: "face" })).toBe(true);
    expect(agentAppearanceEquals(gemAppearance("gs-tide"), gemLook("gs-tide", "refined", "brilliant", "wink"))).toBe(false);
    expect([agentGemMarkLabel("face"), agentGemMarkLabel("shades"), agentGemMarkLabel("git-branch")]).toEqual(["Smile", "Sunglasses", "Git branch"]);
  });
  it("stores what a gem wears, and keeps it under a photo", () => {
    const look = gemLook("gs-tide", "refined", "round", "face", "crown");
    expect(look).toEqual({ schemaVersion: 1, characterVersion: "gem-v2", paletteId: "gs-tide", gemStyle: "refined", gemCut: "round", mark: "face", wears: "crown" });
    expect(agentAppearanceSchema.parse(look)).toEqual(look);
    expect(agentAppearanceSchema.safeParse({ ...look, wears: "monocle" }).success).toBe(false);
    expect(agentAvatarUrl(look, 96)).toBe("/api/agent-avatars/gem-v2/gs-tide/refined.round.face.crown.rest.png?size=96&scale=1");
    expect(agentAppearanceEquals(look, gemAppearance("gs-tide", "refined", "round"))).toBe(false);
    const photo = withAgentPhoto(look as Exclude<typeof look, { characterVersion: "cap-v1" }>, "5f0f3a52-4c8e-4d57-9f2d-0c6a8f6b1f11");
    expect([agentGemWear(photo), withAgentPhoto(photo)]).toEqual(["crown", look]);
    expect(gemLook("gs-tide", "flat", "round", "face", "crown")).toEqual(gemAppearance("gs-tide", "flat", "round"));
  });
  it("has room for everything on every shape, and moves the face with its stone", () => {
    expect(wearBox(gemAppearance("gs-lime"))).toBeNull();
    for (const shape of AGENT_GEM_SHAPES) for (const wears of AGENT_GEM_WEAR) {
      const look = gemLook("gs-lime", "badge", shape, "face", wears), box = wearBox(look)!;
      expect([box.x >= 0, box.x + box.width <= 100, box.width <= 100, box.height <= 100], `${shape} ${wears}`).toEqual([true, true, true, true]);
      for (const svg of [renderGem3dSvg(look, 48, 2, "rest", false, "data:,"), renderGemFrontSvg(look, 48, "rest", false)]) {
        expect(svg).toContain("scale(0.9)");
        expect(svg, `${shape} ${wears}`).not.toMatch(/NaN|undefined/);
      }
    }
    // Lit, unlit and shadow: a crown is gold with its second colour from the gem.
    const plane = GEM_MAP_SIDE ** 2, map = new Uint8Array(plane * 5);
    map.fill(170, 0, plane); map.fill(255, plane + 1, plane + 2); map.fill(255, plane * 3, plane * 3 + 2); map.fill(200, plane * 4);
    const { wear, shadow } = colourWear(map, gemLook("gs-tide", "refined", "round", "face", "crown"));
    expect(wear[0]).toBeGreaterThan(wear[2]! * 2);
    expect(wear[6]).toBeGreaterThan(wear[4]!);
    expect([wear[3], wear[11], shadow[3], shadow[0]]).toEqual([255, 0, 100, 0]);
    expect(() => colourWear(map, gemAppearance("gs-lime"))).toThrow();
  });
  it("never gives an agent without a saved look one of the newer shapes", () => {
    // The fallback cut is a hash over AGENT_GEM_CUTS: adding to that list would reshape those agents.
    expect(AGENT_GEM_CUTS).toEqual(["brilliant", "round", "cushion", "emerald", "oval", "heart", "hexagon"]);
    expect(AGENT_GEM_SHAPES.slice(0, 7)).toEqual([...AGENT_GEM_CUTS]);
  });
  it("draws every face, symbol, shape and mood in 3D", () => {
    const styles = AGENT_GEM_STYLES.filter(style => style !== "flat");
    for (const mark of AGENT_GEM_MARKS) for (const [i, shape] of AGENT_GEM_SHAPES.entries()) {
      const look = gemLook("gs-paper", styles[i % styles.length]!, shape, mark), pose = CHARACTER_STATES[i % CHARACTER_STATES.length]!;
      for (const svg of [renderGem3dSvg(look, 48, 2, pose, false, "data:,"), renderGemFrontSvg(look, 20, pose, true)]) expect(svg, `${mark} ${shape}`).not.toMatch(/NaN|undefined|var\((?!--gem-g)/);
    }
    // Only the plain smile changes with what the agent does.
    const front = (mark: typeof AGENT_GEM_FACES[number], pose: typeof CHARACTER_STATES[number]) => renderGemFrontSvg(gemLook("gs-lime", "refined", "round", mark), 48, pose, false).replace(/<\/g><\/g>.*|<\/g>(?!.*<\/g>).*/, "");
    expect(front("face", "working")).not.toBe(front("face", "rest"));
    expect(front("glasses", "working")).toBe(front("glasses", "rest"));
    // Each face is its own drawing, on a dark stone too.
    for (const style of ["refined", "obsidian"] as const) {
      expect(new Set(AGENT_GEM_FACES.map(mark => renderGemFrontSvg(gemLook("gs-lime", style, "round", mark), 48, "rest", false))).size).toBe(AGENT_GEM_FACES.length);
    }
    // But any face sleeps, and any face shows trouble; a symbol has no face to change.
    expect(front("glasses", "confused")).toBe(front("face", "confused"));
    expect(front("glasses", "confused")).not.toBe(front("glasses", "rest"));
    expect(front("wink", "sleepy")).toBe(front("sleepy", "rest"));
  });
  it("colours a traced stone", () => {
    const plane = GEM_MAP_SIDE ** 2, map = new Uint8Array(plane * 4);
    map.fill(140, 0, plane); map.fill(128, plane, plane * 2); map.fill(255, plane * 3, plane * 3 + plane / 2);
    const lime = colourGem(map, gemAppearance("gs-lime")), at = (plane / 4 + GEM_MAP_SIDE / 4) * 4;
    expect(lime[at + 1]).toBeGreaterThan(lime[at + 2]!);
    expect([lime[at + 3], lime.at(-1)]).toEqual([255, 0]);
    // A solid stone has the light on its surface in the second plane. Marble is white, opal is milky, and each new style is its own.
    const skin = new Uint8Array(map); skin.fill(150, plane, plane * 2);
    const [metal, marble, opal] = (["metal", "marble", "opal"] as const).map(style => colourGem(skin, gemAppearance("gs-lime", style)));
    expect(Math.min(...marble!.slice(at, at + 3))).toBeGreaterThan(150);
    expect(Math.min(...opal!.slice(at, at + 3))).toBeGreaterThan(110);
    expect(new Set([lime, metal!, marble!, opal!].map(stone => stone.slice(at, at + 4).join())).size).toBe(4);
    // Agate has rings, and is pale where the face is. A galaxy is dark, with white stars.
    const [agate, galaxy] = (["agate", "galaxy"] as const).map(style => colourGem(skin, gemAppearance("gs-lime", style)));
    const row = Array.from({ length: 200 }, (_, x) => agate![(250 * GEM_MAP_SIDE + x) * 4]!), mean = row.reduce((sum, red) => sum + red, 0) / row.length;
    expect(row.filter((red, x) => x > 0 && (red - mean) * (row[x - 1]! - mean) < 0).length).toBeGreaterThan(5);
    const face = (250 * GEM_MAP_SIDE + 256) * 4;
    expect(Math.min(...agate!.slice(face, face + 3))).toBeGreaterThan(150);
    const blue = Array.from({ length: plane / 2 }, (_, i) => galaxy![i * 4 + 2]!);
    expect(blue.reduce((sum, value) => sum + value, 0) / blue.length).toBeLessThan(60);
    expect(blue.reduce((most, value) => Math.max(most, value), 0)).toBeGreaterThan(200);
    // Glass shows what is behind it, least behind the face, where eyes have to show on a dark page. Nothing else does.
    const glass = colourGem(skin, gemAppearance("gs-tide", "glass")), side = (100 * GEM_MAP_SIDE + 60) * 4;
    expect([glass[side + 3]! > 100, glass[side + 3]! < glass[face + 3]!, glass[face + 3]! < 235]).toEqual([true, true, true]);
    expect([metal!, marble!, agate!, galaxy!, opal!].map(stone => stone[face + 3])).toEqual([255, 255, 255, 255, 255]);
    const shade = new Uint8Array(skin), lamp = new Uint8Array(skin); shade.fill(20, plane, plane * 2); lamp.fill(255, 0, plane);
    // Obsidian is black, and glows in the gem's colour where an edge catches a lamp. An opal changes its colour as it turns from the light.
    const unlit = new Uint8Array(skin); unlit.fill(60, 0, plane);
    const [black, edge] = [unlit, lamp].map(one => [...colourGem(one, gemAppearance("gs-lime", "obsidian")).slice(at, at + 4)]);
    expect([Math.max(...black!.slice(0, 3)) < 60, edge![1]! > 200, edge![1]! > edge![2]! + 60]).toEqual([true, true, true]);
    const [lit, turned] = [skin, shade].map(one => { const c = colourGem(one, gemAppearance("gs-lime", "opal")); return c[at]! - c[at + 2]!; });
    expect(Math.abs(lit! - turned!)).toBeGreaterThan(25);
    // Candy is a stone of its own in the gem's colour, darker in the shade but never black, and white where it mirrors a lamp.
    const [candy, dark, bright] = [skin, shade, lamp].map(one => [...colourGem(one, gemAppearance("gs-lime", "candy")).slice(at, at + 4)]);
    expect([metal!, marble!, lime].map(stone => stone.slice(at, at + 4).join())).not.toContain(candy!.join());
    expect([candy![1]! > candy![2]! + 60, dark![1]! < candy![1]!, dark![1]! > 60, bright![2]! > candy![2]! + 60, candy![3]]).toEqual([true, true, true, true, 255]);
    // Lava is black rock with the gem's colour glowing in its cracks, more of it low down, and least where the face is.
    const whole = new Uint8Array(skin); whole.fill(255, plane * 3);
    const rock = colourGem(whole, gemAppearance("gs-lime", "lava")), green = (from: number, to: number) => {
      let hot = 0, all = 0;
      for (let y = from; y < to; y++) for (let x = 40; x < GEM_MAP_SIDE - 40; x++) { const i = (y * GEM_MAP_SIDE + x) * 4; all++; if (rock[i + 1]! > 150 && rock[i + 1]! > rock[i + 2]! + 60) hot++; }
      return hot / all;
    };
    expect(Math.max(...rock.slice(face, face + 3))).toBeLessThan(110);
    expect([green(20, 140) > 0.02, green(390, 510) > green(20, 140) * 1.2, green(390, 510) < 0.5]).toEqual([true, true, true]);
    // Fizz is a bright drink full of bubbles, each a light spot and a dark rim. Where the face is there are hardly any.
    const drink = colourGem(whole, gemAppearance("gs-lime", "fizz")), uneven = (left: number, top: number) => {
      const reds = Array.from({ length: 100 * 100 }, (_, i) => drink[((top + Math.floor(i / 100)) * GEM_MAP_SIDE + left + (i % 100)) * 4]!);
      const mean = reds.reduce((sum, red) => sum + red, 0) / reds.length;
      return reds.reduce((sum, red) => sum + Math.abs(red - mean), 0) / reds.length;
    };
    expect([drink[face + 1]! > 130, drink[face + 1]! > drink[face + 2]! + 60]).toEqual([true, true]);
    expect(uneven(380, 60)).toBeGreaterThan(uneven(206, 236) * 1.5);
    // Tiger's eye has dark and light stripes, fainter where the face is, and one band of light from the upper left to the lower right.
    const tiger = colourGem(whole, gemAppearance("gs-lime", "tiger")), greens = (left: number, top: number, side: number) => {
      const all = Array.from({ length: side * side }, (_, i) => tiger[((top + Math.floor(i / side)) * GEM_MAP_SIDE + left + (i % side)) * 4 + 1]!);
      return { spread: Math.max(...all) - Math.min(...all), mean: all.reduce((sum, green) => sum + green, 0) / all.length };
    };
    expect(greens(20, 60, 100).spread).toBeGreaterThan(greens(206, 236, 100).spread * 1.5);
    expect(greens(120, 150, 80).mean).toBeGreaterThan(greens(400, 150, 80).mean * 1.3);
    // A cut stone is lit by its outside too: darker where it turns away, white where an edge mirrors a lamp.
    const [facing, away, caught] = [skin, shade, lamp].map(one => [...colourGem(map, gemAppearance("gs-lime"), false, one).slice(at, at + 4)]);
    expect([away![1]! < facing![1]! - 30, away![1]! > 40, caught![2]! > facing![2]! + 40, facing![3]]).toEqual([true, true, true, 255]);
    expect(() => colourGem(map.subarray(4), gemAppearance("gs-lime"))).toThrow("map size");
    expect(() => colourGem(map, gemAppearance("gs-lime"), false, skin.subarray(4))).toThrow("map size");
  });
  it("keeps the look when the colour changes and compares looks", () => {
    const gem = gemAppearance("gs-lime", "obsidian", "round");
    expect(withAgentPalette(gem, "gs-tide")).toEqual(gemAppearance("gs-tide", "obsidian", "round"));
    expect(agentAppearanceEquals(gem, gemAppearance("gs-lime", "obsidian", "round"))).toBe(true);
    expect(agentAppearanceEquals(gem, gemAppearance("gs-lime", "glass", "round"))).toBe(false);
    expect(agentAppearanceEquals(gem, appearanceForPalette("gs-lime"))).toBe(false);
    expect(AGENT_GEM_CUTS).toContain(defaultGemCut("Everest"));
  });
  it("puts a photo over the gem, and gives the gem back", () => {
    const photo = "0b0e4a52-3c1c-4f0e-9d5f-6a3f1f2c7b11", gem = gemAppearance("gs-tide", "glass", "heart");
    const look = withAgentPhoto(gem, photo);
    expect(agentAppearanceSchema.parse(look)).toEqual(look);
    expect(agentPhoto(resolveAgentAppearance(look))).toBe(photo);
    expect(agentPictureUrl(look)).toBe(`/api/assets/${photo}/content`);
    // Alerts and chat tools cannot sign in: they get the gem.
    expect(agentAvatarUrl(look)).toBe(agentAvatarUrl(gem));
    expect(agentAppearanceEquals(look, gem)).toBe(false);
    expect(withAgentPhoto(look)).toEqual(gem);
    expect(agentAppearanceSchema.safeParse(withAgentPhoto(gemAppearance("gs-tide", "flat"), photo)).success).toBe(true);
    expect(agentAppearanceSchema.safeParse({ ...look, photo: "../../secret" }).success).toBe(false);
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
