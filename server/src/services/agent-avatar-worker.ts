import { readFile } from "node:fs/promises";
import { parentPort } from "node:worker_threads";
import sharp from "sharp";
import { renderAgentSvg } from "@greatstone/shared/cliplab/static";
import { GEM_MAP_SIDE, WEARING_STONE, colourGem, colourWear, isSolidStone, renderGem3dSvg, wearBox } from "@greatstone/shared/gem-art";
import { renderGemSvg } from "@greatstone/shared/gem-avatar";
import { agentGemWear, type GemAgentAppearance } from "@greatstone/shared";
import { inflateRawSync } from "node:zlib";
import type { AgentAvatarRequest } from "./agent-avatars.js";

const SIDE = { width: GEM_MAP_SIDE, height: GEM_MAP_SIDE, channels: 4 as const };
const map = async (file: string) => inflateRawSync(await readFile(new URL(`../gem-assets/${file}`, import.meta.url)));

/** The stone in its colours with what it wears, made the picture's own size before the SVG places it: librsvg shrinks less smoothly. */
async function stone({ appearance, size, scale, muted }: AgentAvatarRequest & { appearance: GemAgentAppearance }) {
  const solid = await map(`${appearance.gemCut}-solid.gem`), cut = isSolidStone(appearance) ? null : await map(`${appearance.gemCut}.gem`);
  let picture = sharp(colourGem(cut ?? solid, appearance, muted, solid), { raw: SIDE });
  const box = wearBox(appearance);
  if (box) {
    const { wear, shadow } = colourWear(await map(`wear-${agentGemWear(appearance)}.hat`), appearance, muted), px = (part: number) => Math.round((part / 100) * GEM_MAP_SIDE);
    const placed = async (pixels: ReturnType<typeof sharp>, { x, y, width, height }: typeof WEARING_STONE) =>
      ({ input: await pixels.resize(px(width), px(height), { fit: "fill" }).png().toBuffer(), left: px(x), top: px(y) });
    picture = sharp(await sharp({ create: { ...SIDE, background: "#00000000" } }).composite([
      await placed(picture, WEARING_STONE),
      { ...await placed(sharp(shadow, { raw: SIDE }), box), blend: "atop" },
      await placed(sharp(wear, { raw: SIDE }), box),
    ]).png().toBuffer());
  }
  const png = await picture.resize(Math.min(GEM_MAP_SIDE, size * scale)).png().toBuffer();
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
