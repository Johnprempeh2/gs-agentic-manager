import { agentGemMark, agentGemWear, type AgentAvatarSize, type AgentGemFace, type AgentGemShape, type AgentGemWear, type CharacterState, type GemAgentAppearance } from "./agent-appearance.js";
import { CAP_V1_COLORS } from "./cliplab/palette-tokens.js";
import { GEM_STYLE_SPECS, gemMood, mixHex, props, star } from "./gem-avatar.js";
import { GEM_SYMBOLS } from "./gem-symbols.js";

/**
 * Gems in 3D (gem-v2 pictures). The light in each shape was traced once, by
 * ios/scripts/bake-gems.swift, into `<shape>.gem`; here the stone gets its
 * colours and its front. The iPhone app draws the same (GemArt.swift): keep
 * the two alike.
 */
export const GEM_MAP_SIDE = 512;

type Colour = [number, number, number];
const each = (fn: (k: 0 | 1 | 2) => number): Colour => [fn(0), fn(1), fn(2)];
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ease = (from: number, to: number, v: number) => { const t = clamp((v - from) / (to - from)); return t * t * (3 - 2 * t); };
const parse = (hex: string): Colour => each(k => parseInt(hex.slice(1 + k * 2, 3 + k * 2), 16) / 255);
const light = (c: Colour) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const saturate = (c: Colour, amount: number): Colour => { const grey = light(c); return each(k => clamp(grey + (c[k] - grey) * amount)); };

function colours(appearance: GemAgentAppearance, muted: boolean) {
  const { a, b } = (CAP_V1_COLORS as Record<string, { a: string; b: string }>)[muted ? "muted-dream" : appearance.paletteId] ?? CAP_V1_COLORS["gs-lime"];
  return { a, b, bright: light(parse(a)) >= light(parse(b)) ? a : b };
}

/** 1 where the face is, 0 a little way from it. */
const middleOf = (u: number, v: number) => 1 - ease(0.06, 0.3, Math.hypot(u - 0.5, (v - 0.56) * 1.15));
const mix = (from: Colour, to: Colour, t: number): Colour => each(k => from[k] + (to[k] - from[k]) * t);

/** Each vein: its line across the stone (x, y, where), how much it wanders, how wide and how strong it is, and its own start. */
const VEINS = [
  [0.8, -0.6, 0.02, 0.055, 0.03, 1, 0.9], [0.7, -0.71, -0.27, 0.045, 0.016, 2.3, 0.6],
  [0.86, -0.5, 0.33, 0.05, 0.02, 4.1, 0.7], [0.3, 0.95, 0.86, 0.05, 0.011, 5.2, 0.4],
] as const;

/** A boiled sweet: smooth colour with shadows as strong as itself, light coming through at the far side, and lamps in its polish. */
function candy(tint: { deep: Colour; lit: Colour; glow: Colour }, mirror: number, face: number, across: number): Colour {
  const light = ease(0.05, 0.75, face), body = mix(tint.deep, tint.lit, light);
  return mix(mix(body, tint.glow, 0.35 * ease(0.5, 1, across) * (1 - 0.4 * light)), [1, 1, 1], 0.55 * ease(0.62, 1, mirror));
}

/** A solid stone in the light: its shadows are a little cool. */
function shaded(stone: Colour, face: number): Colour {
  const light = Math.min(0.94, 0.47 + 0.64 * face), dark = 1 - ease(0.35, 0.85, face);
  return each(k => Math.min(1, stone[k] * (light + dark * [0, 0.012, 0.035][k])));
}

/** White stone with veins in the gem's colours. They run over its edges, for they go right through it. */
function marble(own: Colour, face: number, u: number, v: number): Colour {
  let line = 0;
  for (const [x, y, at, wander, width, start, strength] of VEINS) {
    const wave = Math.sin(u * 5.3 + v * 2.1 + start) + 0.55 * Math.sin(u * 3.1 - v * 12.7 + start * 2.1) + 0.3 * Math.sin(u * 23 + v * 19 + start * 3.3);
    const away = Math.abs(x * u + y * v - at + wander * wave);
    line = Math.max(line, Math.max(1 - ease(0, width, away), (1 - ease(0, width * 6, away)) * 0.38) * strength);
  }
  const stone = mix([0.985, 0.978, 0.965], saturate(each(k => own[k] * 0.85), 1.25), line * (1 - 0.5 * middleOf(u, v)));
  return shaded(stone, face);
}

/** Milky, with every colour in it: which one depends on how the stone turns away from the light. */
function opal(own: Colour, mirror: number, face: number, across: number, u: number, v: number): Colour {
  const light = ease(0.05, 0.8, face), hue = 0.1 + face * 1.1 + mirror * 0.5 + across * 0.7 + 0.06 * Math.sin(u * 8 + 2 * Math.sin(v * 6));
  const rainbow: Colour = [0, 0.33, 0.67].map(step => 0.5 + 0.5 * Math.cos(2 * Math.PI * (hue + step))) as Colour, strong = saturate(own, 1.15);
  const colour = each(k => strong[k] * 0.42 + (rainbow[k] * 0.42 + 0.58) * 0.58);
  let stone = mix(saturate(each(k => colour[k] * 0.66), 1.45), each(k => Math.min(1, colour[k] * 0.8 + 0.2)), light);
  stone = mix(stone, each(k => Math.min(1, rainbow[k] * 0.35 + 0.65)), 0.45 * ease(0.5, 1, across) * (1 - 0.4 * light));
  return mix(stone, each(k => rainbow[k] * 0.2 + 0.8), 0.6 * ease(0.6, 1, mirror));
}

/** Black volcanic glass: the gem's colour glows in its edges and a little at the far side. */
function obsidian(tint: { deep: Colour; lit: Colour; glow: Colour }, mirror: number, face: number, across: number): Colour {
  let stone = mix([0.05, 0.053, 0.055], [0.15, 0.156, 0.155], ease(0.1, 0.9, face));
  stone = mix(stone, tint.deep, 0.6 * ease(0.55, 1.05, across) * (1 - 0.6 * ease(0.1, 0.8, face)));
  return mix(mix(stone, tint.lit, 0.9 * ease(0.52, 0.95, mirror)), tint.glow, 0.4 * ease(0.86, 1, mirror));
}

/**
 * Black rock, cracked, with the gem's brighter colour glowing in the cracks and the other one on the rock beside them:
 * hottest low down, and quiet behind the face.
 * The pieces are the cells round points scattered over a grid; a crack is where two cells are as near.
 */
