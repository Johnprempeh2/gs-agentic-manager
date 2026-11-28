import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agents, companies, companyMemberships, connectionGrantMembers, createDb } from "@greatstone/db";
import { startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { aiConnectionService } from "../services/ai-connections.js";
import { prepareManagedAiRuntime } from "../services/ai-connection-runtime.js";
import { toolAccessService } from "../services/tool-access.js";
import { memberTeamService } from "../services/member-teams.js";
import { companyAiAccessOverview } from "../services/ai-access-overview.js";
import { memberTeamRoutes } from "../routes/member-teams.js";
import { errorHandler } from "../middleware/index.js";

// Admins decide which company AI key applies to whom: by name, by team of
// people, or for everyone. A run follows the most specific sharing, a team can
// never widen an account to everyone, and the admin view shows the result.

let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
let db: ReturnType<typeof createDb>;
let home: string;

beforeAll(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "gsam-member-teams-"));
  vi.stubEnv("GSAM_HOME", home);
  vi.stubEnv("GSAM_INSTANCE_ID", "member-teams");
  database = await startEmbeddedPostgresTestDatabase("gsam-member-teams-db-");
  db = createDb(database.connectionString);
}, 90_000);

afterAll(async () => {
  await database?.cleanup();
  vi.unstubAllEnvs();
  if (home) await rm(home, { recursive: true, force: true });
});

const binding = { provider: "anthropic", method: "api_key", mode: "responsible_user" } as const;

async function company() {
  const companyId = randomUUID();
  const agentId = randomUUID();
  const admin = `admin-${companyId}`;
  const ben = `ben-${companyId}`;
  const cara = `cara-${companyId}`;
  await db.insert(companies).values({ id: companyId, name: "Teams test", issuePrefix: `T${companyId.slice(0, 7)}`, defaultResponsibleUserId: admin });
  await db.insert(companyMemberships).values([
    { companyId, principalType: "user", principalId: admin, membershipRole: "owner", status: "active" },
    { companyId, principalType: "user", principalId: ben, membershipRole: "member", status: "active" },
    { companyId, principalType: "user", principalId: cara, membershipRole: "member", status: "active" },
  ]);
  await db.insert(agents).values({ id: agentId, companyId, name: "Everest", role: "ceo", adapterType: "claude_local", adapterConfig: { cwd: home }, runtimeConfig: { aiConnection: binding } });
  const shared = async (name: string) => {
    const key = `key-${name}-${companyId}`;
    const account = await aiConnectionService(db).save(companyId, admin, {
      provider: "anthropic", method: "api_key", name, ownership: "shared", apiKey: key, agentIds: [], allAgents: true,
    }, key);
    return { ...account, key, name };
  };
  const shareWith = (account: { connectionId: string; grantId: string }, userIds: string[], teamIds?: string[]) =>
    toolAccessService(db).replaceConnectionGrantMembers(account.connectionId, account.grantId, userIds, undefined, teamIds);
  return { companyId, agentId, admin, ben, cara, shared, shareWith, teams: memberTeamService(db) };
}

async function keyFor(f: { companyId: string; agentId: string }, userId: string) {
  const runtime = await prepareManagedAiRuntime(db, { companyId: f.companyId, agentId: f.agentId, responsibleUserId: userId, adapterType: "claude_local", binding, config: { cwd: home } });
  try { return (runtime.config.env as Record<string, unknown>).ANTHROPIC_API_KEY; } finally { await runtime.cleanup(); }
}

