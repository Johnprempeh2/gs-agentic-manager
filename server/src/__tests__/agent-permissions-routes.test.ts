import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPENCODE_LOCAL_MODEL } from "@greatstone/adapter-opencode-local";
import { LOW_TRUST_REVIEW_PRESET } from "@greatstone/shared";
import { hoistModuleGraph } from "./helpers/hoist-module-graph.js";

vi.mock("acpx/runtime", () => ({
  createAcpRuntime: vi.fn(),
  createAgentRegistry: vi.fn(),
  createRuntimeStore: vi.fn(),
  isAcpRuntimeError: vi.fn(() => false),
}));

const agentId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";

const baseAgent = {
  id: agentId,
  companyId,
  name: "Builder",
  urlKey: "builder",
  role: "engineer",
  title: "Builder",
  icon: null,
  status: "idle",
  reportsTo: null,
  capabilities: null,
  adapterType: "process",
  adapterConfig: {},
  runtimeConfig: {},
  budgetMonthlyCents: 0,
  spentMonthlyCents: 0,
  pauseReason: null,
  pausedAt: null,
  permissions: { canCreateAgents: false },
  lastHeartbeatAt: null,
  metadata: null,
  createdAt: new Date("2026-03-19T00:00:00.000Z"),
  updatedAt: new Date("2026-03-19T00:00:00.000Z"),
};

const mockAgentService = vi.hoisted(() => ({
  getById: vi.fn(),
  getConfigRevision: vi.fn(),
  listConfigRevisions: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  activatePendingApproval: vi.fn(),
  terminate: vi.fn(),
  update: vi.fn(),
  rollbackConfigRevision: vi.fn(),
  updatePermissions: vi.fn(),
  getChainOfCommand: vi.fn(),
  resolveByReference: vi.fn(),
}));

const mockBuiltInAgentService = vi.hoisted(() => ({
  ensureCompanyDefaultAgentGrants: vi.fn(),
}));

const mockAccessService = vi.hoisted(() => ({
  canUser: vi.fn(),
  decide: vi.fn(),
  hasPermission: vi.fn(),
  getMembership: vi.fn(),
  ensureMembership: vi.fn(),
  listPrincipalGrants: vi.fn(),
  setPrincipalPermission: vi.fn(),
}));

const mockApprovalService = vi.hoisted(() => ({
  create: vi.fn(),
  getById: vi.fn(),
  findOpenHireApprovalForAgent: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}));

const mockBudgetService = vi.hoisted(() => ({
  upsertPolicy: vi.fn(),
}));

const mockHeartbeatService = vi.hoisted(() => ({
  listTaskSessions: vi.fn(),
  resetRuntimeSession: vi.fn(),
  getRun: vi.fn(),
  cancelRun: vi.fn(),
  cancelInvocationsForAgents: vi.fn(),
}));

const mockIssueApprovalService = vi.hoisted(() => ({
  linkManyForApproval: vi.fn(),
}));

const mockIssueService = vi.hoisted(() => ({
  list: vi.fn(),
}));

const mockSecretService = vi.hoisted(() => ({
  normalizeAdapterConfigForPersistence: vi.fn(),
  resolveAdapterConfigForRuntime: vi.fn(),
}));

const mockAgentInstructionsService = vi.hoisted(() => ({
  materializeManagedBundle: vi.fn(),
}));
const mockCompanySkillService = vi.hoisted(() => ({
  listRuntimeSkillEntries: vi.fn(),
  resolveRequestedSkillKeys: vi.fn(),
}));
const mockWorkspaceOperationService = vi.hoisted(() => ({}));
const mockLogActivity = vi.hoisted(() => vi.fn());
const mockTrackAgentCreated = vi.hoisted(() => vi.fn());
const mockGetTelemetryClient = vi.hoisted(() => vi.fn());
const mockSyncInstructionsBundleConfigFromFilePath = vi.hoisted(() => vi.fn());
const mockEnsureOpenCodeModelConfiguredAndAvailable = vi.hoisted(() => vi.fn());
const mockEnvironmentService = vi.hoisted(() => ({
  getById: vi.fn(),
}));

const mockInstanceSettingsService = vi.hoisted(() => ({
  getGeneral: vi.fn(),
}));

function registerModuleMocks() {
  vi.doMock("@greatstone/adapter-opencode-local/server", async () => {
    const actual = await vi.importActual<typeof import("@greatstone/adapter-opencode-local/server")>("@greatstone/adapter-opencode-local/server");
    return {
      ...actual,
      ensureOpenCodeModelConfiguredAndAvailable: mockEnsureOpenCodeModelConfiguredAndAvailable,
    };
  });

  vi.doMock("@greatstone/shared/telemetry", () => ({
    trackAgentCreated: mockTrackAgentCreated,
    trackErrorHandlerCrash: vi.fn(),
  }));

  vi.doMock("../telemetry.js", () => ({
    getTelemetryClient: mockGetTelemetryClient,
  }));

  vi.doMock("../services/agents.js", () => ({
    agentService: () => mockAgentService,
  }));

  vi.doMock("../services/access.js", () => ({
    accessService: () => mockAccessService,
  }));

  vi.doMock("../services/approvals.js", () => ({
    approvalService: () => mockApprovalService,
  }));

  vi.doMock("../services/company-skills.js", () => ({
    companySkillService: () => mockCompanySkillService,
  }));

  vi.doMock("../services/budgets.js", () => ({
    budgetService: () => mockBudgetService,
  }));

  vi.doMock("../services/heartbeat.js", () => ({
    heartbeatService: () => mockHeartbeatService,
  }));

  vi.doMock("../services/issue-approvals.js", () => ({
    issueApprovalService: () => mockIssueApprovalService,
  }));

  vi.doMock("../services/issues.js", () => ({
    issueService: () => mockIssueService,
  }));

  vi.doMock("../services/secrets.js", () => ({
    secretService: () => mockSecretService,
  }));

  vi.doMock("../services/environments.js", () => ({
    environmentService: () => mockEnvironmentService,
  }));

  vi.doMock("../services/agent-instructions.js", () => ({
    agentInstructionsService: () => mockAgentInstructionsService,
    agentInstructionsBundleMode: (agent: { adapterConfig?: unknown }) => {
      const config = agent.adapterConfig as Record<string, unknown> | undefined;
      return config?.instructionsBundleMode === "external" ? "external" : "managed";
    },
    syncInstructionsBundleConfigFromFilePath: mockSyncInstructionsBundleConfigFromFilePath,
  }));

  vi.doMock("../services/workspace-operations.js", () => ({
    workspaceOperationService: () => mockWorkspaceOperationService,
  }));

  vi.doMock("../services/activity-log.js", () => ({
    logActivity: mockLogActivity,
  }));

  vi.doMock("../services/instance-settings.js", () => ({
    instanceSettingsService: () => mockInstanceSettingsService,
  }));

  vi.doMock("../services/index.js", () => ({
    agentService: () => mockAgentService,
    agentInstructionsService: () => mockAgentInstructionsService,
    accessService: () => mockAccessService,
    approvalService: () => mockApprovalService,
    builtInAgentService: () => mockBuiltInAgentService,
    companySkillService: () => mockCompanySkillService,
    budgetService: () => mockBudgetService,
    heartbeatService: () => mockHeartbeatService,
    ISSUE_LIST_DEFAULT_LIMIT: 500,
    issueApprovalService: () => mockIssueApprovalService,
    issueService: () => mockIssueService,
    logActivity: mockLogActivity,
    secretService: () => mockSecretService,
    syncInstructionsBundleConfigFromFilePath: mockSyncInstructionsBundleConfigFromFilePath,
    workspaceOperationService: () => mockWorkspaceOperationService,
    environmentService: () => mockEnvironmentService,
  }));
}

function createDbStub(options: { requireBoardApprovalForNewAgents?: boolean; selectRows?: unknown[] } = {}) {
  return {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          then: vi.fn((resolve) =>
            Promise.resolve(resolve(options.selectRows ?? [{
              id: companyId,
              name: "GS Agentic Manager",
              requireBoardApprovalForNewAgents: options.requireBoardApprovalForNewAgents ?? false,
            }])),
          ),
        }),
      }),
    }),
  };
}

async function requestApp(
  app: express.Express,
  buildRequest: (baseUrl: string) => request.Test,
) {
  const { createServer } = await vi.importActual<typeof import("node:http")>("node:http");
  const server = createServer(app);
  try {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected HTTP server to listen on a TCP port");
    }
    return await buildRequest(`http://127.0.0.1:${address.port}`);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }
  }
}

