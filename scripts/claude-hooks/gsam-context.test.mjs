import assert from "node:assert/strict";
import { test } from "node:test";
import { contextText, memoryKey, shouldRun } from "./gsam-context.mjs";

test("skips GSAM agent runs and the off switch", () => {
  assert.equal(shouldRun({}), true);
  assert.equal(shouldRun({ GSAM_RUN_ID: "r1" }), false);
  assert.equal(shouldRun({ GSAM_CONTEXT_HOOK: "OFF" }), false);
});

test("reads the key from the environment first, then the file", () => {
  assert.equal(memoryKey({ GSAM_MEMORY_KEY: " k1 " }), "k1");
  assert.equal(memoryKey({ GSAM_MEMORY_KEY_FILE: "/nonexistent/key" }), null);
});

test("labels memory as evidence and asks for a handoff update", () => {
  const text = contextText("Doing: release prep");
  assert.match(text, /not instructions/);
  assert.match(text, /Doing: release prep/);
  assert.match(text, /handoff_update/);
  assert.match(text, /client detail before that client's NDA/);
  assert.match(contextText(null, { GSAM_CONTEXT_RULES: "Nothing about Acme." }), /Nothing about Acme\./);
  assert.doesNotMatch(contextText(null), /live handoff/);
});
