#!/usr/bin/env node
/**
 * check-fixed-tick-waits.mjs
 *
 * Ratchet check for fixed-tick waits in ui tests (GRE-9591, register row 839).
 * A test that waits `await new Promise((resolve) => setTimeout(resolve, 0))`
 * (or 10 ms, or a local `flushReact()` / `flush()` / `settle()` helper built on
 * one) passes only if the UI happens to settle within that tick. Under load it
 * does not, and `main` failed on such a test (register row 836, run
 * 50706919120). New tests wait for what they need instead:
 * `await screen.findByText(...)` / `findByRole(...)`, or
 * `await vi.waitFor(() => expect(...))`.
 *
 * What is counted, in `ui/src/**\/*.test.ts(x)` with comments ignored:
 *   - every timer sleep: `setTimeout(resolve, <any delay>)` or
 *     `window.setTimeout(r)`, i.e. a setTimeout whose callback is a bare
 *     name (a promise's resolve), not an inline function;
 *   - every call of a helper declared in the same file whose body holds a
 *     sleep or calls another such helper (`flushReact()`, `flush()`, ...).
 *     So a new test that calls an old `flushReact()` raises the count too.
 *
 * There are hundreds of these today, so the check does not demand zero. Old
 * files are fixed only when they flake. It compares each file's count with the
 * saved start counts in `scripts/check-fixed-tick-waits.baseline.json`:
 *
 *   - count went UP   → fail, naming the file, the lines and the fix.
 *   - count is SAME   → pass.
 *   - count went DOWN → pass; run `--update` to lower the saved count so the
 *                       file cannot creep back up.
 *
 * A file that is not in the baseline has a saved count of 0.
 *
 * Usage:
 *   node scripts/check-fixed-tick-waits.mjs           # check (exit 1 on growth)
 *   node scripts/check-fixed-tick-waits.mjs --update  # lower saved counts only
 *   node scripts/check-fixed-tick-waits.mjs --init    # write the first baseline (refuses if one exists)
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
export const DEFAULT_BASELINE_PATH = resolve(__dirname, "check-fixed-tick-waits.baseline.json");

export const FIX_HINT =
  "Wait for what the test needs instead of a fixed tick: `await screen.findByText(...)` / `findByRole(...)`, " +
  "or `await vi.waitFor(() => expect(...))`. Do not add `setTimeout(resolve, n)` waits or new calls to a " +
  "local flushReact()/flush()/settle() helper.";

// `setTimeout(resolve, 0)`, `window.setTimeout(r)`, `setTimeout(resolve, ms + 400)`.
const SLEEP_RE = /(?<![\w$])setTimeout\(\s*[A-Za-z_$][\w$]*\s*[,)]/g;
// `async function flushReact(`, `function flush(`, `const settle = `, `let tick = `.
const DECL_RE = /(?:(?<![\w$.])(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]|(?<![\w$.])(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=(?!=))/g;

const WAIT_HELPER_NAME_RE = /^(?:flush|settle|tick|sleep|delay|wait|pause|drain|nextTick)/i;
// `flushUntil(() => ...)`, `waitForText(...)`: polls a condition, which is the fix, not the problem.
const CONDITION_WAIT_NAME_RE = /(?:Until|For|While)(?![a-z])/;

/** Replace comments and string contents with spaces, keeping newlines, so offsets and lines stay put. */
export function stripComments(src) {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i++;
      }
      if (i < src.length) out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      out += "  ";
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      out += ch;
      i++;
      while (i < src.length && src[i] !== ch) {
        if (src[i] === "\\") {
          out += " ";
          i++;
        }
        if (ch !== "`" && src[i] === "\n") break; // unterminated; give up on this string
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < src.length) out += src[i];
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * End offset (exclusive) of the declaration that starts at `start`: the
 * closing brace of a `function` body, or the end of a `const x = ...`
 * statement (a `;`, or a newline once every bracket is closed and the line
 * does not end in `=>`, `,` or an open operator).
 */
function declarationEnd(src, start, isFunction) {
  let depth = 0;
  let opened = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
      if (ch === "{") opened = true;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth < 0) return i;
      if (isFunction && ch === "}" && depth === 0 && opened) return i + 1;
    } else if (!isFunction && depth === 0) {
      if (ch === ";") return i;
      if (ch === "\n") {
        const before = src.slice(start, i).trimEnd();
        if (!/(=>|[,=+\-*/?:&|(\[{])$/.test(before)) return i;
      }
    }
  }
  return src.length;
}

function lineAt(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src[i] === "\n") line++;
  return line;
}

