import { z } from "zod";
import { AGENT_ICON_NAMES } from "./constants.js";

/**
 * The 17 original ClipLab palettes, in their original order. FROZEN: migration
 * 0280_unique_genesis.sql backfilled every pre-appearance agent by hashing its
 * id over exactly this list (modulo 17), and legacyAgentAppearance must keep
 * reproducing that result. Never reorder, remove or append to this list; add
 * new palettes to GREATSTONE_AGENT_PALETTE_IDS (or a new group) instead.
 */
export const LEGACY_AGENT_PALETTE_IDS = ["bubblegum-sky", "pink-lemonade", "orchid-peach", "coral-mint", "lime-lagoon", "arctic-blue", "solar-flare", "violet-ember", "deep-tide", "coral-current", "golden-hour", "tangerine-cobalt", "electric-grove", "flamingo-jade", "cherry-pop", "turquoise-cherry", "ultraviolet-tide"] as const;
/** Greatstone-toned palettes (void, lime, emerald, teal, paper, purple). New hires draw from these. */
export const GREATSTONE_AGENT_PALETTE_IDS = ["gs-lime", "gs-emerald", "gs-void", "gs-tide", "gs-lagoon", "gs-paper", "gs-orchid", "gs-sunrise"] as const;
/** Every palette an agent may store. Legacy ids stay first so index-based defaults never move. */
export const AGENT_PALETTE_IDS = [...LEGACY_AGENT_PALETTE_IDS, ...GREATSTONE_AGENT_PALETTE_IDS] as const;
export type LegacyAgentPaletteId = typeof LEGACY_AGENT_PALETTE_IDS[number];
export type GreatstoneAgentPaletteId = typeof GREATSTONE_AGENT_PALETTE_IDS[number];
export type AgentPaletteId = typeof AGENT_PALETTE_IDS[number];
/** Picker groups, Greatstone first. */
export const AGENT_PALETTE_GROUPS = [
  { id: "greatstone", label: "Greatstone", paletteIds: GREATSTONE_AGENT_PALETTE_IDS },
  { id: "classic", label: "Classic", paletteIds: LEGACY_AGENT_PALETTE_IDS },
] as const;
export function isGreatstoneAgentPalette(paletteId: string): paletteId is GreatstoneAgentPaletteId {
  return (GREATSTONE_AGENT_PALETTE_IDS as readonly string[]).includes(paletteId);
}
/** Human name for a palette id: "gs-lime" is "Lime", "bubblegum-sky" is "Bubblegum sky". */
export function agentPaletteLabel(paletteId: string): string {
  const words = paletteId.replace(/^gs-/, "").split("-");
  return words.map((word, i) => (i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word)).join(" ");
}
export type CharacterPaletteId = AgentPaletteId | "muted-dream";
export const AGENT_AVATAR_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256, 512] as const;
export type AgentAvatarSize = typeof AGENT_AVATAR_SIZES[number];
export const CHARACTER_STATES = ["rest", "idle", "listening", "thinking", "working", "success", "confused", "sleepy", "loading"] as const;
export type CharacterState = typeof CHARACTER_STATES[number];
/** Gem avatar styles, playful to grown-up. Order is the picker order. */
export const AGENT_GEM_STYLES = ["refined", "playful", "candy", "glass", "metal", "marble", "opal", "agate", "galaxy", "obsidian", "lava", "tiger", "fizz", "flat", "badge"] as const;
export type AgentGemStyle = typeof AGENT_GEM_STYLES[number];
/** Gem cuts: each agent can have its own silhouette as well as its colours. */
export const AGENT_GEM_CUTS = ["brilliant", "round", "cushion", "emerald", "oval", "heart", "hexagon"] as const;
export type AgentGemCut = typeof AGENT_GEM_CUTS[number];
/** Every shape: the cuts above, which also give agents without a saved look theirs, and the newer ones. */
export const AGENT_GEM_SHAPES = [...AGENT_GEM_CUTS, "pear", "trillion", "star", "crystal", "pebble", "stack", "cat", "cloud", "flower", "mountain", "shield"] as const;
export type AgentGemShape = typeof AGENT_GEM_SHAPES[number];
/** What is on a gem's front: one of these faces, nothing, or one of the agent icons. */
export const AGENT_GEM_FACES = ["face", "grin", "laughing", "wink", "cheeky", "calm", "curious", "wow", "focused", "shy", "love", "starry", "glasses", "monocle", "shades", "visor", "moustache", "sleepy", "cat", "happy", "fangs", "pirate", "hero", "goggles"] as const;
export type AgentGemFace = typeof AGENT_GEM_FACES[number];
export const AGENT_GEM_MARKS = [...AGENT_GEM_FACES, "none", ...AGENT_ICON_NAMES] as const;
export type AgentGemMark = typeof AGENT_GEM_MARKS[number];
/** What a gem can wear. */
export const AGENT_GEM_WEAR = ["headphones", "beanie", "cap", "hardhat", "graduation", "tophat", "crown", "party"] as const;
export type AgentGemWear = typeof AGENT_GEM_WEAR[number];
export const AGENT_GEM_WEAR_LABELS: Record<AgentGemWear, string> = {
  headphones: "Headphones", beanie: "Woolly hat", cap: "Cap", hardhat: "Hard hat", graduation: "Graduation cap", tophat: "Top hat", crown: "Crown", party: "Party hat",
};
export const AGENT_GEM_STYLE_LABELS: Record<AgentGemStyle, string> = {
  refined: "Refined", playful: "Playful", candy: "Candy", glass: "Glass", metal: "Metal", marble: "Marble", opal: "Opal", agate: "Agate", galaxy: "Galaxy", obsidian: "Obsidian", lava: "Lava", tiger: "Tiger's eye", fizz: "Fizz", flat: "Flat cut", badge: "Badge",
};
export const AGENT_GEM_CUT_LABELS: Record<AgentGemShape, string> = {
  brilliant: "Brilliant", round: "Round", cushion: "Cushion", emerald: "Emerald", oval: "Oval", heart: "Heart", hexagon: "Hexagon",
  pear: "Pear", trillion: "Triangle", star: "Star", crystal: "Crystal", pebble: "Pebble", stack: "Stacked stones",
  cat: "Cat", cloud: "Cloud", flower: "Flower", mountain: "Mountain", shield: "Shield",
};
/** "glasses" is "Glasses", "git-branch" is "Git branch". */
export function agentGemMarkLabel(mark: AgentGemMark): string {
  const named: Partial<Record<AgentGemMark, string>> = { face: "Smile", none: "No face", shades: "Sunglasses", starry: "Star eyes", love: "Heart eyes", happy: "Delighted", cpu: "Chip", zap: "Lightning", cog: "Gear" };
  const words = mark.replaceAll("-", " ");
  return named[mark] ?? words.charAt(0).toUpperCase() + words.slice(1);
}
export const capAgentAppearanceSchema = z.object({
  schemaVersion: z.literal(1),
  characterVersion: z.literal("cap-v1"),
  paletteId: z.enum(AGENT_PALETTE_IDS),
}).strict();
export const gemAgentAppearanceSchema = z.object({
  schemaVersion: z.literal(1),
  characterVersion: z.literal("gem-v1"),
  paletteId: z.enum(AGENT_PALETTE_IDS),
  gemStyle: z.enum(AGENT_GEM_STYLES),
  gemCut: z.enum(AGENT_GEM_CUTS),
}).strict();
/** Any shape, and a choice of front. "Flat" stays a gem-v1 drawing: it is meant to be flat. */
export const gem2AgentAppearanceSchema = z.object({
  schemaVersion: z.literal(1),
  characterVersion: z.literal("gem-v2"),
  paletteId: z.enum(AGENT_PALETTE_IDS),
  gemStyle: z.enum(AGENT_GEM_STYLES).exclude(["flat"]),
  gemCut: z.enum(AGENT_GEM_SHAPES),
  mark: z.enum(AGENT_GEM_MARKS),
  wears: z.enum(AGENT_GEM_WEAR).optional(),
  /** A picture in the company's own files, shown instead of the gem. The gem stays for when it is taken away, and for places that cannot sign in. */
  photo: z.string().uuid().optional(),
}).strict();
export const agentAppearanceSchema = z.discriminatedUnion("characterVersion", [capAgentAppearanceSchema, gemAgentAppearanceSchema, gem2AgentAppearanceSchema]);
export type CapAgentAppearance = z.infer<typeof capAgentAppearanceSchema>;
export type Gem1AgentAppearance = z.infer<typeof gemAgentAppearanceSchema>;
export type Gem2AgentAppearance = z.infer<typeof gem2AgentAppearanceSchema>;
export type GemAgentAppearance = Gem1AgentAppearance | Gem2AgentAppearance;
export type AgentAppearance = CapAgentAppearance | GemAgentAppearance;

