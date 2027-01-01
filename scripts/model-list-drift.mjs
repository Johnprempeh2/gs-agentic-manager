#!/usr/bin/env node
// Lists models the installed Codex CLI offers that GSAM's Codex dropdown does not.
// Part of the monthly model check (doc/MODEL-REFRESH.md). Exit 1 when something is missing.
//   node scripts/model-list-drift.mjs
// Claude has no such catalogue without an API key, so the runbook checks it by hand.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../packages/adapters/codex-local/src/index.ts", import.meta.url), "utf8");
const ours = new Set([...source.matchAll(/["'`](gpt-[\w.-]+|o\d[\w-]*|codex-[\w-]+)["'`]/g)].map((m) => m[1]));
const catalogue = JSON.parse(execFileSync(process.env.CODEX_BIN ?? "codex", ["debug", "models"], { encoding: "utf8" }));
const listed = (catalogue.models ?? catalogue).filter((m) => m.visibility === "list");
const missing = listed.filter((m) => !ours.has(m.slug));
for (const m of missing) {
  console.log(`${m.slug}\t${m.display_name}\tefforts: ${(m.supported_reasoning_levels ?? []).map((e) => e.effort).join(",")}`);
}
console.log(missing.length ? `${missing.length} Codex model(s) missing from GSAM.` : `Codex list is current (${listed.length} models checked).`);
process.exit(missing.length ? 1 : 0);
