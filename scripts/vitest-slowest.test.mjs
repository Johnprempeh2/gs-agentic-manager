import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { renderTable, slowest, summarise, testCases } from "./vitest-slowest.mjs";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "vitest-slowest.mjs");
const root = "/repo";

function report(files) {
  return {
    testResults: Object.entries(files).map(([name, tests]) => ({
      name: path.join(root, name),
      assertionResults: tests.map(([title, duration]) => ({
        ancestorTitles: ["suite"],
        title,
        fullName: `suite ${title}`,
        status: "passed",
        duration,
      })),
    })),
  };
}

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "vitest-slowest-"));
}

test("testCases reads file, full name and duration, repo-relative", () => {
  const cases = testCases(report({ "a/x.test.ts": [["one", 12.4]] }), root);
  assert.deepEqual(cases, [{ file: "a/x.test.ts", name: "suite one", ms: 12.4 }]);
});

test("testCases skips tests with no duration (skipped or todo)", () => {
  const r = report({ "a/x.test.ts": [["ran", 5]] });
  r.testResults[0].assertionResults.push({ title: "skipped", fullName: "suite skipped", status: "skipped", duration: null });
  assert.deepEqual(testCases(r, root).map((c) => c.name), ["suite ran"]);
});

test("slowest sorts by duration, longest first, and keeps the top N", () => {
  const cases = Array.from({ length: 15 }, (_, i) => ({ file: "f.test.ts", name: `t${i}`, ms: i * 10 }));
  const top = slowest(cases, 10);
  assert.equal(top.length, 10);
  assert.deepEqual(top.map((c) => c.ms), [140, 130, 120, 110, 100, 90, 80, 70, 60, 50]);
});

test("renderTable makes one row per test with file, name and rounded ms", () => {
  const table = renderTable([{ file: "a.test.ts", name: "a | b\nc", ms: 30012.6 }], { title: "10 slowest tests" });
  assert.match(table, /^### 10 slowest tests$/m);
  assert.match(table, /^\| # \| File \| Test \| ms \|$/m);
  assert.match(table, /^\| 1 \| a\.test\.ts \| a \\\| b c \| 30013 \|$/m);
});

test("summarise merges every report in a directory", () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "vitest-1.json"), JSON.stringify(report({ "a.test.ts": [["fast", 1], ["slow", 30000]] })));
  writeFileSync(path.join(dir, "vitest-2.json"), JSON.stringify(report({ "b.test.ts": [["medium", 500]] })));
  const out = summarise([dir], { top: 2 });
  assert.match(out, /### 2 slowest tests/);
  const rows = out.split("\n").filter((line) => /^\| \d/.test(line));
  assert.equal(rows.length, 2);
  assert.match(rows[0], /slow \| 30000 \|$/);
  assert.match(rows[1], /medium \| 500 \|$/);
});

test("a missing report directory prints a one-line note", () => {
  const out = summarise([path.join(tempDir(), "missing")]);
  assert.match(out, /^10 slowest tests: no vitest JSON report was written \(.+\)\.\n$/);
});

test("an empty report prints a one-line note", () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "vitest-1.json"), JSON.stringify({ testResults: [] }));
  assert.match(summarise([dir]), /^10 slowest tests: the vitest JSON report has no timed tests/);
});

test("a broken report is counted, and the readable ones still print", () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, "vitest-1.json"), "{not json");
  writeFileSync(path.join(dir, "vitest-2.json"), JSON.stringify(report({ "a.test.ts": [["ok", 3]] })));
  const out = summarise([dir]);
  assert.match(out, /\| suite ok \| 3 \|/);
  assert.match(out, /1 of 2 reports could not be read\./);
});

test("the CLI exits 0 with a note when there is no report", () => {
  const result = spawnSync(process.execPath, [script, path.join(tempDir(), "missing"), "--title", "10 slowest tests (ui)"], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^10 slowest tests \(ui\): no vitest JSON report was written/);
});

test("the CLI exits 0 and prints the table for a report", () => {
  const dir = tempDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "vitest-1.json"), JSON.stringify(report({ "a.test.ts": [["slow", 42]] })));
  const result = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /\| 1 \| .*a\.test\.ts \| suite slow \| 42 \|/);
});
