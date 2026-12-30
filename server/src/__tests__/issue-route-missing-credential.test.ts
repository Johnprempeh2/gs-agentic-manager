import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const issueId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";

const mockIssueService = vi.hoisted(() => ({
  getById: vi.fn(),
  getByIdentifier: vi.fn(),
}));

const mockDocumentsService = vi.hoisted(() => ({
  getIssueDocumentByKey: vi.fn(),
  getIssueDocumentById: vi.fn(),
}));

const mockAccessService = vi.hoisted(() => ({
  canUser: vi.fn(),
  decide: vi.fn(),
  hasPermission: vi.fn(),
}));

const mockAgentService = vi.hoisted(() => ({
  getById: vi.fn(),
}));

const mockLogActivity = vi.hoisted(() => vi.fn(async () => undefined));
const mockHeartbeatService = vi.hoisted(() => ({
  wakeup: vi.fn(async () => undefined),
  reportRunActivity: vi.fn(async () => undefined),
}));
const mockInstanceSettingsService = vi.hoisted(() => ({
  get: vi.fn(async () => ({
    id: "instance-settings-1",
    general: {
      censorUsernameInLogs: false,
      feedbackDataSharingPreference: "prompt",
    },
  })),
  getExperimental: vi.fn(async () => ({})),
  getGeneral: vi.fn(async () => ({ feedbackDataSharingPreference: "prompt" })),
  listCompanyIds: vi.fn(async () => [companyId]),
}));
const mockRoutineService = vi.hoisted(() => ({
  syncRunStatusForIssue: vi.fn(async () => undefined),
}));
const mockIssueThreadInteractionService = vi.hoisted(() => ({
  expirePendingInteractionsForTerminalIssue: vi.fn(async () => []),
  expireRequestConfirmationsSupersededByComment: vi.fn(async () => []),
  expireStaleRequestConfirmationsForIssueDocument: vi.fn(async () => []),
}));

function registerModuleMocks() {
  vi.doMock("../services/access.js", () => ({
    accessService: () => mockAccessService,
  }));

  vi.doMock("../services/activity-log.js", () => ({
    logActivity: mockLogActivity,
  }));

  vi.doMock("../services/agents.js", () => ({
    agentService: () => mockAgentService,
  }));

  vi.doMock("../services/documents.js", () => ({
    documentAnnotationService: () => ({ remapOpenThreadsForDocument: async () => [] }),
    documentService: () => mockDocumentsService,
  }));

  vi.doMock("../services/heartbeat.js", () => ({
    heartbeatService: () => mockHeartbeatService,
  }));

  vi.doMock("../services/instance-settings.js", () => ({
    instanceSettingsService: () => mockInstanceSettingsService,
  }));

  vi.doMock("../services/issues.js", () => ({
    issueService: () => mockIssueService,
  }));

  vi.doMock("../services/routines.js", () => ({
    routineService: () => mockRoutineService,
  }));

  vi.doMock("../services/index.js", () => ({
    companyService: () => ({
      getById: vi.fn(async () => ({ id: "company-1" })),
    }),
    accessService: () => mockAccessService,
    agentService: () => mockAgentService,
    agentTeamService: () => ({
      applyTeamAssignment: vi.fn(async () => undefined),
    }),
    companySkillService: () => ({
      completeTestRunForIssue: vi.fn(async () => null),
    }),
    documentAnnotationService: () => ({ remapOpenThreadsForDocument: async () => [] }),
    documentService: () => mockDocumentsService,
    executionWorkspaceService: () => ({}),
    feedbackService: () => ({}),
    goalService: () => ({}),
    heartbeatService: () => mockHeartbeatService,
    instanceSettingsService: () => mockInstanceSettingsService,
    issueApprovalService: () => ({}),
    issueReferenceService: () => ({
      deleteDocumentSource: async () => undefined,
      diffIssueReferenceSummary: () => ({
        addedReferencedIssues: [],
        removedReferencedIssues: [],
        currentReferencedIssues: [],
      }),
      emptySummary: () => ({ outbound: [], inbound: [] }),
      listIssueReferenceSummary: async () => ({ outbound: [], inbound: [] }),
      syncComment: async () => undefined,
      syncDocument: async () => undefined,
      syncIssue: async () => undefined,
    }),
    issueRecoveryActionService: () => ({
      getActiveForIssue: vi.fn(async () => null),
      listActiveForIssues: vi.fn(async () => new Map()),
    }),
    issueService: () => mockIssueService,
    issueThreadInteractionService: () => mockIssueThreadInteractionService,
    logActivity: mockLogActivity,
    projectService: () => ({}),
    routineService: () => mockRoutineService,
    workProductService: () => ({}),
  }));
}

const noRows = () => ({
  from: () => ({
    where: () => Promise.resolve([]),
  }),
});

