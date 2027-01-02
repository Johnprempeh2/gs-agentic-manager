import type { AgentAvatarSize, AgentGemCut, AgentGemStyle, CharacterState, Gem1AgentAppearance } from "./agent-appearance.js";
import { CAP_V1_COLORS } from "./cliplab/palette-tokens.js";

/**
 * Gem avatars (gem-v1): each agent is a cut gem with a face. Drawn as plain
 * SVG with fixed colours, so the server can rasterise it once and the same
 * PNG reads on light and dark pages. The palette colours are the cap-v1
 * tokens, so an agent keeps its colour when it switches to a gem.
 */

type Point = readonly [number, number];
type Facet = { p: Point[]; l: number };
type Geometry = { P: Point[]; facets: Facet[]; T: Point[] | null; fy: number };
type Mood = "rest" | "thinking" | "working" | "success" | "sleepy" | "worried";
type Fill = "gradient" | "glass" | "obsidian" | "flat";
type Face = "cute" | "refined" | "eyes" | "glow";
type Props = "colour" | "subtle" | "glow";
interface Style { fill: Fill; face: Face; props: Props; outline: number; twinkle: boolean; shadow: boolean; badge?: boolean }

export const GEM_STYLE_SPECS: Record<AgentGemStyle, Style> = {
  playful: { fill: "gradient", face: "cute", props: "colour", outline: 2.6, twinkle: true, shadow: true },
  refined: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  glass: { fill: "glass", face: "eyes", props: "subtle", outline: 1.4, twinkle: true, shadow: true },
  // Drawn flat, for places without the traced stones, these eight are plain gems.
  candy: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  tiger: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  fizz: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  metal: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  marble: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  opal: { fill: "glass", face: "refined", props: "subtle", outline: 1.4, twinkle: true, shadow: true },
  agate: { fill: "gradient", face: "refined", props: "subtle", outline: 1.6, twinkle: true, shadow: true },
  galaxy: { fill: "obsidian", face: "glow", props: "glow", outline: 0, twinkle: false, shadow: true },
  obsidian: { fill: "obsidian", face: "glow", props: "glow", outline: 0, twinkle: false, shadow: true },
  lava: { fill: "obsidian", face: "glow", props: "glow", outline: 0, twinkle: false, shadow: true },
  flat: { fill: "flat", face: "refined", props: "subtle", outline: 0, twinkle: false, shadow: false },
  badge: { fill: "gradient", face: "refined", props: "subtle", outline: 1.4, twinkle: true, shadow: false, badge: true },
};

const SHADOW = "rgba(0,0,0,0.22)";
const TWINKLE = "#ffffff";
const TWINKLE_EDGE = "rgba(0,0,0,0.28)";
const SUBTLE = "#8f928b";
const COIN = "#2a2a2a";
const INK = "#211c2b";
const BLUSH = "#ff6f91";

