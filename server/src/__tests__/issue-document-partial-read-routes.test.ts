import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const issueId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";

const mockIssueService = vi.hoisted(() => ({
  getById: vi.fn(),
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

const registerBody = [
  "# Suggestion register",
  "",
  "Intro text.",
  "",
  "## Register: open",
  "",
  "| Row | Item |",
  "| 404 | Document GET section and grep |",
  "| 405 | Faster board |",
  "",
  "### Notes on open rows",
  "Row 404 needs a route test.",
  "",
  "## Register: closed",
  "",
  "| 12 | Old board fix |",
  "```",
  "## Not a heading inside a fence",
  "```",
].join("\n");

const registerDocument = {
  id: "document-1",
  companyId,
  issueId,
  key: "register",
  title: "Register",
  format: "markdown",
  body: registerBody,
  latestRevisionId: "revision-2",
  latestRevisionNumber: 2,
  createdByAgentId: null,
  createdByUserId: "board-user",
  updatedByAgentId: null,
  updatedByUserId: "board-user",
  createdAt: new Date("2026-03-26T12:00:00.000Z"),
  updatedAt: new Date("2026-03-26T12:10:00.000Z"),
};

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

async function createApp(
  actor: Express.Request["actor"] = {
    type: "board",
    userId: "board-user",
    companyIds: [companyId],
    source: "local_implicit",
    isInstanceAdmin: false,
  },
  db: unknown = {},
) {
  const [{ issueRoutes }, { errorHandler }] = await Promise.all([
    vi.importActual<typeof import("../routes/issues.js")>("../routes/issues.js"),
    vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = actor;
    next();
  });
  app.use("/api", issueRoutes(db as any, {} as any));
  app.use(errorHandler);
  return app;
}

describe("issue document GET partial reads (GRE-7728)", () => {
  beforeEach(() => {
    vi.resetModules();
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
    registerModuleMocks();
    vi.clearAllMocks();
    mockAccessService.decide.mockResolvedValue({
      allowed: true,
      action: "issue:read",
      reason: "allow_test",
      explanation: "Allowed by test mock.",
    });
    mockIssueService.getById.mockResolvedValue({
      id: issueId,
      companyId,
      identifier: "GRE-483",
      title: "Suggestion loop",
      status: "in_progress",
    });
    mockDocumentsService.getIssueDocumentByKey.mockResolvedValue(registerDocument);
    mockDocumentsService.getIssueDocumentById.mockResolvedValue(null);
    mockInstanceSettingsService.getExperimental.mockResolvedValue({});
    mockInstanceSettingsService.listCompanyIds.mockResolvedValue([companyId]);
  });

  const url = `/api/issues/${issueId}/documents/register`;

  it("returns the whole document unchanged without parameters", async () => {
    const res = await request(await createApp()).get(url);

    expect(res.status).toBe(200);
    expect(res.body.body).toBe(registerBody);
    expect(res.body).not.toHaveProperty("section");
    expect(res.body).not.toHaveProperty("matches");
  });

  it("returns only the named section, up to the next heading of the same level", async () => {
    const res = await request(await createApp()).get(url).query({ section: "Register: open" });

    expect(res.status).toBe(200);
    expect(res.body.body).toBe(
      [
        "## Register: open",
        "",
        "| Row | Item |",
        "| 404 | Document GET section and grep |",
        "| 405 | Faster board |",
        "",
        "### Notes on open rows",
        "Row 404 needs a route test.",
      ].join("\n"),
    );
    expect(res.body.section).toEqual({
      heading: "Register: open",
      level: 2,
      startLine: 5,
      endLine: 12,
    });
    expect(res.body.key).toBe("register");
    expect(res.body.latestRevisionId).toBe("revision-2");
  });

  it("matches the heading without regard to case or spacing", async () => {
    const res = await request(await createApp()).get(url).query({ section: "  register:   CLOSED " });

    expect(res.status).toBe(200);
    expect(res.body.body.split("\n")[0]).toBe("## Register: closed");
    expect(res.body.body).toContain("## Not a heading inside a fence");
  });

  it("answers 404 with the available headings for an unknown section", async () => {
    const res = await request(await createApp()).get(url).query({ section: "Register: parked" });

    expect(res.status).toBe(404);
    expect(res.body.error).toContain("Register: parked");
    expect(res.body.headings).toEqual([
      "Suggestion register",
      "Register: open",
      "Notes on open rows",
      "Register: closed",
    ]);
  });

  it("returns only lines that contain all the words, with line numbers", async () => {
    const res = await request(await createApp()).get(url).query({ grep: "404 GRAPH" });
    expect(res.status).toBe(200);
    expect(res.body.matches).toEqual([]);

    const hit = await request(await createApp()).get(url).query({ grep: "404 grep" });
    expect(hit.status).toBe(200);
    expect(hit.body.matches).toEqual([
      { line: 8, text: "| 404 | Document GET section and grep |" },
    ]);
    expect(hit.body.grep).toEqual({ query: "404 grep", matchCount: 1 });
    expect(hit.body.body).toBe("8: | 404 | Document GET section and grep |");
  });

  it("limits grep to the section when both are given, keeping whole-document line numbers", async () => {
    const res = await request(await createApp())
      .get(url)
      .query({ section: "Register: closed", grep: "board" });

    expect(res.status).toBe(200);
    expect(res.body.matches).toEqual([{ line: 16, text: "| 12 | Old board fix |" }]);
  });

  it("rejects an empty grep", async () => {
    const res = await request(await createApp()).get(url).query({ grep: "  " });

    expect(res.status).toBe(400);
  });

  it("still applies the read permission check", async () => {
    mockAccessService.decide.mockResolvedValue({
      allowed: false,
      action: "issue:read",
      reason: "deny_test",
      explanation: "Denied by test mock.",
    });

    const res = await request(await createApp()).get(url).query({ section: "Register: open" });

    expect(res.status).toBe(403);
    expect(res.body).not.toHaveProperty("body");
  });
});
