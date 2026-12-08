import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ALLOW_FILE,
  checkReach,
  expandScripts,
  globToRegExp,
  parseAllow,
  projectFiles,
  readConfigArray,
  readRunCommands,
  testPatternsIn,
  vitestRunsIn,
} from "./check-test-reach.mjs";

const orphan = "scripts/new-tool/new-tool.test.ts";
const files = ["packages/widget/src/widget.test.ts", "packages/widget/dist/widget.test.ts", orphan, "README.md"];
const widget = { dir: "packages/widget", include: ["src/**/*.test.ts"], exclude: null };

function reach({ projects = [], workflow = "", scripts = {}, allow = "", baseAllow = null } = {}) {
  const vitestReached = new Set(projects.flatMap((project) => projectFiles(project, files)));
  const commands = readRunCommands(workflow).map((command) => expandScripts(command, scripts));
  return checkReach({
    files,
    vitestReached,
    workflowPatterns: testPatternsIn(commands),
    allow: parseAllow(allow).entries,
    baseAllow: baseAllow === null ? null : parseAllow(baseAllow).entries,
  });
}

test("fails on a test file that no project or workflow step reaches, naming it and where to add it", () => {
  const { problems, unreached } = reach({ projects: [widget] });
  assert.deepEqual(new Set(unreached), new Set([orphan, "packages/widget/dist/widget.test.ts"]));
  const problem = problems.find((p) => p.startsWith(orphan));
  assert.ok(problem, problems.join("\n"));
  assert.match(problem, /vitest\.config\.ts/);
  assert.match(problem, /fork-ci\.yml/);
  assert.ok(problem.includes(ALLOW_FILE));
});

test("passes when the file is in a vitest project's include", () => {
  const project = { dir: "scripts/new-tool", include: null, exclude: null }; // vitest's default include
  const { problems } = reach({ projects: [widget, project], allow: "packages/widget/dist/widget.test.ts  # built copy" });
  assert.deepEqual(problems, []);
});

test("passes when the file is in the allow file", () => {
  const { problems } = reach({
    projects: [widget],
    allow: `# header\n${orphan}  # needs a live instance\npackages/widget/dist/widget.test.ts  # built copy\n`,
  });
  assert.deepEqual(problems, []);
});

test("passes when a workflow step runs it, directly or through a package script", () => {
  const direct = "jobs:\n  a:\n    steps:\n      - name: New tool\n        run: node --test scripts/new-tool/*.test.ts\n";
  assert.deepEqual(reach({ projects: [widget], workflow: direct, allow: "packages/widget/dist/widget.test.ts  # x" }).problems, []);

  const viaScript = "      - run: |\n          set -e\n          npm run --silent test:new-tool\n";
  const scripts = { "test:new-tool": "pnpm run inner", inner: `node --test ${orphan}` };
  assert.deepEqual(
    reach({ projects: [widget], workflow: viaScript, scripts, allow: "packages/widget/dist/widget.test.ts  # x" }).problems,
    [],
  );
});

test("reads whole-folder vitest runs and their --exclude globs from workflow steps", () => {
  const workflow =
    "      - run: |\n          pnpm run build:rust\n" +
    "          pnpm --dir packages/widget/ exec vitest run --shard=1/2 --exclude src/flaky.test.ts --exclude src/b.test.ts\n" +
    "      - run: pnpm --dir packages/other exec vitest run src/one.test.ts\n";
  assert.deepEqual(vitestRunsIn(readRunCommands(workflow)), [
    { dir: "packages/widget", exclude: ["src/flaky.test.ts", "src/b.test.ts"] },
  ]);

  const project = { ...widget, exclude: ["src/flaky.test.ts"] };
  const tree = ["packages/widget/src/a.test.ts", "packages/widget/src/flaky.test.ts"];
  assert.deepEqual(projectFiles(project, tree), ["packages/widget/src/a.test.ts"]);
});

test("reads a package script's `vitest run --config <dir>/vitest.config.ts` as a whole-folder run", () => {
  const workflow = "      - run: pnpm test:e2e:widget\n      - run: pnpm test:e2e:one\n      - run: npx vitest run\n";
  const scripts = {
    "test:e2e:widget": "vitest run --config packages/widget/vitest.config.ts --exclude src/flaky.test.ts",
    "test:e2e:one": "vitest run --config packages/other/vitest.config.ts src/one.test.ts",
  };
  const commands = readRunCommands(workflow).map((command) => expandScripts(command, scripts));
  assert.deepEqual(vitestRunsIn(commands), [{ dir: "packages/widget", exclude: ["src/flaky.test.ts"] }]);
});

test("the allow list only shrinks: reached, deleted and (with a base) new entries fail", () => {
  const { problems } = reach({
    projects: [widget],
    allow: [
      `${orphan}  # new`,
      "packages/widget/dist/widget.test.ts  # built copy",
      "packages/widget/src/widget.test.ts  # stale: CI runs it",
      "gone/old.test.ts  # deleted",
    ].join("\n"),
    baseAllow: "packages/widget/dist/widget.test.ts  # built copy\npackages/widget/src/widget.test.ts  # x\ngone/old.test.ts  # x",
  });
  assert.equal(problems.length, 3, problems.join("\n"));
  assert.match(problems.join("\n"), /widget\/src\/widget\.test\.ts is now run by CI/);
  assert.match(problems.join("\n"), /gone\/old\.test\.ts no longer exists/);
  assert.match(problems.join("\n"), /new-tool\.test\.ts is a new entry/);
});

test("allow lines need a reason", () => {
  assert.equal(parseAllow(`${orphan}\n`).errors.length, 1);
  assert.equal(parseAllow(`${orphan}  # why\n`).errors.length, 0);
});

test("reads include arrays from vitest configs", () => {
  assert.deepEqual(readConfigArray('test: { include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"] }', "include"), [
    "src/**/*.test.ts",
    "scripts/**/*.test.mjs",
  ]);
  // ui: a css include of regexes is not the test include
  assert.equal(readConfigArray("test: { css: { include: [/motion-tokens\\.css/] }, setupFiles: [] }", "include"), null);
  assert.deepEqual(readConfigArray('include: [path.join(dirname, "src/**/*.test.ts")]', "include"), ["src/**/*.test.ts"]);
});

test("glob matching", () => {
  assert.ok(globToRegExp("src/**/*.test.ts").test("src/a.test.ts"));
  assert.ok(globToRegExp("src/**/*.test.ts").test("src/a/b/c.test.ts"));
  assert.ok(!globToRegExp("src/*.test.ts").test("src/a/c.test.ts"));
  assert.ok(globToRegExp("**/dist/**").test("dist/x.test.ts"));
  assert.ok(globToRegExp("a/*.{ts,mjs}").test("a/x.mjs"));
});