const f = (n: number) => n.toFixed(1);
const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export function mixHex(a: string, b: string, t: number) {
  const x = rgb(a), y = rgb(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("");
}
const lum = (h: string) => { const [r, g, b] = rgb(h); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const path = (P: readonly Point[]) => "M" + P.map(p => `${f(p[0])} ${f(p[1])}`).join(" L") + "Z";

/** Mood for each app character state. */
export function gemMood(state: CharacterState): Mood {
  if (state === "thinking") return "thinking";
  if (state === "confused") return "worried";
  if (state === "working" || state === "loading") return "working";
  if (state === "success") return "success";
  if (state === "sleepy") return "sleepy";
  return "rest";
}

function ring(cut: AgentGemCut): Point[] {
  const P: Point[] = [];
  const poly = (n: number, rx: number, ry: number, rot = 0, cy = 53) => {
    for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2; P.push([50 + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
  };
  if (cut === "round") poly(8, 37, 36, Math.PI / 8);
  else if (cut === "oval") poly(8, 30, 39, Math.PI / 8);
  else if (cut === "hexagon") poly(6, 38, 37, 0);
  else if (cut === "emerald") { const x0 = 16, x1 = 84, y0 = 20, y1 = 86, c = 13; P.push([x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]); }
  else if (cut === "cushion") {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12, c = Math.cos(a), s = Math.sin(a);
      const k = 1 / Math.pow(Math.pow(Math.abs(c), 3.2) + Math.pow(Math.abs(s), 3.2), 1 / 3.2);
      P.push([50 + c * k * 35, 53 + s * k * 34]);
    }
  } else if (cut === "heart") {
    for (let i = 0; i < 12; i++) {
      const t = (i / 12) * Math.PI * 2, x = 16 * Math.pow(Math.sin(t), 3);
      const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      P.push([50 + x * 2.35, 49 - y * 2.35]);
    }
  }
  return P;
}

function geometry(cut: AgentGemCut): Geometry {
  if (cut === "brilliant") {
    return {
      P: [[32, 18], [68, 18], [86, 40], [50, 90], [14, 40]], T: null, fy: 50,
      facets: [
        { p: [[32, 18], [41, 40], [14, 40]], l: 0.8 }, { p: [[32, 18], [50, 18], [41, 40]], l: 0.5 }, { p: [[50, 18], [68, 18], [59, 40]], l: 0.2 },
        { p: [[68, 18], [86, 40], [59, 40]], l: -0.4 }, { p: [[41, 40], [50, 18], [59, 40]], l: 0.35 }, { p: [[14, 40], [41, 40], [50, 90]], l: 0.45 },
        { p: [[41, 40], [59, 40], [50, 90]], l: 0.05 }, { p: [[59, 40], [86, 40], [50, 90]], l: -0.7 },
      ],
    };
  }
  const P = ring(cut), cx = 50, cy = cut === "heart" ? 50 : 53;
  const T = P.map(([x, y]) => [cx + (x - cx) * 0.56, cy - 3 + (y - cy) * 0.56] as Point);
  const facets = P.map((p, i) => {
    const q = P[(i + 1) % P.length]!, mx = (p[0] + q[0]) / 2 - cx, my = (p[1] + q[1]) / 2 - cy, len = Math.hypot(mx, my) || 1;
    return { p: [p, q, T[(i + 1) % P.length]!, T[i]!], l: (-mx * 0.6 - my * 0.8) / len };
  });
  return { P, facets, T, fy: cy + 2 };
}

export function star(x: number, y: number, r: number, fill: string, edge?: string) {
  return `<path d="M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r}Z" fill="${fill}"${edge ? ` stroke="${edge}" stroke-width="0.6"` : ""}/>`;
}

export function props(mood: Mood, small: boolean, S: Style, bright: string) {
  if (small || mood === "rest" || mood === "working" || mood === "worried") return "";
  const c = S.props === "colour" ? { q: "#ffc857", z: "#b197fc", s: TWINKLE } : S.props === "glow" ? { q: bright, z: bright, s: bright } : { q: SUBTLE, z: SUBTLE, s: SUBTLE };
  const edge = c.s === TWINKLE ? TWINKLE_EDGE : undefined;
  if (mood === "thinking") {
    return S.props === "colour"
      ? `<path d="M81 17 Q81 12 86 12 Q91 12 91 16.5 Q91 19.5 87.5 21 Q86 21.8 86 24" fill="none" stroke="${c.q}" stroke-width="3" stroke-linecap="round"/><circle cx="86" cy="28.5" r="1.8" fill="${c.q}"/>`
      : `<g fill="${c.q}"><circle cx="78" cy="22" r="2.4"/><circle cx="85" cy="22" r="2.4"/><circle cx="92" cy="22" r="2.4"/></g>`;
  }
  if (mood === "success") return star(16, 26, 4.5, c.s, edge) + star(86, 68, 3.5, c.s, edge);
  if (mood === "sleepy") return `<path d="M76 24 h6 l-6 7 h6" fill="none" stroke="${c.z}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M85 15 h4 l-4 5 h4" fill="none" stroke="${c.z}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/>`;
  return "";
}

function face(x: number, y: number, small: boolean, mood: Mood, S: Style, bright: string, k: number) {
  const glow = S.face === "glow", cute = S.face === "cute", eyesOnly = S.face === "eyes";
  const ink = glow ? bright : INK, ex = (eyesOnly ? 10 : 11.5) * k, sw = small ? 4 : cute ? 2.4 : 1.9;
  let s = "";
  if (cute && !small) s += `<ellipse cx="${f(x - ex - 7)}" cy="${f(y + 8)}" rx="5" ry="3" fill="${BLUSH}" opacity="0.5"/><ellipse cx="${f(x + ex + 7)}" cy="${f(y + 8)}" rx="5" ry="3" fill="${BLUSH}" opacity="0.5"/>`;
  const rx = small ? 5.6 : cute ? 4.75 : eyesOnly ? 3.4 : 3.7, ry = small ? 6.4 : cute ? 5.4 : eyesOnly ? 6.4 : 4.5;
  const eye = (cx: number, cy: number, dx = 0, dy = 0) => {
    const ox = cx + dx * 0.6, oy = cy + dy * 0.6;
    let e = "";
    if (glow && !small) e += `<ellipse cx="${f(ox)}" cy="${f(oy)}" rx="${f(rx + 3.2)}" ry="${f(ry + 3.2)}" fill="${bright}" opacity="0.22"/>`;
    e += `<ellipse cx="${f(ox)}" cy="${f(oy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${ink}"/>`;
    if (!small && !glow) {
      e += `<circle cx="${f(cx + 1.5 + dx)}" cy="${f(cy - (eyesOnly ? 2.8 : 1.8) + dy)}" r="${cute ? 1.9 : 1.3}" fill="#fff"/>`;
      if (cute) e += `<circle cx="${f(cx - 1.6 + dx)}" cy="${f(cy + 2.1 + dy)}" r="0.9" fill="#fff"/>`;
    }
    if (glow && !small) e += `<ellipse cx="${f(ox)}" cy="${f(oy - 1)}" rx="${f(rx * 0.45)}" ry="${f(ry * 0.4)}" fill="#fff" opacity="0.7"/>`;
    return e;
  };
  const arc = (cx: number, cy: number, up: boolean) =>
    `<path d="M${f(cx - 4.5)} ${f(cy + (up ? 2 : -1))} Q${f(cx)} ${f(cy + (up ? -4 : 4))} ${f(cx + 4.5)} ${f(cy + (up ? 2 : -1))}" fill="none" stroke="${ink}" stroke-width="${small ? 4 : cute ? 2.6 : 2.2}" stroke-linecap="round"/>`;
  const line = (x1: number, x2: number, yy: number, w: number) => `<path d="M${f(x1)} ${f(yy)} H${f(x2)}" stroke="${ink}" stroke-width="${w}" stroke-linecap="round"/>`;
  const mouth = !eyesOnly && !small;
  if (mood === "thinking") {
    s += eye(x - ex, y - 1, 1.4, -1.4) + eye(x + ex, y - 1, 1.4, -1.4);
    if (mouth) s += cute ? `<ellipse cx="${f(x + 1)}" cy="${f(y + 9)}" rx="2.2" ry="2.6" fill="${ink}"/>` : line(x - 2, x + 3, y + 9, sw);
  } else if (mood === "working") {
    s += line(x - ex - 4, x - ex + 4, y, small ? 5 : cute ? 3.4 : 2.8) + line(x + ex - 4, x + ex + 4, y, small ? 5 : cute ? 3.4 : 2.8);
    if (mouth) s += line(x - 3, x + 3, y + 9, sw);
  } else if (mood === "success") {
    s += arc(x - ex, y, true) + arc(x + ex, y, true);
    if (mouth) s += cute ? `<path d="M${f(x - 5)} ${f(y + 6)} Q${f(x)} ${f(y + 13)} ${f(x + 5)} ${f(y + 6)}Z" fill="${ink}"/>`
      : `<path d="M${f(x - 4.5)} ${f(y + 7)} Q${f(x)} ${f(y + 12)} ${f(x + 4.5)} ${f(y + 7)}" fill="none" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round"/>`;
  } else if (mood === "sleepy") {
    s += arc(x - ex, y, false) + arc(x + ex, y, false);
    if (mouth && cute) s += `<ellipse cx="${f(x)}" cy="${f(y + 9)}" rx="2" ry="1.4" fill="${ink}"/>`;
  } else if (mood === "worried") {
    const stroke = (d: string) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round"/>`;
    s += eye(x - ex, y + 0.8) + eye(x + ex, y + 0.8);
    if (!small) s += stroke(`M${f(x - ex - 4.6)} ${f(y - 6)} L${f(x - ex + 3.4)} ${f(y - 9)}`) + stroke(`M${f(x + ex + 4.6)} ${f(y - 6)} L${f(x + ex - 3.4)} ${f(y - 9)}`);
    if (mouth) s += stroke(`M${f(x - 3.9)} ${f(y + 10.4)} Q${f(x)} ${f(y + 6.6)} ${f(x + 3.9)} ${f(y + 10.4)}`);
  } else {
    s += eye(x - ex, y) + eye(x + ex, y);
    if (mouth) { const w = cute ? 4 : 3.5; s += `<path d="M${f(x - w)} ${f(y + 7)} Q${f(x)} ${f(y + (cute ? 11 : 10))} ${f(x + w)} ${f(y + 7)}" fill="none" stroke="${ink}" stroke-width="${sw}" stroke-linecap="round"/>`; }
  }
  return s;
}

export interface GemSvgOptions {
  /** Prefix for gradient and clip ids, so several inline gems on one page never share them. */
  idPrefix?: string;
  /**
   * Inline use in the app: the face moves by the CSS variables `--gem-gx` and
   * `--gem-gy` and the body tilts by `--gem-tilt`, set on any ancestor. The
   * server's rasterised PNG leaves them out.
   */
  live?: boolean;
}

/** A gem avatar as a standalone SVG document, `size * scale` pixels square. */
export function renderGemSvg(appearance: Gem1AgentAppearance, size: AgentAvatarSize, scale: 1 | 2 = 1, state: CharacterState = "rest", muted = false, options: GemSvgOptions = {}): string {
  const fillId = `${options.idPrefix ?? "gem"}-fill`, clipId = `${options.idPrefix ?? "gem"}-clip`;
  const colors = (CAP_V1_COLORS as Record<string, { a: string; b: string }>)[muted ? "muted-dream" : appearance.paletteId] ?? CAP_V1_COLORS["gs-lime"];
  const { a, b } = colors;
  const bright = lum(a) >= lum(b) ? a : b;
  const S = GEM_STYLE_SPECS[appearance.gemStyle] ?? GEM_STYLE_SPECS.refined;
  const cut = appearance.gemCut;
  const mood = gemMood(state);
  const small = size <= 24;
  const G = geometry(cut);
  const edge = mixHex(mixHex(a, b, 0.6), "#1c1c1c", 0.45);
  let defs = "", body = "";
  if (S.fill === "gradient") defs += `<linearGradient id="${fillId}" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  if (S.fill === "glass") defs += `<linearGradient id="${fillId}" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="${mixHex(a, "#ffffff", 0.35)}"/><stop offset="1" stop-color="${mixHex(b, "#ffffff", 0.15)}"/></linearGradient>`;
  if (S.fill === "obsidian") defs += `<linearGradient id="${fillId}" x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stop-color="#4a4a4a"/><stop offset="1" stop-color="#1e1e1e"/></linearGradient>`;
  defs += `<clipPath id="${clipId}"><path d="${path(G.P)}"/></clipPath>`;
  body += S.fill === "flat" ? `<path d="${path(G.P)}" fill="${mixHex(a, b, 0.5)}"/>` : `<path d="${path(G.P)}" fill="url(#${fillId})"${S.fill === "glass" ? ' fill-opacity="0.9"' : ""}/>`;
  if (!small || S.fill === "flat") {
    body += `<g clip-path="url(#${clipId})">`;
    for (const F of G.facets) {
      const d = path(F.p);
      if (S.fill === "flat") {
        const col = F.l > 0 ? mixHex(mixHex(a, b, 0.35), "#ffffff", F.l * 0.28) : mixHex(mixHex(a, b, 0.65), "#000000", -F.l * 0.22);
        body += `<path d="${d}" fill="${col}" stroke="${col}" stroke-width="0.6" stroke-linejoin="round"/>`;
      } else if (S.fill === "obsidian") {
        body += `<path d="${d}" fill="${F.l > 0 ? "#ffffff" : "#000000"}" fill-opacity="${f(Math.abs(F.l) * (F.l > 0 ? 0.09 : 0.25))}" stroke="${bright}" stroke-opacity="0.55" stroke-width="1.1" stroke-linejoin="round"/>`;
      } else {
        const glass = S.fill === "glass";
        const fill = F.l > 0 ? `fill="#fff" fill-opacity="${f(F.l * (glass ? 0.38 : 0.3))}"` : `fill="#000" fill-opacity="${f(-F.l * (glass ? 0.08 : 0.14))}"`;
        body += `<path d="${d}" ${fill} stroke="${glass ? "#ffffff" : edge}" stroke-opacity="${glass ? 0.55 : 0.35}" stroke-width="1.1" stroke-linejoin="round"/>`;
      }
    }
    if (G.T) {
      if (S.fill === "flat") body += `<path d="${path(G.T)}" fill="${mixHex(mixHex(a, b, 0.4), "#ffffff", 0.12)}"/>`;
      else if (S.fill === "obsidian") body += `<path d="${path(G.T)}" fill="#ffffff" fill-opacity="0.04" stroke="${bright}" stroke-opacity="0.7" stroke-width="1.2" stroke-linejoin="round"/>`;
      else body += `<path d="${path(G.T)}" fill="#fff" fill-opacity="0.14" stroke="#fff" stroke-opacity="0.4" stroke-width="1.2" stroke-linejoin="round"/>`;
    }
    if (S.fill === "glass") body += `<path d="M0 34 L46 0 L58 0 L0 46Z" fill="#fff" fill-opacity="0.4"/><path d="M0 52 L68 0 L72 0 L0 55Z" fill="#fff" fill-opacity="0.3"/>`;
    body += `</g>`;
  }
  const sw = small ? Math.max(S.outline * 2, 0) : S.outline;
  if (S.fill === "obsidian") body += `<path d="${path(G.P)}" fill="none" stroke="${bright}" stroke-width="${small ? 4.5 : 2}" stroke-linejoin="round"/>`;
  else if (sw) body += `<path d="${path(G.P)}" fill="none" stroke="${S.fill === "glass" ? mixHex(b, "#1c1c1c", 0.25) : edge}" stroke-width="${sw}" stroke-linejoin="round"/>`;
  const drawnFace = face(50, small ? G.fy - 1 : G.fy, small, mood, S, bright, cut === "oval" ? 0.9 : 1);
  body += options.live ? `<g style="transform:translate(var(--gem-gx,0px),var(--gem-gy,0px));transition:transform .2s ease-out">${drawnFace}</g>` : drawnFace;
  if (options.live) body = `<g style="transform-origin:50px 60px;transform:rotate(var(--gem-tilt,0deg));transition:transform .3s ease-out">${body}</g>`;
  let out = "";
  if (S.badge) {
    out += `<circle cx="50" cy="50" r="48" fill="${COIN}"/><circle cx="50" cy="50" r="${small ? 44 : 45.5}" fill="none" stroke="${bright}" stroke-width="${small ? 5 : 1.8}" stroke-opacity="${small ? 0.9 : 0.75}"/>`;
    out += `<g transform="translate(50 51) scale(${small ? 0.78 : 0.72}) translate(-50 -53)">${body}</g>`;
  } else {
    if (S.shadow && !small) out += `<ellipse cx="50" cy="95" rx="24" ry="3.2" fill="${SHADOW}"/>`;
    out += body;
  }
  if (S.twinkle && !small && mood !== "sleepy") {
    const x = S.badge ? 73 : cut === "brilliant" ? 78 : 80, y = S.badge ? 24 : cut === "heart" ? 18 : 16;
    out += star(x, y, size >= 64 ? (S.badge ? 4.5 : 6) : 4.5, TWINKLE, TWINKLE_EDGE);
  }
  out += props(mood, small, S, bright);
  const px = size * scale;
  // Inline, the wrapping element carries the accessible name; a <title> would also show as a tooltip.
  const head = options.live ? `aria-hidden="true" focusable="false">` : `role="img"><title>Agent: ${cut} gem</title>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 100 100" ${head}<defs>${defs}</defs>${out}</svg>`;
}
