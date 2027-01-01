import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { agents, assets, companies, createDb } from "@greatstone/db";
import { GREATSTONE_AGENT_PALETTE_IDS, agentAppearanceSchema, gemAppearance, legacyAgentAppearance, resolveAgentAppearance, withAgentPhoto } from "@greatstone/shared";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { agentService } from "../services/agents.js";

describe("persisted agent personas", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let companyId: string;
  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("agent-persona-persistence-");
    db = createDb(database.connectionString);
    companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Persona test", issuePrefix: "CAP" });
  });
  afterAll(async () => { await database?.cleanup(); });
  it("randomizes once, accepts a saved draft and preserves identity across edits and revision rollback", async () => {
    const service = agentService(db);
    const random = await service.create(companyId, { name: "Random", role: "engineer", adapterType: "process" });
    expect(agentAppearanceSchema.safeParse(random.appearance).success).toBe(true);
    expect(GREATSTONE_AGENT_PALETTE_IDS).toContain(random.appearance?.paletteId);
    const appearance = gemAppearance("arctic-blue", "glass", "oval");
    const original = await service.create(companyId, { name: "Draft", role: "engineer", adapterType: "process", appearance });
    expect(original.appearance).toEqual(appearance);
    const updated = await service.update(original.id, { name: "Renamed" }, { recordRevision: { source: "test" } });
    expect(updated?.appearance).toEqual(appearance);
    const [revision] = await service.listConfigRevisions(original.id);
    await service.update(original.id, { name: "Changed again", status: "paused" });
    const restored = await service.rollbackConfigRevision(original.id, revision.id, {});
    expect(restored?.appearance).toEqual(appearance);
    expect((await agentService(db).getById(original.id))?.avatarUrl).toMatch(/\/gem-v2\/arctic-blue\/glass\.oval\.face\.rest\.png\?size=512/);
    const [row] = await db.select().from(agents).where(eq(agents.id, original.id));
    expect(row.appearance).toEqual(appearance);
  });
  it("changes an existing agent's colour to a Greatstone palette and keeps it through other edits", async () => {
    const service = agentService(db);
    const agent = await service.create(companyId, { name: "Recolour", role: "engineer", adapterType: "process", appearance: gemAppearance("violet-ember", "flat", "heart") });
    const recoloured = await service.update(agent.id, { appearance: gemAppearance("gs-tide", "flat", "heart") }, { recordRevision: { source: "test" } });
    expect(recoloured?.appearance).toEqual(gemAppearance("gs-tide", "flat", "heart"));
    await service.update(agent.id, { name: "Recolour renamed" });
    const reloaded = await agentService(db).getById(agent.id);
    expect(reloaded?.appearance).toEqual(gemAppearance("gs-tide", "flat", "heart"));
    expect(reloaded?.avatarUrl).toMatch(/\/gem-v1\/gs-tide\/flat\.heart\.rest\.png/);
  });
  it("shows a photo from the agent's own company, and refuses any other file", async () => {
    const service = agentService(db), other = randomUUID(), gem = gemAppearance("gs-tide");
    await db.insert(companies).values({ id: other, name: "Other", issuePrefix: "OTH" });
    const file = async (company: string, contentType: string) => (await db.insert(assets)
      .values({ companyId: company, provider: "local_disk", objectKey: randomUUID(), contentType, byteSize: 1, sha256: "0" }).returning())[0]!.id;
    const photo = await file(companyId, "image/webp");
    const agent = await service.create(companyId, { name: "Photo", role: "engineer", adapterType: "process", appearance: gem });
    const shown = await service.update(agent.id, { appearance: withAgentPhoto(gem, photo) });
    expect(shown?.avatarUrl).toBe(`/api/assets/${photo}/content`);
    for (const wrong of [await file(other, "image/webp"), await file(companyId, "image/svg+xml"), await file(companyId, "application/pdf"), randomUUID()]) {
      const appearance = withAgentPhoto(gem, wrong);
      await expect(service.update(agent.id, { appearance })).rejects.toThrow(/photo/);
      await expect(service.create(companyId, { name: "Wrong", role: "engineer", adapterType: "process", appearance })).rejects.toThrow(/photo/);
    }
    expect((await service.update(agent.id, { appearance: gem }))?.avatarUrl).toMatch(/gem-v2\/gs-tide/);
  });
  it("backfills legacy IDs with exactly the same persisted identity as the runtime fallback", async () => {
    const ids = Array.from({ length: 20 }, () => randomUUID());
    await db.insert(agents).values(ids.map((id, i) => ({ id, companyId, name: `Legacy ${i}`, role: "engineer", appearance: null, icon: "bot" })));
    const migration = await readFile(new URL("../../../packages/db/src/migrations/0280_unique_genesis.sql", import.meta.url), "utf8");
    // Replaying the entire migration must preserve saved choices and tolerate
    // an already-created column from an earlier worktree migration number.
    for (let replay = 0; replay < 2; replay++) {
      for (const statement of migration.split("--> statement-breakpoint")) await db.execute(sql.raw(statement));
    }
    for (const id of ids) {
      const [row] = await db.select().from(agents).where(eq(agents.id, id));
      // The backfill stores the old character; it shows as the same gem the fallback draws.
      expect(resolveAgentAppearance(row.appearance, id)).toEqual(legacyAgentAppearance(id));
      expect(row.icon).toBe("bot");
    }
  });
});