function lava(bright: Colour, ember: Colour, mirror: number, face: number, across: number, u: number, v: number): Colour {
  const x = u + 0.018 * Math.sin(v * 23 + 2 * Math.sin(u * 17)), y = v + 0.018 * Math.sin(u * 19 + 2 * Math.sin(v * 21));
  const piece = cellAt(x * 5, y * 5, 4), fine = cellAt(x * 11.5, y * 11.5, 7), wide = 0.085 * (0.6 + 0.7 * piece.own), middle = middleOf(u, v);
  const rough = Math.sin(u * 61 + 3 * Math.sin(v * 47)) * Math.sin(v * 53 + 3 * Math.sin(u * 39));
  const heat = (0.45 + 0.55 * ease(0.15, 0.85, v)) * (1 - 0.9 * ease(0.1, 0.6, middle)), hot = saturate(bright, 1.35);
  const rock: Colour = [0.125, 0.115, 0.12], light = 0.35 + 2.2 * ease(0.05, 0.9, face) + 0.3 * piece.own + 0.12 * rough;
  let stone = mix(each(k => rock[k] * light), ember, (1 - ease(0, wide * 4, piece.edge)) * 0.5 * heat);
  stone = mix(stone, hot, (1 - ease(wide * 0.5, wide, piece.edge)) * (0.18 + 0.82 * heat) * (1 - 0.55 * middle));
  stone = mix(stone, each(k => Math.min(1, bright[k] * 0.4 + 0.66)), (1 - ease(0, wide * 0.6, piece.edge)) * heat);
  stone = mix(stone, ember, (1 - ease(0, 0.1, fine.edge)) * 0.25 * heat);
  stone = mix(stone, ember, 0.5 * ease(0.55, 1, across) * (1 - ease(0.1, 0.75, face)));
  return mix(stone, [0.82, 0.82, 0.82], 0.45 * ease(0.6, 1, mirror));
}

/** How much nearer the nearest scattered point is than the next one, and a number between 0 and 1 of its own. */
function cellAt(across: number, down: number, start: number): { edge: number; own: number } {
  const column = Math.floor(across), row = Math.floor(down);
  let first = 9, second = 9, own = 0;
  for (let c = column - 1; c <= column + 1; c++) for (let r = row - 1; r <= row + 1; r++) {
    const n = scatter(c + start, r), away = Math.hypot(across - c - 0.15 - 0.7 * (n / 1009), down - r - 0.15 - 0.7 * (((n * 37) % 1009) / 1009));
    if (away < first) { second = first; first = away; own = n / 1009; } else if (away < second) second = away;
  }
  return { edge: second - first, own };
}

/** A number under 1009 for each square of a grid, the same on every phone and server. */
const scatter = (c: number, r: number) => Math.abs(c * c * 131 + c * 977 + r * r * 211 + r * 523 + c * r * 67) % 1009;

/** Cut through a geode: rings in light and dark of the gem's colours, pale in the middle, where the face is. */
function agate(own: Colour, face: number, u: number, v: number): Colour {
  const x = u - 0.5, y = (v - 0.56) * 1.12, turn = Math.atan2(y, x);
  const out = Math.hypot(x, y) + 0.016 * Math.sin(3 * turn + 1) + 0.007 * Math.sin(5 * turn + 2);
  const ring = out * 104 + 1.3 * Math.sin(out * 21), strong = saturate(own, 1.35);
  const pale = mix(strong, [1, 1, 1], 0.76), deep = saturate(each(k => strong[k] * 0.6), 1.3);
  let colour = mix(pale, strong, ease(0.15, 0.85, 0.5 + 0.5 * Math.sin(ring)));
  colour = mix(colour, deep, ease(0.1, 0.8, Math.sin(ring * 0.29 + 4.4)) * 0.85);
  colour = mix(colour, [1, 1, 1], ease(0.75, 1, Math.sin(ring * 0.43 + 5.2)) * 0.9);
  colour = mix(colour, pale, 1 - ease(0.185, 0.2, out));
  return shaded(colour, face);
}

/** A night sky inside a polished stone: a bright band of the gem's colours across it, and stars near and far. */
function galaxy(tint: { own: Colour; bright: Colour }, mirror: number, face: number, across: number, u: number, v: number): Colour {
  const swirl = Math.sin(u * 7.1 + 1.9 * Math.sin(v * 5.3 + 0.8 * Math.sin(u * 9.7 - v * 4.1))) + 0.5 * Math.sin(u * 17 - v * 13 + 1.4 * Math.sin(u * 11 + v * 8));
  const away = Math.abs(0.62 * u + 0.78 * v - 0.70 + 0.05 * swirl), band = (1 - ease(0, 0.34, away)) * (0.62 + 0.25 * swirl);
  const colour = saturate(tint.own, 1.4), light = 0.5 + 0.62 * ease(0.05, 0.85, face), white: Colour = [1, 1, 1];
  let sky = mix([0.03, 0.03, 0.085], colour, clamp(band) * 0.95 + 0.06);
  sky = mix(sky, mix(colour, white, 0.7), ease(0.5, 1, band) * 0.7);
  sky = each(k => sky[k] * light);
  // None over the face.
  const clear = 1 - 0.85 * middleOf(u, v);
  sky = mix(sky, white, starAt(u * 24, v * 24, 5) * 0.55 * clear);
  sky = mix(sky, white, starAt(u * 14, v * 14, 0) * clear);
  sky = mix(sky, saturate(tint.bright, 1.2), 0.7 * ease(0.5, 1, across) * (1 - ease(0.1, 0.75, face)));
  return mix(sky, each(k => Math.min(1, tint.bright[k] * 0.5 + 0.5)), 0.55 * ease(0.6, 1, mirror));
}

/** One star at most in each square of a grid: 1 in its middle, 0 outside it. */
function starAt(across: number, down: number, start: number): number {
  const column = Math.floor(across), row = Math.floor(down), n = scatter(column + start, row);
  if (n % 7 >= 4) return 0;
  const size = 0.07 + 0.2 * ((((n * 71) % 1009) / 1009) ** 3);
  return 1 - ease(size * 0.4, size, Math.hypot(across - column - 0.12 - 0.76 * (n / 1009), down - row - 0.12 - 0.76 * (((n * 37) % 1009) / 1009)));
}

/**
 * Tiger's eye: dark and silky stripes, each of many fine threads, and one band of light across them (the phone slides it over
 * as the stone turns). The stripes are fainter behind the face.
 */
