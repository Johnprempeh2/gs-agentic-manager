import { readFile } from "node:fs/promises";
import { parentPort } from "node:worker_threads";
import sharp from "sharp";
import { renderAgentSvg } from "@greatstone/shared/cliplab/static";
import { GEM_MAP_SIDE, colourGem, renderGem3dSvg } from "@greatstone/shared/gem-art";
import { renderGemSvg } from "@greatstone/shared/gem-avatar";
import type { GemAgentAppearance } from "@greatstone/shared";
import { inflateRawSync } from "node:zlib";
import type { AgentAvatarRequest } from "./agent-avatars.js";

/** The stone in its colours, made the picture's own size before the SVG places it: librsvg shrinks less smoothly. */
async function stone({ appearance, size, scale, muted }: AgentAvatarRequest & { appearance: GemAgentAppearance }) {
  const map = inflateRawSync(await readFile(new URL(`../gem-assets/${appearance.gemCut}.gem`, import.meta.url)));
  const png = await sharp(colourGem(map, appearance, muted), { raw: { width: GEM_MAP_SIDE, height: GEM_MAP_SIDE, channels: 4 } })
    .resize(Math.min(GEM_MAP_SIDE, size * scale)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

parentPort!.on("message", async (request: AgentAvatarRequest) => {
  try {
    const { appearance } = request;
    const svg = appearance.characterVersion === "cap-v1"
      ? renderAgentSvg(appearance, request.size, request.scale, request.pose, request.muted)
      : appearance.characterVersion === "gem-v2"
        ? renderGem3dSvg(appearance, request.size, request.scale, request.pose, request.muted, await stone({ ...request, appearance }))
        : renderGemSvg(appearance, request.size, request.scale, request.pose, request.muted);
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    parentPort!.postMessage({ png });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : "Avatar rendering failed" });
  }
});
