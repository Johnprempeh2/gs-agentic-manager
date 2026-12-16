import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCompanyService = vi.hoisted(() => ({
  list: vi.fn(),
  stats: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  remove: vi.fn(),
}));

const mockLogActivity = vi.hoisted(() => vi.fn());

vi.mock("../services/index.js", () => ({
  accessService: () => ({ ensureMembership: vi.fn() }),
  agentService: () => ({ getById: vi.fn() }),
  budgetService: () => ({ upsertPolicy: vi.fn() }),
  companyArtifactsService: () => ({ list: vi.fn() }),
  companyPortabilityService: () => ({}),
  companyService: () => mockCompanyService,
  feedbackService: () => ({}),
  instanceSettingsService: () => ({ getExperimental: vi.fn() }),
  logActivity: mockLogActivity,
}));

// Greatstone on 16 Dec: the on-demand Hermes agent comes back first from the
// database, and Everest leads the team without a `ceo` role.
const agentRows = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Hermes Mac", role: "general", status: "idle", reportsTo: null },
  { id: "22222222-2222-4222-8222-222222222222", name: "Everest", role: "general", status: "idle", reportsTo: null },
  { id: "33333333-3333-4333-8333-333333333333", name: "Keystone", role: "engineer", status: "idle", reportsTo: "22222222-2222-4222-8222-222222222222" },
  { id: "44444444-4444-4444-8444-444444444444", name: "Codex memory link", role: "general", status: "paused", reportsTo: null },
];
const [hermes, everest, keystone, paused] = agentRows;

/** Every string bound in a drizzle condition (agent ids, company ids). */
function boundStrings(node: unknown, seen = new Set<unknown>()): string[] {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object" || seen.has(node)) return [];
  seen.add(node);
  if ("queryChunks" in node) return (node as { queryChunks: unknown[] }).queryChunks.flatMap((chunk) => boundStrings(chunk, seen));
  if ("value" in node && !("table" in node)) return boundStrings((node as { value: unknown }).value, seen);
  return [];
}

/** A db whose select().from().where() resolves to the asked agent, else every agent in company-1. */
function fakeDb() {
  return {
    select: () => ({
      from: () => ({
        where: async (condition: unknown) => {
          const bound = boundStrings(condition);
          const agentId = bound.find((value) => value !== "company-1");
          return agentId ? agentRows.filter((row) => row.id === agentId) : agentRows;
        },
      }),
    }),
  };
}

async function createApp(actor: Record<string, unknown> = { type: "board", userId: "user-1", source: "local_implicit" }) {
  const [{ companyRoutes }, { errorHandler }] = await Promise.all([
    vi.importActual<typeof import("../routes/companies.js")>("../routes/companies.js"),
    vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = actor;
    next();
  });
  app.use("/api/companies", companyRoutes(fakeDb() as any));
  app.use(errorHandler);
  return app;
}

describe("default chat agent (GRE-8806)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("../routes/companies.js");
    vi.doUnmock("../routes/authz.js");
    vi.doUnmock("../middleware/index.js");
    vi.clearAllMocks();
    mockCompanyService.getById.mockResolvedValue({ id: "company-1", status: "active", defaultChatAgentId: null });
    mockCompanyService.update.mockImplementation(async (id: string, body: unknown) => ({ id, ...(body as object) }));
  });

  it("opens the lead, not the first agent, when nothing is set", async () => {
    const res = await request(await createApp()).get("/api/companies/company-1/default-chat-agent");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      agent: { id: everest!.id, name: "Everest", urlKey: "everest" },
      source: "lead",
      defaultChatAgentId: null,
    });
  });

  it("opens the board's chosen agent", async () => {
    mockCompanyService.getById.mockResolvedValue({ id: "company-1", status: "active", defaultChatAgentId: keystone!.id });
    const res = await request(await createApp()).get("/api/companies/company-1/default-chat-agent");
    expect(res.body.agent.id).toBe(keystone!.id);
    expect(res.body.source).toBe("setting");
  });

  it("falls back to the lead when the chosen agent is paused", async () => {
    mockCompanyService.getById.mockResolvedValue({ id: "company-1", status: "active", defaultChatAgentId: paused!.id });
    const res = await request(await createApp()).get("/api/companies/company-1/default-chat-agent");
    expect(res.body.agent.id).toBe(everest!.id);
    expect(res.body).toMatchObject({ source: "lead", defaultChatAgentId: paused!.id });
  });

  it("is for board users only", async () => {
    const res = await request(await createApp({ type: "agent", agentId: hermes!.id, companyId: "company-1" }))
      .get("/api/companies/company-1/default-chat-agent");
    expect(res.status).toBe(403);
  });

  it("saves a chosen agent and clears it back to the lead", async () => {
    const app = await createApp();
    const saved = await request(app).patch("/api/companies/company-1").send({ defaultChatAgentId: everest!.id });
    expect(saved.status).toBe(200);
    expect(mockCompanyService.update).toHaveBeenCalledWith("company-1", { defaultChatAgentId: everest!.id }, expect.anything());

    const cleared = await request(app).patch("/api/companies/company-1").send({ defaultChatAgentId: null });
    expect(cleared.status).toBe(200);
    expect(mockCompanyService.update).toHaveBeenLastCalledWith("company-1", { defaultChatAgentId: null }, expect.anything());
  });

  it("refuses a paused agent or one from another company", async () => {
    const app = await createApp();
    const pausedRes = await request(app).patch("/api/companies/company-1").send({ defaultChatAgentId: paused!.id });
    expect(pausedRes.status).toBe(422);
    const foreign = await request(app)
      .patch("/api/companies/company-1")
      .send({ defaultChatAgentId: "99999999-9999-4999-8999-999999999999" });
    expect(foreign.status).toBe(422);
    expect(mockCompanyService.update).not.toHaveBeenCalled();
  });
});
