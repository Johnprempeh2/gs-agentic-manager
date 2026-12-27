import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  applyAllowlist,
  extractStringLiterals,
  findUnpaired,
  lowerAllowlist,
  readAllowlist,
  run,
  scan,
  DEFAULT_ALLOWLIST_PATH,
} from "./check-dark-pairs.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fixture(files, allowlist) {
  const repoRoot = mkdtempSync(path.join(os.tmpdir(), "dark-pairs-"));
  const scanRoot = path.join(repoRoot, "ui/src");
  mkdirSync(scanRoot, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(scanRoot, name), content);
  }
  const allowlistPath = path.join(repoRoot, "allowlist.json");
  if (allowlist) writeFileSync(allowlistPath, JSON.stringify(allowlist));
  const lines = [];
  const exec = (argv = []) => {
    lines.length = 0;
    return run({ argv, scanRoot, repoRoot, allowlistPath, log: (l) => lines.push(l) });
  };
  return {
    scanRoot,
    allowlistPath,
    lines,
    exec,
    write: (name, content) => writeFileSync(path.join(scanRoot, name), content),
    cleanup: () => rmSync(repoRoot, { recursive: true, force: true }),
  };
}

test("a text-*-600 class with no dark: pair is unpaired", () => {
  assert.deepEqual(findUnpaired("text-blue-600 border-blue-400"), [
    { cls: "text-blue-600", utility: "text", suggestion: "dark:text-blue-400" },
  ]);
});

test("the same utility under dark: pairs it", () => {
  assert.deepEqual(findUnpaired("text-blue-600 dark:text-blue-400"), []);
  assert.deepEqual(findUnpaired("bg-emerald-600 dark:bg-emerald-500 text-white"), []);
  assert.deepEqual(findUnpaired("bg-green-600 hover:bg-green-700 dark:hover:bg-green-400"), []);
});

test("a dark: class of another utility does not count as the pair", () => {
  assert.equal(findUnpaired("text-blue-600 dark:border-blue-400").length, 1);
  assert.equal(findUnpaired("bg-blue-600 dark:text-blue-400").length, 1);
});

test("the dark half itself, lighter steps and non-palette classes are not candidates", () => {
  assert.deepEqual(findUnpaired("dark:text-blue-600"), []);
  assert.deepEqual(findUnpaired("dark:text-green-700 dark:text-amber-800 dark:text-emerald-900"), []);
  assert.deepEqual(findUnpaired("text-blue-500 text-primary bg-status-warning"), []);
  assert.deepEqual(findUnpaired("text-red-6000 my-text-red-600 text-red-600-x text-red-7000"), []);
});

test("a text-*-700 class with no dark: pair is unpaired (row 946)", () => {
  assert.deepEqual(findUnpaired("border-green-600/50 bg-green-500/10 text-green-700"), [
    { cls: "text-green-700", utility: "text", suggestion: "dark:text-green-400" },
  ]);
  assert.deepEqual(findUnpaired("text-green-700 dark:text-green-400"), []);
});

test("a text-*-800 class with no dark: pair is unpaired (row 946)", () => {
  assert.deepEqual(findUnpaired("border-amber-600/50 bg-amber-500/10 text-amber-800"), [
    { cls: "text-amber-800", utility: "text", suggestion: "dark:text-amber-400" },
  ]);
  assert.deepEqual(findUnpaired("text-amber-800 dark:text-amber-300"), []);
});

test("a text-*-900 class with no dark: pair is unpaired, opacity included (row 946)", () => {
  assert.deepEqual(findUnpaired("text-amber-900/90 leading-relaxed"), [
    { cls: "text-amber-900/90", utility: "text", suggestion: "dark:text-amber-400" },
  ]);
  assert.deepEqual(findUnpaired("text-emerald-900 dark:text-emerald-200"), []);
});

test("bg-* classes darker than 600 are deliberate dark surfaces, not candidates", () => {
  assert.deepEqual(findUnpaired("bg-zinc-700 text-white"), []);
  assert.deepEqual(findUnpaired("bg-zinc-800 bg-slate-900"), []);
  assert.equal(findUnpaired("bg-zinc-700 bg-red-600").length, 1, "bg-*-600 is still checked");
});