function tiger(tint: { deep: Colour; lit: Colour; glow: Colour }, mirror: number, face: number, u: number, v: number): Colour {
  const down = u * 0.35 + v * 0.94 + 0.035 * Math.sin(u * 7 + 1) + 0.02 * Math.sin(u * 15 + v * 5);
  const stripe = ease(0.15, 0.85, 0.5 + 0.5 * Math.sin(down * 31.4 + 1.4 * Math.sin(down * 9)));
  const silk = stripe + (0.5 - stripe) * 0.7 * middleOf(u, v), light = ease(0.05, 0.85, face);
  const fine = 0.5 + 0.5 * Math.sin(down * 190 + 6 * Math.sin(u * 4)), thread = 0.5 + 0.5 * Math.sin(down * 97 + 3 * Math.sin(u * 6));
  const away = (u * 0.94 - v * 0.35 - 0.1 + 0.05 * Math.sin(down * 22)) / 0.15;
  const band = (0.1 + 0.9 * Math.exp(-away * away)) * (0.2 + 0.8 * silk) * (0.5 + 0.5 * thread);
  const stone = mix(tint.deep, tint.lit, silk * (0.45 + 0.55 * light) * (0.72 + 0.28 * fine));
  return mix(mix(stone, tint.glow, 0.9 * band * (0.3 + 0.7 * light)), [1, 1, 1], 0.6 * ease(0.6, 1, mirror));
}

/** A fizzy drink set hard: deep where the light goes in, bright where it comes out, and full of bubbles, but for a few near the face. */
function fizz(tint: { deep: Colour; lit: Colour; glow: Colour }, mirror: number, face: number, across: number, u: number, v: number): Colour {
  const middle = middleOf(u, v), clear = 1 - 0.95 * middle, light = ease(0, 0.7, face), seen = clear * ease(0.2, 0.5, face);
  let stone = mix(tint.deep, tint.lit, light);
  stone = mix(stone, tint.glow, 0.9 * ease(0.35, 1, across) * (0.45 + 0.55 * light));
  stone = mix(stone, tint.deep, 0.42 * (1 - ease(0.05, 0.55, across)) * (1 - 0.6 * middle));
  stone = mix(stone, tint.glow, 0.22 * ease(0.1, 1, Math.sin(v * 9 - u * 6 + 1.6 * Math.sin(u * 9))) * clear * light);
  // Small ones at the back, big ones in front.
  for (const [grid, start] of [[14, 5], [9, 11], [6, 2]] as const) {
    const bubble = bubbleAt(u * grid, v * grid, start);
    stone = mix(mix(mix(stone, tint.deep, bubble.rim * seen), tint.glow, bubble.low * seen), [1, 1, 1], bubble.lamp * seen);
  }
  return mix(stone, [1, 1, 1], 0.6 * ease(0.6, 1, mirror));
}

/** One bubble at most in each square of a grid: its dark rim, the light it gathers low down, and the lamp in it. */
function bubbleAt(across: number, down: number, start: number): { rim: number; low: number; lamp: number } {
  const column = Math.floor(across), row = Math.floor(down), n = scatter(column + start, row);
  if (n % 7 >= 4) return { rim: 0, low: 0, lamp: 0 };
  const size = 0.09 + 0.2 * ((((n * 71) % 1009) / 1009) ** 2);
  const x = (across - column - 0.3 - 0.4 * (n / 1009)) / size, y = (down - row - 0.3 - 0.4 * (((n * 37) % 1009) / 1009)) / size, out = Math.hypot(x, y);
  return {
    rim: 0.55 * ease(0.55, 0.95, out) * (1 - ease(0.95, 1.03, out)),
    low: 0.45 * (1 - ease(0.2, 0.8, Math.hypot(x - 0.25, y - 0.4))),
    lamp: 0.75 * (1 - ease(0.25, 0.9, Math.hypot(x + 0.3, y + 0.35))),
  };
}

/**
 * A cut stone's shape in the light: bright where it faces the lamp, dark where it turns away, light gathered
 * at its far side, and the lamps again in its edges.
 */
function litFromOutside(stone: Colour, glow: Colour, mirror: number, face: number, across: number): Colour {
  const light = 0.46 + 0.7 * ease(0.1, 0.85, face);
  const shaped = saturate(each(k => Math.min(1, stone[k] * light)), 1.16);
  return mix(mix(shaped, glow, 0.42 * ease(0.62, 1, across) * (1 - 0.5 * face)), [1, 1, 1], 0.35 * ease(0.8, 1, mirror));
}

/**
 * Clear glass over whatever is behind it: its colour, and how much it hides. From the back: its tint, its dark edges, the light
 * it gathers at the far side, a soft light behind the face so that eyes show on a dark page, and the room it mirrors.
 */
function glass(tint: { deep: Colour; lit: Colour; glow: Colour }, mirror: number, face: number, gloss: number, across: number, middle: number): { colour: Colour; hides: number } {
  let hides = 0.62 - 0.24 * ease(0.35, 1, across), seen = each(k => tint.lit[k] * hides);
  const over = (colour: Colour, share: number) => { seen = each(k => colour[k] * share + seen[k] * (1 - share)); hides = share + hides * (1 - share); };
  over(tint.deep, 0.34 * (1 - ease(0.1, 0.55, mirror)));
  over(tint.glow, 0.4 * ease(0.45, 1, across) * ease(0.2, 0.6, face));
  over(tint.glow, 0.46 * middle);
  over([1, 1, 1], 0.7 * ease(0.55, 0.98, mirror));
  over([1, 1, 1], gloss);
  return { colour: each(k => seen[k] / hides), hides };
}

/**
 * Seen by the light on their surface, not by light broken up inside: they have a map of their own, `<shape>-solid.gem`.
 * Glass too: it shows what is behind it.
 */
export const isSolidStone = (appearance: GemAgentAppearance) => ["metal", "marble", "opal", "agate", "obsidian", "glass", "candy", "galaxy", "lava", "tiger", "fizz"].includes(appearance.gemStyle);
/**
 * The stone alone, as 512 x 512 RGBA. `map` has four planes: light through the stone, which way it leans, shine, and shape.
 * For a solid stone they are what metal and glass mirror, the light on its surface, gloss, and shape. A cut stone is lit by
 * both: `outside` is the solid map of its shape.
 */
