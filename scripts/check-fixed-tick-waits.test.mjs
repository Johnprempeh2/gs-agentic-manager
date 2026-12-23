import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { findFixedTickWaits, lowerBaseline, readBaseline, run, scan } from "./check-fixed-tick-waits.mjs";

function fixture(files) {
  const repoRoot = mkdtempSync(path.join(os.tmpdir(), "fixed-tick-waits-"));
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
    baselinePath,
    lines,
    exec,
    write: (name, content) => writeFileSync(path.join(scanRoot, name), content),
    cleanup: () => rmSync(repoRoot, { recursive: true, force: true }),
  };
}

const SLEEP = `await new Promise((resolve) => setTimeout(resolve, 0));`;
const FLUSH_HELPER = `async function flushReact() {\n  await act(async () => { ${SLEEP} });\n}`;
const testWith = (...body) => `it("x", async () => {\n${body.map((b) => `  ${b}`).join("\n")}\n});`;

test("counts timer sleeps with any delay and window.setTimeout", () => {
  const src = [
    SLEEP,
    `await new Promise((r) => window.setTimeout(r, 10));`,
    `await new Promise((resolve) => setTimeout(resolve));`,
    `await new Promise((resolve) => setTimeout(resolve, HOLD_MS + 400));`,
  ].join("\n");
  assert.deepEqual(findFixedTickWaits(src), [1, 2, 3, 4]);
});

test("does not count inline-callback timers, fake-timer calls or comments", () => {
  const src = [
    `setTimeout(() => onClose(), 0);`,
    `vi.useFakeTimers({ toFake: ["setTimeout"] });`,
    `vi.advanceTimersByTime(100);`,
    `// await new Promise((resolve) => setTimeout(resolve, 0));`,
    `/* setTimeout(resolve, 0) */`,
    `const label = "setTimeout(resolve, 0)";`,
  ].join("\n");
  assert.deepEqual(findFixedTickWaits(src), []);
});

test("counts every use of a same-file wait helper, not its declaration", () => {
  const src = [
    FLUSH_HELPER, // lines 1-3, the sleep on line 2
    `const settle = () => new Promise((r) => setTimeout(r, 0));`, // line 4
    testWith(`await flushReact();`, `await act(flushReact);`, `await settle();`), // lines 5-9
  ].join("\n");
  assert.deepEqual(findFixedTickWaits(src), [2, 4, 6, 7, 8]);
});

test("condition waits and non-wait helpers only count their own sleep line", () => {
  const src = [
    `async function flushUntil(ok) {`,
    `  while (!ok()) await new Promise((r) => setTimeout(r, 0));`,
    `}`,
    `async function renderPage() {`,
    `  ${SLEEP}`,
    `}`,
    testWith(`await renderPage();`, `await flushUntil(() => done);`, `await screen.findByText("Saved");`),
  ].join("\n");
  assert.deepEqual(findFixedTickWaits(src), [2, 5]);
});

test("unchanged counts pass", (t) => {
  const f = fixture({ "A.test.tsx": `${FLUSH_HELPER}\n${testWith("await flushReact();")}` });
  t.after(f.cleanup);
  assert.equal(f.exec(["--init"]), 0);
  assert.equal(f.exec(), 0);
  assert.match(f.lines.join("\n"), /No ui test file has more fixed-tick waits/);
});

test("a file whose count goes up fails, naming the file, the line and the fix", (t) => {
  const f = fixture({ "A.test.tsx": `${FLUSH_HELPER}\n${testWith("await flushReact();")}` });
  t.after(f.cleanup);
  f.exec(["--init"]);
  // A new test in the old file that leans on the old flushReact helper.
  f.write("A.test.tsx", `${FLUSH_HELPER}\n${testWith("await flushReact();")}\n${testWith("await flushReact();")}`);
  assert.equal(f.exec(), 1);
  const out = f.lines.join("\n");
  assert.match(out, /ui\/src\/A\.test\.tsx: 2 → 3/);
  assert.match(out, /ui\/src\/A\.test\.tsx:8/);
  assert.match(out, /findByText/);
  assert.match(out, /vi\.waitFor/);
});

test("a new file that adds fixed-tick waits fails (saved count is 0)", (t) => {
  const f = fixture({ "A.test.tsx": testWith(SLEEP) });
  t.after(f.cleanup);
  f.exec(["--init"]);
  f.write("B.test.tsx", testWith(SLEEP));
  assert.equal(f.exec(), 1);
  assert.match(f.lines.join("\n"), /ui\/src\/B\.test\.tsx: 0 → 1/);
});

test("a new file that waits with findBy or vi.waitFor passes", (t) => {
  const f = fixture({ "A.test.tsx": testWith(SLEEP) });
  t.after(f.cleanup);
  f.exec(["--init"]);
  f.write("B.test.tsx", testWith(`await screen.findByRole("button");`, `await vi.waitFor(() => expect(save).toHaveBeenCalled());`));
  assert.equal(f.exec(), 0);
});

test("a lower count passes, and --update changes only the saved start file", (t) => {
  const f = fixture({ "A.test.tsx": testWith(SLEEP, SLEEP), "B.test.tsx": testWith(SLEEP) });
  t.after(f.cleanup);
  f.exec(["--init"]);
  f.write("A.test.tsx", testWith(SLEEP, `await screen.findByText("Saved");`));
  f.write("B.test.tsx", testWith(`await vi.waitFor(() => expect(x).toBe(1));`));
  assert.equal(f.exec(), 0);
  assert.match(f.lines.join("\n"), /ui\/src\/A\.test\.tsx: 2 → 1/);

  assert.equal(f.exec(["--update"]), 0);
  assert.deepEqual(readBaseline(f.baselinePath), { "ui/src/A.test.tsx": 1 });

  // Creeping back up to the old count now fails.
  f.write("A.test.tsx", testWith(SLEEP, SLEEP));
  assert.equal(f.exec(), 1);
});

test("--update never raises a saved count", () => {
  assert.deepEqual(lowerBaseline({ "a.tsx": 1, "b.tsx": 3 }, { "a.tsx": 2, "b.tsx": 1, "c.tsx": 1 }), {
    "a.tsx": 1,
    "b.tsx": 1,
  });
});

test("--init refuses to overwrite an existing baseline", (t) => {
  const f = fixture({ "A.test.tsx": testWith(SLEEP) });
  t.after(f.cleanup);
  f.exec(["--init"]);
  const saved = readFileSync(f.baselinePath, "utf8");
  f.write("A.test.tsx", testWith(SLEEP, SLEEP));
  assert.equal(f.exec(["--init"]), 1);
  assert.equal(readFileSync(f.baselinePath, "utf8"), saved);
});

test("only test files are scanned", (t) => {
  const f = fixture({ "A.tsx": SLEEP, "b.ts": SLEEP, "C.test.ts": SLEEP });
  t.after(f.cleanup);
  assert.deepEqual(Object.keys(scan(path.dirname(f.baselinePath) + "/ui/src", path.dirname(f.baselinePath))), [
    "ui/src/C.test.ts",
  ]);
});
