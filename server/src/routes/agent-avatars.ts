import { finished, pipeline } from "node:stream/promises";
import { Router } from "express";
import { z } from "zod";
import { AGENT_PALETTE_IDS, AGENT_AVATAR_SIZES, CHARACTER_STATES, agentAppearanceSchema, type AgentAvatarSize } from "@greatstone/shared";
import { AvatarAdmissionError, createAgentAvatarService } from "../services/agent-avatars.js";
import { createStorageProviderFromConfig } from "../storage/provider-registry.js";
import { loadConfig } from "../config.js";
import { logger } from "../middleware/logger.js";

const requestSchema = z.object({
  palette: z.enum([...AGENT_PALETTE_IDS, "muted-dream"]),
  pose: z.enum(CHARACTER_STATES),
  size: z.string().regex(/^\d+$/).default("512").transform(Number).refine(n => (AGENT_AVATAR_SIZES as readonly number[]).includes(n)),
  scale: z.enum(["1", "2"]).default("1"),
}).strict();

/**
 * What the file name says besides the pose, which is always last: nothing for
 * cap-v1, `{style}.{cut}` for gem-v1 (the flat drawing) and
 * `{style}.{cut}.{mark}` for gem-v2 (the same gem in 3D), with `.{wears}` after
 * it when the gem wears something.
 */
const FILE_PARTS: Record<string, readonly string[]> = { "cap-v1": [], "gem-v1": ["gemStyle", "gemCut"], "gem-v2": ["gemStyle", "gemCut", "mark", "wears"] };
function parseFile(version: string, file: string) {
  const values = file.slice(0, -".png".length).split("."), pose = values.pop();
  const names = version === "gem-v2" && values.length === 3 ? FILE_PARTS[version].slice(0, 3) : FILE_PARTS[version];
  if (!names || values.length !== names.length) return null;
  return { pose, look: Object.fromEntries(names.map((name, i) => [name, values[i]])) };
}

/**
 * Public preset artwork only. No agent lookup or tenant data is exposed.
 *
 * The service (and its worker pool) is created on the first request, so an
 * instance that never serves an avatar never starts a worker; `close` lets
 * the application's orderly shutdown end the pool instead of leaving renders
 * running past HTTP teardown.
 */
export function agentAvatarRoutes(injected?: ReturnType<typeof createAgentAvatarService>): { router: ReturnType<typeof Router>; close(): Promise<void> } {
  const router = Router();
  let service = injected;
  router.get("/agent-avatars/:version/:palette/:file", async (req, res) => {
    const file = String(req.params.file);
    const version = String(req.params.version);
    const named = file.endsWith(".png") ? parseFile(version, file) : null;
    const parsed = requestSchema.safeParse({ ...req.query, palette: req.params.palette, pose: named?.pose });
    const muted = req.params.palette === "muted-dream";
    const look = agentAppearanceSchema.safeParse({ schemaVersion: 1, characterVersion: version, paletteId: muted ? AGENT_PALETTE_IDS[0] : req.params.palette, ...named?.look });
    if (!parsed.success || !look.success || Object.keys(req.query).some(key => key !== "size" && key !== "scale")) {
      res.setHeader("Cache-Control", "no-store");
      res.status(400).json({ error: "Unsupported avatar version, palette, pose, size, or scale" }); return;
    }
    const { pose, size, scale } = parsed.data;
    try {
      service ??= createAgentAvatarService(createStorageProviderFromConfig(loadConfig()));
      const { stream, byteSize, etag } = await service.get({ appearance: look.data, muted, pose, size: size as AgentAvatarSize, scale: Number(scale) as 1 | 2 }, req.ip || req.socket.remoteAddress || "unknown");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("ETag", etag);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.type("png");
      const validators = req.get("if-none-match")?.split(",").map(value => value.trim().replace(/^W\//, ""));
      if (validators?.some(value => value === "*" || value === etag)) {
        // ReadStream opens asynchronously. Await disposal so a concurrent cache
        // deletion cannot emit an unhandled open error after the 304 is sent.
        stream.destroy();
        await finished(stream, { cleanup: true }).catch(() => {});
        res.status(304).end(); return;
      }
      res.setHeader("Content-Length", byteSize);
      await pipeline(stream, res);
    } catch (error) {
      if (!(error instanceof AvatarAdmissionError)) logger.warn({ err: error }, "Could not render agent avatar");
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      res.removeHeader("Content-Length");
      res.removeHeader("ETag");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Retry-After", String(error instanceof AvatarAdmissionError ? error.retryAfterSeconds : 5));
      res.status(error instanceof AvatarAdmissionError ? 429 : 503).json({ error: "Avatar temporarily unavailable" });
    }
  });
  return { router, close: async () => { await service?.close(); } };
}
