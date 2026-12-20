#!/usr/bin/env node
/**
 * check-mobile-bottom-bars.mjs
 *
 * Guard for phone bottom bars in `ui/src` (GRE-9403, register row 403 B).
 *
 * On phones Layout renders MobileBottomNav as a `fixed bottom-0 z-chrome`
 * bar. Any other element pinned to the bottom of the screen with `fixed` or
 * `sticky` and a static bottom offset (`bottom-0`, `bottom-px`, `bottom-6`, ...)
 * sits under that nav unless it is lifted with one of the shared phone offsets
 * part A introduced (GRE-7727):
 *
 *   max-md:bottom-(--mobile-nav-bar-offset)     a bar flush on top of the nav
 *   max-md:bottom-(--mobile-nav-content-inset)  a pill floating above the nav
 *   bottom-(--tc-composer-bottom) or the `tc-composer-dock-bottom` class
 *                                               the chat composer dock (PAP-495)
 *
 * The check fails when one class expression has a phone-visible `fixed` or
 * `sticky`, a phone-visible static bottom offset, and none of those offsets.
 * A class expression is one `className=...` attribute read as a whole (so
 * `cn("sticky", dirty ? "bottom-0" : "")` counts, comments inside it do not),
 * or any other string literal on its own (class constants, cva() variants).
 *
 * Not flagged:
 *   - `absolute` (relative to a positioned parent, not the screen);
 *   - negative offsets (`-bottom-4`);
 *   - a bottom that already reads a CSS variable (`bottom-(--toast-mobile-bottom)`),
 *     which is a deliberate placement;
 *   - tokens that only apply from `md:` up, where the nav is hidden
 *     (`md:fixed`, `md:bottom-6`), and bars hidden on phones
 *     (`max-md:hidden`, or `hidden` with an `md:flex` / `md:block` style token);
 *   - test files (`*.test.*`).
 *
 * Allow list: ALLOW names the files that may keep an unlifted bar, each with
 * its reason. The check also fails when an entry no longer matches anything,
 * so the list cannot go stale. Add a file here only for a real exception (the
 * nav itself, a modal above the nav), not to make a new bar pass.
 *
 * Usage:
 *   node scripts/check-mobile-bottom-bars.mjs          # exit 1 on a hit or a stale allow entry
 *   node scripts/check-mobile-bottom-bars.mjs --list   # also print the allowed hits
 */

import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
export const DEFAULT_SCAN_ROOT = resolve(REPO_ROOT, "ui/src");

/** Files that may keep a fixed or sticky bottom bar without the phone offset. */
export const ALLOW = [
  {
    file: "ui/src/components/MobileBottomNav.tsx",
    reason: "the phone bottom nav itself (fixed bottom-0 z-chrome)",
  },
  {
    file: "ui/src/components/ui/sheet.tsx",
    reason: 'side="bottom" sheet: a modal at z-dialog with its own overlay, above the nav',
  },
  {
    file: "ui/src/components/ServiceHoldPage.tsx",
    reason: "service hold banner at z-chrome; pre-dates the check, phone placement tracked in GRE-9407",
  },
  {
    file: "ui/src/components/RoutineSaveBar.tsx",
    reason: "sticky save bar; pre-dates the check, phone lift tracked in GRE-9407",
  },
  {
    file: "ui/src/pages/AgentDetail.tsx",
    reason: "sticky config save bar; pre-dates the check, phone lift tracked in GRE-9407",
  },
  {
    file: "ui/src/pages/PipelineSettings.tsx",
    reason: "sticky stage save bar; pre-dates the check, phone lift tracked in GRE-9407",
  },
];