test("a light bg-*-50 or bg-*-100 surface with no dark: pair is unpaired (row 970)", () => {
  assert.deepEqual(findUnpaired("rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"), [
    { cls: "bg-amber-50", utility: "bg", suggestion: "dark:bg-amber-950/30" },
  ]);
  assert.deepEqual(findUnpaired("rounded bg-amber-100 px-1.5 text-xs text-amber-950"), [
    { cls: "bg-amber-100", utility: "bg", suggestion: "dark:bg-amber-950/30" },
  ]);
  assert.deepEqual(findUnpaired("bg-emerald-50/80 text-emerald-950"), [
    { cls: "bg-emerald-50/80", utility: "bg", suggestion: "dark:bg-emerald-950/30" },
  ]);
  assert.deepEqual(findUnpaired("bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"), []);
  assert.deepEqual(findUnpaired("bg-amber-50 dark:border-amber-900/70").length, 1, "a dark: border is not the pair");
  assert.deepEqual(findUnpaired("bg-blue-200 bg-blue-300 bg-blue-500"), [], "steps between 100 and 600 are not candidates");
});

test("a hover:bg-*-50|100 tint on its own is not a candidate; hover:bg-*-600 still is (row 970)", () => {
  assert.deepEqual(findUnpaired("hover:bg-zinc-100 text-foreground"), []);
  assert.deepEqual(findUnpaired("group-hover:bg-amber-50"), []);
  assert.equal(findUnpaired("hover:bg-blue-600").length, 1);
  assert.equal(findUnpaired("bg-zinc-100 hover:bg-zinc-200").length, 1, "the base tint still needs a pair");
});

test("variant prefixes other than dark: still need a pair; opacity is kept in the class name", () => {
  assert.deepEqual(findUnpaired("hover:text-blue-600"), [
    { cls: "text-blue-600", utility: "text", suggestion: "dark:text-blue-400" },
  ]);
  assert.deepEqual(findUnpaired("bg-red-600/90 text-red-50"), [
    { cls: "bg-red-600/90", utility: "bg", suggestion: "dark:bg-red-500" },
  ]);
});

test("string literals come out of source; comments and JSX apostrophes do not", () => {
  const source = [
    `// a hand-rolled pill used bg-green-600 here`,
    `/* text-red-600 in a block`,
    `   comment */`,
    `const a = "text-blue-600 dark:text-blue-400";`,
    `const b = 'bg-red-600';`,
    "const c = `text-amber-600 ${x ? \"dark:text-amber-400\" : \"\"}`;",
    `<p>Don't do this</p>`,
    `const d = "text-green-600";`,
  ].join("\n");
  const literals = extractStringLiterals(source);
  assert.deepEqual(
    literals.map((l) => [l.line, l.text]),
    [
      [4, "text-blue-600 dark:text-blue-400"],
      [5, "bg-red-600"],
      [6, 'text-amber-600 ${x ? "dark:text-amber-400" : ""}'],
      [8, "text-green-600"],
    ],
  );
});

test("fails on a file with an unpaired class and names the file, line, class and fix", (t) => {
  const f = fixture({ "Badge.tsx": `export const a = "x";\nexport const b = "text-blue-600 border-blue-400";\n` });
  t.after(f.cleanup);
  assert.equal(f.exec(), 1);
  const out = f.lines.join("\n");
  assert.match(out, /ui\/src\/Badge\.tsx:2 {2}text-blue-600 {2}→ {2}add dark:text-blue-400/);
});

test("passes once the dark: pair is in the same class string", (t) => {
  const f = fixture({ "Badge.tsx": `"text-blue-600 dark:text-blue-400 border-blue-400 dark:border-blue-400/50"` });
  t.after(f.cleanup);
  assert.equal(f.exec(), 0);
  assert.match(f.lines.join("\n"), /Every text-\*-600\.\.900 \/ bg-\*-600 \/ bg-\*-50\|100 class has a dark: pair/);
});

