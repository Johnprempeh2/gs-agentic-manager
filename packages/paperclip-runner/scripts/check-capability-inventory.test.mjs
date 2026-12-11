import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

import { capabilityGroups, validateInventorySchema, validateInventories } from "./lib/capability-inventory.mjs";

const inventorySchema = JSON.parse(await readFile(
  resolve(import.meta.dirname, "../spec/capability/inventory.schema.json"),
  "utf8",
));

function row(id, group = "hb") {
  return {
    id,
    group,
    sourceAnchor: "source:1",
    expectedSemantics: "semantic",
    primaryDisposition: "control_plane_owned",
    requiredGrants: [],
    assertionClasses: ["control_plane_invariant"],
    evidenceIds: [id],
  };
}

function validInventories() {
  const evaluations = Array.from({ length: 106 }, (_, index) => row(`eval-${index}`, capabilityGroups[index % capabilityGroups.length]));
  const aliases = Array.from({ length: 42 }, (_, index) => ({
    id: `mcp:tool-${index}`,
    name: `tool-${index}`,
    sourceAnchor: `source:${index + 1}`,
    expectedSemantics: `legacy semantic ${index}`,
    foldedInto: `eval:eval-${index}`,
    evidenceId: `mcp:tool-${index}`,
  }));
  for (const [index, alias] of aliases.entries()) {
    evaluations[index].legacyMcpAliases = [alias.id];
    evaluations[index].evidenceIds.push(alias.evidenceId);
  }
  return {
    capabilities: {
      schemaVersion: 2,
      inventoryRole: "normative",
      generatedFrom: ["skills/paperclip/SKILL.md"],
      rows: Array.from({ length: 156 }, (_, index) => row(`capability-${index}`)),
    },
    evaluations: {
      schemaVersion: 2,
      inventoryRole: "normative",
      generatedFrom: "paperclip-evals/cases",
      rows: evaluations,
    },
    legacyMcpAliases: {
      schemaVersion: 2,
      inventoryRole: "legacy_alias_index",
      generatedFrom: "packages/mcp-server/src/tools.ts",
      normativeSources: ["capabilities", "evaluations"],
      rows: aliases,
    },
  };
}

test("capability inventory validator accepts exact baseline counts", () => {
  const inventories = validInventories();
  assert.deepEqual(validateInventorySchema(inventories, inventorySchema), []);
  assert.deepEqual(validateInventories(inventories), []);
});

test("capability inventory validator rejects duplicate rows and invalid dispositions", () => {
  const inventories = validInventories();
  inventories.legacyMcpAliases.rows[1].id = inventories.legacyMcpAliases.rows[0].id;
  inventories.evaluations.rows[0].primaryDisposition = "both";
  const errors = validateInventories(inventories);
  assert.ok(errors.some((error) => error.includes("duplicate id")));
  assert.ok(errors.some((error) => error.includes("invalid primaryDisposition")));
});

test("capability inventory validator rejects an independent MCP classification", () => {
  const inventories = validInventories();
  inventories.legacyMcpAliases.rows[0].primaryDisposition = "optional_agent_tool";
  const schemaErrors = validateInventorySchema(inventories, inventorySchema);
  const errors = validateInventories(inventories);
  assert.ok(schemaErrors.some((error) => error.includes("boolean schema is false")));
  assert.ok(errors.some((error) => error.includes("must not define an independent primaryDisposition")));
});

test("capability inventory validator rejects missing, duplicate, and unknown MCP folds", () => {
  const inventories = validInventories();
  inventories.evaluations.rows[0].legacyMcpAliases = [];
  inventories.evaluations.rows[1].legacyMcpAliases.push(inventories.legacyMcpAliases.rows[1].id);
  inventories.legacyMcpAliases.rows[2].foldedInto = "eval:missing";
  const errors = validateInventories(inventories);
  assert.ok(errors.some((error) => error.includes("must be folded exactly once")));
  assert.ok(errors.some((error) => error.includes("unknown normative row")));
});