export function colourGem(map: Uint8Array, appearance: GemAgentAppearance, muted = false, outside?: Uint8Array): Uint8Array {
  const plane = GEM_MAP_SIDE * GEM_MAP_SIDE;
  if (map.length !== plane * 4 || (outside && outside.length !== plane * 4)) throw new Error("Unexpected gem map size");
  const named = colours(appearance, muted), a = parse(named.a), b = parse(named.b), bright = parse(named.bright), black = appearance.gemStyle === "obsidian";
  const shine: Colour = black ? each(k => Math.min(1, bright[k] * 0.3 + 0.7)) : [1, 1, 1];
  // The other colour, as bright as it gets: most of them are dark.
  const second = named.bright === named.a ? b : a, ember = saturate(mix(bright, each(k => second[k] / Math.max(...second, 0.01)), 0.6), 1.35);
  const metal = appearance.gemStyle === "metal", clear = appearance.gemStyle === "glass", solid = isSolidStone(appearance);
  const blend = Array.from({ length: 256 }, (_, step) => {
    const c = each(k => a[k] + (b[k] - a[k]) * (step / 255));
    if (metal) return { own: c, deep: saturate(each(k => c[k] * 0.16), 1.2), lit: saturate(each(k => c[k] * 0.86), 1.08), glow: each(k => Math.min(1, c[k] * 0.34 + 0.68)) };
    if (appearance.gemStyle === "candy") {
      // Nearer to the brighter of its two colours: a sweet is never dark.
      const strong = saturate(mix(c, bright, 0.35), 1.15), sweet = each(k => Math.min(1, strong[k] + 0.04));
      return { own: c, deep: saturate(each(k => sweet[k] * 0.52), 1.35), lit: sweet, glow: each(k => Math.min(1, sweet[k] * 0.6 + 0.45)) };
    }
    if (appearance.gemStyle === "tiger") {
      const silk = saturate(c, 1.3), lamp = saturate(bright, 1.25);
      return { own: c, deep: saturate(each(k => silk[k] * 0.2), 1.5), lit: silk, glow: each(k => Math.min(1, lamp[k] * 0.55 + 0.5)) };
    }
    if (appearance.gemStyle === "fizz") {
      const drink = saturate(c, 1.3), through = saturate(bright, 1.5);
      return { own: c, deep: saturate(each(k => drink[k] * 0.3), 1.5), lit: drink, glow: each(k => Math.min(1, through[k] * 0.82 + 0.2)) };
    }
    // Black, whatever its colours: the brighter one glows in its edges.
    if (black) return { own: c, deep: saturate(each(k => bright[k] * 0.6), 1.25), lit: saturate(bright, 1.15), glow: each(k => Math.min(1, bright[k] * 0.5 + 0.5)) };
    if (clear) return { own: c, deep: saturate(each(k => c[k] * 0.3), 1.3), lit: saturate(each(k => clamp(c[k] * 1.15)), 1.45), glow: mix([1, 1, 1], saturate(c, 1.25), 0.8) };
    return { own: c, deep: saturate(each(k => c[k] * 0.26), 1.35), lit: saturate(c, 1.12), glow: each(k => Math.min(1, c[k] * 0.35 + 0.68)) };
  });
  const low = Array.from({ length: 256 }, (_, v) => metal ? ease(0.05, 0.6, v / 255) : ease(0.03, 0.5, v / 255));
  const high = Array.from({ length: 256 }, (_, v) => metal ? ease(0.55, 0.95, v / 255) : ease(0.5, 1, v / 255) * 0.72);
  let lean = 0, count = 0;
  for (let i = 0; i < plane; i += 7) if (map[3 * plane + i]! > 200) { lean += map[plane + i]!; count++; }
  const middle = lean / Math.max(count, 1) / 255;
  const out = new Uint8Array(plane * 4);
  for (let i = 0; i < plane; i++) {
    const alpha = map[3 * plane + i]!;
    if (!alpha) continue;
    const x = (i % GEM_MAP_SIDE) / GEM_MAP_SIDE, y = Math.floor(i / GEM_MAP_SIDE) / GEM_MAP_SIDE, top = metal ? 0 : (map[2 * plane + i]! / 255) * (appearance.gemStyle === "lava" ? 0.4 : 0.85);
    const across = ((x - 0.27) * 0.6 + y - 0.17) / 0.976, lean = map[plane + i]! / 255, lit = map[i]! / 255, tint = blend[Math.floor(clamp(across * 0.92 + (solid ? 0 : lean - middle) * 0.7 + 0.04) * 255)]!;
    if (clear) {
      const seen = glass(tint, lit, lean, map[2 * plane + i]! / 255, across, middleOf(x, y));
      for (const k of [0, 1, 2] as const) out[i * 4 + k] = Math.round(clamp(seen.colour[k]) * 255);
      out[i * 4 + 3] = Math.round(alpha * seen.hides);
      continue;
    }
    const other = appearance.gemStyle === "marble" ? marble(tint.own, lean, x, y)
      : appearance.gemStyle === "candy" ? candy(tint, lit, lean, across)
      : appearance.gemStyle === "opal" ? opal(tint.own, lit, lean, across, x, y)
      : appearance.gemStyle === "obsidian" ? obsidian(tint, lit, lean, across)
      : appearance.gemStyle === "tiger" ? tiger(tint, lit, lean, x, y)
      : appearance.gemStyle === "fizz" ? fizz(tint, lit, lean, across, x, y)
      : appearance.gemStyle === "lava" ? lava(bright, ember, lit, lean, across, x, y)
      : appearance.gemStyle === "agate" ? agate(tint.own, lean, x, y)
      : appearance.gemStyle === "galaxy" ? galaxy({ own: tint.own, bright }, lit, lean, across, x, y) : null;
    let stone = other ?? mix(mix(tint.deep, tint.lit, low[map[i]!]!), tint.glow, high[map[i]!]!);
    if (outside && !solid) stone = litFromOutside(stone, tint.glow, outside[i]! / 255, outside[plane + i]! / 255, across);
    for (const k of [0, 1, 2] as const) out[i * 4 + k] = Math.round(clamp(stone[k] + (shine[k] - stone[k]) * top) * 255);
    out[i * 4 + 3] = alpha;
  }
  return out;
}

/**
 * Where a shape wears things: how high a hat sits and its size, then how high
 * the ears are and how wide and high headphones are there.
 */
const SEATS: Record<AgentGemShape, readonly [hat: number, size: number, ears: number, wide: number, high: number]> = {
  brilliant: [21, 1.1, 48, 0.95, 0.87], round: [22.5, 1.1, 54, 1.07, 0.99], cushion: [22.5, 1.1, 54, 1.09, 1.01], emerald: [23, 1.1, 54, 1.07, 0.98],
  oval: [21.5, 1, 54, 0.86, 0.9], heart: [30, 1.1, 50, 0.99, 0.91], hexagon: [24, 1.1, 54, 1.17, 1.08], pear: [26.5, 0.9, 58, 0.9, 1.05],
  trillion: [25, 0.95, 58, 1.02, 1.01], star: [26.5, 0.9, 50, 1.04, 0.96], crystal: [20.5, 0.9, 58, 0.82, 0.98], pebble: [25.5, 1.1, 54, 1.19, 1.1],
  stack: [16, 0.8, 56, 0.9, 1.08], cat: [28, 0.95, 56, 1.12, 1.03], cloud: [25, 1, 58, 1.25, 1.15], flower: [21.5, 0.9, 50, 0.93, 0.86],
  mountain: [24, 0.8, 62, 1.11, 1.18], shield: [20, 1.1, 50, 1.02, 0.94],
};
type Box = { x: number; y: number; width: number; height: number };
/** The stone is a little smaller under a hat, so that both fit. All in hundredths of the picture. */
export const WEARING_STONE: Box = { x: 5, y: 9, width: 90, height: 90 };
export function wearBox(appearance: GemAgentAppearance): Box | null {
  const wears = agentGemWear(appearance);
  if (!wears) return null;
  const [hat, size, ears, wide, high] = SEATS[appearance.gemCut], on = (y: number) => 9 + 0.9 * y;
  const width = wears === "headphones" ? 78 * wide : 45 * size, height = wears === "headphones" ? 78 * high : width;
  return { x: 50 - width / 2, y: wears === "headphones" ? on(ears) - 0.646 * height : on(hat) - 0.78 * height, width, height };
}

