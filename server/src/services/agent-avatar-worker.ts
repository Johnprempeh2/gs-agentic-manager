import { parentPort } from "node:worker_threads";
import sharp from "sharp";
import { renderAgentSvg } from "@greatstone/shared/cliplab/static";
import { renderGemSvg } from "@greatstone/shared/gem-avatar";
import type { AgentAvatarRequest } from "./agent-avatars.js";

parentPort!.on("message", async (request: AgentAvatarRequest) => {
  try {
    const { appearance } = request;
    const svg = appearance.characterVersion === "gem-v1"
      ? renderGemSvg(appearance, request.size, request.scale, request.pose, request.muted)
      : renderAgentSvg(appearance, request.size, request.scale, request.pose, request.muted);
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    parentPort!.postMessage({ png });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : "Avatar rendering failed" });
  }
});