test("--shift-lines refreshes all skill heading rows after lines are added to the skill", async () => {
  const packageRoot = resolve(import.meta.dirname, "..");
  const repoRoot = resolve(packageRoot, "../..");
  const copyRoot = await mkdtemp(join(tmpdir(), "capability-shift-lines-"));
  try {
    const copyPackage = join(copyRoot, "packages/paperclip-runner");
    for (const path of [
      "skills/paperclip",
      "packages/mcp-server/src/tools.ts",
      ...["scripts", "spec/capability", "generated/capability", "docs/capability-contract.md", "src/generated/capability-contract.ts"]
        .map((file) => `packages/paperclip-runner/${file}`),
    ]) {
      await mkdir(dirname(join(copyRoot, path)), { recursive: true });
      await cp(join(repoRoot, path), join(copyRoot, path), { recursive: true });
    }
    await symlink(join(packageRoot, "node_modules"), join(copyPackage, "node_modules"), "dir");
    const run = (script, ...args) => spawnSync(process.execPath, [join(copyPackage, "scripts", script), ...args], {
      cwd: copyPackage,
      encoding: "utf8",
      env: { ...process.env, GSAM_EVALS_ROOT: join(copyRoot, "no-eval-corpus") },
    });

    // Three lines under the title move every later SKILL.md heading down by 3.
    const skillPath = join(copyRoot, "skills/paperclip/SKILL.md");
    const lines = (await readFile(skillPath, "utf8")).split("\n");
    const titleIndex = lines.findIndex((line) => line.startsWith("# "));
    lines.splice(titleIndex + 1, 0, "", "An added rule.", "Another added rule.");
    await writeFile(skillPath, lines.join("\n"));

    assert.notEqual(run("check-capability-inventory.mjs").status, 0, "the inventory check must fail before the shift");
    assert.notEqual(run("generate-capability-contract.mjs", "--check").status, 0, "the contract check must fail before the shift");

    const shift = run("generate-capability-inventory.mjs", "--shift-lines");
    assert.equal(shift.status, 0, shift.stderr);

    const inventoryCheck = run("check-capability-inventory.mjs");
    assert.equal(inventoryCheck.status, 0, inventoryCheck.stderr);
    const contractCheck = run("generate-capability-contract.mjs", "--check");
    assert.equal(contractCheck.status, 0, contractCheck.stderr);

    // Only SKILL.md rows below the insertion move, each by exactly 3 lines.
    const before = decodeRows(await readFile(join(packageRoot, "spec/capability/capabilities.yaml"), "utf8"));
    const after = decodeRows(await readFile(join(copyPackage, "spec/capability/capabilities.yaml"), "utf8"));
    assert.equal(after.length, before.length);
    const skillLine = (row) => Number(/^skills\/paperclip\/SKILL\.md:(\d+)$/.exec(row.sourceAnchor)?.[1]);
    let shifted = 0;
    for (const [index, row] of before.entries()) {
      const line = skillLine(row);
      const expectedShift = line > titleIndex + 1 ? 3 : 0;
      if (expectedShift) shifted += 1;
      const expectedId = expectedShift ? row.id.replace(/:\d+$/, `:${line + 3}`) : row.id;
      assert.equal(after[index].id, expectedId);
      assert.equal(after[index].title, row.title);
      assert.equal(after[index].primaryDisposition, row.primaryDisposition);
    }
    assert.ok(shifted > 20, `expected most SKILL.md rows to shift, got ${shifted}`);
    const docs = await readFile(join(copyPackage, "docs/capability-contract.md"), "utf8");
    assert.ok(docs.includes(`| ${after.find((row) => row.title === "Status Quick Guide").id} |`));
  } finally {
    await rm(copyRoot, { recursive: true, force: true });
  }
});

function decodeRows(source) {
  return JSON.parse(source.slice(source.indexOf("{"))).rows;
}