const GOLD: Colour = [1, 0.76, 0.3], CREAM: Colour = [0.96, 0.93, 0.85], DARK: Colour = [0.24, 0.25, 0.28];
/** What each thing is made of: its own colour and its second one. Dark things are graphite, or they are lost on a dark page. */
const MADE: Record<AgentGemWear, (bright: Colour, deep: Colour) => [Colour, Colour]> = {
  headphones: bright => [[0.38, 0.4, 0.44], bright], beanie: (_, deep) => [deep, CREAM], cap: (bright, deep) => [deep, bright], hardhat: () => [[1, 0.75, 0.1], DARK],
  graduation: () => [[0.25, 0.32, 0.52], GOLD], tophat: bright => [[0.28, 0.29, 0.33], bright], crown: bright => [GOLD, bright], party: bright => [bright, CREAM],
};

/** What the gem wears, and its shadow on the stone, as 512 x 512 RGBA. `map` has five planes: light, what it is made of, shine, shape, and shadow. */
export function colourWear(map: Uint8Array, appearance: GemAgentAppearance, muted = false): { wear: Uint8Array; shadow: Uint8Array } {
  const plane = GEM_MAP_SIDE * GEM_MAP_SIDE, wears = agentGemWear(appearance);
  if (!wears || map.length !== plane * 5) throw new Error("Unexpected gem map size");
  const named = colours(appearance, muted), bright = parse(named.bright), deep = parse(named.bright === named.a ? named.b : named.a), [own, second] = MADE[wears](bright, deep);
  const made = Array.from({ length: 256 }, (_, v) => v < 128 ? mix(own, DARK, v / 128) : mix(DARK, second, (v - 128) / 127));
  const wear = new Uint8Array(plane * 4), shadow = new Uint8Array(plane * 4);
  for (let i = 0; i < plane; i++) {
    shadow[i * 4 + 3] = map[4 * plane + i]! * 0.5;
    const alpha = map[3 * plane + i]!;
    if (!alpha) continue;
    const c = made[map[plane + i]!]!, lit = (map[i]! / 255) * 1.5, shine = map[2 * plane + i]! / 255;
    for (const k of [0, 1, 2] as const) { const v = Math.min(1, c[k] * lit); wear[i * 4 + k] = Math.round((v + (1 - v) * shine) * 255); }
    wear[i * 4 + 3] = alpha;
  }
  return { wear, shadow };
}

/** Where the front's middle is, and how wide it may be. */
const PLACES: Partial<Record<AgentGemShape, [y: number, width: number]>> = {
  brilliant: [50, 1], heart: [52, 1], oval: [54, 0.9], pear: [59, 0.95], trillion: [60, 1], crystal: [61, 0.85], pebble: [53, 1], stack: [55, 0.95],
  cat: [58, 1], flower: [53, 1], mountain: [67, 0.85], cloud: [60, 1],
};
/** Where a clear stone sparkles, when its corner is in the usual place: still inside a round frame. */
const SPARKS: Partial<Record<AgentGemShape, readonly [x: number, y: number]>> = { brilliant: [76, 20], cat: [86, 25], shield: [80, 78] };
/** And next to a hat. Headphones leave no room for it. */
const sparkOf = (appearance: GemAgentAppearance): readonly [x: number, y: number] | null => {
  const wears = agentGemWear(appearance), usual = SPARKS[appearance.gemCut] ?? [80, 20];
  return wears === "headphones" ? null : wears && usual[1] < 50 ? [87, 30] : usual;
};
const INK = "#1b1622", ROSE = "#ff6b85", LOVE = "#ff3b5f";
const f = (n: number) => String(Math.round(n * 100) / 100);

