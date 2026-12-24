import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { findBareLabelledGenerics, run, scan } from "./check-aria-label-roles.mjs";

function fixture(files) {
  const repoRoot = mkdtempSync(path.join(os.tmpdir(), "aria-label-roles-"));
  const scanRoot = path.join(repoRoot, "ui/src");
  mkdirSync(scanRoot, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(scanRoot, name), content);
  }
  const lines = [];
  const exec = () => {
    lines.length = 0;
    return run({ scanRoot, repoRoot, log: (l) => lines.push(l) });
  };
  return {
    scanRoot,
    repoRoot,
    lines,
    exec,
    cleanup: () => rmSync(repoRoot, { recursive: true, force: true }),
  };
}

const BARE_SPAN = `<span className="text-xs" aria-label="5 unread">5</span>`;

test("flags aria-label on a span or div with no role, on one line or many", () => {
  const src = [
    `export function A() {`,
    `  return (`,
    `    <>`,
    `      ${BARE_SPAN}`,
    `      <div`,
    `        className="space-y-4"`,
    `        aria-busy="true"`,
    `        aria-label={\`Loading \${what}\`}`,
    `      >`,
    `        <Skeleton />`,
    `      </div>`,
    `    </>`,
    `  );`,
    `}`,
  ].join("\n");
  assert.deepEqual(findBareLabelledGenerics(src), [4, 5]);
});

test("passes when the element has a role, wherever the role sits", () => {
  const src = [
    `<span role="img" aria-label="3 for you">@</span>`,
    `<span aria-label="5 unread" role="status">5</span>`,
    `<div role={live ? "status" : "img"} aria-label={label}>x</div>`,
    `<div className="flex gap-1" role="group" aria-label="Quick due dates">x</div>`,
    `<div role="status" aria-busy="true" aria-label="Loading tasks" />`,
  ].join("\n");
  assert.deepEqual(findBareLabelledGenerics(src), []);
});

test("LabelledMark and other components are not spans or divs", () => {
  const src = [
    `<LabelledMark label="5 unread" live>5</LabelledMark>`,
    `<Button aria-label="Zoom out"><ZoomOut /></Button>`,
    `<section aria-label="Routine activity">x</section>`,
    `<spanner aria-label="x" />`,
    `<divider aria-label="x" />`,
  ].join("\n");
  assert.deepEqual(findBareLabelledGenerics(src), []);
});

test("an sr-only child instead of aria-label passes", () => {
  const src = `<span className="dot"><span className="sr-only">Running</span></span>`;
  assert.deepEqual(findBareLabelledGenerics(src), []);
});

test("a prop spread on the tag is not flagged; a spread inside another expression is", () => {
  const src = [
    `<div {...intake.targetProps} aria-label="Drop files here">x</div>`,
    `<div aria-label={label} { ...rest } />`,
    `<div className={cn({ ...tone })} aria-label="Tags">x</div>`,
  ].join("\n");
  assert.deepEqual(findBareLabelledGenerics(src), [3]);
});

test("attributes of a nested element do not count for the outer tag, and vice versa", () => {
  const src = [
    `<div className="x" title={<span role="img" aria-label="ok" />}>a</div>`,
    `<div aria-label="outer" title={<span role="img" />}>b</div>`,
    `<div className="y" title={<span aria-label="inner" />}>c</div>`,
  ].join("\n");
  assert.deepEqual(findBareLabelledGenerics(src), [2, 3]);
});

test("aria-labelledby and data-aria-label are not aria-label", () => {
  const src = [
    `<div aria-labelledby="heading">x</div>`,
    `<span data-aria-label="x">y</span>`,
  ].join("\n");
  assert.deepEqual(findBareLabelledGenerics(src), []);
});

test("a bare labelled span fails the run and the message names the file, line and fix", (t) => {
  const f = fixture({ "A.tsx": `<p>top</p>\n${BARE_SPAN}` });
  t.after(f.cleanup);
  assert.equal(f.exec(), 1);
  const out = f.lines.join("\n");
  assert.match(out, /ui\/src\/A\.tsx:2/);
  assert.match(out, /LabelledMark/);
  assert.match(out, /labelled-mark\.tsx/);
  assert.match(out, /role="group"/);
  assert.match(out, /role="status"/);
  assert.match(out, /sr-only/);
});

test("clean source passes the run", (t) => {
  const f = fixture({
    "A.tsx": `<LabelledMark label="5 unread" live>5</LabelledMark>`,
    "B.tsx": `<div role="group" aria-label="Tags"><Badge>x</Badge></div>`,
  });
  t.after(f.cleanup);
  assert.equal(f.exec(), 0);
  assert.match(f.lines.join("\n"), /with no role: 0/);
});

test("test files are scanned; non-JSX files are not", (t) => {
  const f = fixture({
    "A.test.tsx": BARE_SPAN,
    "B.ts": `const s = "${BARE_SPAN.replace(/"/g, "'")}";`,
  });
  t.after(f.cleanup);
  assert.deepEqual(scan(f.scanRoot, f.repoRoot), { "ui/src/A.test.tsx": [1] });
});
