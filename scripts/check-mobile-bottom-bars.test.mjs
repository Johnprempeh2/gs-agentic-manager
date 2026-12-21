import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ALLOW, classExpressions, findBars, run, scan } from "./check-mobile-bottom-bars.mjs";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function fixture(files, allow = []) {
  const repoRoot = mkdtempSync(path.join(os.tmpdir(), "mobile-bottom-bars-"));
  const scanRoot = path.join(repoRoot, "ui/src");
  mkdirSync(scanRoot, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(scanRoot, name), content);
  }
  const lines = [];
  const exec = (argv = []) => {
    lines.length = 0;
    return run({ argv, scanRoot, repoRoot, allow, log: (l) => lines.push(l) });
  };
  return {
    scanRoot,
    repoRoot,
    lines,
    exec,
    write: (name, content) => writeFileSync(path.join(scanRoot, name), content),
    cleanup: () => rmSync(repoRoot, { recursive: true, force: true }),
  };
}

const jsx = (classes) => `export function Bar() {\n  return <div className="${classes}">Save</div>;\n}\n`;

test("a fixed bottom bar with no phone offset fails and names the file, line and classes", (t) => {
  const f = fixture({ "Footer.tsx": jsx("fixed inset-x-0 bottom-0 z-raised border-t bg-background") });
  t.after(f.cleanup);
  assert.equal(f.exec(), 1);
  const out = f.lines.join("\n");
  assert.match(out, /ui\/src\/Footer\.tsx:2 {2}fixed bottom-0/);
  assert.match(out, /max-md:bottom-\(--mobile-nav-bar-offset\)/);
});

test("the same bar with the part A offset passes", (t) => {
  const f = fixture({
    "Footer.tsx": jsx("fixed inset-x-0 bottom-0 z-raised border-t bg-background max-md:bottom-(--mobile-nav-bar-offset)"),
  });
  t.after(f.cleanup);
  assert.equal(f.exec(), 0);
});

test("a sticky bottom bar fails; lifted with the content inset it passes", (t) => {
  const f = fixture({ "SaveBar.tsx": jsx("sticky bottom-0 z-raised -mx-6 border-t") });
  t.after(f.cleanup);
  assert.equal(f.exec(), 1);
  assert.match(f.lines.join("\n"), /SaveBar\.tsx:2 {2}sticky bottom-0/);
  f.write("SaveBar.tsx", jsx("sticky bottom-0 z-raised -mx-6 border-t max-md:bottom-(--mobile-nav-content-inset)"));
  assert.equal(f.exec(), 0);
});

test("a floating pill (fixed bottom-6) fails without the offset", () => {
  assert.equal(findBars(jsx("fixed bottom-6 left-1/2 z-drawer -translate-x-1/2 rounded-full")).length, 1);
  assert.equal(findBars(jsx("fixed bottom-6 left-1/2 z-drawer max-md:bottom-(--mobile-nav-content-inset)")).length, 0);
});

test("a cn() call split across strings is read as one class list, comments excluded", () => {
  const split = `const C = () => (
  <footer
    className={cn(
      "sticky",
      // the bar is fixed in place while dirty
      dirty ? "bottom-0 z-raised" : "hidden",
    )}
  />
);\n`;
  const hits = findBars(split);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 3);
  assert.equal(hits[0].classes, "sticky bottom-0");

  const commentOnly = `const C = () => <div className={cn("bottom-0 z-raised", /* fixed */ "border-t")} />;\n`;
  assert.deepEqual(findBars(commentOnly), []);

  const dock = `const C = () => <div className={cn("sticky", isMobile ? "tc-composer-dock-bottom" : "bottom-0 z-raised")} />;\n`;
  assert.deepEqual(findBars(dock), []);
});

test("class constants and template literals outside className count too", () => {
  assert.equal(findBars(`export const BAR = "fixed inset-x-0 bottom-0 border-t";\n`).length, 1);
  assert.equal(findBars("const bar = `fixed ${tone} bottom-0`;\n").length, 1);
  assert.equal(findBars(`export const BAR = "fixed inset-x-0 bottom-0 max-md:bottom-(--mobile-nav-bar-offset)";\n`).length, 0);
});

test("absolute, negative, variable and desktop-only placements are not flagged", () => {
  for (const classes of [
    "absolute inset-x-0 bottom-0 z-raised",
    "sticky -bottom-4 -mx-4 border-t",
    "fixed bottom-(--toast-mobile-bottom) left-3 right-3 z-toast md:bottom-3",
    "sticky bottom-(--sz-calc-8) z-sticky",
    "md:fixed md:bottom-0 inset-x-0",
    "fixed inset-x-0 bottom-0 max-md:hidden",
    "fixed inset-x-0 bottom-0 hidden md:flex",
    "fixed bottom-1/2 left-0",
    "z-sticky transition-[bottom] slide-in-from-bottom-2",
  ]) {
    assert.deepEqual(findBars(jsx(classes)), [], classes);
  }
});

test("sm: and max-md: variants still count: the nav shows below md", () => {
  assert.equal(findBars(jsx("sm:fixed bottom-0 inset-x-0")).length, 1);
  assert.equal(findBars(jsx("absolute bottom-0 max-md:fixed")).length, 1);
  assert.equal(findBars(jsx("absolute bottom-0 max-md:fixed max-md:bottom-(--mobile-nav-content-inset)")).length, 0);
});

test("an apostrophe in JSX text does not swallow the next className", () => {
  const src = `const C = () => (
  <div>
    <p>Don't lose this</p>
    <div className="fixed inset-x-0 bottom-0" />
  </div>
);\n`;
  assert.equal(findBars(src).length, 1);
  assert.ok(classExpressions(src).some((e) => e.text.includes("fixed inset-x-0 bottom-0")));
});

test("an allowed file passes; an allow entry with no bar fails as stale", (t) => {
  const f = fixture(
    { "Nav.tsx": jsx("fixed bottom-0 left-0 right-0 z-chrome"), "Clean.tsx": jsx("flex gap-2") },
    [
      { file: "ui/src/Nav.tsx", reason: "the nav itself" },
      { file: "ui/src/Clean.tsx", reason: "gone" },
    ],
  );
  t.after(f.cleanup);
  assert.equal(f.exec(), 1);
  assert.match(f.lines.join("\n"), /no longer match[\s\S]*ui\/src\/Clean\.tsx/);

  assert.equal(run({ argv: ["--list"], scanRoot: f.scanRoot, repoRoot: f.repoRoot, allow: [{ file: "ui/src/Nav.tsx", reason: "the nav itself" }], log: (l) => f.lines.push(l) }), 0);
  assert.match(f.lines.join("\n"), /allowed {2}ui\/src\/Nav\.tsx:2 {2}fixed bottom-0 {2}\(the nav itself\)/);
});

test("test files are not scanned", (t) => {
  const f = fixture({ "Footer.test.tsx": jsx("fixed bottom-0") });
  t.after(f.cleanup);
  assert.deepEqual(scan(f.scanRoot, f.repoRoot), {});
});

test("every ALLOW entry names a file that exists and has a reason", () => {
  for (const entry of ALLOW) {
    assert.ok(existsSync(path.join(REPO_ROOT, entry.file)), `${entry.file} is missing`);
    assert.ok(entry.reason.length > 10, `${entry.file} needs a reason`);
  }
});

test("the real ui/src passes", () => {
  const lines = [];
  assert.equal(run({ log: (l) => lines.push(l) }), 0, lines.join("\n"));
});