export function appearanceForPalette(paletteId: AgentPaletteId): CapAgentAppearance {
  return { schemaVersion: 1, characterVersion: "cap-v1", paletteId };
}
export function gemAppearance(paletteId: AgentPaletteId, gemStyle: AgentGemStyle = "refined", gemCut: AgentGemCut = "brilliant"): Gem1AgentAppearance {
  return { schemaVersion: 1, characterVersion: "gem-v1", paletteId, gemStyle, gemCut };
}
export function isGemAppearance(appearance: AgentAppearance): appearance is GemAgentAppearance {
  return appearance.characterVersion !== "cap-v1";
}
export function agentGemMark(appearance: GemAgentAppearance): AgentGemMark {
  return appearance.characterVersion === "gem-v2" ? appearance.mark : "face";
}
export function agentGemWear(appearance: AgentAppearance): AgentGemWear | undefined {
  return appearance.characterVersion === "gem-v2" ? appearance.wears : undefined;
}
/** A look from its parts, stored in the oldest form that can say it. The flat style has the first cuts and the smile only, and wears nothing, so there a newer shape becomes a brilliant. */
export function gemLook(paletteId: AgentPaletteId, gemStyle: AgentGemStyle, gemCut: AgentGemShape, mark: AgentGemMark = "face", wears?: AgentGemWear): GemAgentAppearance {
  const cut = AGENT_GEM_CUTS.find(first => first === gemCut);
  if (gemStyle === "flat") return gemAppearance(paletteId, gemStyle, cut);
  return cut && mark === "face" && !wears ? gemAppearance(paletteId, gemStyle, cut) : { schemaVersion: 1, characterVersion: "gem-v2", paletteId, gemStyle, gemCut, mark, ...(wears && { wears }) };
}
export function agentPhoto(appearance: AgentAppearance): string | undefined {
  return appearance.characterVersion === "gem-v2" ? appearance.photo : undefined;
}
/** The same gem with this photo over it, or without one. */
export function withAgentPhoto(appearance: GemAgentAppearance, photo?: string): GemAgentAppearance {
  const gem = gemLook(appearance.paletteId, appearance.gemStyle === "flat" && photo ? "refined" : appearance.gemStyle, appearance.gemCut, agentGemMark(appearance), agentGemWear(appearance));
  return photo ? { ...gem, gemStyle: gem.gemStyle as Gem2AgentAppearance["gemStyle"], characterVersion: "gem-v2", mark: agentGemMark(gem), photo } : gem;
}
/** The same look in another colour. */
export function withAgentPalette<T extends AgentAppearance>(appearance: T, paletteId: AgentPaletteId): T {
  return { ...appearance, paletteId };
}
/** A cut that varies between agents, so a new gem does not start as a twin of its neighbour. */
export function defaultGemCut(id: string): AgentGemCut {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AGENT_GEM_CUTS[hash % AGENT_GEM_CUTS.length]!;
}
export function agentAppearanceEquals(a: AgentAppearance, b: AgentAppearance): boolean {
  if (a.paletteId !== b.paletteId) return false;
  if (!isGemAppearance(a) || !isGemAppearance(b)) return a.characterVersion === b.characterVersion;
  return agentPhoto(a) === agentPhoto(b) && a.gemStyle === b.gemStyle && a.gemCut === b.gemCut && agentGemMark(a) === agentGemMark(b) && agentGemWear(a) === agentGemWear(b);
}
/** A persisted choice, never randomize while rendering. New hires get a refined gem in a Greatstone palette and a random cut. */
export function randomAgentAppearance(pool: readonly AgentPaletteId[] = GREATSTONE_AGENT_PALETTE_IDS): GemAgentAppearance {
  return gemAppearance(pool[randomIndex(pool.length)]!, "refined", AGENT_GEM_CUTS[randomIndex(AGENT_GEM_CUTS.length)]!);
}
function randomIndex(length: number) {
  const bytes = new Uint32Array(1);
  // Rejection sampling avoids modulo bias.
  const limit = Math.floor(0x100000000 / length) * length;
  do { globalThis.crypto.getRandomValues(bytes); } while (bytes[0] >= limit);
  return bytes[0] % length;
}
/**
 * Must match migration 0280: rolling base-31 hash, modulo 17 at every step,
 * over LEGACY_AGENT_PALETTE_IDS only. Hashing over AGENT_PALETTE_IDS would
 * silently re-colour every agent that has no stored appearance.
 */