type AppModules = [
  typeof import("../routes/issues.js"),
  typeof import("../middleware/index.js"),
  typeof import("../middleware/auth.js"),
];
let appModules: AppModules | null = null;

async function loadAppModules() {
  appModules = await Promise.all([
    vi.importActual<typeof import("../routes/issues.js")>("../routes/issues.js"),
    vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
    vi.importActual<typeof import("../middleware/auth.js")>("../middleware/auth.js"),
  ]);
}

async function createApp(actor?: Express.Request["actor"]) {
  if (!appModules) await loadAppModules();
  const [{ issueRoutes }, { errorHandler }, { actorMiddleware }] = appModules!;
  const db = { select: noRows };
  const app = express();
  app.use(express.json());
  if (actor) {
    app.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
  } else {
    app.use(actorMiddleware(db as any, { deploymentMode: "authenticated", resolveSession: async () => null }));
  }
  app.use("/api", issueRoutes(db as any, {} as any));
  app.use(errorHandler);
  return app;
}

describe("issue routes with no credential (GRE-9589)", () => {
  beforeEach(async () => {
    vi.resetModules();
    appModules = null;
    vi.doUnmock("../services/access.js");
    vi.doUnmock("../services/activity-log.js");
    vi.doUnmock("../services/agents.js");
    vi.doUnmock("../services/documents.js");
    vi.doUnmock("../services/heartbeat.js");
    vi.doUnmock("../services/routines.js");
    vi.doUnmock("../services/index.js");
    vi.doUnmock("../services/instance-settings.js");
    vi.doUnmock("../services/issues.js");
    vi.doUnmock("../routes/issues.js");
    vi.doUnmock("../routes/authz.js");
    vi.doUnmock("../middleware/index.js");
    vi.doUnmock("../middleware/auth.js");
    registerModuleMocks();
    vi.clearAllMocks();
    mockAccessService.decide.mockResolvedValue({
      allowed: true,
      action: "issue:read",
      reason: "allow_test",
      explanation: "Allowed by test mock.",
    });
    const issue = { id: issueId, companyId, identifier: "GRE-483", title: "Register", status: "in_progress" };
    mockIssueService.getById.mockResolvedValue(issue);
    mockIssueService.getByIdentifier.mockResolvedValue(issue);
    mockDocumentsService.getIssueDocumentByKey.mockResolvedValue({ id: "document-1", issueId, key: "register", body: "x" });
    mockDocumentsService.getIssueDocumentById.mockResolvedValue(null);
    // Pay the cold import of the large issue routes here, under the hook
    // timeout: the first test ran past its 15s in Fork CI (GRE-10355).
    await loadAppModules();
  }, 60_000);

  it("answers 401 before any lookup when there is no header and no session", async () => {
    const app = await createApp();

    for (const id of ["GRE-483", issueId]) {
      const res = await request(app).get(`/api/issues/${id}/documents/register`);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: "missing or invalid bearer token" });
    }
    expect(mockIssueService.getByIdentifier).not.toHaveBeenCalled();
    expect(mockIssueService.getById).not.toHaveBeenCalled();
    expect(mockDocumentsService.getIssueDocumentByKey).not.toHaveBeenCalled();
  });

  it("answers 401 for a bearer token that matches no key", async () => {
    const res = await request(await createApp())
      .get("/api/issues/GRE-483/documents/register")
      .set("Authorization", "Bearer not-a-real-key");

    expect(res.status).toBe(401);
    expect(mockIssueService.getById).not.toHaveBeenCalled();
    expect(mockDocumentsService.getIssueDocumentByKey).not.toHaveBeenCalled();
  });

  it("keeps the not-found answer for a valid key from another company", async () => {
    const res = await request(
      await createApp({
        type: "agent",
        agentId: "agent-other",
        companyId: "33333333-3333-4333-8333-333333333333",
        source: "agent_key",
      } as Express.Request["actor"]),
    ).get("/api/issues/GRE-483/documents/register");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Issue not found" });
    expect(mockDocumentsService.getIssueDocumentByKey).not.toHaveBeenCalled();
  });

  it("keeps the not-found answer for a signed-in user outside the company", async () => {
    const res = await request(
      await createApp({
        type: "board",
        userId: "user-other",
        companyIds: ["33333333-3333-4333-8333-333333333333"],
        source: "session",
        isInstanceAdmin: false,
      } as Express.Request["actor"]),
    ).get("/api/issues/GRE-483/documents/register");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Issue not found" });
  });

  it("still reads the document for a caller in the company", async () => {
    const res = await request(
      await createApp({
        type: "board",
        userId: "board-user",
        companyIds: [companyId],
        source: "session",
        isInstanceAdmin: false,
      } as Express.Request["actor"]),
    ).get("/api/issues/GRE-483/documents/register");

    expect(res.status).toBe(200);
    expect(res.body.key).toBe("register");
  });
});