test("the pair must be in the same string literal", (t) => {
  const f = fixture({ "A.tsx": `cn("text-blue-600", on && "dark:text-blue-400")` });
  t.after(f.cleanup);
  assert.equal(f.exec(), 1);
});

test("test files are not scanned", (t) => {
  const f = fixture({ "A.test.tsx": `expect(x).not.toContain("bg-blue-600")` });
  t.after(f.cleanup);
  assert.deepEqual(scan(f.scanRoot, path.dirname(f.scanRoot).replace(/\/ui$/, "")), []);
  assert.equal(f.exec(), 0);
});

test("an allowlist entry covers that many uses in that file, no more", (t) => {
  const allow = [{ file: "ui/src/A.tsx", class: "bg-red-600", count: 1, reason: "solid dot with its own foreground" }];
  const f = fixture({ "A.tsx": `"bg-red-600"` }, allow);
  t.after(f.cleanup);
  assert.equal(f.exec(), 0);
  f.write("A.tsx", `"bg-red-600" "bg-red-600"`);
  assert.equal(f.exec(), 1);
  assert.match(f.lines.join("\n"), /Covered by the allowlist: +1/);
  f.write("B.tsx", `"bg-red-600"`);
  assert.equal(f.exec(), 1, "another file is not covered by A's entry");
});

test("a stale allowlist entry is reported and --update lowers or drops it", (t) => {
  const allow = [
    { file: "ui/src/A.tsx", class: "text-amber-600", count: 2, reason: "follow-up" },
    { file: "ui/src/B.tsx", class: "text-amber-600", count: 1, reason: "follow-up" },
  ];
  const f = fixture({ "A.tsx": `"text-amber-600"`, "B.tsx": `"text-amber-600 dark:text-amber-400"` }, allow);
  t.after(f.cleanup);
  assert.equal(f.exec(), 0);
  assert.match(f.lines.join("\n"), /ui\/src\/A\.tsx text-amber-600: allowed 2, found 1/);
  assert.equal(f.exec(["--update"]), 0);
  assert.deepEqual(readAllowlist(f.allowlistPath), [
    { file: "ui/src/A.tsx", class: "text-amber-600", count: 1, reason: "follow-up" },
  ]);
});

test("--update never raises a count", () => {
  const allow = [{ file: "a.tsx", class: "bg-red-600", count: 1, reason: "r" }];
  const findings = [
    { file: "a.tsx", cls: "bg-red-600" },
    { file: "a.tsx", cls: "bg-red-600" },
  ];
  assert.deepEqual(lowerAllowlist(allow, findings), allow);
  assert.equal(applyAllowlist(findings, allow).failing.length, 1);
});

test("an allowlist entry without a reason is rejected", (t) => {
  const f = fixture({ "A.tsx": `"bg-red-600"` }, [{ file: "ui/src/A.tsx", class: "bg-red-600", count: 1 }]);
  t.after(f.cleanup);
  assert.throws(() => f.exec(), /every entry needs file, class, count \(>= 1\) and reason/);
});

test("the fixed Adapters page, feedback buttons and Tools profile page pass and the repo allowlist is well formed", () => {
  for (const file of [
    "ui/src/pages/AdapterManager.tsx",
    "ui/src/components/OutputFeedbackButtons.tsx",
    "ui/src/pages/tools/profiles/ProfileDetail.tsx",
    "ui/src/components/SourceResolvedFoldCallout.tsx",
  ]) {
    const source = readFileSync(path.join(REPO_ROOT, file), "utf8");
    const unpaired = extractStringLiterals(source).flatMap((l) => findUnpaired(l.text));
    assert.deepEqual(unpaired, [], file);
  }
  assert.ok(existsSync(DEFAULT_ALLOWLIST_PATH));
  for (const entry of readAllowlist()) {
    assert.ok(existsSync(path.join(REPO_ROOT, entry.file)), `${entry.file} in the allowlist no longer exists`);
  }
});