/** Matches a use of `name` as an identifier (not `obj.name`, not `nameX`). */
function useRe(name, flags = "") {
  return new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, "\\$")}(?![\\w$])`, flags);
}

/**
 * Line numbers of fixed-tick waits in one test file: each timer sleep, and
 * each call of a same-file helper that sleeps. A line appears once per wait.
 */
export function findFixedTickWaits(content) {
  const src = stripComments(content);
  const sleeps = [];
  for (const m of src.matchAll(SLEEP_RE)) sleeps.push(m.index);

  const decls = [];
  for (const m of src.matchAll(DECL_RE)) {
    const name = m[1] ?? m[2];
    const isFunction = m[1] !== undefined;
    // A function match ends on its `(` or `<`; scan from there so the parameter list balances.
    const bodyStart = isFunction ? m.index + m[0].length - 1 : m.index + m[0].length;
    const nameAt = m.index + m[0].indexOf(name, m[0].search(/function|const|let|var/));
    decls.push({ name, start: m.index, nameAt, nameEnd: bodyStart, end: declarationEnd(src, bodyStart, isFunction) });
  }

  // A wait helper is a function named like one (flushReact, flush, settle,
  // tick, sleep, ...) whose own body holds a sleep. Condition waits
  // (`flushUntil(() => ok)`, `waitForText`) poll, so they are not counted. Other
  // functions that happen to sleep (a render helper, an `act` shim) only count
  // their sleep line, so a new test that renders with them is not blocked.
  const helpers = new Set();
  for (const d of decls) {
    if (!WAIT_HELPER_NAME_RE.test(d.name) || CONDITION_WAIT_NAME_RE.test(d.name)) continue;
    if (sleeps.some((s) => s > d.start && s < d.end)) helpers.add(d.name);
  }

  // Every use of a helper counts: `await flushReact()`, `act(flushReact)`,
  // `.then(flush)`. Only the name in its own declaration is skipped.
  const hits = [...sleeps];
  const declNames = new Set(decls.map((d) => d.nameAt));
  for (const h of helpers) {
    for (const m of src.matchAll(useRe(h, "g"))) if (!declNames.has(m.index)) hits.push(m.index);
  }
  return hits.sort((a, b) => a - b).map((i) => lineAt(src, i));
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(p, out);
    } else if (/\.test\.tsx?$/.test(entry.name)) out.push(p);
  }
}

/**
 * Current findings. Keys are repo-relative POSIX paths; values are the line
 * numbers of fixed-tick waits in that file.
 */
export function scan(scanRoot = DEFAULT_SCAN_ROOT, repoRoot = REPO_ROOT) {
  const files = [];
  walk(scanRoot, files);
  files.sort();
  const result = {};
  for (const file of files) {
    const lines = findFixedTickWaits(readFileSync(file, "utf8"));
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
      log("check-fixed-tick-waits: baseline already exists; use --update to lower it.");
      return 1;
    }
    writeBaseline(current, baselinePath);
    log(`check-fixed-tick-waits: wrote baseline for ${Object.keys(current).length} file(s).`);
    return 0;
  }

  if (argv.includes("--update")) {
    writeBaseline(lowerBaseline(baseline, current), baselinePath);
    log(`check-fixed-tick-waits: lowered ${decreased.length} file(s) in the baseline.`);
    if (increased.length > 0) {
      log(`  ${increased.length} file(s) went up and were NOT raised; the check still fails for them.`);
    }
    return 0;
  }

  log("check-fixed-tick-waits summary");
  const now = Object.values(current).reduce((sum, n) => sum + n, 0);
  log(`  Fixed-tick waits in ui tests now: ${now} in ${Object.keys(current).length} file(s)`);
  log(`  Files with more than saved: ${increased.length}`);
  log(`  Files with fewer than saved: ${decreased.length}`);

  if (decreased.length > 0) {
    log("\nFewer fixed-tick waits (good). Lower the saved counts with:");
    log("  node scripts/check-fixed-tick-waits.mjs --update");
    for (const d of decreased) log(`  ${d.file}: ${d.before} → ${d.after}`);
  }

  if (increased.length > 0) {
    log(`\nMore fixed-tick waits than the saved count. ${FIX_HINT}\n`);
    for (const inc of increased) {
      log(`  ${inc.file}: ${inc.before} → ${inc.after}`);
      for (const line of inc.lines) log(`    ${inc.file}:${line}`);
    }
    return 1;
  }

  log("\nNo ui test file has more fixed-tick waits than its saved count.");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run();
}
