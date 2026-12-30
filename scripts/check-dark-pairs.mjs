#!/usr/bin/env node
/**
 * check-dark-pairs.mjs
 *
 * Fails when a `text-<colour>-600|700|800|900`, `bg-<colour>-600` or
 * `bg-<colour>-50|100` Tailwind palette class in `ui/src` has no `dark:`
 * sibling of the same utility in the same class string (GRE-9899, row 941;
 * GRE-9954, row 946; GRE-10144, row 970). A 600-step colour is tuned for a
 * light surface; on the dark surfaces it drops below the 4.5:1 text contrast
 * minimum (`text-blue-600` on the dark `--secondary` reads at 2.97:1). The
 * darker text steps are worse still (`text-green-700` 3.10:1, `text-amber-800`
 * 2.12:1), so text is checked from 600 to 900. Background classes are checked
 * at 600 and at the light tints 50 and 100: a `bg-amber-50` banner with no
 * dark pair shows as a bright cream box on the dark page (GRE-10138). A
 * `bg-*-700+` is a deliberate dark surface that carries its own light
 * foreground and reads the same in both themes, so it is not a candidate. The
 * same bug came back one badge at a time (GRE-9852, GRE-9899, GRE-9951,
 * GRE-10138), so this check catches it before review.
 *
 * What counts as paired: the same string literal carries `dark:text-...` for a
 * `text-...-N00` class, or `dark:bg-...` for a `bg-...` class. Classes in a
 * different literal (another `cn()` argument) do not count; put the pair in
 * one string so a reader sees both at once. A `hover:bg-*-50|100` tint on its
 * own is not a candidate: it is a hover state on a surface that is already
 * paired (or already themed) by its base class.
 *
 *   text-blue-600 dark:text-blue-400       ok
 *   text-amber-800 dark:text-amber-300     ok
 *   bg-emerald-600 dark:bg-emerald-500     ok
 *   bg-amber-50 dark:bg-amber-950/30       ok
 *   text-blue-600                          fail
 *   text-green-700                         fail
 *   bg-amber-50 text-amber-950             fail
 *   text-blue-600 dark:border-blue-400     fail (wrong utility)
 *   bg-zinc-700                            not a candidate (dark surface)
 *   hover:bg-zinc-100                      not a candidate (hover tint)
 *
 * Comments and test files (`*.test.*`) are not scanned.
 *
 * Real exceptions live in `scripts/check-dark-pairs.allowlist.json`, one entry
 * per file and class with a count and a one-line reason. The check fails when
 * a file has more unpaired uses of a class than its allowed count. When it has
 * fewer, the run says so and `--update` lowers the count (never raises it).
 *
 * Usage:
 *   node scripts/check-dark-pairs.mjs           # check (exit 1 on an unpaired class)
 *   node scripts/check-dark-pairs.mjs --update  # lower allowlist counts that are now too high
 */

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
export const DEFAULT_SCAN_ROOT = resolve(REPO_ROOT, "ui/src");
export const DEFAULT_ALLOWLIST_PATH = resolve(__dirname, "check-dark-pairs.allowlist.json");

const PALETTE = [
  "slate", "gray", "zinc", "neutral", "stone", "red", "orange", "amber", "yellow", "lime",
  "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia",
  "pink", "rose",
].join("|");

// A `text-` or `bg-` palette class at step 50, 100 or 600 to 900, with its
// variant prefixes (`hover:`, `dark:`, `group-hover:`...) captured so a `dark:`
// prefix can be told apart from the light-mode class it should pair with. The
// step is captured so findUnpaired can limit each utility to its own steps.
const CANDIDATE_RE = new RegExp(
  `(?<![\\w-:])((?:[\\w-]+:)*)((text|bg)-(?:${PALETTE})-(50|100|600|700|800|900)(?:/\\d+)?)(?![\\w-])`,
  "g",
);

const TEXT_STEPS = new Set(["600", "700", "800", "900"]);
const BG_STEPS = new Set(["50", "100", "600"]);
// Light tints that are only a hover state are not a surface of their own.
const HOVER_EXEMPT_BG_STEPS = new Set(["50", "100"]);