// A whole class token with its variant prefixes, e.g. `max-md:fixed`.
const POSITION_RE = /(?<![\w:.-])(?:[\w[\]&>*=-]+:)*(?:fixed|sticky)(?![\w-])/g;
// `bottom-0`, `bottom-px`, `bottom-6`, `bottom-0.5`; not `-bottom-4`, not
// `bottom-1/2`, not `bottom-(--var)`, not `slide-in-from-bottom-2`.
const STATIC_BOTTOM_RE = /(?<![\w:.-])(?:[\w[\]&>*=-]+:)*bottom-(?:px|\d+(?:\.\d+)?)(?![\w./-])/g;
export const OFFSET_RE =
  /(?<![\w:.-])(?:[\w[\]&>*=-]+:)*bottom-\(--(?:mobile-nav-bar-offset|mobile-nav-content-inset|tc-composer-bottom)\)|(?<![\w-])tc-composer-dock-bottom(?![\w-])/;
// Hidden on phones: `max-md:hidden`, or `hidden` plus a display token from md up.
const PHONE_HIDDEN_RE = /(?<![\w:-])max-md:hidden(?![\w-])/;
const BASE_HIDDEN_RE = /(?<![\w:-])hidden(?![\w-])/;
const DESKTOP_DISPLAY_RE = /(?<![\w:-])(?:md|lg|xl|2xl):(?:block|flex|grid|inline|inline-block|inline-flex|contents|table)(?![\w-])/;
// Variants that only apply where the nav is hidden (MobileBottomNav is md:hidden).
const DESKTOP_VARIANTS = new Set(["md", "lg", "xl", "2xl", "print"]);

/** Tokens matched by `re` whose variants still apply on a phone. */
function phoneTokens(text, re) {
  const out = [];
  for (const [token] of text.matchAll(re)) {
    const variants = token.split(":").slice(0, -1);
    if (variants.some((v) => DESKTOP_VARIANTS.has(v))) continue;
    out.push(token);
  }
  return out;
}

/**
 * Read a string literal starting at src[i] (the opening quote). Returns the
 * index after the closing quote and the literal's text; `${}` holes in a
 * template contribute the literals inside them. A `"` or `'` string that
 * reaches a newline is unterminated (an apostrophe in JSX text) and is marked.
 */
function readString(src, i) {
  const quote = src[i];
  let text = "";
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === "\\") {
      text += " ";
      j += 2;
      continue;
    }
    if (ch === quote) return { end: j + 1, text, terminated: true };
    if (quote === "`" && ch === "$" && src[j + 1] === "{") {
      const hole = readBraces(src, j + 1);
      text += ` ${hole.text} `;
      j = hole.end;
      continue;
    }
    if (quote !== "`" && ch === "\n") return { end: j, text, terminated: false };
    text += ch;
    j += 1;
  }
  return { end: j, text, terminated: false };
}

/**
 * Read a `{...}` expression starting at src[i]. Collects the string literals
 * inside it (comments skipped) so a `cn(...)` call is read as one class list.
 */
function readBraces(src, i) {
  let depth = 0;
  let text = "";
  let j = i;
  while (j < src.length) {
    const ch = src[j];
    const next = src[j + 1];
    if (ch === "/" && next === "/") {
      const nl = src.indexOf("\n", j);
      j = nl === -1 ? src.length : nl;
      continue;
    }
    if (ch === "/" && next === "*") {
      const close = src.indexOf("*/", j + 2);
      j = close === -1 ? src.length : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const s = readString(src, j);
      text += ` ${s.text} `;
      j = s.end;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return { end: j + 1, text };
    }
    j += 1;
  }
  return { end: j, text };
}

