// Copies the agent icons' shapes out of lucide-react for the gem pictures the server draws (packages/shared/src/gem-symbols.ts).
// Run again after changing AGENT_ICON_NAMES: node scripts/sync-agent-gem-symbols.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../ui/package.json", import.meta.url));
const lucide = require("lucide-react"), { createElement } = require("react"), { renderToStaticMarkup } = require("react-dom/server");
const names = /AGENT_ICON_NAMES = \[([^\]]+)\]/.exec(readFileSync("packages/shared/src/constants.ts", "utf8"))[1].match(/[a-z-]+(?=")/g);
const icons = Object.fromEntries(names.map((name) => {
  const Icon = lucide[name.replace(/(^|-)([a-z])/g, (_, __, letter) => letter.toUpperCase())];
  if (!Icon) throw new Error(`lucide-react has no ${name}`);
  return [name, renderToStaticMarkup(createElement(Icon)).replace(/^<svg[^>]*>|<\/svg>$/g, "").replace(/><\/(path|circle|rect|line|ellipse|polyline|polygon)>/g, "/>")];
}));
writeFileSync("packages/shared/src/gem-symbols.ts", `// Generated from lucide-react (ISC) by scripts/sync-agent-gem-symbols.mjs. Do not edit.
import type { AGENT_ICON_NAMES } from "./constants.js";

/** Each agent icon's shapes on a 24 x 24 grid, drawn as 2-wide strokes. */
export const GEM_SYMBOLS: Record<(typeof AGENT_ICON_NAMES)[number], string> = ${JSON.stringify(icons, null, 2)};
`);
console.log(`${names.length} symbols`);
