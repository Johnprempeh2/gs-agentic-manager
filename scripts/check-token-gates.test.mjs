import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { findProjectHexFallbackIssues, scanProjectHexFallbacks } from "./check-token-gates.mjs";

// Gate 5 (GRE-8180): a project with no colour always uses the --project-none
// token. Any raw hex fallback on a project colour expression must fail.

test("gate 5 fails on raw hex project fallbacks in every spelling", () => {
  const cases = [
    `style={{ backgroundColor: project?.color ?? "#6366f1" }}`,
    `const accentColor = projectColor ?? "#64748b";`,
    `style: { backgroundColor: selectedProject.color ?? "#6366f1" },`,
    `style={{ backgroundColor: row.project.color ?? '#64748b' }}`,
    `style={{ backgroundColor: option.projectColor || "#abc" }}`,
    "const c = currentProject.color ?? `#64748b`;",
  ];
  for (const source of cases) {
    assert.equal(findProjectHexFallbackIssues(source).length, 1, source);
  }
});

test("gate 5 passes on the --project-none token and on non-project colours", () => {
  const clean = [
    `style={{ backgroundColor: project?.color ?? "var(--project-none)" }}`,
    `const accentColor = projectColor ?? PROJECT_NONE_TOKEN;`,
    `const contrastColor = projectColor ?? projectNoneHex();`,
    `const [newLabelColor, setNewLabelColor] = useState("#6366f1");`,
    `style={{ backgroundColor: label.color ?? "#64748b" }}`,
    `color: project.color,`,
  ];
  for (const source of clean) {
    assert.deepEqual(findProjectHexFallbackIssues(source), [], source);
  }
});

test("gate 5 scans lib and plugins but skips test files, and reports file and line", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "token-gates-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "plugins"), { recursive: true });
  mkdirSync(path.join(root, "lib"), { recursive: true });
  writeFileSync(
    path.join(root, "plugins", "picker.ts"),
    `const a = 1;\nconst b = { backgroundColor: project?.color ?? "#6366f1" };\n`,
  );
  writeFileSync(path.join(root, "lib", "ok.ts"), `export const c = project.color ?? "var(--project-none)";\n`);
  writeFileSync(path.join(root, "lib", "ok.test.ts"), `const mock = { color: project.color ?? "#64748b" };\n`);

  const violations = scanProjectHexFallbacks(root);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, "ui/src/plugins/picker.ts");
  assert.equal(violations[0].line, 2);
  assert.match(violations[0].snippet, /#6366f1/);
});

test("gate 5 is clean on this checkout", () => {
  assert.deepEqual(scanProjectHexFallbacks(), []);
});