function lineOf(src, idx) {
  let line = 1;
  for (let i = 0; i < idx; i += 1) if (src.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * Every class expression in a source file: each `className=` attribute as a
 * whole, then every other string literal on its own. Returns [{ text, line }].
 */
export function classExpressions(src) {
  const out = [];
  const spans = [];
  const attrRe = /\bclassName\s*=\s*/g;
  let m;
  while ((m = attrRe.exec(src))) {
    const start = m.index + m[0].length;
    const ch = src[start];
    let read;
    if (ch === '"' || ch === "'" || ch === "`") read = readString(src, start);
    else if (ch === "{") read = readBraces(src, start);
    else continue;
    out.push({ text: read.text, line: lineOf(src, m.index) });
    spans.push([m.index, read.end]);
    attrRe.lastIndex = read.end;
  }

  let i = 0;
  let span = 0;
  while (i < src.length) {
    if (span < spans.length && i >= spans[span][0]) {
      i = Math.max(i, spans[span][1]);
      span += 1;
      continue;
    }
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      const nl = src.indexOf("\n", i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (ch === "/" && next === "*") {
      const close = src.indexOf("*/", i + 2);
      i = close === -1 ? src.length : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const s = readString(src, i);
      if (s.terminated) out.push({ text: s.text, line: lineOf(src, i) });
      i = s.end;
      continue;
    }
    i += 1;
  }
  return out;
}

/**
 * Fixed or sticky bottom bars in one file's source that have no phone offset.
 * Returns [{ line, classes }] where classes names the offending tokens.
 */
export function findBars(src) {
  const hits = [];
  for (const { text, line } of classExpressions(src)) {
    const positions = phoneTokens(text, POSITION_RE);
    if (positions.length === 0) continue;
    const bottoms = phoneTokens(text, STATIC_BOTTOM_RE);
    if (bottoms.length === 0) continue;
    if (OFFSET_RE.test(text)) continue;
    if (PHONE_HIDDEN_RE.test(text)) continue;
    if (BASE_HIDDEN_RE.test(text) && DESKTOP_DISPLAY_RE.test(text)) continue;
    hits.push({ line, classes: `${positions[0]} ${bottoms[0]}` });
  }
  return hits;
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(p);
  }
}

/** Hits per file under scanRoot. Keys are repo-relative POSIX paths. */
export function scan(scanRoot = DEFAULT_SCAN_ROOT, repoRoot = REPO_ROOT) {
  const files = [];
  walk(scanRoot, files);
  files.sort();
  const result = {};
  for (const file of files) {
    const hits = findBars(readFileSync(file, "utf8"));
    if (hits.length === 0) continue;
    result[relative(repoRoot, file).split("\\").join("/")] = hits;
  }
  return result;
}

export function run({
  argv = process.argv.slice(2),
  scanRoot = DEFAULT_SCAN_ROOT,
  repoRoot = REPO_ROOT,
  allow = ALLOW,
  log = console.log,
} = {}) {
  const current = scan(scanRoot, repoRoot);
  const allowed = new Map(allow.map((a) => [a.file, a.reason]));
  const failures = [];
  const allowedHits = [];
  for (const [file, hits] of Object.entries(current)) {
    if (allowed.has(file)) allowedHits.push({ file, hits, reason: allowed.get(file) });
    else failures.push({ file, hits });
  }
  const stale = [...allowed.keys()].filter((file) => !current[file]);

  log("check-mobile-bottom-bars summary");
  log(`  Fixed/sticky bottom bars without the phone offset: ${failures.length} file(s)`);
  log(`  Allowed with a reason:                             ${allowedHits.length} file(s)`);

  if (argv.includes("--list")) {
    for (const a of allowedHits) {
      for (const h of a.hits) log(`  allowed  ${a.file}:${h.line}  ${h.classes}  (${a.reason})`);
    }
  }

  if (failures.length > 0) {
    log("\nThese bars sit under the phone bottom nav (MobileBottomNav, z-chrome):\n");
    for (const f of failures) {
      for (const h of f.hits) log(`  ${f.file}:${h.line}  ${h.classes}`);
    }
    log("\nLift the bar above the nav on phones with the shared offset (GRE-7727):");
    log("  a bar flush on the nav:   max-md:bottom-(--mobile-nav-bar-offset)");
    log("  a pill floating above it: max-md:bottom-(--mobile-nav-content-inset)");
    log("or hide it on phones (max-md:hidden). A real exception (a modal above the nav)");
    log("goes in ALLOW in scripts/check-mobile-bottom-bars.mjs with its reason.");
  }

  if (stale.length > 0) {
    log("\nALLOW entries that no longer match a bar; remove them from scripts/check-mobile-bottom-bars.mjs:");
    for (const file of stale) log(`  ${file}`);
  }

  if (failures.length === 0 && stale.length === 0) {
    log("\nEvery fixed or sticky bottom bar is lifted above the phone nav or allowed with a reason.");
    return 0;
  }
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run();
}
