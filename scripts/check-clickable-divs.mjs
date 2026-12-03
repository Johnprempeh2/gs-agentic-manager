#!/usr/bin/env node
/**
 * check-clickable-divs.mjs
 *
 * Ratchet check for `<div onClick>` elements in `ui/src` that have no keyboard
 * path. A div with an `onClick` handler and none of `role`, `tabIndex`,
 * `onKeyDown`, `onKeyUp` or `onKeyPress` is skipped by Tab and ignores Enter
 * and Space, so keyboard users cannot reach it (GRE-7059). New code should
 * render a `<button>`, or give the div `role="button"`, `tabIndex={0}` and an
 * Enter/Space handler (see `ui/src/lib/keyboard-activation.ts`).
 *
 * Not counted:
 *   - wrappers whose handler only stops the event (`onClick={(e) => e.stopPropagation()}`),
 *     because they are not controls;
 *   - divs that spread props (`{...rest}`), because the spread may carry the
 *     keyboard attributes and the scanner cannot tell;
 *   - test files (`*.test.*`).
 *
 * There are a few dozen of these today, so the check does not demand zero.
 * It compares each file's count with the saved baseline in
 * `scripts/check-clickable-divs.baseline.json`:
 *
 *   - count went UP   → fail, naming the file and the lines that need a keyboard path.
 *   - count is SAME   → pass.
 *   - count went DOWN → pass; run `--update` to lower the saved count so the
 *                       file cannot creep back up.
 *
 * A file that is not in the baseline has a saved count of 0.
 *
 * Usage:
 *   node scripts/check-clickable-divs.mjs           # check (exit 1 on growth)
 *   node scripts/check-clickable-divs.mjs --update  # lower saved counts only
 *   node scripts/check-clickable-divs.mjs --init    # write the first baseline (refuses if one exists)
 *
 * `--update` never raises a saved count. Raising one means editing the
 * baseline by hand, which a reviewer sees in the diff.
 */

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
export const DEFAULT_SCAN_ROOT = resolve(REPO_ROOT, "ui/src");
export const DEFAULT_BASELINE_PATH = resolve(__dirname, "check-clickable-divs.baseline.json");

const KEYBOARD_ATTR_RE = /(?<![\w.])(?:role|tabIndex|onKeyDown|onKeyUp|onKeyPress)\s*=/;
const ON_CLICK_RE = /(?<![\w.])onClick\s*=/;
const SPREAD_RE = /\{\s*\.\.\./;
// `(e) => e.stopPropagation()`, `e => { e.preventDefault(); e.stopPropagation(); }`
const STOP_ONLY_RE =
  /^\s*\(?\s*\w*\s*\)?\s*=>\s*\{?\s*(?:\w+\.(?:stopPropagation|preventDefault)\(\)\s*;?\s*)+\}?\s*$/;

/**
 * Walk from the character after `<div` to the `>` that closes the opening
 * tag, skipping JSX expressions (`{...}`) and string literals. Returns the end
 * index (exclusive of `>`), or -1 if the tag never closes.
 */
function findOpeningTagEnd(src, start) {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (depth === 0 && (ch === '"' || ch === "'")) {
      i = skipString(src, i, ch);
      continue;
    }
    if (depth > 0 && (ch === '"' || ch === "'" || ch === "`")) {
      i = skipString(src, i, ch);
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ">" && depth === 0) return i;
    else if (ch === "<" && depth === 0) return -1; // malformed; bail out
  }
  return -1;
}

function skipString(src, start, quote) {
  for (let i = start + 1; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
      continue;
    }
    if (src[i] === quote) return i;
  }
  return src.length;
}

/**
 * The tag's attributes with every JSX expression emptied (`onClick={() => x}`
 * becomes `onClick={}`), so attribute-name tests do not see an `onClick` or
 * `role` that belongs to a nested element such as `title={<span onClick />}`.
 */