describe("company AI keys by person and team", () => {
  it("gives a team's people the key shared with that team, and nobody else", async () => {
    const f = await company();
    const sales = await f.teams.create(f.companyId, { name: "Sales", memberUserIds: [f.ben] }, f.admin);
    const salesKey = await f.shared("Sales Claude");
    await f.shareWith(salesKey, [], [sales.id]);

    expect(await keyFor(f, f.ben)).toBe(salesKey.key);
    await expect(keyFor(f, f.cara)).rejects.toMatchObject({ details: { code: "ai_connection_default_missing" } });
  });

  it("uses the most specific sharing: by name, then team, then everyone", async () => {
    const f = await company();
    const sales = await f.teams.create(f.companyId, { name: "Sales", memberUserIds: [f.ben, f.cara] }, f.admin);
    const everyone = await f.shared("Everyone Claude");
    const team = await f.shared("Sales Claude");
    await f.shareWith(team, [], [sales.id]);
    const named = await f.shared("Ben's Claude");
    await f.shareWith(named, [f.ben]);

    expect(await keyFor(f, f.ben)).toBe(named.key);
    expect(await keyFor(f, f.cara)).toBe(team.key);
    expect(await keyFor(f, f.admin)).toBe(everyone.key);

    const overview = await companyAiAccessOverview(db, f.companyId);
    const claude = (userId: string) => overview.members.find((m) => m.userId === userId)!.access.find((a) => a.provider === "anthropic");
    expect(claude(f.ben)).toMatchObject({ source: "named", accountName: "Ben's Claude" });
    expect(claude(f.cara)).toMatchObject({ source: "team", accountName: "Sales Claude", teamName: "Sales" });
    expect(claude(f.admin)).toMatchObject({ source: "everyone", accountName: "Everyone Claude" });
    expect(JSON.stringify(overview)).not.toContain(named.key);
  });

  it("keeps a team-shared account in step with the team's people", async () => {
    const f = await company();
    const sales = await f.teams.create(f.companyId, { name: "Sales", memberUserIds: [f.ben, f.cara] }, f.admin);
    const key = await f.shared("Sales Claude");
    await f.shareWith(key, [], [sales.id]);
    await f.teams.update(f.companyId, sales.id, { memberUserIds: [f.cara] });

    const rows = await db.select().from(connectionGrantMembers).where(eq(connectionGrantMembers.grantId, key.grantId));
    expect(rows.map((row) => [row.subjectId, row.source])).toEqual([[f.cara, "team"]]);
    await expect(keyFor(f, f.ben)).rejects.toMatchObject({ details: { code: "ai_connection_default_missing" } });
    expect(await keyFor(f, f.cara)).toBe(key.key);
  });

  it("never lets a team change open an account to everyone", async () => {
    const f = await company();
    const sales = await f.teams.create(f.companyId, { name: "Sales", memberUserIds: [f.ben] }, f.admin);
    const empty = await f.teams.create(f.companyId, { name: "Empty", memberUserIds: [] }, f.admin);
    const key = await f.shared("Sales Claude");
    await f.shareWith(key, [], [sales.id]);

    await expect(f.teams.update(f.companyId, sales.id, { memberUserIds: [] })).rejects.toMatchObject({ status: 409 });
    await expect(f.teams.remove(f.companyId, sales.id)).rejects.toMatchObject({ status: 409 });
    const other = await f.shared("Other Claude");
    await expect(f.shareWith(other, [], [empty.id])).rejects.toMatchObject({ status: 409 });
    await f.shareWith(other, [f.admin]);
    // A named person keeps it closed, so the team can then go.
    await f.shareWith(key, [f.cara]);
    await f.teams.remove(f.companyId, sales.id);
    await expect(keyFor(f, f.ben)).rejects.toMatchObject({ details: { code: "ai_connection_default_missing" } });
    expect(await keyFor(f, f.cara)).toBe(key.key);
  });

  it("refuses another company's team and outsiders in a team", async () => {
    const f = await company();
    const g = await company();
    const theirs = await g.teams.create(g.companyId, { name: "Theirs", memberUserIds: [g.ben] }, g.admin);
    const key = await f.shared("Claude");
    await expect(f.shareWith(key, [f.ben], [theirs.id])).rejects.toMatchObject({ status: 422 });
    await expect(f.teams.create(f.companyId, { name: "Mixed", memberUserIds: [g.ben] }, f.admin)).rejects.toMatchObject({ status: 422 });
  });

  it("lets only connection managers manage teams and see AI access", async () => {
    const f = await company();
    const app = (userId: string, role: "owner" | "member") => {
      const server = express();
      server.use(express.json());
      server.use((req, _res, next) => {
        req.actor = { type: "board", userId, source: "session", isInstanceAdmin: false, companyIds: [f.companyId], memberships: [{ companyId: f.companyId, membershipRole: role, status: "active" }] } as never;
        next();
      });
      server.use("/api", memberTeamRoutes(db));
      server.use(errorHandler);
      return server;
    };
    await request(app(f.ben, "member")).get(`/api/companies/${f.companyId}/ai-access`).expect(403);
    await request(app(f.ben, "member")).post(`/api/companies/${f.companyId}/member-teams`).send({ name: "Mine" }).expect(403);
    const created = await request(app(f.admin, "owner")).post(`/api/companies/${f.companyId}/member-teams`).send({ name: "Clients", memberUserIds: [f.ben] }).expect(201);
    const overview = await request(app(f.admin, "owner")).get(`/api/companies/${f.companyId}/ai-access`).expect(200);
    expect(overview.body.teams.map((t: { id: string }) => t.id)).toEqual([created.body.id]);
    expect(overview.body.members.find((m: { userId: string }) => m.userId === f.ben).teams).toEqual([{ id: created.body.id, name: "Clients" }]);
    const rows = await db.select().from(companyMemberships).where(and(eq(companyMemberships.companyId, f.companyId), eq(companyMemberships.principalId, f.ben)));
    expect(rows).toHaveLength(1);
  });
});