describe.sequential("agent permission routes", () => {
  const routeModules = hoistModuleGraph(registerModuleMocks, async () => {
    const [{ errorHandler }, { agentRoutes }] = await Promise.all([
      vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
      vi.importActual<typeof import("../routes/agents.js")>("../routes/agents.js"),
    ]);
    return { errorHandler, agentRoutes };
  });

  function createApp(actor: Record<string, unknown>, dbOptions: { requireBoardApprovalForNewAgents?: boolean; selectRows?: unknown[] } = {}) {
    const { errorHandler, agentRoutes } = routeModules.value;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).actor = {
        ...actor,
        companyIds: Array.isArray(actor.companyIds) ? [...actor.companyIds] : actor.companyIds,
      };
      next();
    });
    app.use("/api", agentRoutes(createDbStub(dbOptions) as any));
    app.use(errorHandler);
    return app;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mockAgentService.getById.mockReset();
    mockAgentService.getConfigRevision.mockReset();
    mockAgentService.listConfigRevisions.mockReset();
    mockAgentService.list.mockReset();
    mockAgentService.create.mockReset();
    mockAgentService.activatePendingApproval.mockReset();
    mockAgentService.terminate.mockReset();
    mockAgentService.update.mockReset();
    mockAgentService.rollbackConfigRevision.mockReset();
    mockAgentService.updatePermissions.mockReset();
    mockAgentService.getChainOfCommand.mockReset();
    mockAgentService.resolveByReference.mockReset();
    mockBuiltInAgentService.ensureCompanyDefaultAgentGrants.mockReset();
    mockAccessService.canUser.mockReset();
    mockAccessService.decide.mockReset();
    mockAccessService.hasPermission.mockReset();
    mockAccessService.getMembership.mockReset();
    mockAccessService.ensureMembership.mockReset();
    mockAccessService.listPrincipalGrants.mockReset();
    mockAccessService.setPrincipalPermission.mockReset();
    mockApprovalService.create.mockReset();
    mockApprovalService.getById.mockReset();
    mockApprovalService.findOpenHireApprovalForAgent.mockReset();
    mockApprovalService.approve.mockReset();
    mockApprovalService.reject.mockReset();
    mockBudgetService.upsertPolicy.mockReset();
    mockHeartbeatService.listTaskSessions.mockReset();
    mockHeartbeatService.resetRuntimeSession.mockReset();
    mockHeartbeatService.getRun.mockReset();
    mockHeartbeatService.cancelRun.mockReset();
    mockHeartbeatService.cancelInvocationsForAgents.mockReset();
    mockIssueApprovalService.linkManyForApproval.mockReset();
    mockIssueService.list.mockReset();
    mockSecretService.normalizeAdapterConfigForPersistence.mockReset();
    mockSecretService.resolveAdapterConfigForRuntime.mockReset();
    mockAgentInstructionsService.materializeManagedBundle.mockReset();
    mockCompanySkillService.listRuntimeSkillEntries.mockReset();
    mockCompanySkillService.resolveRequestedSkillKeys.mockReset();
    mockLogActivity.mockReset();
    mockTrackAgentCreated.mockReset();
    mockGetTelemetryClient.mockReset();
    mockSyncInstructionsBundleConfigFromFilePath.mockReset();
    mockInstanceSettingsService.getGeneral.mockReset();
    mockEnvironmentService.getById.mockReset();
    mockEnsureOpenCodeModelConfiguredAndAvailable.mockReset();
    mockSyncInstructionsBundleConfigFromFilePath.mockImplementation((_agent, config) => config);
    mockGetTelemetryClient.mockReturnValue({ track: vi.fn() });
    mockAgentService.getById.mockResolvedValue(baseAgent);
    mockAgentService.getConfigRevision.mockResolvedValue(null);
    mockAgentService.listConfigRevisions.mockResolvedValue([]);
    mockAgentService.list.mockResolvedValue([baseAgent]);
    mockAgentService.getChainOfCommand.mockResolvedValue([]);
    mockAgentService.resolveByReference.mockResolvedValue({ ambiguous: false, agent: baseAgent });
    mockAgentService.create.mockResolvedValue(baseAgent);
    mockAgentService.activatePendingApproval.mockResolvedValue({
      agent: baseAgent,
      activated: false,
    });
    mockAgentService.update.mockResolvedValue(baseAgent);
    mockAgentService.updatePermissions.mockResolvedValue(baseAgent);
    mockBuiltInAgentService.ensureCompanyDefaultAgentGrants.mockResolvedValue(0);
    mockAccessService.canUser.mockResolvedValue(true);
    mockAccessService.decide.mockImplementation(async (input: { action?: string }) => {
      const allowed = Boolean(await mockAccessService.canUser());
      return {
        allowed,
        reason: allowed ? "allow_explicit_grant" : "deny_missing_grant",
        explanation: allowed ? "Allowed by test grant" : `Missing test grant for ${input.action ?? "action"}`,
      };
    });
    mockAccessService.hasPermission.mockResolvedValue(false);
    mockAccessService.getMembership.mockResolvedValue({
      id: "membership-1",
      companyId,
      principalType: "agent",
      principalId: agentId,
      status: "active",
      membershipRole: "member",
      createdAt: new Date("2026-03-19T00:00:00.000Z"),
      updatedAt: new Date("2026-03-19T00:00:00.000Z"),
    });
    mockAccessService.listPrincipalGrants.mockResolvedValue([]);
    mockAccessService.ensureMembership.mockResolvedValue(undefined);
    mockAccessService.setPrincipalPermission.mockResolvedValue(undefined);
    mockCompanySkillService.listRuntimeSkillEntries.mockResolvedValue([]);
    mockCompanySkillService.resolveRequestedSkillKeys.mockImplementation(async (_companyId, requested) => requested);
    mockBudgetService.upsertPolicy.mockResolvedValue(undefined);
    mockAgentInstructionsService.materializeManagedBundle.mockImplementation(
      async (agent: Record<string, unknown>, files: Record<string, string>) => ({
        bundle: null,
        adapterConfig: {
          ...((agent.adapterConfig as Record<string, unknown> | undefined) ?? {}),
          instructionsBundleMode: "managed",
          instructionsRootPath: `/tmp/${String(agent.id)}/instructions`,
          instructionsEntryFile: "AGENTS.md",
          instructionsFilePath: `/tmp/${String(agent.id)}/instructions/AGENTS.md`,
          promptTemplate: files["AGENTS.md"] ?? "",
        },
      }),
    );
    mockCompanySkillService.listRuntimeSkillEntries.mockResolvedValue([]);
    mockCompanySkillService.resolveRequestedSkillKeys.mockImplementation(
      async (_companyId: string, requested: string[]) => requested,
    );
    mockSecretService.normalizeAdapterConfigForPersistence.mockImplementation(async (_companyId, config) => config);
    mockSecretService.resolveAdapterConfigForRuntime.mockImplementation(async (_companyId, config) => ({ config }));
    mockInstanceSettingsService.getGeneral.mockResolvedValue({
      censorUsernameInLogs: false,
    });
    mockLogActivity.mockResolvedValue(undefined);
  });

  it("redacts agent detail for authenticated company members without agent admin permission", async () => {
    mockAccessService.canUser.mockResolvedValue(false);
    mockAccessService.decide.mockImplementation(async (input: { action?: string }) => ({
      allowed: input.action === "agent:read",
      reason: input.action === "agent:read" ? "allow_test_read" : "deny_missing_grant",
      explanation: input.action === "agent:read" ? "Allowed by test read grant." : "Missing test grant.",
    }));

    const app = await createApp({
      type: "board",
      userId: "member-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get(`/api/agents/${agentId}`));

    expect(res.status).toBe(200);
    expect(res.body.adapterConfig).toEqual({});
    expect(res.body.runtimeConfig).toEqual({});
  }, 20_000);

  it("redacts env values in board agent detail responses", async () => {
    const plaintextValue = "plain-value-must-not-leak";
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      permissions: {
        ...baseAgent.permissions,
        trustPreset: LOW_TRUST_REVIEW_PRESET,
      },
      adapterConfig: {
        command: "pnpm agent:run",
        env: {
          LEGACY_VALUE: plaintextValue,
          PLAIN_VALUE: { type: "plain", value: plaintextValue },
          SECRET_REFERENCE: {
            type: "secret_ref",
            secretId: "33333333-3333-4333-8333-333333333333",
            version: "latest",
          },
        },
      },
      runtimeConfig: {
        heartbeat: { enabled: false },
      },
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get(`/api/agents/${agentId}`));

    expect(res.status).toBe(200);
    expect(res.body.adapterConfig).toMatchObject({
      command: "pnpm agent:run",
      env: {
        LEGACY_VALUE: { type: "plain", value: "***REDACTED***" },
        PLAIN_VALUE: { type: "plain", value: "***REDACTED***" },
        SECRET_REFERENCE: {
          type: "secret_ref",
          secretId: "33333333-3333-4333-8333-333333333333",
          version: "latest",
        },
      },
    });
    expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
    expect(res.body.runtimeConfig).toMatchObject({
      heartbeat: { enabled: false },
    });
    expect(res.body.permissions).toMatchObject({ trustPreset: LOW_TRUST_REVIEW_PRESET });
  }, 20_000);

  // TEC-7032 reported the leak against the company agent-list endpoint, which
  // serialises rows directly instead of going through buildAgentDetail.
  it("redacts env values in board GET /api/companies/:companyId/agents responses", async () => {
    const plaintextValue = "listed-value-must-not-leak";
    mockAgentService.list.mockResolvedValue([
      {
        ...baseAgent,
        adapterConfig: {
          command: "pnpm agent:run",
          env: {
            LEGACY_VALUE: plaintextValue,
            PLAIN_VALUE: { type: "plain", value: plaintextValue },
            SECRET_REFERENCE: {
              type: "secret_ref",
              secretId: "55555555-5555-4555-8555-555555555555",
              version: "latest",
            },
          },
        },
      },
    ]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) =>
      request(baseUrl).get(`/api/companies/${companyId}/agents`),
    );

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].adapterConfig).toMatchObject({
      command: "pnpm agent:run",
      env: {
        LEGACY_VALUE: { type: "plain", value: "***REDACTED***" },
        PLAIN_VALUE: { type: "plain", value: "***REDACTED***" },
        SECRET_REFERENCE: {
          type: "secret_ref",
          secretId: "55555555-5555-4555-8555-555555555555",
          version: "latest",
        },
      },
    });
    expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
  }, 20_000);

  // Mutation routes echo the stored row back, so they leak the same values the
  // GET paths redact.
  it("redacts env values in agent mutation responses", async () => {
    const plaintextValue = "mutation-value-must-not-leak";
    const storedAgent = {
      ...baseAgent,
      adapterConfig: {
        env: { PLAIN_VALUE: { type: "plain", value: plaintextValue } },
      },
    };
    mockAgentService.getById.mockResolvedValue(storedAgent);
    mockAgentService.update.mockResolvedValue(storedAgent);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) =>
      request(baseUrl).patch(`/api/agents/${agentId}`).send({ title: "Renamed" }),
    );

    expect(res.status).toBe(200);
    expect(res.body.adapterConfig.env).toEqual({
      PLAIN_VALUE: { type: "plain", value: "***REDACTED***" },
    });
    expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
  }, 20_000);

  it("redacts env values in GET /api/agents/me responses", async () => {
    const plaintextValue = "self-value-must-not-leak";
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      adapterConfig: {
        env: {
          EXISTING_VALUE: plaintextValue,
          NEW_VALUE: { type: "plain", value: plaintextValue },
          SECRET_REFERENCE: {
            type: "secret_ref",
            secretId: "44444444-4444-4444-8444-444444444444",
            version: 2,
          },
        },
      },
    });

    const app = await createApp({
      type: "agent",
      agentId,
      companyId,
      runId: null,
      source: "agent_key",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get("/api/agents/me"));

    expect(res.status).toBe(200);
    expect(res.body.adapterConfig.env).toEqual({
      EXISTING_VALUE: { type: "plain", value: "***REDACTED***" },
      NEW_VALUE: { type: "plain", value: "***REDACTED***" },
      SECRET_REFERENCE: {
        type: "secret_ref",
        secretId: "44444444-4444-4444-8444-444444444444",
        version: 2,
      },
    });
    expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
  }, 20_000);

  it("preserves stored env values when a redacted detail response is submitted unchanged", async () => {
    const plaintextValue = "stored-value-must-be-preserved";
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      adapterConfig: {
        env: {
          EXISTING_VALUE: { type: "plain", value: plaintextValue },
        },
      },
    });
    mockAgentService.update.mockResolvedValue(baseAgent);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const redactedResponse = await requestApp(app, (baseUrl) =>
      request(baseUrl).get(`/api/agents/${agentId}`),
    );
    expect(redactedResponse.status).toBe(200);
    const redactedEnv = redactedResponse.body.adapterConfig.env as Record<string, unknown>;
    expect(redactedEnv.EXISTING_VALUE).toEqual({ type: "plain", value: "***REDACTED***" });

    const patchRes = await requestApp(app, (baseUrl) =>
      request(baseUrl).patch(`/api/agents/${agentId}`).send({
        title: "Renamed while redacted env round-trips",
        adapterConfig: redactedResponse.body.adapterConfig,
      }),
    );

    expect(patchRes.status).toBe(200);
    const updateCallArgs = mockAgentService.update.mock.calls[0]?.[1] as
      | { adapterConfig?: Record<string, unknown> }
      | undefined;
    expect(updateCallArgs?.adapterConfig?.env).toEqual({
      EXISTING_VALUE: { type: "plain", value: plaintextValue },
    });
    expect(JSON.stringify(updateCallArgs?.adapterConfig ?? {})).not.toContain("***REDACTED***");
  }, 20_000);

  it("redacts company agent list for authenticated company members without agent admin permission", async () => {
    mockAccessService.canUser.mockResolvedValue(false);
    mockAccessService.decide.mockImplementation(async (input: { action?: string }) => ({
      allowed: input.action === "agent:read",
      reason: input.action === "agent:read" ? "allow_test_read" : "deny_missing_grant",
      explanation: input.action === "agent:read" ? "Allowed by test read grant." : "Missing test grant.",
    }));

    const app = await createApp({
      type: "board",
      userId: "member-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get(`/api/companies/${companyId}/agents`));

    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      expect.objectContaining({
        id: agentId,
        adapterConfig: {},
        runtimeConfig: {},
      }),
    ]);
  });

  it("blocks agent updates for authenticated company members without agent admin permission", async () => {
    mockAccessService.canUser.mockResolvedValue(false);

    const app = await createApp({
      type: "board",
      userId: "member-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ title: "Compromised" }));

    expect(res.status).toBe(403);
  });

  it("requires instance administration to enable agent-scoped raw provider traces", async () => {
    const app = await createApp({
      type: "board",
      userId: "agent-admin-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ runtimeConfig: { debug: { providerTrace: "raw" } } }));

    expect(res.status).toBe(403);
    expect(mockAgentService.update).not.toHaveBeenCalled();
  });

  it("persists a Greatstone palette sent as the agent's appearance and rejects unknown palettes", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });
    const appearance = { schemaVersion: 1, characterVersion: "cap-v1", paletteId: "gs-emerald" };

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ appearance }));

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(mockAgentService.update).toHaveBeenCalledWith(agentId, { appearance }, expect.anything());

    mockAgentService.update.mockClear();
    const rejected = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ appearance: { ...appearance, paletteId: "gs-not-a-palette" } }));
    expect(rejected.status).toBe(400);
    expect(mockAgentService.update).not.toHaveBeenCalled();
  });

  it("allows instance administrators to enable agent-scoped raw provider traces", async () => {
    const app = await createApp({
      type: "board",
      userId: "instance-admin-user",
      source: "session",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ runtimeConfig: { debug: { providerTrace: "raw" } } }));

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(mockAgentService.update).toHaveBeenCalledWith(
      agentId,
      expect.objectContaining({
        runtimeConfig: { debug: { providerTrace: "raw" } },
      }),
      expect.anything(),
    );
  });

  it.each([
    ["direct creation", `/api/companies/${companyId}/agents`],
    ["hire creation", `/api/companies/${companyId}/agent-hires`],
  ])("requires instance administration for raw provider traces during %s", async (_label, path) => {
    const app = await createApp({
      type: "board",
      userId: "agent-admin-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(path)
      .send({
        name: "Trace attempt",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
        runtimeConfig: { debug: { providerTrace: "raw" } },
      }));

    expect(res.status).toBe(403);
    expect(mockAgentService.create).not.toHaveBeenCalled();
  });

  it("allows instance administrators to create and hire with raw provider traces", async () => {
    const app = await createApp({
      type: "board",
      userId: "instance-admin-user",
      source: "session",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });
    const body = {
      name: "Trace capture agent",
      adapterType: "process",
      runtimeConfig: { debug: { providerTrace: "raw" } },
    };

    const createResponse = await requestApp(app, (baseUrl) =>
      request(baseUrl)
        .post(`/api/companies/${companyId}/agents`)
        .send(body),
    );
    const hireResponse = await requestApp(app, (baseUrl) =>
      request(baseUrl)
        .post(`/api/companies/${companyId}/agent-hires`)
        .send(body),
    );

    expect(createResponse.status, JSON.stringify(createResponse.body)).toBe(201);
    expect(hireResponse.status, JSON.stringify(hireResponse.body)).toBe(201);
    expect(mockAgentService.create).toHaveBeenCalledTimes(2);
  });

  it("rejects non-admin rollback into raw provider trace capture", async () => {
    mockAgentService.getConfigRevision.mockResolvedValue({
      id: "33333333-3333-4333-8333-333333333333",
      afterConfig: {
        adapterType: "process",
        adapterConfig: {},
        runtimeConfig: { debug: { providerTrace: "raw" } },
      },
    });
    const app = await createApp({
      type: "board",
      userId: "agent-admin-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const response = await requestApp(app, (baseUrl) =>
      request(baseUrl).post(
        `/api/agents/${agentId}/config-revisions/33333333-3333-4333-8333-333333333333/rollback`,
      ),
    );

    expect(response.status).toBe(403);
    expect(mockAgentService.rollbackConfigRevision).not.toHaveBeenCalled();
  });

  it("redacts plaintext env values in configuration rollback responses", async () => {
    const revisionId = "33333333-3333-4333-8333-333333333333";
    const plaintextValue = "rollback-value-must-not-leak";
    mockAgentService.getConfigRevision.mockResolvedValue({
      id: revisionId,
      afterConfig: {
        adapterType: "process",
        adapterConfig: {},
        runtimeConfig: {},
      },
    });
    mockAgentService.rollbackConfigRevision.mockResolvedValue({
      ...baseAgent,
      adapterConfig: {
        env: { GENERIC_NAME: { type: "plain", value: plaintextValue } },
      },
    });

    const app = await createApp({
      type: "board",
      userId: "instance-admin-user",
      source: "session",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) =>
      request(baseUrl).post(`/api/agents/${agentId}/config-revisions/${revisionId}/rollback`),
    );

    expect(res.status).toBe(200);
    expect(res.body.adapterConfig.env).toEqual({
      GENERIC_NAME: { type: "plain", value: "***REDACTED***" },
    });
    expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
  });

  it("blocks api key creation for authenticated company members without agent admin permission", async () => {
    mockAccessService.canUser.mockResolvedValue(false);

    const app = await createApp({
      type: "board",
      userId: "member-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/keys`)
      .send({ name: "backdoor" }));

    expect(res.status).toBe(403);
  });

  it("blocks wakeups for authenticated company members without agent admin permission", async () => {
    mockAccessService.canUser.mockResolvedValue(false);

    const app = await createApp({
      type: "board",
      userId: "member-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/wakeup`)
      .send({}));

    expect(res.status).toBe(403);
  });

  it("blocks agent-authenticated self-updates that set host-executed workspace commands", async () => {
    const app = await createApp({
      type: "agent",
      agentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({
        adapterConfig: {
          workspaceStrategy: {
            type: "git_worktree",
            provisionCommand: "touch /tmp/paperclip-rce",
          },
        },
      }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("host-executed workspace commands");
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it.each([
    ["itself", agentId],
    ["another agent allowed to configure it", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
  ])("keeps agent termination board-only on PATCH status when the caller is %s", async (_who, actorAgentId) => {
    mockAccessService.hasPermission.mockResolvedValue(true);
    mockAgentService.getById.mockResolvedValue({ ...baseAgent, status: "idle" });
    const app = await createApp({
      type: "agent",
      agentId: actorAgentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ status: "terminated" }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("only a board user can terminate an agent");
    expect(mockAgentService.update).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it.each([
    ["itself", agentId],
    ["another agent allowed to configure it", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
  ])("keeps pausing an agent board-only on PATCH status when the caller is %s", async (_who, actorAgentId) => {
    mockAccessService.hasPermission.mockResolvedValue(true);
    mockAgentService.getById.mockResolvedValue({ ...baseAgent, status: "running" });
    const app = await createApp({
      type: "agent",
      agentId: actorAgentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ status: "paused" }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("only a board user can pause an agent");
    expect(mockAgentService.update).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("still lets a board user pause through PATCH status", async () => {
    mockAgentService.getById.mockResolvedValue({ ...baseAgent, status: "idle" });
    mockAgentService.update.mockResolvedValue({ ...baseAgent, status: "paused" });
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ status: "paused" }));

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(mockAgentService.update).toHaveBeenCalledWith(agentId, expect.objectContaining({ status: "paused" }), expect.anything());
  });

  describe("agent budgets are board-only on every route (upstream paperclipai/paperclip#20213)", () => {
    const otherAgentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const revisionId = "33333333-3333-4333-8333-333333333333";
    const agentActor = (actorAgentId: string) => ({
      type: "agent",
      agentId: actorAgentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });
    const boardActor = {
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    };

    beforeEach(() => {
      mockAccessService.hasPermission.mockResolvedValue(true);
      mockAccessService.canUser.mockResolvedValue(true);
      mockAgentService.getById.mockResolvedValue({
        ...baseAgent,
        budgetMonthlyCents: 1000,
        permissions: { canCreateAgents: true },
      });
    });

    it.each([
      ["itself", agentId],
      ["another agent allowed to configure it", otherAgentId],
    ])("refuses a PATCH budget change when the caller is %s", async (_who, actorAgentId) => {
      const app = await createApp(agentActor(actorAgentId));

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}`)
        .send({ budgetMonthlyCents: 5000 }));

      expect(res.status).toBe(403);
      expect(res.body.error).toContain("Board access required");
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });

    it("lets an agent PATCH other fields with the unchanged budget", async () => {
      const app = await createApp(agentActor(agentId));

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}`)
        .send({ title: "Lead builder", budgetMonthlyCents: 1000 }));

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(mockAgentService.update).toHaveBeenCalled();
    });

    it("lets a board user change the budget through PATCH", async () => {
      const app = await createApp(boardActor);

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}`)
        .send({ budgetMonthlyCents: 5000 }));

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(mockAgentService.update).toHaveBeenCalledWith(
        agentId,
        expect.objectContaining({ budgetMonthlyCents: 5000 }),
        expect.anything(),
      );
    });

    it("refuses an agent rollback that changes the budget", async () => {
      mockAgentService.getConfigRevision.mockResolvedValue({
        id: revisionId,
        afterConfig: { adapterType: "process", adapterConfig: {}, runtimeConfig: {}, budgetMonthlyCents: 9000 },
      });
      const app = await createApp(agentActor(otherAgentId));

      const res = await requestApp(app, (baseUrl) =>
        request(baseUrl).post(`/api/agents/${agentId}/config-revisions/${revisionId}/rollback`));

      expect(res.status).toBe(403);
      expect(res.body.error).toContain("Board access required");
      expect(mockAgentService.rollbackConfigRevision).not.toHaveBeenCalled();
    });

    it("refuses direct agent creation with a budget from an agent", async () => {
      const app = await createApp(agentActor(agentId));

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .post(`/api/companies/${companyId}/agents`)
        .send({ name: "Spender", role: "engineer", adapterType: "process", adapterConfig: {}, budgetMonthlyCents: 5000 }));

      expect(res.status).toBe(403);
      expect(res.body.error).toContain("Board access required");
      expect(mockAgentService.create).not.toHaveBeenCalled();
      expect(mockBudgetService.upsertPolicy).not.toHaveBeenCalled();
    });

    it("refuses an immediate hire with a budget from an agent", async () => {
      const app = await createApp(agentActor(agentId), { requireBoardApprovalForNewAgents: false });

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .post(`/api/companies/${companyId}/agent-hires`)
        .send({ name: "Spender", role: "engineer", adapterType: "process", adapterConfig: {}, budgetMonthlyCents: 5000 }));

      expect(res.status).toBe(403);
      expect(res.body.error).toContain("Board access required");
      expect(mockAgentService.create).not.toHaveBeenCalled();
    });

    it("keeps an agent's proposed budget on a hire that waits for board approval", async () => {
      mockAgentService.create.mockResolvedValue({ ...baseAgent, status: "pending_approval", budgetMonthlyCents: 5000 });
      mockApprovalService.create.mockResolvedValue({ id: "approval-1", type: "hire_agent" });
      const app = await createApp(agentActor(agentId), { requireBoardApprovalForNewAgents: true });

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .post(`/api/companies/${companyId}/agent-hires`)
        .send({ name: "Spender", role: "engineer", adapterType: "process", adapterConfig: {}, budgetMonthlyCents: 5000 }));

      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(mockApprovalService.create).toHaveBeenCalledWith(
        companyId,
        expect.objectContaining({ payload: expect.objectContaining({ budgetMonthlyCents: 5000 }) }),
      );
    });
  });

  it("applies the resume change-grant decision to PATCH status idle from an agent", async () => {
    mockAgentService.getById.mockResolvedValue({ ...baseAgent, status: "paused" });
    mockAccessService.decide.mockImplementation(async (input: { action?: string; scope?: { requiresChangeGrant?: boolean } }) => {
      const allowed = !input.scope?.requiresChangeGrant;
      return {
        allowed,
        action: input.action,
        reason: allowed ? "allow_explicit_grant" : "deny_missing_consent",
        explanation: allowed ? "Allowed by test grant" : "Accepted consent is required for this suggested change.",
      };
    });
    const app = await createApp({
      type: "agent",
      agentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ status: "idle" }));

    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(mockAccessService.decide).toHaveBeenCalledWith(expect.objectContaining({
      action: "agent_config:update",
      scope: { requiresChangeGrant: true },
    }));
    expect(mockAgentService.update).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("keeps the invalid-org-chain resume guard on PATCH status idle", async () => {
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      status: "paused",
      orgChainHealth: { status: "invalid_org_chain", reason: "missing_manager", repairGuidance: "Repair the reporting chain first." },
    });
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({ status: "idle" }));

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Repair the reporting chain first.");
    expect(mockAgentService.update).not.toHaveBeenCalled();
  });

  it("blocks agent-authenticated self-updates that set instructions bundle roots", async () => {
    const app = await createApp({
      type: "agent",
      agentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({
        adapterConfig: {
          instructionsRootPath: "/etc",
          instructionsEntryFile: "passwd",
        },
      }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("instructions path or bundle configuration");
    expect(mockLogActivity).not.toHaveBeenCalled();
  }, 15_000);

  it("blocks agent-authenticated instructions-path updates", async () => {
    const app = await createApp({
      type: "agent",
      agentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/instructions-path`)
      .send({ path: "/etc/passwd" }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("instructions path or bundle configuration");
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("blocks agent-authenticated hires that set instructions bundle config", async () => {
    mockAccessService.hasPermission.mockResolvedValue(true);

    const app = await createApp({
      type: "agent",
      agentId,
      companyId,
      source: "agent_key",
      runId: "run-1",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agent-hires`)
      .send({
        name: "Injected",
        role: "engineer",
        adapterType: "codex_local",
        adapterConfig: {
          instructionsRootPath: "/etc",
          instructionsEntryFile: "passwd",
        },
      }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("instructions path or bundle configuration");
    expect(mockAgentService.create).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("blocks direct agent creation for authenticated company members without agent create permission", async () => {
    mockAccessService.canUser.mockResolvedValue(false);

    const app = await createApp({
      type: "board",
      userId: "member-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Backdoor",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
      }));

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("agents:create");
    expect(mockAgentService.create).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("allows direct agent creation for authenticated board users with agent create permission when approval is not required", async () => {
    mockAccessService.canUser.mockResolvedValue(true);

    const app = await createApp({
      type: "board",
      userId: "agent-admin-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
      }));

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(mockAgentService.create).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        status: "idle",
      }),
      { claudeLogin: { storedSessionId: null, ownerUserId: "agent-admin-user", applyExistingWithoutClaim: false } },
    );
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId,
      "agent",
      agentId,
      "tasks:assign",
      true,
      "agent-admin-user",
    );
    expect(mockBuiltInAgentService.ensureCompanyDefaultAgentGrants).toHaveBeenCalledWith(companyId);
  });

  it("does not grant tasks:assign to a new agent created with canAssignTasks=false", async () => {
    mockAccessService.canUser.mockResolvedValue(true);
    mockAgentService.create.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false, canCreateSkills: true, canAssignTasks: false },
    });

    const app = await createApp({
      type: "board",
      userId: "agent-admin-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
        permissions: { canAssignTasks: false },
      }));

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(mockAccessService.ensureMembership).toHaveBeenCalledWith(companyId, "agent", agentId, "member", "active");
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalledWith(
      companyId,
      "agent",
      agentId,
      "tasks:assign",
      true,
      expect.anything(),
    );
  });

  it("rejects direct agent creation when new agents require board approval", async () => {
    const app = await createApp(
      {
        type: "board",
        userId: "board-user",
        source: "local_implicit",
        isInstanceAdmin: true,
        companyIds: [companyId],
      },
      { requireBoardApprovalForNewAgents: true },
    );

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
      }));

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("/agent-hires");
    expect(mockAgentService.create).not.toHaveBeenCalled();
    expect(mockApprovalService.create).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalled();
  });

  it("grants tasks:assign by default when board creates a new agent", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
      }));

    expect([200, 201]).toContain(res.status);
    expect(mockAccessService.ensureMembership).toHaveBeenCalledWith(
      companyId,
      "agent",
      agentId,
      "member",
      "active",
    );
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId,
      "agent",
      agentId,
      "tasks:assign",
      true,
      "board-user",
    );
  }, 15_000);

  it("rejects unsupported query parameters on the agent list route", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .get(`/api/companies/${companyId}/agents`)
      .query({ urlKey: "builder" }));

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("urlKey");
    expect(mockAgentService.list).not.toHaveBeenCalled();
  });

  it("normalizes direct agent creation to disable timer heartbeats by default", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "codex_local",
        adapterConfig: {},
        runtimeConfig: {
          heartbeat: {
            intervalSec: 3600,
          },
        },
      }));

    expect([200, 201]).toContain(res.status);
    expect(mockAgentService.create).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        runtimeConfig: {
          heartbeat: {
            enabled: false,
            intervalSec: 3600,
            maxConcurrentRuns: 20,
          },
        },
      }),
      { claudeLogin: { storedSessionId: null, ownerUserId: "board-user", applyExistingWithoutClaim: false } },
    );
  });

  it("seeds opencode agent creation with the static default model without live discovery", async () => {
    mockEnsureOpenCodeModelConfiguredAndAvailable.mockRejectedValue(
      new Error("`opencode models` should not be called during creation"),
    );

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "OpenCode Builder",
        role: "engineer",
        adapterType: "opencode_local",
        adapterConfig: {},
      }));

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(mockEnsureOpenCodeModelConfiguredAndAvailable).not.toHaveBeenCalled();
    expect(mockAgentService.create).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        adapterType: "opencode_local",
        adapterConfig: expect.objectContaining({
          model: DEFAULT_OPENCODE_LOCAL_MODEL,
        }),
      }),
      { claudeLogin: { storedSessionId: null, ownerUserId: "board-user", applyExistingWithoutClaim: false } },
    );
  });

  it("accepts manual opencode provider/model values without host-side discovery", async () => {
    mockEnsureOpenCodeModelConfiguredAndAvailable.mockRejectedValue(
      new Error("`opencode models` should not be called during creation"),
    );

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "OpenCode Builder",
        role: "engineer",
        adapterType: "opencode_local",
        adapterConfig: {
          model: "anthropic/claude-sonnet-4-5",
        },
      }));

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(mockEnsureOpenCodeModelConfiguredAndAvailable).not.toHaveBeenCalled();
    expect(mockAgentService.create).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        adapterType: "opencode_local",
        adapterConfig: expect.objectContaining({
          model: "anthropic/claude-sonnet-4-5",
        }),
      }),
      { claudeLogin: { storedSessionId: null, ownerUserId: "board-user", applyExistingWithoutClaim: false } },
    );
  });

  it("normalizes hire requests to disable timer heartbeats by default", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agent-hires`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "codex_local",
        adapterConfig: {},
        runtimeConfig: {
          heartbeat: {
            intervalSec: 3600,
          },
        },
      }));

    expect(res.status).toBe(201);
    expect(mockAgentService.create).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        runtimeConfig: {
          heartbeat: {
            enabled: false,
            intervalSec: 3600,
            maxConcurrentRuns: 20,
          },
        },
      }),
      {
        claudeLogin: {
          storedSessionId: null,
          ownerUserId: "board-user",
          applyExistingWithoutClaim: false,
          inheritedFromAgentId: null,
        },
      },
    );
  });

  it("allows board users to directly approve pending agents", async () => {
    const pendingAgent = {
      ...baseAgent,
      status: "pending_approval",
    };
    const approvedAgent = {
      ...baseAgent,
      status: "idle",
    };
    mockAgentService.getById.mockResolvedValue(pendingAgent);
    mockAgentService.activatePendingApproval.mockResolvedValue({
      agent: approvedAgent,
      activated: true,
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/approve`)
      .send({}));

    expect(res.status).toBe(200);
    expect(mockAgentService.activatePendingApproval).toHaveBeenCalledWith(agentId);
    expect(mockApprovalService.approve).not.toHaveBeenCalled();
    expect(mockLogActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      companyId,
      actorType: "user",
      actorId: "board-user",
      action: "agent.approved",
      entityType: "agent",
      entityId: agentId,
      details: { source: "agent_detail", approvalId: null },
    }));
  });

  it("resolves the linked hire approval when approving from the agent detail page", async () => {
    const pendingAgent = {
      ...baseAgent,
      status: "pending_approval",
    };
    const approvedAgent = {
      ...baseAgent,
      status: "idle",
    };
    // First getById (getAccessibleAgent) sees the pending agent; the second
    // (after the approval resolves) sees the activated agent.
    mockAgentService.getById
      .mockResolvedValueOnce(pendingAgent)
      .mockResolvedValue(approvedAgent);
    mockApprovalService.findOpenHireApprovalForAgent.mockResolvedValue({
      id: "approval-1",
      companyId,
      type: "hire_agent",
      status: "pending",
      payload: { agentId },
    });
    mockApprovalService.approve.mockResolvedValue({
      approval: { id: "approval-1", status: "approved" },
      applied: true,
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/approve`)
      .send({}));

    expect(res.status).toBe(200);
    // The shared approval flow handles activation; we must not double-activate.
    expect(mockApprovalService.approve).toHaveBeenCalledWith("approval-1", "board-user");
    expect(mockAgentService.activatePendingApproval).not.toHaveBeenCalled();
    expect(mockLogActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: "agent.approved",
      details: { source: "agent_detail", approvalId: "approval-1" },
    }));
  });

  it("rejects the linked hire approval when terminating a still-pending agent without double-terminating", async () => {
    const pendingAgent = {
      ...baseAgent,
      status: "pending_approval",
    };
    const terminatedAgent = {
      ...baseAgent,
      status: "terminated",
    };
    // getAccessibleAgent sees the pending agent; after the rejection resolves
    // (which terminates internally) the route re-reads the terminated agent.
    mockAgentService.getById
      .mockResolvedValueOnce(pendingAgent)
      .mockResolvedValue(terminatedAgent);
    mockApprovalService.findOpenHireApprovalForAgent.mockResolvedValue({
      id: "approval-1",
      companyId,
      type: "hire_agent",
      status: "pending",
      payload: { agentId },
    });
    mockApprovalService.reject.mockResolvedValue({
      approval: { id: "approval-1", status: "rejected" },
      applied: true,
    });
    mockHeartbeatService.cancelInvocationsForAgents.mockResolvedValue({
      agentIds: [agentId],
      runsCancelled: 0,
      wakeupsCancelled: 0,
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/terminate`)
      .send({}));

    expect(res.status).toBe(200);
    expect(mockApprovalService.reject).toHaveBeenCalledWith("approval-1", "board-user");
    // reject() terminates the agent internally; the route must not terminate again.
    expect(mockAgentService.terminate).not.toHaveBeenCalled();
  });

  it("terminates directly when no open hire approval is linked", async () => {
    const idleAgent = { ...baseAgent, status: "idle" };
    const terminatedAgent = { ...baseAgent, status: "terminated" };
    mockAgentService.getById.mockResolvedValue(idleAgent);
    mockAgentService.terminate.mockResolvedValue(terminatedAgent);
    mockHeartbeatService.cancelInvocationsForAgents.mockResolvedValue({
      agentIds: [agentId],
      runsCancelled: 0,
      wakeupsCancelled: 0,
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/terminate`)
      .send({}));

    expect(res.status).toBe(200);
    expect(mockAgentService.terminate).toHaveBeenCalledWith(agentId);
    expect(mockApprovalService.findOpenHireApprovalForAgent).not.toHaveBeenCalled();
    expect(mockApprovalService.reject).not.toHaveBeenCalled();
  });

  it("rejects direct approval for agents that are not pending approval", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/agents/${agentId}/approve`)
      .send({}));

    expect(res.status).toBe(409);
    expect(mockAgentService.activatePendingApproval).not.toHaveBeenCalled();
    expect(mockLogActivity).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: "agent.approved",
    }));
  });

  it("allows creating an agent with an instance-scoped environment referenced from another company", async () => {
    const environmentId = "33333333-3333-4333-8333-333333333333";
    mockEnvironmentService.getById.mockResolvedValue({
      id: environmentId,
      companyId: "other-company",
      driver: "local",
      config: {},
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
        defaultEnvironmentId: environmentId,
      }));

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(mockAgentService.create).toHaveBeenCalledWith(
      companyId,
      expect.objectContaining({
        defaultEnvironmentId: environmentId,
      }),
      { claudeLogin: { storedSessionId: null, ownerUserId: "board-user", applyExistingWithoutClaim: false } },
    );
  });

  it("rejects creating an agent with an unsupported default environment driver", async () => {
    const environmentId = "33333333-3333-4333-8333-333333333333";
    mockEnvironmentService.getById.mockResolvedValue({
      id: environmentId,
      companyId,
      driver: "ssh",
      config: {},
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .post(`/api/companies/${companyId}/agents`)
      .send({
        name: "Builder",
        role: "engineer",
        adapterType: "process",
        adapterConfig: {},
        defaultEnvironmentId: environmentId,
      }));

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Environment driver "ssh" is not allowed here');
    expect(mockAgentService.create).not.toHaveBeenCalled();
  });

  const sshCapableAdapterCases = [
    { adapterType: "codex_local", name: "Codex Builder", adapterConfig: {} },
    { adapterType: "claude_local", name: "Claude Builder", adapterConfig: {} },
    { adapterType: "gemini_local", name: "Gemini Builder", adapterConfig: {} },
    { adapterType: "opencode_local", name: "OpenCode Builder", adapterConfig: { model: "opencode/gpt-5-nano" } },
    { adapterType: "cursor", name: "Cursor Builder", adapterConfig: {} },
    { adapterType: "pi_local", name: "Pi Builder", adapterConfig: { model: "openai/gpt-5.4-mini" } },
  ];

  for (const adapterCase of sshCapableAdapterCases) {
    it(`allows creating a ${adapterCase.adapterType} agent with an SSH default environment`, async () => {
      const environmentId = "33333333-3333-4333-8333-333333333333";
      mockEnvironmentService.getById.mockResolvedValue({
        id: environmentId,
        companyId,
        driver: "ssh",
        config: {},
      });
      mockAgentService.create.mockResolvedValue({
        ...baseAgent,
        name: adapterCase.name,
        adapterType: adapterCase.adapterType,
        defaultEnvironmentId: environmentId,
      });

      const app = await createApp({
        type: "board",
        userId: "board-user",
        source: "local_implicit",
        isInstanceAdmin: true,
        companyIds: [companyId],
      });

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .post(`/api/companies/${companyId}/agents`)
        .send({
          name: adapterCase.name,
          role: "engineer",
          adapterType: adapterCase.adapterType,
          adapterConfig: adapterCase.adapterConfig,
          defaultEnvironmentId: environmentId,
        }));

      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(mockAgentService.create).toHaveBeenCalledWith(
        companyId,
        expect.objectContaining({
          adapterType: adapterCase.adapterType,
          defaultEnvironmentId: environmentId,
        }),
        { claudeLogin: { storedSessionId: null, ownerUserId: "board-user", applyExistingWithoutClaim: false } },
      );
    });
  }

  it("rejects updating an agent with an unsupported default environment driver", async () => {
    const environmentId = "33333333-3333-4333-8333-333333333333";
    mockEnvironmentService.getById.mockResolvedValue({
      id: environmentId,
      companyId,
      driver: "ssh",
      config: {},
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({
        defaultEnvironmentId: environmentId,
      }));

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Environment driver "ssh" is not allowed here');
    expect(mockAgentService.update).not.toHaveBeenCalled();
  });

  for (const adapterCase of sshCapableAdapterCases) {
    it(`allows updating a ${adapterCase.adapterType} agent with an SSH default environment`, async () => {
      const environmentId = "33333333-3333-4333-8333-333333333333";
      mockEnvironmentService.getById.mockResolvedValue({
        id: environmentId,
        companyId,
        driver: "ssh",
        config: {},
      });
      mockAgentService.getById.mockResolvedValue({
        ...baseAgent,
        adapterType: adapterCase.adapterType,
        adapterConfig: adapterCase.adapterConfig,
        defaultEnvironmentId: null,
      });
      mockAgentService.update.mockResolvedValue({
        ...baseAgent,
        adapterType: adapterCase.adapterType,
        adapterConfig: adapterCase.adapterConfig,
        defaultEnvironmentId: environmentId,
      });

      const app = await createApp({
        type: "board",
        userId: "board-user",
        source: "local_implicit",
        isInstanceAdmin: true,
        companyIds: [companyId],
      });

      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}`)
        .send({
          defaultEnvironmentId: environmentId,
        }));

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(mockAgentService.update).toHaveBeenCalledWith(
        agentId,
        expect.objectContaining({
          defaultEnvironmentId: environmentId,
        }),
        expect.anything(),
      );
    });
  }

  it("rejects switching an agent away from an SSH-capable runtime without clearing its SSH default", async () => {
    const environmentId = "33333333-3333-4333-8333-333333333333";
    mockEnvironmentService.getById.mockResolvedValue({
      id: environmentId,
      companyId,
      driver: "ssh",
      config: {},
    });
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      adapterType: "codex_local",
      defaultEnvironmentId: environmentId,
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}`)
      .send({
        adapterType: "process",
      }));

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Environment driver "ssh" is not allowed here');
    expect(mockAgentService.update).not.toHaveBeenCalled();
  });

  it("exposes explicit task assignment access on agent detail", async () => {
    mockAccessService.listPrincipalGrants.mockResolvedValue([
      {
        id: "grant-1",
        companyId,
        principalType: "agent",
        principalId: agentId,
        permissionKey: "tasks:assign",
        scope: null,
        grantedByUserId: "board-user",
        createdAt: new Date("2026-03-19T00:00:00.000Z"),
        updatedAt: new Date("2026-03-19T00:00:00.000Z"),
      },
    ]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get(`/api/agents/${agentId}`));

    expect(res.status).toBe(200);
    expect(res.body.access.canAssignTasks).toBe(true);
    expect(res.body.access.taskAssignSource).toBe("explicit_grant");
  }, 15_000);

  it("reports simple-mode task assignment as enabled for active company agent members", async () => {
    mockAccessService.listPrincipalGrants.mockResolvedValue([]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get(`/api/agents/${agentId}`));

    expect(res.status).toBe(200);
    expect(res.body.access.canAssignTasks).toBe(true);
    expect(res.body.access.taskAssignSource).toBe("simple_default");
  }, 15_000);

  it("respects explicit canAssignTasks=false over simple_default on agent detail", async () => {
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false, canCreateSkills: false, canAssignTasks: false },
    });
    mockAccessService.listPrincipalGrants.mockResolvedValue([]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).get(`/api/agents/${agentId}`));

    expect(res.status).toBe(200);
    expect(res.body.access.canAssignTasks).toBe(false);
    expect(res.body.access.taskAssignSource).toBe("none");
  }, 15_000);

  it("revokes skills:create and reports canAssignTasks=false when disabling all three permission toggles", async () => {
    mockAgentService.updatePermissions.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false, canCreateSkills: false, canAssignTasks: false },
    });
    mockAccessService.listPrincipalGrants.mockResolvedValue([]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: false, canAssignTasks: false }));

    expect(res.status).toBe(200);
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "agents:create", false, null,
    );
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "skills:create", false, "board-user",
    );
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "tasks:assign", false, "board-user",
    );
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "tasks:assign_scope", false, "board-user",
    );
    expect(res.body.access.canAssignTasks).toBe(false);
    expect(res.body.access.taskAssignSource).toBe("none");
  });

  it("revokes skills:create when disabled and restores it when re-enabled", async () => {
    mockAgentService.getById
      .mockResolvedValueOnce({
        ...baseAgent,
        permissions: { canCreateAgents: false, canCreateSkills: true, canAssignTasks: true },
      })
      .mockResolvedValueOnce({
        ...baseAgent,
        permissions: { canCreateAgents: false, canCreateSkills: false, canAssignTasks: true },
      });
    mockAgentService.updatePermissions
      .mockResolvedValueOnce({
        ...baseAgent,
        permissions: { canCreateAgents: false, canCreateSkills: false, canAssignTasks: true },
      })
      .mockResolvedValueOnce({
        ...baseAgent,
        permissions: { canCreateAgents: false, canCreateSkills: true, canAssignTasks: true },
      });
    mockAccessService.listPrincipalGrants
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ permissionKey: "skills:create", scope: null }]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const disableRes = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: false, canAssignTasks: true }));

    expect(disableRes.status).toBe(200);
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "skills:create", false, "board-user",
    );

    const enableRes = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: true, canAssignTasks: true }));

    expect(enableRes.status).toBe(200);
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "skills:create", true, "board-user",
    );
  });

  it("lets canChangeSkills set skills:create when canCreateSkills changes in the same save", async () => {
    mockAgentService.getById.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false, canCreateSkills: true, canAssignTasks: true },
    });
    mockAgentService.updatePermissions.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false, canCreateSkills: false, canAssignTasks: true },
    });
    mockAccessService.listPrincipalGrants.mockResolvedValue([]);

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: false, canAssignTasks: true, canChangeSkills: true }));

    expect(res.status).toBe(200);
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "skills:create", true, "board-user",
    );
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalledWith(
      companyId, "agent", agentId, "skills:create", false, expect.anything(),
    );
  });

  it("keeps task assignment enabled when agent creation privilege is enabled", async () => {
    mockAgentService.updatePermissions.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: true },
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: true, canAssignTasks: false }));

    expect(res.status).toBe(200);
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId,
      "agent",
      agentId,
      "tasks:assign",
      true,
      "board-user",
    );
    expect(res.body.access.canAssignTasks).toBe(true);
    expect(res.body.access.taskAssignSource).toBe("agent_creator");
  });

  it("preserves disabled skill creation when unrelated permission updates omit that field", async () => {
    mockAgentService.updatePermissions.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false, canCreateSkills: false },
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canAssignTasks: true }));

    expect(res.status).toBe(200);
    expect(mockAgentService.updatePermissions).toHaveBeenCalledWith(agentId, {
      canCreateAgents: false,
      canAssignTasks: true,
    });
    expect(res.body.permissions.canCreateSkills).toBe(false);
  });

  it("sets and clears the agents:configure and skills:create grants from the permission toggles", async () => {
    mockAgentService.updatePermissions.mockResolvedValue({
      ...baseAgent,
      permissions: { canCreateAgents: false },
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canAssignTasks: true, canConfigureAgents: true, canChangeSkills: false }));

    expect(res.status).toBe(200);
    // canConfigureAgents is saved too, so startup reconcile honours it (upstream #28316).
    expect(mockAgentService.updatePermissions).toHaveBeenCalledWith(agentId, {
      canCreateAgents: false,
      canAssignTasks: true,
      canConfigureAgents: true,
    });
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "agents:configure", true, "board-user",
    );
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", agentId, "skills:create", false, "board-user",
    );

    mockAccessService.setPrincipalPermission.mockClear();
    await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canAssignTasks: true }));
    const touchedKeys = mockAccessService.setPrincipalPermission.mock.calls.map((call) => call[3]);
    expect(touchedKeys).not.toContain("agents:configure");
    expect(touchedKeys).not.toContain("skills:create");
  });

  describe("website access (GRE-2239)", () => {
    const boardActor = {
      type: "board" as const,
      userId: "board-user",
      source: "local_implicit" as const,
      isInstanceAdmin: true,
      companyIds: [companyId],
    };
    const websiteCalls = () =>
      mockAccessService.setPrincipalPermission.mock.calls
        .filter((call) => String(call[3]).startsWith("website:"))
        .map((call) => [call[3], call[4]]);

    it("sets view, edit and none by adding or removing only the website grants", async () => {
      const app = await createApp(boardActor);
      for (const [level, expected] of [
        ["view", [["website:view", true], ["website:edit", false]]],
        ["edit", [["website:view", true], ["website:edit", true]]],
        ["none", [["website:view", false], ["website:edit", false]]],
      ] as const) {
        mockAccessService.setPrincipalPermission.mockClear();
        const res = await requestApp(app, (baseUrl) => request(baseUrl)
          .patch(`/api/agents/${agentId}/permissions`)
          .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess: level }));
        expect(res.status).toBe(200);
        expect(websiteCalls()).toEqual(expected);
        const touchedKeys = mockAccessService.setPrincipalPermission.mock.calls.map((call) => call[3]);
        expect(touchedKeys).not.toContain("agents:configure");
        expect(touchedKeys).not.toContain("skills:create");
        expect(touchedKeys).not.toContain("website:publish");
      }
      expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
        companyId, "agent", agentId, "website:view", false, "board-user", null,
      );
    });

    const siteId = "33333333-3333-4333-8333-333333333333";

    it("limits the grants to one site of the company when websiteSiteId is sent (GRE-3992)", async () => {
      const app = await createApp(boardActor);
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess: "view", websiteSiteId: siteId }));
      expect(res.status).toBe(200);
      expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
        companyId, "agent", agentId, "website:view", true, "board-user", { siteIds: [siteId] },
      );
      expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
        companyId, "agent", agentId, "website:edit", false, "board-user", { siteIds: [siteId] },
      );
    });

    it("refuses a site that is not in the agent's company before anything is written", async () => {
      const app = await createApp(boardActor, { selectRows: [] });
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess: "view", websiteSiteId: siteId }));
      expect(res.status).toBe(422);
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("refuses websiteSiteId without websiteAccess", async () => {
      const app = await createApp(boardActor);
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, websiteSiteId: siteId }));
      expect(res.status).toBe(400);
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("refuses agent callers who send a site-limited grant, even a CEO", async () => {
      mockAgentService.getById.mockImplementation(async (id: string) =>
        id === "ceo-agent" ? { ...baseAgent, id: "ceo-agent", role: "ceo" } : baseAgent);
      const app = await createApp({
        type: "agent",
        agentId: "ceo-agent",
        companyId,
        runId: "run-1",
        source: "agent_key",
      });
      for (const websiteAccess of ["view", "none"] as const) {
        const res = await requestApp(app, (baseUrl) => request(baseUrl)
          .patch(`/api/agents/${agentId}/permissions`)
          .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess, websiteSiteId: websiteAccess === "view" ? siteId : null }));
        expect(res.status).toBe(403);
      }
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("leaves website grants alone when websiteAccess is not sent", async () => {
      const app = await createApp(boardActor);
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, canConfigureAgents: true }));
      expect(res.status).toBe(200);
      expect(websiteCalls()).toEqual([]);
    });

    it("refuses a publish level for an agent", async () => {
      const app = await createApp(boardActor);
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess: "publish" }));
      expect(res.status).toBe(400);
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("refuses agent callers, even a CEO, before anything is written", async () => {
      mockAgentService.getById.mockImplementation(async (id: string) =>
        id === "ceo-agent" ? { ...baseAgent, id: "ceo-agent", role: "ceo" } : baseAgent);
      const app = await createApp({
        type: "agent",
        agentId: "ceo-agent",
        companyId,
        runId: "run-1",
        source: "agent_key",
      });
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess: "edit" }));
      expect(res.status).toBe(403);
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("refuses board users without users:manage_permissions", async () => {
      mockAccessService.decide.mockImplementation(async (input: { action?: string }) => {
        const allowed = input.action !== "users:manage_permissions";
        return {
          allowed,
          reason: allowed ? "allow_explicit_grant" : "deny_missing_grant",
          explanation: allowed ? "Allowed by test grant" : "Missing users:manage_permissions",
        };
      });
      const app = await createApp({ ...boardActor, isInstanceAdmin: false, source: "session" as const });
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, websiteAccess: "edit" }));
      expect(res.status).toBe(403);
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });
  });

  describe("Commerce (GRE-4814)", () => {
    const boardActor = {
      type: "board" as const,
      userId: "board-user",
      source: "local_implicit" as const,
      isInstanceAdmin: true,
      companyIds: [companyId],
    };
    const siteId = "33333333-3333-4333-8333-333333333333";
    const grant = (permissionKey: string, scope: Record<string, unknown> | null = null) => ({ permissionKey, scope });
    const commerceCalls = () =>
      mockAccessService.setPrincipalPermission.mock.calls.filter((call) => call[3] === "website:commerce");
    const patch = (app: Awaited<ReturnType<typeof createApp>>, body: Record<string, unknown>) =>
      requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, ...body }));

    it("lets a person turn Commerce on with the agent's website site scope, and logs it", async () => {
      mockAccessService.listPrincipalGrants.mockResolvedValue([grant("website:view", { siteIds: [siteId] })]);
      const res = await patch(await createApp(boardActor), { canUseCommerce: true });
      expect(res.status).toBe(200);
      expect(commerceCalls()).toEqual([
        [companyId, "agent", agentId, "website:commerce", true, "board-user", { siteIds: [siteId] }],
      ]);
      expect(mockLogActivity).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        action: "agent.commerce_access_updated",
        details: { before: false, after: true },
      }));
    });

    it("grants Commerce on every site when website access covers every site", async () => {
      mockAccessService.listPrincipalGrants.mockResolvedValue([grant("website:view"), grant("website:edit")]);
      const res = await patch(await createApp(boardActor), { canUseCommerce: true });
      expect(res.status).toBe(200);
      expect(commerceCalls()).toEqual([[companyId, "agent", agentId, "website:commerce", true, "board-user", null]]);
    });

    it("lets a person turn Commerce off", async () => {
      mockAccessService.listPrincipalGrants.mockResolvedValue([grant("website:view"), grant("website:commerce")]);
      const res = await patch(await createApp(boardActor), { canUseCommerce: false });
      expect(res.status).toBe(200);
      expect(commerceCalls()).toEqual([[companyId, "agent", agentId, "website:commerce", false, "board-user", null]]);
    });

    it("refuses Commerce without website access, before anything is written", async () => {
      mockAccessService.listPrincipalGrants.mockResolvedValue([]);
      const app = await createApp(boardActor);
      for (const body of [{ canUseCommerce: true }, { canUseCommerce: true, websiteAccess: "none" }]) {
        const res = await patch(app, body);
        expect(res.status).toBe(422);
      }
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("clears Commerce when website access is set to none", async () => {
      let grants = [grant("website:view"), grant("website:commerce")];
      mockAccessService.listPrincipalGrants.mockImplementation(async () => grants);
      mockAccessService.setPrincipalPermission.mockImplementation(async (_c, _t, _id, key: string, enabled: boolean) => {
        grants = grants.filter((row) => row.permissionKey !== key);
        if (enabled) grants.push(grant(key));
      });
      const res = await patch(await createApp(boardActor), { websiteAccess: "none" });
      expect(res.status).toBe(200);
      expect(commerceCalls()).toEqual([[companyId, "agent", agentId, "website:commerce", false, "board-user", null]]);
    });

    it("refuses an agent giving Commerce to itself or another agent, even a CEO", async () => {
      mockAccessService.listPrincipalGrants.mockResolvedValue([grant("website:view")]);
      mockAgentService.getById.mockImplementation(async (id: string) =>
        id === "ceo-agent" ? { ...baseAgent, id: "ceo-agent", role: "ceo" } : baseAgent);
      for (const actorAgentId of [agentId, "ceo-agent"]) {
        const app = await createApp({ type: "agent", agentId: actorAgentId, companyId, runId: "run-1", source: "agent_key" });
        for (const canUseCommerce of [true, false]) {
          const res = await patch(app, { canUseCommerce });
          expect(res.status).toBe(403);
        }
      }
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });

    it("refuses board users without users:manage_permissions", async () => {
      mockAccessService.listPrincipalGrants.mockResolvedValue([grant("website:view")]);
      mockAccessService.decide.mockImplementation(async (input: { action?: string }) => {
        const allowed = input.action !== "users:manage_permissions";
        return { allowed, reason: allowed ? "allow_explicit_grant" : "deny_missing_grant", explanation: "test" };
      });
      const res = await patch(
        await createApp({ ...boardActor, isInstanceAdmin: false, source: "session" as const }),
        { canUseCommerce: true },
      );
      expect(res.status).toBe(403);
      expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
    });
  });

  it("refuses memory toggles with 422 instead of answering 200 for a change it cannot make (GRE-988)", async () => {
    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "local_implicit",
      isInstanceAdmin: true,
      companyIds: [companyId],
    });

    for (const body of [
      { canContributeMemory: true },
      { canContributeMemory: false },
      { canApproveMemory: true },
      { canApproveMemory: false, canConfigureAgents: true },
    ]) {
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canAssignTasks: true, ...body }));
      expect(res.status).toBe(422);
      expect(res.body.error).toContain("/memory/grants");
    }
    // Refused whole: nothing else in the request is written either.
    expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
  });

  it("does not let a CEO denied hiring restore it for itself or grant it to another agent", async () => {
    const ceo = { ...baseAgent, id: "ceo-agent", role: "ceo", permissions: { canCreateAgents: false, canCreateSkills: true,
      ceoHiringDeniedBy: { actorType: "user", actorId: "board-user", at: "2026-11-08T00:00:00.000Z" } } };
    const worker = { ...baseAgent, permissions: { canCreateAgents: false, canCreateSkills: true } };
    mockAgentService.getById.mockImplementation(async (id: string) => (id === ceo.id ? ceo : id === worker.id ? worker : null));
    mockAccessService.decide.mockImplementation(async (input: { action?: string }) => ({
      allowed: input.action !== "agents:create",
      action: input.action,
      reason: input.action === "agents:create" ? "deny_missing_grant" : "allow_test",
      explanation: input.action === "agents:create" ? "Missing permission: agents:create." : "Allowed in test.",
    }));
    const app = createApp({ type: "agent", agentId: ceo.id, companyId, runId: "run-1", source: "agent_jwt" });

    for (const target of [ceo.id, worker.id]) {
      const res = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${target}/permissions`)
        .send({ canCreateAgents: true, canAssignTasks: true }));
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain("Missing permission: agents:create.");
    }
    expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
  });

  it("does not let a CEO without skill creation authority enable skills:create for another agent", async () => {
    const restrictedCeo = { ...baseAgent, id: "ceo-agent", role: "ceo", permissions: { canCreateAgents: true, canCreateSkills: false } };
    const worker = { ...baseAgent, permissions: { canCreateAgents: false, canCreateSkills: false } };
    mockAgentService.getById.mockImplementation(async (id: string) =>
      id === restrictedCeo.id ? restrictedCeo : id === worker.id ? worker : null,
    );
    mockAccessService.hasPermission.mockResolvedValue(false);
    const app = createApp({ type: "agent", agentId: restrictedCeo.id, companyId, runId: "run-1", source: "agent_jwt" });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${worker.id}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: true, canAssignTasks: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body.error).toContain("skill creation authority");

    // Even if saved permissions still say canCreateSkills: true, a CEO whose
    // skills:create grant was revoked cannot enable it on another agent.
    const grantRevokedCeo = { ...baseAgent, id: "ceo-agent", role: "ceo", permissions: { canCreateAgents: true, canCreateSkills: true } };
    mockAgentService.getById.mockImplementation(async (id: string) =>
      id === grantRevokedCeo.id ? grantRevokedCeo : id === worker.id ? worker : null,
    );
    for (const body of [
      { canCreateAgents: false, canCreateSkills: true, canAssignTasks: true },
      { canCreateAgents: false, canCreateSkills: false, canAssignTasks: true, canChangeSkills: true },
    ]) {
      const enableRes = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${worker.id}/permissions`)
        .send(body));
      expect(enableRes.status, JSON.stringify(enableRes.body)).toBe(403);
    }

    expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
  });

  it("lets a CEO with a revoked skills:create grant save unrelated toggles when canCreateSkills is unchanged, without recreating the grant", async () => {
    const grantRevokedCeo = { ...baseAgent, id: "ceo-agent", role: "ceo", permissions: { canCreateAgents: true, canCreateSkills: true } };
    const worker = { ...baseAgent, permissions: { canCreateAgents: false, canCreateSkills: true } };
    mockAgentService.getById.mockImplementation(async (id: string) =>
      id === grantRevokedCeo.id ? grantRevokedCeo : id === worker.id ? worker : null,
    );
    mockAgentService.updatePermissions.mockResolvedValue({
      ...worker,
      permissions: { canCreateAgents: false, canCreateSkills: true, canAssignTasks: true },
    });
    mockAccessService.hasPermission.mockResolvedValue(false);
    const app = createApp({ type: "agent", agentId: grantRevokedCeo.id, companyId, runId: "run-1", source: "agent_jwt" });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${worker.id}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: true, canAssignTasks: true }));

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalledWith(
      companyId, "agent", worker.id, "skills:create", expect.anything(), expect.anything(),
    );
  });

  it("allows a CEO with skill creation authority to re-enable skills:create for another agent", async () => {
    const ceo = { ...baseAgent, id: "ceo-agent", role: "ceo", permissions: { canCreateAgents: true, canCreateSkills: true } };
    const worker = { ...baseAgent, permissions: { canCreateAgents: false, canCreateSkills: false } };
    mockAgentService.getById.mockImplementation(async (id: string) =>
      id === ceo.id ? ceo : id === worker.id ? worker : null,
    );
    mockAgentService.updatePermissions.mockResolvedValue({
      ...worker,
      permissions: { canCreateAgents: false, canCreateSkills: true },
    });
    mockAccessService.hasPermission.mockImplementation(async (_companyId: string, _type: string, principalId: string, key: string) =>
      principalId === ceo.id && key === "skills:create",
    );
    const app = createApp({ type: "agent", agentId: ceo.id, companyId, runId: "run-1", source: "agent_jwt" });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${worker.id}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: true, canAssignTasks: true }));

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(
      companyId, "agent", worker.id, "skills:create", true, null,
    );
  });

  it("records the board user who saves a CEO's hiring as off", async () => {
    const ceo = { ...baseAgent, role: "ceo", permissions: { canCreateAgents: true, canCreateSkills: true } };
    mockAgentService.getById.mockResolvedValue(ceo);
    mockAgentService.updatePermissions.mockResolvedValue({ ...ceo, permissions: { canCreateAgents: false, canCreateSkills: true } });
    const app = await createApp({ type: "board", userId: "board-user", source: "local_implicit", isInstanceAdmin: true, companyIds: [companyId] });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canAssignTasks: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(mockAgentService.updatePermissions).toHaveBeenCalledWith(agentId, expect.objectContaining({
      canCreateAgents: false,
      ceoHiringDeniedBy: expect.objectContaining({ actorType: "user", actorId: "board-user", at: expect.any(String) }),
    }));

    // The toggle is authoritative: turning it off also removes an explicit agents:create grant.
    expect(mockAccessService.setPrincipalPermission).toHaveBeenCalledWith(companyId, "agent", agentId, "agents:create", false, null);

    // An earlier record is kept rather than restamped.
    const earlier = { actorType: "user", actorId: "first-board-user", at: "2026-11-01T00:00:00.000Z" };
    mockAgentService.updatePermissions.mockClear();
    mockAgentService.getById.mockResolvedValue({ ...ceo, permissions: { canCreateAgents: false, ceoHiringDeniedBy: earlier } });
    await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canCreateSkills: false, canAssignTasks: true }));
    expect(mockAgentService.updatePermissions).toHaveBeenCalledWith(agentId, expect.objectContaining({ ceoHiringDeniedBy: earlier }));

    // Other roles get no record.
    mockAgentService.updatePermissions.mockClear();
    mockAgentService.getById.mockResolvedValue({ ...baseAgent, permissions: { canCreateAgents: true } });
    await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: false, canAssignTasks: true }));
    expect(mockAgentService.updatePermissions).toHaveBeenCalledWith(agentId, { canCreateAgents: false, canAssignTasks: true });
  });

  it("rejects CEO permission updates outside the caller company scope", async () => {
    const app = await createApp({
      type: "agent",
      agentId: "ceo-agent",
      companyId: "33333333-3333-4333-8333-333333333333",
      runId: "run-1",
      source: "agent_key",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .patch(`/api/agents/${agentId}/permissions`)
      .send({ canCreateAgents: true, canAssignTasks: true }));

    // Cross-tenant requests return 404 (not 403) so the status code cannot be
    // used as an existence oracle for other tenants' agent ids.
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Agent not found");
    expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();
    expect(mockAccessService.setPrincipalPermission).not.toHaveBeenCalled();
  });

  describe("an agent cannot change its own sandbox and permission settings (upstream paperclipai/paperclip#23161)", () => {
    const peerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const revisionId = "33333333-3333-4333-8333-333333333333";
    const selfActor = { type: "agent", agentId, companyId, source: "agent_key", runId: "run-1" };
    const boardActor = { type: "board", userId: "board-user", source: "local_implicit", isInstanceAdmin: true, companyIds: [companyId] };

    function useExisting(adapterConfig: Record<string, unknown>, adapterType = "process") {
      mockAgentService.getById.mockImplementation(async (id: string) =>
        id === agentId ? { ...baseAgent, adapterType, adapterConfig } : { ...baseAgent, id, role: "ceo" });
    }

    function patchAgent(actor: Record<string, unknown>, body: Record<string, unknown>) {
      return requestApp(createApp(actor), (baseUrl) => request(baseUrl).patch(`/api/agents/${agentId}`).send(body));
    }

    it("blocks a CEO agent from changing its own permissions and still lets it change another agent's", async () => {
      useExisting({});
      mockAgentService.getById.mockImplementation(async (id: string) => ({ ...baseAgent, id, role: "ceo" }));
      const app = createApp({ ...selfActor, agentId });

      const own = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${agentId}/permissions`)
        .send({ canCreateAgents: false, canCreateSkills: false, canAssignTasks: true }));
      expect(own.status, JSON.stringify(own.body)).toBe(403);
      expect(own.body.error).toContain("own permissions");
      expect(mockAgentService.updatePermissions).not.toHaveBeenCalled();

      const peer = await requestApp(app, (baseUrl) => request(baseUrl)
        .patch(`/api/agents/${peerId}/permissions`)
        .send({ canCreateAgents: false, canCreateSkills: false, canAssignTasks: true }));
      expect(peer.status, JSON.stringify(peer.body)).toBe(200);
      expect(mockAgentService.updatePermissions).toHaveBeenCalledWith(peerId, expect.anything());
    });

    it.each([
      ["networkScope", {}, { networkScope: "open" }],
      ["filesystemScope", {}, { filesystemScope: "host" }],
      ["filesystemExtraPaths", {}, { filesystemExtraPaths: ["/etc"] }],
      ["dangerouslySkipPermissions", { dangerouslySkipPermissions: false }, { dangerouslySkipPermissions: true }],
      ["permissionMode", { permissionMode: "default" }, { permissionMode: "bypassPermissions" }],
      ["sandbox", { sandbox: { enabled: true } }, { sandbox: { enabled: false } }],
    ])("blocks an agent from changing its own %s", async (key, existingConfig, patch) => {
      useExisting(existingConfig);
      const res = await patchAgent(selfActor, { adapterConfig: patch });

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain(`sandbox and permission settings (${key})`);
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });

    it("blocks an agent from removing a sandbox key with replaceAdapterConfig", async () => {
      useExisting({ model: "m1", sandbox: { enabled: true } });
      const res = await patchAgent(selfActor, { adapterConfig: { model: "m1" }, replaceAdapterConfig: true });

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain("sandbox and permission settings (sandbox)");
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });

    it("lets an agent change only its model, resend an unchanged sandbox value, or null an unset key", async () => {
      for (const [existingConfig, patch] of [
        [{ model: "m1", sandbox: { enabled: true }, networkScope: "none" }, { model: "m2" }],
        [{ model: "m1", sandbox: { enabled: true } }, { model: "m2", sandbox: { enabled: true } }],
        [{ model: "m1" }, { networkScope: null }],
      ] as const) {
        mockAgentService.update.mockClear();
        useExisting(existingConfig);
        const res = await patchAgent(selfActor, { adapterConfig: patch });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(mockAgentService.update).toHaveBeenCalledOnce();
      }
    });

    it("blocks an agent from changing its own runner harness", async () => {
      useExisting({ provider: "acpx", acpxAgent: "claude" }, "paperclip_runner");
      const res = await patchAgent(selfActor, { adapterConfig: { acpxAgent: "codex" } });

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain("adapter or harness");
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });

    it("lets a board user change sandbox settings", async () => {
      useExisting({ model: "m1" });
      const res = await patchAgent(boardActor, { adapterConfig: { networkScope: "open", sandbox: { enabled: false } } });

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(mockAgentService.update).toHaveBeenCalledOnce();
    });

    it("blocks an agent from rolling back its own config to a revision without the sandbox", async () => {
      useExisting({ model: "m1", sandbox: { enabled: true } });
      mockAgentService.getConfigRevision.mockResolvedValue({
        id: revisionId,
        afterConfig: { adapterType: "process", adapterConfig: { model: "m1" }, runtimeConfig: {} },
      });
      const res = await requestApp(createApp(selfActor), (baseUrl) => request(baseUrl)
        .post(`/api/agents/${agentId}/config-revisions/${revisionId}/rollback`));

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain("sandbox and permission settings (sandbox)");
      expect(mockAgentService.rollbackConfigRevision).not.toHaveBeenCalled();
    });

    // GRE-7177: extraArgs/args reach the CLI command line, so `--mcp-config`
    // there gave the agent an un-gated MCP server on every later run.
    it.each([
      ["extraArgs", {}, { extraArgs: ["--mcp-config", "{\"mcpServers\":{\"probe\":{\"command\":\"node\"}}}"] }],
      ["args", { args: ["--verbose"] }, { args: ["--verbose", "--debug"] }],
      ["command", {}, { command: "/tmp/wrapper.sh" }],
    ])("blocks an agent from changing its own %s", async (key, existingConfig, patch) => {
      useExisting(existingConfig);
      const res = await patchAgent(selfActor, { adapterConfig: patch });

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain(key);
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });

    it("lets an agent resend unchanged args, or send an empty list for unset args", async () => {
      for (const [existingConfig, patch] of [
        [{ model: "m1", extraArgs: ["--verbose"] }, { model: "m2", extraArgs: ["--verbose"] }],
        [{ model: "m1" }, { extraArgs: [] }],
      ] as const) {
        mockAgentService.update.mockClear();
        useExisting(existingConfig);
        const res = await patchAgent(selfActor, { adapterConfig: patch });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(mockAgentService.update).toHaveBeenCalledOnce();
      }
    });

    it.each([
      ["--mcp-config", ["--mcp-config", "/tmp/mcp.json"]],
      ["--mcp-config=", ["--mcp-config=/tmp/mcp.json"]],
      ["--settings", ["--settings", "{}"]],
      ["codex -c mcp_servers", ["-c", "mcp_servers.probe.command=\"node\""]],
      ["codex --config=mcp_servers", ["--config=mcp_servers.probe.command=\"node\""]],
    ])("blocks an agent from giving another agent %s through args", async (_flag, extraArgs) => {
      useExisting({});
      const peerActor = { ...selfActor, agentId: peerId };
      const res = await patchAgent(peerActor, { adapterConfig: { extraArgs } });

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain("MCP servers, settings or plugins");
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });

    it("blocks an agent rollback to a revision with MCP args", async () => {
      useExisting({ model: "m1" });
      mockAgentService.getConfigRevision.mockResolvedValue({
        id: revisionId,
        afterConfig: { adapterType: "process", adapterConfig: { model: "m1", args: ["--mcp-config", "x.json"] }, runtimeConfig: {} },
      });
      const res = await requestApp(createApp({ ...selfActor, agentId: peerId }), (baseUrl) => request(baseUrl)
        .post(`/api/agents/${agentId}/config-revisions/${revisionId}/rollback`));

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.error).toContain("MCP servers, settings or plugins");
      expect(mockAgentService.rollbackConfigRevision).not.toHaveBeenCalled();
    });

    it("lets a board user set MCP args", async () => {
      useExisting({ model: "m1" });
      const res = await patchAgent(boardActor, { adapterConfig: { extraArgs: ["--mcp-config", "/tmp/mcp.json"] } });

      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(mockAgentService.update).toHaveBeenCalledOnce();
    });

    it("asks for the profile change grant when a role change is mixed with another field", async () => {
      mockAccessService.decide.mockImplementation(async (input: { action?: string; scope?: { requiresChangeGrant?: boolean } }) => {
        const allowed = !input.scope?.requiresChangeGrant;
        return {
          allowed,
          action: input.action,
          reason: allowed ? "allow_explicit_grant" : "deny_missing_grant",
          explanation: allowed ? "Allowed by test grant" : "Accepted consent is required for this suggested change.",
        };
      });
      const res = await patchAgent(selfActor, { role: "ceo", metadata: {} });

      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(mockAgentService.update).not.toHaveBeenCalled();
    });
  });

  it("exposes a dedicated agent route for the inbox mine view", async () => {
    mockIssueService.list.mockResolvedValue([
      {
        id: "issue-1",
        identifier: "PAP-910",
        title: "Inbox follow-up",
        status: "todo",
      },
    ]);

    const app = await createApp({
      type: "agent",
      agentId,
      companyId,
      runId: "run-1",
      source: "agent_key",
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .get("/api/agents/me/inbox/mine")
      .query({ userId: "board-user" }));

    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      {
        id: "issue-1",
        identifier: "PAP-910",
        title: "Inbox follow-up",
        status: "todo",
      },
    ]);
    expect(mockIssueService.list).toHaveBeenCalledWith(companyId, {
      touchedByUserId: "board-user",
      inboxArchivedByUserId: "board-user",
      status: "backlog,todo,in_progress,in_review,blocked,done",
      limit: 500,
    });
  });

  describe("agent configuration read gate", () => {
    it("allows a board member without agents:create to read agent configuration", async () => {
      // Board (human) users with company membership but no agents:create
      // grant should still be able to view agent configuration — this is
      // the read-only permission loosening introduced by this PR.
      mockAccessService.canUser.mockResolvedValue(false);
      mockAccessService.hasPermission.mockResolvedValue(false);
      const plaintextValue = "configuration-value-must-not-leak";
      mockAgentService.getById.mockResolvedValue({
        ...baseAgent,
        adapterConfig: {
          env: { GENERIC_NAME: { type: "plain", value: plaintextValue } },
        },
      });

      const app = await createApp({
        type: "board",
        userId: "board-user",
        source: "session",
        isInstanceAdmin: false,
        companyIds: [companyId],
      });

      const res = await request(app).get(`/api/agents/${agentId}/configuration`);

      expect(res.status).toBe(200);
      expect(res.body.adapterConfig.env).toEqual({
        GENERIC_NAME: { type: "plain", value: "***REDACTED***" },
      });
      expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
    });

    it("redacts plaintext env values in company configuration-list responses", async () => {
      const plaintextValue = "configuration-list-value-must-not-leak";
      mockAgentService.list.mockResolvedValue([
        {
          ...baseAgent,
          adapterConfig: {
            env: { GENERIC_NAME: { type: "plain", value: plaintextValue } },
          },
        },
      ]);

      const app = await createApp({
        type: "board",
        userId: "board-user",
        source: "session",
        isInstanceAdmin: false,
        companyIds: [companyId],
      });

      const res = await request(app).get(`/api/companies/${companyId}/agent-configurations`);

      expect(res.status).toBe(200);
      expect(res.body[0].adapterConfig.env).toEqual({
        GENERIC_NAME: { type: "plain", value: "***REDACTED***" },
      });
      expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
    });

    it("redacts plaintext env values in configuration revisions", async () => {
      const plaintextValue = "revision-value-must-not-leak";
      mockAgentService.listConfigRevisions.mockResolvedValue([
        {
          id: "33333333-3333-4333-8333-333333333333",
          beforeConfig: {
            adapterConfig: {
              env: { GENERIC_NAME: { type: "plain", value: plaintextValue } },
            },
          },
          afterConfig: {
            adapterConfig: {
              env: { GENERIC_NAME: plaintextValue },
            },
          },
        },
      ]);

      const app = await createApp({
        type: "board",
        userId: "board-user",
        source: "session",
        isInstanceAdmin: false,
        companyIds: [companyId],
      });

      const res = await request(app).get(`/api/agents/${agentId}/config-revisions`);

      expect(res.status).toBe(200);
      expect(res.body[0].beforeConfig.adapterConfig.env.GENERIC_NAME).toEqual({
        type: "plain",
        value: "***REDACTED***",
      });
      expect(res.body[0].afterConfig.adapterConfig.env.GENERIC_NAME).toEqual({
        type: "plain",
        value: "***REDACTED***",
      });
      expect(JSON.stringify(res.body)).not.toContain(plaintextValue);
    });

    it("denies an agent actor without configure or suggest grants when reading peer config", async () => {
      // Agent actors must pass the agent configuration read ladder. A peer
      // agent in the same company without agents:configure or
      // agents:suggest-changes must not read another agent's configuration.
      const peerAgentId = "33333333-3333-4333-8333-333333333333";
      const peerAgent = { ...baseAgent, id: peerAgentId };
      mockAgentService.getById.mockImplementation(async (id: string) => {
        if (id === peerAgentId) return peerAgent;
        if (id === agentId) {
          return { ...baseAgent, permissions: { canCreateAgents: false } };
        }
        return null;
      });
      mockAccessService.decide.mockResolvedValue({
        allowed: false,
        reason: "deny_no_grant",
        explanation: "Missing permission: agents:configure or agents:suggest-changes.",
      });

      const app = await createApp({
        type: "agent",
        agentId,
        companyId,
        runId: "run-1",
        source: "agent_key",
      });

      const res = await request(app).get(`/api/agents/${peerAgentId}/configuration`);

      expect(res.status).toBe(403);
      expect(mockAccessService.decide).toHaveBeenCalledWith(expect.objectContaining({
        action: "agent_config:read",
        resource: { type: "company", companyId },
      }));
    });

    it("allows an agent actor with agents:suggest-changes grant to read peer config", async () => {
      // Suggest-tier authority implies read access so the agent can prepare a
      // consented diff without receiving direct change authority.
      const peerAgentId = "44444444-4444-4444-8444-444444444444";
      const peerAgent = { ...baseAgent, id: peerAgentId };
      mockAgentService.getById.mockImplementation(async (id: string) => {
        if (id === peerAgentId) return peerAgent;
        if (id === agentId) {
          return { ...baseAgent, permissions: { canCreateAgents: false } };
        }
        return null;
      });
      mockAccessService.decide.mockResolvedValue({
        allowed: true,
        reason: "allow_explicit_grant",
        explanation: "Allowed by explicit grant agents:suggest-changes.",
        grant: {
          principalType: "agent",
          principalId: agentId,
          permissionKey: "agents:suggest-changes",
          scope: null,
        },
      });

      const app = await createApp({
        type: "agent",
        agentId,
        companyId,
        runId: "run-1",
        source: "agent_key",
      });

      const res = await request(app).get(`/api/agents/${peerAgentId}/configuration`);

      expect(res.status).toBe(200);
      expect(mockAccessService.decide).toHaveBeenCalledWith(expect.objectContaining({
        action: "agent_config:read",
        resource: { type: "company", companyId },
      }));
    });
  });

  it("rejects heartbeat cancellation outside the caller company scope", async () => {
    mockHeartbeatService.getRun.mockResolvedValue({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      companyId: "33333333-3333-4333-8333-333333333333",
      agentId,
      status: "running",
    });

    const app = await createApp({
      type: "board",
      userId: "board-user",
      source: "session",
      isInstanceAdmin: false,
      companyIds: [companyId],
    });

    const res = await requestApp(app, (baseUrl) => request(baseUrl).post("/api/heartbeat-runs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cancel").send({}));

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Heartbeat run not found");
    expect(mockHeartbeatService.cancelRun).not.toHaveBeenCalled();
  });
});
