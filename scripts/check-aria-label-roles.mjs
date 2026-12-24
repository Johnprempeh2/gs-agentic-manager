#!/usr/bin/env node
/**
 * check-aria-label-roles.mjs
 *
 * Guard for `aria-label` on a plain `<span>` or `<div>` in `ui/src`
 * (GRE-9808, register row 560 B).
 *
 * A span or div with no `role` is a generic element, and ARIA forbids naming
 * a generic element. Screen readers ignore the `aria-label` and read the raw
 * content instead: "@" and "5" rather than "3 for you" and "5 unread".
 * Part A (GRE-8285, PR #1472) fixed about thirty of these; this check stops
 * new ones.
 *
 * The check fails when an opening `<span` or `<div` tag has `aria-label=`
 * among its own attributes and no `role=`. The fix is one of:
 *
 *   - `LabelledMark` from `ui/src/components/ui/labelled-mark.tsx` for a
 *     badge, dot, count or icon-only mark (`role="img"`, or `role="status"`
 *     with `live` when the value changes while the page is open);
 *   - `role="group"` (or `role="region"` for a page section) on a labelled
 *     container of controls or items;
 *   - `role="status"` on a loading skeleton that also sets `aria-busy`;
 *   - or drop the `aria-label` and put the text in a
 *     `<span className="sr-only">` child so it is read as content.
 *
 * Not flagged:
 *   - tags that spread props (`{...rest}`), because the spread may carry the
 *     role and the scanner cannot tell;
 *   - attributes that belong to a nested element inside a JSX expression
 *     (`title={<span aria-label="x" />}` is checked as its own tag).
 *
 * Test files (`*.test.*`) are scanned too: a fixture that renders a bare
 * labelled span teaches the wrong pattern.
 *
 * Usage:
 *   node scripts/check-aria-label-roles.mjs    # exit 1 on any hit
 */

import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
export const DEFAULT_SCAN_ROOT = resolve(REPO_ROOT, "ui/src");

const ARIA_LABEL_RE = /(?<![\w.-])aria-label\s*=/;
const ROLE_RE = /(?<![\w.-])role\s*=/;

export const FIX_HINT = [
  "Screen readers ignore aria-label on a plain <span> or <div> (a generic element cannot be named).",
  "Give the element a role that carries the label:",
  '  - a badge, dot, count or icon-only mark: use LabelledMark from ui/src/components/ui/labelled-mark.tsx (role="img", or live for role="status");',
  '  - a labelled container of controls or items: role="group" (role="region" for a page section);',
  '  - a loading skeleton with aria-busy: role="status";',
  '  - or drop the aria-label and put the text in a <span className="sr-only"> child.',
].join("\n");

/**
 * Walk from the character after `<span` / `<div` to the `>` that closes the
 * opening tag, skipping JSX expressions (`{...}`) and string literals.
 * Returns the end index (exclusive of `>`), or -1 if the tag never closes.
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
 * The tag's attributes with every JSX expression emptied (`aria-label={x}`
 * becomes `aria-label={}`), so attribute-name tests do not see a `role` or
 * `aria-label` that belongs to a nested element such as `title={<span role="img" />}`.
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

/**
 * True when the tag's own attributes include a prop spread (`{...rest}`).
 * A spread nested inside another expression (`className={cn({...x})}`) does
 * not count: it cannot carry a `role` for this tag.
 */
function hasTopLevelSpread(attrs) {
  let depth = 0;
  for (let i = 0; i < attrs.length; i++) {
    const ch = attrs[i];
    if (depth > 0 && (ch === '"' || ch === "'" || ch === "`")) {
      i = skipString(attrs, i, ch);
      continue;
    }
    if (ch === "{") {
      if (depth === 0 && /^\{\s*\.\.\./.test(attrs.slice(i))) return true;
      depth++;
    } else if (ch === "}") {
      depth--;
    }
  }
  return false;
}

function lineAt(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src[i] === "\n") line++;
  return line;
}

/**
 * Line numbers of `<span>` and `<div>` opening tags in `content` that carry
 * `aria-label` with no `role` and no prop spread.
 */
export function findBareLabelledGenerics(content) {
  const lines = [];
  const tagRe = /<(?:span|div)(?=[\s/>])/g;
  let m;
  while ((m = tagRe.exec(content)) !== null) {
    const attrStart = m.index + m[0].length;
    const end = findOpeningTagEnd(content, attrStart);
    if (end === -1) continue;
    const attrs = content.slice(attrStart, end);
    const names = topLevelAttrs(attrs);
    if (!ARIA_LABEL_RE.test(names)) continue;
    if (ROLE_RE.test(names)) continue;
    if (hasTopLevelSpread(attrs)) continue;
    lines.push(lineAt(content, m.index));
  }
  return lines;
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(tsx|jsx)$/.test(entry.name)) out.push(p);
  }
}

/**
 * Current findings. Keys are repo-relative POSIX paths; values are the line
 * numbers of bare labelled spans and divs in that file.
 */
export function scan(scanRoot = DEFAULT_SCAN_ROOT, repoRoot = REPO_ROOT) {
  const files = [];
  walk(scanRoot, files);
  files.sort();
  const result = {};
  for (const file of files) {
    const lines = findBareLabelledGenerics(readFileSync(file, "utf8"));
    if (lines.length === 0) continue;
    result[relative(repoRoot, file).split("\\").join("/")] = lines;
  }
  return result;
}

export function run({ scanRoot = DEFAULT_SCAN_ROOT, repoRoot = REPO_ROOT, log = console.log } = {}) {
  const findings = scan(scanRoot, repoRoot);
  const files = Object.keys(findings);
  const total = files.reduce((sum, file) => sum + findings[file].length, 0);

  log("check-aria-label-roles summary");
  log(`  aria-label on a <span> or <div> with no role: ${total}`);

  if (total > 0) {
    log(`\n${FIX_HINT}\n`);
    for (const file of files) {
      for (const line of findings[file]) log(`  ${file}:${line}`);
    }
    return 1;
  }

  log("\nEvery labelled <span> and <div> has a role.");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run();
}