/** What is cut into the front. Empty for a plain stone. */
function front(appearance: GemAgentAppearance, pose: CharacterState, small: boolean, bright: string, middle: string): string {
  const mark = agentGemMark(appearance), [y, width] = PLACES[appearance.gemCut] ?? [54, 1], glows = GEM_STYLE_SPECS[appearance.gemStyle].face === "glow";
  if (mark === "none") return "";
  if (mark in GEM_SYMBOLS) {
    const scale = ((appearance.gemCut === "stack" ? 17 : 27) * width) / 24, pale = light(parse(middle)) > 0.72 || appearance.gemStyle === "marble" || appearance.gemStyle === "opal";
    const draw = (colour: string, drop: number, opacity = 1) => `<g transform="translate(${f(50 - 12 * scale)} ${f(y + 1 - 12 * scale + drop)}) scale(${f(scale)})" fill="none" stroke="${colour}" stroke-opacity="${opacity}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${GEM_SYMBOLS[mark as keyof typeof GEM_SYMBOLS]}</g>`;
    if (glows) return draw(bright, 0);
    return draw(pale ? "#ffffff" : "#000000", 1, pale ? 0.5 : 0.35) + draw(pale ? INK : "#ffffff", 0);
  }
  const playful = appearance.gemStyle === "playful", size = playful ? 1.25 : 1, gap = 11.5 * width, left = 50 - gap, right = 50 + gap, ink = glows ? bright : INK;
  const dot = (x: number, cy: number, rx: number, ry: number, fill: string, opacity = 1) => `<ellipse cx="${f(x)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ""}/>`;
  /** A line set into the stone: light under dark. */
  const line = (d: string, thick = 2) => {
    const draw = (colour: string, extra: string) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${f(playful ? thick * 1.2 : thick)}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
    return (glows ? "" : draw("#ffffff", ' stroke-opacity="0.35" transform="translate(0 0.8)"')) + draw(ink, "");
  };
  const curve = (x: number, cy: number, reach: number, bend: number, thick = 2) => line(`M${f(x - reach)} ${f(cy)} Q${f(x)} ${f(cy + bend)} ${f(x + reach)} ${f(cy)}`, thick);
  const eye = (x: number, cy: number, by = 1, dx = 0, dy = 0) => {
    const s = size * by;
    if (glows) return dot(x, cy, 3.7 * s + 3.2, 4.5 * s + 3.2, ink, 0.22) + dot(x, cy, 3.7 * s, 4.5 * s, ink) + dot(x, cy - 1, 1.7, 1.8, "#ffffff", 0.7);
    return dot(x, cy + 1, 4.1 * s, 4.9 * s, "#ffffff", 0.28) + dot(x, cy, 3.7 * s, 4.5 * s, ink) + dot(x - 1, cy + 2.4 * s, 1.5 * s, 0.8 * s, "#ffffff", 0.28) + dot(x + 1.3 * s + dx, cy - 1.9 * s + dy, 1.3 * s, 1.4 * s, "#ffffff");
  };
  const blush = (strength: number) => [-1, 1].map(side => dot(50 + side * (gap + 6.5), y + 8, 4.6, 2.8, ROSE, strength)).join("");
  const smile = (reach = 3.7) => { const r = playful ? reach * 1.2 : reach; return appearance.gemStyle === "glass" ? "" : curve(50, y + 7, r, r * 0.9, 1.9); };
  const laugh = (r: number) => `<path d="M${f(50 - r)} ${f(y + 6)} Q50 ${f(y + 7.2)} ${f(50 + r)} ${f(y + 6)} Q50 ${f(y + 6 + r * 2.5)} ${f(50 - r)} ${f(y + 6)}Z" fill="${ink}"/>${glows ? "" : dot(50, y + 6.5 + r * 0.92, r * 0.4, r * 0.24, ROSE)}`;
  const box = (x: number) => `M${f(x - 3.4 * width)} ${f(y - 6)} h${f(6.8 * width)} a${f(4.2 * width)} 4.2 0 0 1 ${f(4.2 * width)} 4.2 v4.4 a${f(4.2 * width)} 4.2 0 0 1 ${f(-4.2 * width)} 4.2 h${f(-6.8 * width)} a${f(4.2 * width)} 4.2 0 0 1 ${f(-4.2 * width)} -4.2 v-4.4 a${f(4.2 * width)} 4.2 0 0 1 ${f(4.2 * width)} -4.2Z`;
  const bridge = Math.max(gap - 7.6 * width, 1.6);

  const faces: Record<AgentGemFace | "thinking" | "working" | "success" | "worried", () => string> = {
    face: () => eye(left, y) + eye(right, y) + smile(),
    grin: () => eye(left, y - 0.5) + eye(right, y - 0.5) + laugh(6),
    laughing: () => line(`M${f(left - 3.6)} ${f(y - 3.6)} L${f(left + 3.2)} ${f(y)} L${f(left - 3.6)} ${f(y + 3.6)}`, 2.3) + line(`M${f(right + 3.6)} ${f(y - 3.6)} L${f(right - 3.2)} ${f(y)} L${f(right + 3.6)} ${f(y + 3.6)}`, 2.3) + laugh(6.4),
    cheeky: () => eye(left, y - 0.5) + eye(right, y - 0.5) + `<path d="M49.6 ${f(y + 8.2)} L55.2 ${f(y + 7)} V${f(y + 11)} a2.8 2.8 0 0 1 -5.6 0Z" fill="${ROSE}" stroke="${ink}" stroke-width="1.2" stroke-linejoin="round"/>` + curve(50, y + 6.2, 5.4, 4.4, 1.9),
    wow: () => eye(left, y, 1.16, -1.1, 0.4) + eye(right, y, 1.16, -1.1, 0.4) + curve(left, y - 8.6, 3.8, -2.8, 1.8) + curve(right, y - 8.6, 3.8, -2.8, 1.8) + dot(50, y + 10, 3.1, 4, ink) + (glows ? "" : dot(50, y + 12.2, 1.9, 1.4, ROSE)),
    love: () => [left, right].map(x => {
      const d = `M${f(x)} ${f(y + 5.6)} C${f(x - 8)} ${f(y + 0.8)} ${f(x - 6)} ${f(y - 5.6)} ${f(x - 2.8)} ${f(y - 5.2)} C${f(x - 1.2)} ${f(y - 5)} ${f(x)} ${f(y - 3.8)} ${f(x)} ${f(y - 2.6)} C${f(x)} ${f(y - 3.8)} ${f(x + 1.2)} ${f(y - 5)} ${f(x + 2.8)} ${f(y - 5.2)} C${f(x + 6)} ${f(y - 5.6)} ${f(x + 8)} ${f(y + 0.8)} ${f(x)} ${f(y + 5.6)}Z`;
      return `${line(d, 1.8)}<path d="${d}" fill="${glows ? ink : LOVE}"/>${dot(x + 2.5, y - 2.5, 1.2, 1.1, "#ffffff", 0.85)}`;
    }).join("") + laugh(5),
    monocle: () => eye(left, y) + eye(right, y, 0.9) + `<circle cx="${f(right)}" cy="${f(y)}" r="${f(7.4 * width)}" fill="#ffffff" fill-opacity="${glows ? 0.06 : 0.16}"/>` + line(`M${f(right - 7.4 * width)} ${f(y)} a${f(7.4 * width)} ${f(7.4 * width)} 0 1 1 ${f(14.8 * width)} 0 a${f(7.4 * width)} ${f(7.4 * width)} 0 1 1 ${f(-14.8 * width)} 0Z`, 1.7) + line(`M${f(right + 5.4 * width)} ${f(y + 5.2)} Q${f(right + 7)} ${f(y + 9)} ${f(right + 3.4)} ${f(y + 14)}`, 1.1) + curve(left - 0.4, y - 8.4, 3.8, -2.2, 1.8) + curve(49, y + 8.2, 3.4, 2.6, 1.9),
    visor: () => {
      const d = `M${f(left - 4.2)} ${f(y - 6)} H${f(right + 4.2)} a5.8 5.8 0 0 1 0 11.6 H${f(left - 4.2)} a5.8 5.8 0 0 1 0 -11.6Z`;
      return `${line(d, 1.6)}<path d="${d}" fill="${glows ? "#0d0d0d" : INK}"/>` + [left, right].map(x => dot(x, y - 0.2, 4.4, 4, bright, 0.28) + dot(x, y - 0.2, 2.5, 2.7, bright)).join("") + `<path d="M${f(left - 4)} ${f(y - 4.2)} H${f(50 + gap * 0.3)}" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1.1" stroke-linecap="round"/>` + curve(50, y + 10, 3.4, 2.8, 1.9);
    },
    moustache: () => eye(left, y - 1) + eye(right, y - 1) + `<path d="M50 ${f(y + 5.4)} C47.2 ${f(y + 3.2)} 43 ${f(y + 4)} 41 ${f(y + 7)} C40 ${f(y + 8.5)} 38.4 ${f(y + 8.8)} 37 ${f(y + 7.8)} C38.4 ${f(y + 12)} 45 ${f(y + 12.4)} 50 ${f(y + 8.6)} C55 ${f(y + 12.4)} 61.6 ${f(y + 12)} 63 ${f(y + 7.8)} C61.6 ${f(y + 8.8)} 60 ${f(y + 8.5)} 59 ${f(y + 7)} C57 ${f(y + 4)} 52.8 ${f(y + 3.2)} 50 ${f(y + 5.4)}Z" fill="${ink}" stroke="#ffffff" stroke-opacity="${glows ? 0 : 0.3}" stroke-width="0.7"/>`,
    wink: () => eye(left, y) + curve(right, y + 1, 4.4, -5, 2.3) + smile(4.2),
    calm: () => curve(left, y - 0.5, 4.4, 4.6, 2.3) + curve(right, y - 0.5, 4.4, 4.6, 2.3) + smile(),
    curious: () => eye(left, y - 0.5, 1.22, 0, -0.4) + eye(right, y - 0.5, 1.22, 0, -0.4) + curve(right, y - 9.5, 3.6, -2.4, 1.8) + dot(50, y + 8.6, 1.9, 2.3, ink),
    focused: () => eye(left, y + 0.6) + eye(right, y + 0.6) + line(`M${f(left - 4.4)} ${f(y - 8)} L${f(left + 4)} ${f(y - 5.4)}`, 2.3) + line(`M${f(right + 4.4)} ${f(y - 8)} L${f(right - 4)} ${f(y - 5.4)}`, 2.3) + curve(50, y + 8.6, 3.2, 0.6, 1.9),
    shy: () => blush(0.75) + curve(left, y + 1.2, 4.2, -5.4, 2.3) + curve(right, y + 1.2, 4.2, -5.4, 2.3) + smile(3),
    glasses: () => eye(left, y + 0.4, 0.86) + eye(right, y + 0.4, 0.86) + [left, right].map(x => `<path d="${box(x)}" fill="#ffffff" fill-opacity="${glows ? 0.06 : 0.16}"/>${line(box(x), 1.7)}`).join("") + curve(50, y - 0.6, bridge, -1.6, 1.7) + curve(50, y + 9.6, 3.4, 3, 1.9),
    shades: () => curve(50, y - 2.6, bridge + 1, -0.8, 2.6) + [left, right].map(x => {
      const d = `M${f(x - 8 * width)} ${f(y - 5)} L${f(x + 8 * width)} ${f(y - 5)} Q${f(x + 7.6 * width)} ${f(y + 6)} ${f(x)} ${f(y + 6.4)} Q${f(x - 7.6 * width)} ${f(y + 6)} ${f(x - 8 * width)} ${f(y - 5)}Z`;
      return `${line(d, 1.6)}<path d="${d}" fill="${glows ? "#0d0d0d" : INK}"/><path d="M${f(x - 4.6)} ${f(y - 4.4)} h3.2 l-3 8 q-1.6 -0.8 -2.4 -2.4Z" fill="#ffffff" fill-opacity="0.34"/>`;
    }).join("") + line(`M46.8 ${f(y + 9.6)} Q51.5 ${f(y + 11.4)} 54 ${f(y + 8.4)}`, 1.9),
    starry: () => [left, right].map(x => {
      const d = `M${Array.from({ length: 10 }, (_, i) => { const angle = -Math.PI / 2 + (i * Math.PI) / 5, r = (i % 2 ? 2.9 : 6) * size; return `${f(x + Math.cos(angle) * r)} ${f(y + Math.sin(angle) * r)}`; }).join(" L")}Z`;
      return `${line(d, 1.4)}<path d="${d}" fill="${ink}"/>${glows ? "" : dot(x + 1, y - 1.2, 1.2, 1.2, "#ffffff")}`;
    }).join("") + laugh(5),
    sleepy: () => curve(left, y, 4.2, 2.2, 2.3) + curve(right, y, 4.2, 2.2, 2.3) + dot(50, y + 8.4, 2.1, 1.6, ink),
    cat: () => eye(left, y) + eye(right, y) + line(`M44.6 ${f(y + 6.6)} Q47.4 ${f(y + 11)} 50 ${f(y + 6.6)} Q52.6 ${f(y + 11)} 55.4 ${f(y + 6.6)}`, 1.9)
      + [-1, 1].flatMap(side => ([[4.6, -0.8], [7.6, 0.8]] as const).map(([rise, slope]) => line(`M${f(50 + side * (gap + 5))} ${f(y + rise)} L${f(50 + side * (gap + 10.5))} ${f(y + rise + slope)}`, 1.2))).join(""),
    happy: () => curve(left, y + 1.4, 4.6, -7, 2.5) + curve(right, y + 1.4, 4.6, -7, 2.5) + laugh(6.2),
    fangs: () => eye(left, y - 0.5) + eye(right, y - 0.5) + curve(50, y + 6.4, 6.2, 5, 1.9)
      + [-1, 1].map(side => `<path d="M${f(50 + side * 3.2 - 1.5)} ${f(y + 8.2)} h3 L${f(50 + side * 3.2)} ${f(y + 12.6)}Z" fill="#ffffff" stroke="${glows ? "none" : ink}" stroke-width="0.9" stroke-linejoin="round"/>`).join(""),
    pirate: () => {
      const d = `M${f(right - 6.6)} ${f(y - 5.2)} Q${f(right)} ${f(y - 7.6)} ${f(right + 6.6)} ${f(y - 5.2)} Q${f(right + 6.4)} ${f(y + 5.6)} ${f(right)} ${f(y + 6.6)} Q${f(right - 6.4)} ${f(y + 5.6)} ${f(right - 6.6)} ${f(y - 5.2)}Z`;
      return eye(left, y) + line(`M${f(right - 6)} ${f(y - 4.8)} L${f(left - 5)} ${f(y - 11.6)}`, 1.7) + line(`M${f(right + 6)} ${f(y - 4.8)} L${f(right + 9.5 * width)} ${f(y - 6.6)}`, 1.7)
        + `${line(d, 1.6)}<path d="${d}" fill="${glows ? "#0d0d0d" : INK}"/>` + line(`M45.6 ${f(y + 8.6)} Q51 ${f(y + 12)} 55 ${f(y + 7)}`, 1.9);
    },
    hero: () => {
      const half = (s: number) => `C${f(50 + s * 4)} ${f(y - 7.4)} ${f(50 + s * (gap + 3))} ${f(y - 9)} ${f(50 + s * (gap + 10.5))} ${f(y - 7.4)} C${f(50 + s * (gap + 9.6))} ${f(y + 1)} ${f(50 + s * (gap + 5.5))} ${f(y + 6.6)} ${f(50 + s * (gap - 1))} ${f(y + 6.2)} C${f(50 + s * (gap - 6))} ${f(y + 5.8)} ${f(50 + s * 2.4)} ${f(y + 3.2)} 50 ${f(y + 1.8)}`;
      const d = [-1, 1].map(s => `M50 ${f(y - 3.6)} ${half(s)}Z`).join(" ");
      return `${line(d, 1.4)}<path d="${d}" fill="${glows ? "#0d0d0d" : INK}"/>` + [left, right].map(x => glows
        ? dot(x, y - 0.6, 4.6, 4.4, bright, 0.28) + dot(x, y - 0.6, 3, 3, bright)
        : dot(x, y - 0.6, 4.3, 4.1, "#ffffff") + dot(x + 0.3, y - 0.4, 2.5, 2.9, INK) + dot(x + 1.1, y - 1.7, 0.9, 0.9, "#ffffff")).join("") + curve(50, y + 10, 4.2, 3.6, 1.9);
    },
    goggles: () => {
      const r = 8 * width, ring = (x: number) => `M${f(x - r)} ${f(y)} a${f(r)} ${f(r)} 0 1 1 ${f(2 * r)} 0 a${f(r)} ${f(r)} 0 1 1 ${f(-2 * r)} 0Z`;
      return [-1, 1].map(s => line(`M${f(50 + s * (gap + r))} ${f(y - 1)} L${f(50 + s * (gap + r + 4.5))} ${f(y - 2.6)}`, 3.4)).join("")
        + [left, right].map(x => dot(x, y, r, r, "#bfeaff", glows ? 0.12 : 0.5) + eye(x, y + 0.4, 0.84) + line(ring(x), 2.7)
          + `<path d="M${f(x - 5 * width)} ${f(y - 1)} Q${f(x - 4.6 * width)} ${f(y - 4.6)} ${f(x - 1.4)} ${f(y - 5.2)}" fill="none" stroke="#ffffff" stroke-opacity="0.85" stroke-width="1.3" stroke-linecap="round"/>`).join("") + curve(50, y + 10.4, 3.8, 3.2, 1.9);
    },
    thinking: () => eye(left, y - 1, 1, 0.9, -0.6) + eye(right, y - 1, 1, 0.9, -0.6) + line(`M48 ${f(y + 9)} H53`, 1.9),
    working: () => line(`M${f(left - 4)} ${f(y)} H${f(left + 4)}`, 2.8) + line(`M${f(right - 4)} ${f(y)} H${f(right + 4)}`, 2.8) + line(`M47 ${f(y + 9)} H53`, 1.9),
    success: () => curve(left, y + 1.2, 4.2, -5.4, 2.3) + curve(right, y + 1.2, 4.2, -5.4, 2.3) + smile(4.5),
    worried: () => {
      const x = right + 9.4 * width;
      return eye(left, y + 0.8, 1.06) + eye(right, y + 0.8, 1.06)
        + line(`M${f(left - 4.6)} ${f(y - 6)} L${f(left + 3.4)} ${f(y - 9)}`) + line(`M${f(right + 4.6)} ${f(y - 6)} L${f(right - 3.4)} ${f(y - 9)}`)
        + curve(50, y + 10.4, 3.9, -3.8, 1.9)
        + `<path d="M${f(x)} ${f(y - 9.6)} C${f(x + 1.4)} ${f(y - 6.8)} ${f(x + 5)} ${f(y - 1.6)} ${f(x)} ${f(y - 1.6)} C${f(x - 5)} ${f(y - 1.6)} ${f(x - 1.4)} ${f(y - 6.8)} ${f(x)} ${f(y - 9.6)}Z" fill="${glows ? ink : "#99dbff"}" stroke="#000000" stroke-opacity="0.35" stroke-width="0.8"/>`;
    },
  };
  // The plain smile changes with what the agent does, and a face someone chose stays:
  // but any face sleeps, and any face shows that its agent needs help.
  const mood = gemMood(pose), shown = mood === "sleepy" || mood === "worried" || (mark === "face" && mood !== "rest") ? mood : mark as AgentGemFace;
  const drawn = (playful && shown !== "shy" ? blush(0.5) : "") + faces[shown]();
  return small ? `<g transform="translate(50 ${y}) scale(1.25) translate(-50 ${-y})">${drawn}</g>` : drawn;
}

