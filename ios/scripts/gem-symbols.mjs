// Writes the symbols an agent's gem can carry into the asset catalog, from the ones the server and the website draw.
// Run from ios/: node scripts/gem-symbols.mjs [../packages/shared/src/gem-symbols.ts]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { GEM_SYMBOLS } = await import(pathToFileURL(resolve(process.argv[2] ?? "../packages/shared/src/gem-symbols.ts")));
const folder = "GSAM/Assets.xcassets/GemSymbols", info = { author: "xcode", version: 1 };
const json = (path, value) => writeFileSync(`${path}/Contents.json`, `${JSON.stringify(value, null, 2)}\n`);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
json(folder, { info, properties: { "provides-namespace": true } });
for (const [name, shapes] of Object.entries(GEM_SYMBOLS)) {
  const set = `${folder}/${name}.imageset`;
  mkdirSync(set);
  json(set, { images: [{ filename: `${name}.svg`, idiom: "universal" }], info, properties: { "template-rendering-intent": "template" } });
  writeFileSync(`${set}/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>\n`);
}