/**
 * Pull the string literals out of a TS/TSX source: double- and single-quoted
 * strings and template literals (a template literal is one string, `${}`
 * included). Line and block comments are skipped so a class named in prose
 * is not counted. Returns [{ text, line }] with the 1-based line of the
 * literal's opening quote.
 */
export function extractStringLiterals(source) {
  const out = [];
  const n = source.length;
  let i = 0;
  let line = 1;
  while (i < n) {
    const ch = source[i];
    if (ch === "\n") { line += 1; i += 1; continue; }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      for (let k = i; k < stop; k += 1) if (source[k] === "\n") line += 1;
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const startLine = line;
      let j = i + 1;
      let closed = false;
      while (j < n) {
        const c = source[j];
        if (c === "\\") { j += 2; continue; }
        if (c === "\n") {
          if (ch !== "`") break; // an apostrophe in JSX text, not a string
          line += 1;
        }
        if (c === ch) { closed = true; break; }
        j += 1;
      }
      if (closed) {
        out.push({ text: source.slice(i + 1, j), line: startLine });
        i = j + 1;
      } else {
        // Not a string: step past the quote and carry on, giving back any
        // newlines we walked over while looking for the close.
        line = startLine;
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return out;
}

/**
 * Unpaired `text-*-600..900` / `bg-*-600` / `bg-*-50|100` classes in one
 * class string. Returns [{ cls, utility, suggestion }].
 */
export function findUnpaired(classString) {
  const findings = [];
  for (const match of classString.matchAll(CANDIDATE_RE)) {
    const prefixList = match[1].split(":");
    const cls = match[2];
    const utility = match[3];
    const step = match[4];
    if (!(utility === "text" ? TEXT_STEPS : BG_STEPS).has(step)) continue;
    if (prefixList.includes("dark")) continue; // this is the dark half
    const isHover = prefixList.some((p) => p === "hover" || p.endsWith("-hover")); // hover:, group-hover:, peer-hover:
    if (utility === "bg" && HOVER_EXEMPT_BG_STEPS.has(step) && isHover) continue;
    const pairRe = new RegExp(`(?<![\\w-])dark:(?:[\\w-]+:)*${utility}-`);
    if (pairRe.test(classString)) continue;
    const colour = cls.replace(/^(?:text|bg)-/, "").replace(/-(?:50|100|[6-9]00).*$/, "");
    const suggestion =
      utility === "text" ? `dark:text-${colour}-400`
      : step === "600" ? `dark:bg-${colour}-500`
      : `dark:bg-${colour}-950/30`;
    findings.push({ cls, utility, suggestion });
  }
  return findings;
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(p);
  }
}

/**
 * Scan a tree. Returns [{ file, line, cls, suggestion, classString }] with
 * repo-relative POSIX file paths, sorted by file then line.
 */
export function scan(scanRoot = DEFAULT_SCAN_ROOT, repoRoot = REPO_ROOT) {
  const files = [];
  walk(scanRoot, files);
  files.sort();
  const findings = [];
  for (const file of files) {
    const rel = relative(repoRoot, file).split("\\").join("/");
    for (const literal of extractStringLiterals(readFileSync(file, "utf8"))) {
      for (const f of findUnpaired(literal.text)) {
        findings.push({ file: rel, line: literal.line, cls: f.cls, suggestion: f.suggestion, classString: literal.text });
      }
    }
  }
  return findings;
}

export function readAllowlist(path = DEFAULT_ALLOWLIST_PATH) {
  if (!existsSync(path)) return [];
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(`${path}: expected a JSON array of { file, class, count, reason }`);
  for (const entry of parsed) {
    if (!entry.file || !entry.class || !Number.isInteger(entry.count) || entry.count < 1 || !entry.reason) {
      throw new Error(`${path}: every entry needs file, class, count (>= 1) and reason: ${JSON.stringify(entry)}`);
    }
  }
  return parsed;
}

export function writeAllowlist(entries, path = DEFAULT_ALLOWLIST_PATH) {
  writeFileSync(path, JSON.stringify(entries, null, 2) + "\n");
}

/**
 * Apply the allowlist to the findings.
 * Returns { failing: [finding], stale: [{ file, class, allowed, actual }] }.
 */
export function applyAllowlist(findings, allowlist) {
  const actual = new Map();
  for (const f of findings) {
    const key = `${f.file}\u0000${f.cls}`;
    actual.set(key, (actual.get(key) ?? 0) + 1);
  }
  const allowed = new Map();
  for (const e of allowlist) allowed.set(`${e.file}\u0000${e.class}`, e.count);

  const remaining = new Map(allowed);
  const failing = [];
  for (const f of findings) {
    const key = `${f.file}\u0000${f.cls}`;
    const left = remaining.get(key) ?? 0;
    if (left > 0) remaining.set(key, left - 1);
    else failing.push(f);
  }
  const stale = [];
  for (const e of allowlist) {
    const key = `${e.file}\u0000${e.class}`;
    const n = actual.get(key) ?? 0;
    if (n < e.count) stale.push({ file: e.file, class: e.class, allowed: e.count, actual: n });
  }
  return { failing, stale };
}

/** Lower-only allowlist update: counts drop to what is found; zero drops the entry. */
export function lowerAllowlist(allowlist, findings) {
  const actual = new Map();
  for (const f of findings) {
    const key = `${f.file}\u0000${f.cls}`;
    actual.set(key, (actual.get(key) ?? 0) + 1);
  }
  const next = [];
  for (const e of allowlist) {
    const n = actual.get(`${e.file}\u0000${e.class}`) ?? 0;
    if (n === 0) continue;
    next.push({ ...e, count: Math.min(e.count, n) });
  }
  return next;
}

export function run({
  argv = process.argv.slice(2),
  scanRoot = DEFAULT_SCAN_ROOT,
  repoRoot = REPO_ROOT,
  allowlistPath = DEFAULT_ALLOWLIST_PATH,
  log = console.log,
} = {}) {
  const allowlist = readAllowlist(allowlistPath);
  const findings = scan(scanRoot, repoRoot);
  const { failing, stale } = applyAllowlist(findings, allowlist);

  if (argv.includes("--update")) {
    const next = lowerAllowlist(allowlist, findings);
    writeAllowlist(next, allowlistPath);
    log(`check-dark-pairs: lowered or dropped ${stale.length} allowlist entr${stale.length === 1 ? "y" : "ies"}.`);
    if (failing.length > 0) log(`  ${failing.length} unpaired class(es) are NOT allowlisted; the check still fails for them.`);
    return 0;
  }

  log("check-dark-pairs summary");
  log(`  text-*-600..900 / bg-*-600 / bg-*-50|100 classes with no dark: pair: ${findings.length}`);
  log(`  Covered by the allowlist:                                          ${findings.length - failing.length}`);
  log(`  Not covered (fail):                                                ${failing.length}`);

  if (stale.length > 0) {
    log("\nAllowlist entries higher than what is in the code (good). Lower them with:");
    log("  node scripts/check-dark-pairs.mjs --update");
    for (const s of stale) log(`  ${s.file} ${s.class}: allowed ${s.allowed}, found ${s.actual}`);
  }

  if (failing.length > 0) {
    log("\nA light-mode colour with no dark: pair. Add the dark half to the same class string, for example:\n");
    for (const f of failing) {
      log(`  ${f.file}:${f.line}  ${f.cls}  →  add ${f.suggestion}`);
      log(`      "${f.classString.length > 100 ? `${f.classString.slice(0, 97)}...` : f.classString}"`);
    }
    log("\nA real exception goes in scripts/check-dark-pairs.allowlist.json with a one-line reason.");
    return 1;
  }

  log("\nEvery text-*-600..900 / bg-*-600 / bg-*-50|100 class has a dark: pair or an allowlist entry.");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run();
}