const shrink = (appearance: GemAgentAppearance) => agentGemWear(appearance) ? "translate(50 50) scale(0.8) translate(-50 -50)" : "translate(50 50) scale(0.72) translate(-50 -53)";
const parts = (appearance: GemAgentAppearance, size: AgentAvatarSize, pose: CharacterState, muted: boolean) => {
  const { a, b, bright } = colours(appearance, muted), small = size <= 24, mood = gemMood(pose);
  const face = front(appearance, pose, small, bright, mixHex(a, b, 0.5)), stone = agentGemWear(appearance) ? WEARING_STONE : null;
  return { bright, small, mood, badge: appearance.gemStyle === "badge", face: stone ? `<g transform="translate(${stone.x} ${stone.y}) scale(${stone.width / 100})">${face}</g>` : face, extras: props(mood, small, GEM_STYLE_SPECS[appearance.gemStyle], bright) };
};

/** A 3D gem as SVG, `size * scale` pixels square. `stone` is the address of `colourGem`'s picture with what it wears on it, usually a data address. */
export function renderGem3dSvg(appearance: GemAgentAppearance, size: AgentAvatarSize, scale: 1 | 2, pose: CharacterState, muted: boolean, stone: string): string {
  const { bright, small, mood, badge, face, extras } = parts(appearance, size, pose, muted), px = size * scale;
  const picture = `<image x="0" y="0" width="100" height="100" href="${stone}"/>`;
  const spark = sparkOf(appearance), twinkle = !badge && !small && GEM_STYLE_SPECS[appearance.gemStyle].twinkle && mood !== "sleepy" && spark ? star(...spark, 5.5, "#ffffff", "rgba(0,0,0,0.18)") : "";
  const body = badge
    ? `<circle cx="50" cy="50" r="48" fill="#2a2a2a"/><circle cx="50" cy="50" r="45.5" fill="none" stroke="${bright}" stroke-width="2.2" stroke-opacity="0.75"/><g transform="${shrink(appearance)}">${picture}${face}</g>`
    : `<ellipse cx="50" cy="94" rx="27" ry="4.2" fill="url(#shadow)"/>${picture}${face}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 100 100" role="img"><title>Agent: ${appearance.gemCut} gem</title><defs><radialGradient id="shadow"><stop offset="0" stop-color="#000000" stop-opacity="0.34"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></radialGradient></defs>${body}${twinkle}${extras}</svg>`;
}

/**
 * Only the front of a gem, to lie over the server's picture of the same gem
 * with no face, so that the face can move: it follows `--gem-gx` and
 * `--gem-gy`, like the flat drawing's.
 */
export function renderGemFrontSvg(appearance: GemAgentAppearance, size: AgentAvatarSize, pose: CharacterState, muted: boolean): string {
  const { badge, face, extras } = parts(appearance, size, pose, muted);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><g style="transform:translate(var(--gem-gx,0px),var(--gem-gy,0px));transition:transform .2s ease-out">${badge ? `<g transform="${shrink(appearance)}">${face}</g>` : face}</g>${extras}</svg>`;
}
