import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { findBareClickableDivs, compare, lowerBaseline, readBaseline, run, scan } from "./check-clickable-divs.mjs";

function fixture(files) {
  const repoRoot = mkdtempSync(path.join(os.tmpdir(), "clickable-divs-"));
  const scanRoot = path.join(repoRoot, "ui/src");
  mkdirSync(scanRoot, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(scanRoot, name), content);
  }
  const baselinePath = path.join(repoRoot, "baseline.json");
  const lines = [];
  const exec = (argv = []) => {
    lines.length = 0;
    return run({ argv, scanRoot, repoRoot, baselinePath, log: (l) => lines.push(l) });
  };
  return {
    repoRoot,
    scanRoot,
    baselinePath,
    lines,
    exec,
    write: (name, content) => writeFileSync(path.join(scanRoot, name), content),
    cleanup: () => rmSync(repoRoot, { recursive: true, force: true }),
  };
}

const BARE = `<div className="row" onClick={() => select(id)}>{title}</div>`;

test("counts a div with onClick and no keyboard path, on one line or many", () => {
  const src = [
    `export function A() {`,
    `  return (`,
    `    <>`,
    `      ${BARE}`,
    `      <div`,
    `        className="card"`,
    `        onClick={() => {`,
    `          open(a > b ? a : b);`,
    `        }}`,
    `      >`,
    `        x`,
    `      </div>`,
    `    </>`,
    `  );`,
    `}`,
  ].join("\n");
  assert.deepEqual(findBareClickableDivs(src), [4, 5]);
});

test("does not count a div that has a keyboard path", () => {
  const src = [
    `<div onClick={go} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace(go)}>a</div>`,
    `<div onClick={go} tabIndex={-1}>b</div>`,
    `<div onClick={go} onKeyDown={onKey}>c</div>`,
    `<div role="presentation" onClick={go}>d</div>`,
  ].join("\n");
  assert.deepEqual(findBareClickableDivs(src), []);
});

test("does not count stopPropagation-only wrappers or prop spreads", () => {
  const src = [
    `<div onClick={(e) => e.stopPropagation()}>a</div>`,
    `<div className="pt-0.5" onClick={(event) => event.stopPropagation()}>b</div>`,
    `<div onClick={e => { e.preventDefault(); e.stopPropagation(); }}>c</div>`,
    `<div onClick={onClick} {...rest}>d</div>`,
  ].join("\n");
  assert.deepEqual(findBareClickableDivs(src), []);
});

test("a wrapper that stops the event and then does something is counted", () => {
  const src = `<div onClick={(e) => { e.stopPropagation(); select(id); }}>a</div>`;
  assert.deepEqual(findBareClickableDivs(src), [1]);
});

test("only div tags are counted; buttons, spans and nested onClick in children are not", () => {
  const src = [
    `<button onClick={go}>a</button>`,
    `<span onClick={go}>b</span>`,
    `<div className="x"><button onClick={go}>c</button></div>`,
    `<div className="y" title={<span onClick={go}>d</span>} />`,
    `<divider onClick={go} />`,
  ].join("\n");
  assert.deepEqual(findBareClickableDivs(src), []);
});

test("same counts pass", (t) => {
  const f = fixture({ "A.tsx": BARE });
  t.after(f.cleanup);
  assert.equal(f.exec(["--init"]), 0);
  assert.equal(f.exec(), 0);
});

test("adding one bare clickable div fails and names the file and line", (t) => {
  const f = fixture({ "A.tsx": BARE });
  t.after(f.cleanup);
  f.exec(["--init"]);
  f.write("A.tsx", `${BARE}\n<p>between</p>\n${BARE}`);
  assert.equal(f.exec(), 1);
  const out = f.lines.join("\n");
  assert.match(out, /ui\/src\/A\.tsx: 1 → 2/);
  assert.match(out, /ui\/src\/A\.tsx:3/);
  assert.match(out, /keyboard-activation\.ts/);
});

test("a new file with a bare clickable div fails (saved count is 0)", (t) => {
  const f = fixture({ "A.tsx": BARE });
  t.after(f.cleanup);
  f.exec(["--init"]);
  f.write("B.tsx", BARE);
  assert.equal(f.exec(), 1);
  assert.match(f.lines.join("\n"), /ui\/src\/B\.tsx: 0 → 1/);
});

test("giving the div a keyboard path passes, and --update lowers the saved count", (t) => {
  const f = fixture({ "A.tsx": `${BARE}\n${BARE}`, "B.tsx": BARE });
  t.after(f.cleanup);
  f.exec(["--init"]);
  f.write("A.tsx", `${BARE}\n<div onClick={go} role="button" tabIndex={0} onKeyDown={k}>x</div>`);
  f.write("B.tsx", `<button onClick={go}>x</button>`);
  assert.equal(f.exec(), 0);
  assert.match(f.lines.join("\n"), /ui\/src\/A\.tsx: 2 → 1/);

  assert.equal(f.exec(["--update"]), 0);
  assert.deepEqual(readBaseline(f.baselinePath), { "ui/src/A.tsx": 1 });

  // Creeping back up to the old count now fails.
  f.write("A.tsx", `${BARE}\n${BARE}`);
  assert.equal(f.exec(), 1);
});

test("--update never raises a saved count", () => {
  const baseline = { "a.tsx": 1, "b.tsx": 3 };
  const current = { "a.tsx": 2, "b.tsx": 1, "c.tsx": 1 };
  assert.deepEqual(lowerBaseline(baseline, current), { "a.tsx": 1, "b.tsx": 1 });
  const findings = { "a.tsx": [1, 2], "b.tsx": [1], "c.tsx": [1] };
  assert.equal(compare(lowerBaseline(baseline, current), findings).increased.length, 2);
});

test("--init refuses to overwrite an existing baseline", (t) => {
  const f = fixture({ "A.tsx": BARE });
  t.after(f.cleanup);
  f.exec(["--init"]);
  const saved = readFileSync(f.baselinePath, "utf8");
  f.write("A.tsx", `${BARE}\n${BARE}`);
  assert.equal(f.exec(["--init"]), 1);
  assert.equal(readFileSync(f.baselinePath, "utf8"), saved);
});

test("test files and non-JSX files are not scanned", (t) => {
  const f = fixture({ "A.test.tsx": BARE, "B.ts": `const s = "${BARE.replace(/"/g, "'")}";` });
  t.after(f.cleanup);
  assert.deepEqual(scan(f.scanRoot, f.repoRoot), {});
});
