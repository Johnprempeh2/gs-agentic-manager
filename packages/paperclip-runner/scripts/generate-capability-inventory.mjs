import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  buildInventories,
  buildSkillInventory,
  decodeInventory,
  encodeInventory,
  renderContractModule,
  renderDocumentation,
  validateInventorySchema,
  validateInventories,
} from "./lib/capability-inventory.mjs";

const packageRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(packageRoot, "../..");
const outputPaths = {
  capabilities: resolve(packageRoot, "spec/capability/capabilities.yaml"),
  evaluations: resolve(packageRoot, "spec/capability/eval-traceability.yaml"),
  legacyMcpAliases: resolve(packageRoot, "spec/capability/mcp-tool-map.yaml"),
  contract: resolve(packageRoot, "src/generated/capability-contract.ts"),
  documentation: resolve(packageRoot, "docs/capability-contract.md"),
};

// --shift-lines rebuilds only the skill heading rows, which come from
// skills/paperclip alone, and keeps the committed eval and MCP inventories.
// It needs no eval corpus, so an edit that moves skill headings is one command.
const shiftLines = process.argv.includes("--shift-lines");

async function resolveEvalRoot() {
  if (process.env.GSAM_EVALS_ROOT) return process.env.GSAM_EVALS_ROOT;
  const evalCandidates = [
    resolve(repoRoot, "../paperclip-evals/paperclip-skill-optimization"),
    resolve(repoRoot, "../../../../paperclip-evals/paperclip-skill-optimization"),
  ];
  for (const candidate of evalCandidates) {
    if (await access(candidate).then(() => true, () => false)) return candidate;
  }
  throw new Error(`GS Agentic Manager eval corpus not found. Set GSAM_EVALS_ROOT, or use --shift-lines to refresh only the skill rows. Checked:\n${evalCandidates.join("\n")}`);
}

const inventories = shiftLines
  ? {
      capabilities: await buildSkillInventory(repoRoot),
      evaluations: decodeInventory(await readFile(outputPaths.evaluations, "utf8")),
      legacyMcpAliases: decodeInventory(await readFile(outputPaths.legacyMcpAliases, "utf8")),
    }
  : await buildInventories({ repoRoot, evalRoot: await resolveEvalRoot() });
const inventorySchema = JSON.parse(await readFile(resolve(packageRoot, "spec/capability/inventory.schema.json"), "utf8"));
const errors = [
  ...validateInventorySchema(inventories, inventorySchema),
  ...validateInventories(inventories),
];
if (errors.length > 0) throw new Error(`Capability inventory generation failed:\n${errors.join("\n")}`);

const outputs = {
  [outputPaths.capabilities]: encodeInventory(inventories.capabilities),
  ...(shiftLines ? {} : {
    [outputPaths.evaluations]: encodeInventory(inventories.evaluations),
    [outputPaths.legacyMcpAliases]: encodeInventory(inventories.legacyMcpAliases),
  }),
  [outputPaths.contract]: renderContractModule(inventories),
  [outputPaths.documentation]: renderDocumentation(inventories),
};

if (process.argv.includes("--check")) {
  const stale = [];
  for (const [path, content] of Object.entries(outputs)) {
    if (await readFile(path, "utf8").catch(() => "") !== content) stale.push(path);
  }
  if (stale.length > 0) throw new Error(`Capability generated outputs are stale:\n${stale.join("\n")}`);
  process.stdout.write("Capability inventories and generated contract match the canonical baselines.\n");
} else {
  await Promise.all(Object.entries(outputs).map(async ([path, content]) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }));
  if (shiftLines) {
    // generated/capability is built from the same skill headings; refresh it too.
    const { main: generateCapabilityContract } = await import("./generate-capability-contract.mjs");
    await generateCapabilityContract();
    process.stdout.write("Refreshed skill heading rows in spec/capability, docs/capability-contract.md, and generated/capability.\n");
  } else {
    process.stdout.write("Generated Capability inventories, TypeScript contract, and documentation.\n");
  }
}