function topLevelAttrs(attrs) {
  let out = "";
  let depth = 0;
  for (let i = 0; i < attrs.length; i++) {
    const ch = attrs[i];
    if (depth > 0 && (ch === '"' || ch === "'" || ch === "`")) {
      i = skipString(attrs, i, ch);
      continue;
    }
    if (ch === "{") {
      if (depth === 0) out += "{";
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) out += "}";
    } else if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

/** The text inside the braces of `onClick={...}` within one tag's attributes. */
function onClickExpression(attrs) {
  const m = ON_CLICK_RE.exec(attrs);
  if (!m) return null;
  let i = m.index + m[0].length;
  while (i < attrs.length && /\s/.test(attrs[i])) i++;
  if (attrs[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < attrs.length; j++) {
    const ch = attrs[j];
    if (ch === '"' || ch === "'" || ch === "`") {
      j = skipString(attrs, j, ch);
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return attrs.slice(i + 1, j);
    }
  }
  return null;
}

function lineAt(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src[i] === "\n") line++;
  return line;
}

/**
 * Line numbers of `<div onClick>` elements in `content` that have no keyboard
 * path and are not stopPropagation-only wrappers or prop spreads.
 */
export function findBareClickableDivs(content) {
  const lines = [];
  const tagRe = /<div(?=[\s/>])/g;
  let m;
  while ((m = tagRe.exec(content)) !== null) {
    const attrStart = m.index + m[0].length;
    const end = findOpeningTagEnd(content, attrStart);
    if (end === -1) continue;
    const attrs = content.slice(attrStart, end);
    const names = topLevelAttrs(attrs);
    if (!ON_CLICK_RE.test(names)) continue;
    if (KEYBOARD_ATTR_RE.test(names)) continue;
    if (SPREAD_RE.test(attrs)) continue;
    const expr = onClickExpression(attrs);
    if (expr !== null && STOP_ONLY_RE.test(expr)) continue;
    lines.push(lineAt(content, m.index));
  }
  return lines;
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(tsx|jsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(p);
  }
}

/**
 * Current findings. Keys are repo-relative POSIX paths; values are the line
 * numbers of bare clickable divs in that file.
 */
export function scan(scanRoot = DEFAULT_SCAN_ROOT, repoRoot = REPO_ROOT) {
  const files = [];
  walk(scanRoot, files);
  files.sort();
  const result = {};
  for (const file of files) {
    const lines = findBareClickableDivs(readFileSync(file, "utf8"));
    if (lines.length === 0) continue;
    result[relative(repoRoot, file).split("\\").join("/")] = lines;
  }
  return result;
}

/** Per-file counts, the shape saved in the baseline. */
export function toCounts(findings) {
  return sortKeys(Object.fromEntries(Object.entries(findings).map(([file, lines]) => [file, lines.length])));
}

/**
 * Compare current counts with the baseline.
 * Returns { increased: [{ file, before, after, lines }], decreased: [{ file, before, after }] }.
 */
export function compare(baseline, findings) {
  const increased = [];
  const decreased = [];
  const files = new Set([...Object.keys(baseline), ...Object.keys(findings)]);
  for (const file of [...files].sort()) {
    const before = baseline[file] ?? 0;
    const lines = findings[file] ?? [];
    const after = lines.length;
    if (after > before) increased.push({ file, before, after, lines });
    else if (after < before) decreased.push({ file, before, after });
  }
  return { increased, decreased };
}

/**
 * Lower-only baseline update: files whose count went down (or that are gone)
 * take their current count; files whose count went up keep the saved count.
 */
export function lowerBaseline(baseline, current) {
  const next = {};
  for (const [file, saved] of Object.entries(baseline)) {
    const now = current[file];
    if (!now) continue;
    next[file] = Math.min(now, saved);
  }
  return sortKeys(next);
}

function sortKeys(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function readBaseline(path = DEFAULT_BASELINE_PATH) {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeBaseline(baseline, path = DEFAULT_BASELINE_PATH) {
  writeFileSync(path, JSON.stringify(baseline, null, 2) + "\n");
}

export function run({
  argv = process.argv.slice(2),
  scanRoot = DEFAULT_SCAN_ROOT,
  repoRoot = REPO_ROOT,
  baselinePath = DEFAULT_BASELINE_PATH,
  log = console.log,
} = {}) {
  const baseline = readBaseline(baselinePath);
  const findings = scan(scanRoot, repoRoot);
  const current = toCounts(findings);
  const { increased, decreased } = compare(baseline, findings);

  if (argv.includes("--init")) {
    if (existsSync(baselinePath)) {
      log("check-clickable-divs: baseline already exists; use --update to lower it.");
      return 1;
    }
    writeBaseline(current, baselinePath);
    log(`check-clickable-divs: wrote baseline for ${Object.keys(current).length} file(s).`);
    return 0;
  }

  if (argv.includes("--update")) {
    writeBaseline(lowerBaseline(baseline, current), baselinePath);
    log(`check-clickable-divs: lowered ${decreased.length} file(s) in the baseline.`);
    if (increased.length > 0) {
      log(`  ${increased.length} file(s) went up and were NOT raised; the check still fails for them.`);
    }
    return 0;
  }

  log("check-clickable-divs summary");
  const now = Object.values(current).reduce((sum, n) => sum + n, 0);
  log(`  Clickable divs without a keyboard path now: ${now}`);
  log(`  Files with more than saved: ${increased.length}`);
  log(`  Files with fewer than saved: ${decreased.length}`);

  if (decreased.length > 0) {
    log("\nFewer clickable divs without a keyboard path (good). Lower the saved counts with:");
    log("  node scripts/check-clickable-divs.mjs --update");
    for (const d of decreased) log(`  ${d.file}: ${d.before} → ${d.after}`);
  }

  if (increased.length > 0) {
    log(
      "\nMore <div onClick> without a keyboard path than the saved count. Render a <button>, or add" +
        ' role="button", tabIndex={0} and onKeyDown={activateOnEnterOrSpace(handler)} (ui/src/lib/keyboard-activation.ts):\n',
    );
    for (const inc of increased) {
      log(`  ${inc.file}: ${inc.before} → ${inc.after}`);
      for (const line of inc.lines) log(`    ${inc.file}:${line}`);
    }
    return 1;
  }

  log("\nNo file has more clickable divs without a keyboard path than its saved count.");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run();
}