export function legacyAgentAppearance(id: string): GemAgentAppearance {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) % LEGACY_AGENT_PALETTE_IDS.length;
  return gemAppearance(LEGACY_AGENT_PALETTE_IDS[hash]!, "refined", defaultGemCut(id));
}
/**
 * Every agent shows as a gem. A stored cap-v1 look (the retired character)
 * keeps its colour and becomes a refined gem with a cut derived from the id,
 * so it never changes between renders. Nothing is rewritten in storage.
 */
export function toGemAppearance(appearance: AgentAppearance, id = "agent"): GemAgentAppearance {
  return isGemAppearance(appearance) ? appearance : gemAppearance(appearance.paletteId, "refined", defaultGemCut(id));
}
export function resolveAgentAppearance(appearance: unknown, id = "agent"): GemAgentAppearance {
  const parsed = agentAppearanceSchema.safeParse(appearance);
  return parsed.success ? toGemAppearance(parsed.data, id) : legacyAgentAppearance(id);
}
/** The gem as a picture anybody may load: for alerts, chat tools and other places without a sign-in. */
export function agentAvatarUrl(appearance: AgentAppearance, size: AgentAvatarSize = 512, scale: 1 | 2 = 1, pose: CharacterState = "rest", muted = false): string {
  const palette = muted ? "muted-dream" : appearance.paletteId;
  // Gems are drawn in 3D under gem-v2, whichever way they are stored; pictures are cached by address for a year.
  const gem = isGemAppearance(appearance) ? appearance : null;
  const version = gem && gem.gemStyle !== "flat" ? "gem-v2" : appearance.characterVersion;
  const wears = gem && agentGemWear(gem);
  const file = gem ? `${gem.gemStyle}.${gem.gemCut}.${version === "gem-v2" ? `${agentGemMark(gem)}.` : ""}${wears ? `${wears}.` : ""}${pose}` : pose;
  return `/api/agent-avatars/${version}/${palette}/${file}.png?size=${size}&scale=${scale}`;
}
/** What people see when they are signed in: the agent's photo, or its gem. */
export function agentPictureUrl(appearance: AgentAppearance): string {
  const photo = agentPhoto(appearance);
  return photo ? `/api/assets/${photo}/content` : agentAvatarUrl(appearance);
}
export function characterStateForAgent(status: string): CharacterState {
  if (status === "running") return "working";
  if (status === "error") return "confused";
  if (status === "paused") return "sleepy";
  if (status === "terminated" || status === "pending_approval") return "rest";
  return "idle";
}

/** Hydrate compact agent projections without an additional per-agent request. */
export function withAgentAppearance<T extends { id: string; appearance?: AgentAppearance | null }>(agent: T) {
  const appearance = resolveAgentAppearance(agent.appearance, agent.id);
  return { ...agent, appearance, avatarUrl: agentPictureUrl(appearance) };
}
