// Run: node cli/node_modules/tsx/dist/cli.mjs --test scripts/client-instance/runbook-sandbox-tests.test.ts
// GRE-10011: the runbook names every client-instance sandbox test, so none is
// left unlisted (billing.sandbox-test.sh was, until this test).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const runbook = readFileSync(path.join(here, "../../doc/CLIENT-INSTANCES.md"), "utf8");
const sandboxTests = readdirSync(here).filter((name) => name.endsWith(".sandbox-test.sh")).sort();

test("there are sandbox tests to check", () => {
  assert.ok(sandboxTests.length > 0);
});

test("doc/CLIENT-INSTANCES.md names every scripts/client-instance/*.sandbox-test.sh", () => {
  const missing = sandboxTests.filter((name) => !runbook.includes(`scripts/client-instance/${name}`));
  assert.deepEqual(missing, [], `add these to doc/CLIENT-INSTANCES.md: ${missing.join(", ")}`);
});
