import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "../middleware/index.js";
import { issueRoutes } from "../routes/issues.js";

const mockIssueService = vi.hoisted(() => ({
  getById: vi.fn(),
  getAncestors: vi.fn(),
  getRelationSummaries: vi.fn(),
  findMentionedProjectIds: vi.fn(),
  getCommentCursor: vi.fn(),
  getComment: vi.fn(),
  listBlockerAttention: vi.fn(),
  listReviewAttention: vi.fn(),
  getCurrentScheduledRetry: vi.fn(),
  getActiveInboxArchiveFields: vi.fn(),
  listAttachments: vi.fn(),
}));

const mockProjectService = vi.hoisted(() => ({
  getById: vi.fn(),
  listByIds: vi.fn(),
}));

const mockGoalService = vi.hoisted(() => ({
  getById: vi.fn(),
  getDefaultCompanyGoal: vi.fn(),
}));

const mockDocumentsService = vi.hoisted(() => ({
  getIssueDocumentPayload: vi.fn(),
  getIssueDocumentByKey: vi.fn(),
}));

const mockExecutionWorkspaceService = vi.hoisted(() => ({
  getById: vi.fn(),
}));

const mockAccessService = vi.hoisted(() => ({
  canUser: vi.fn(),
  decide: vi.fn(),
  hasPermission: vi.fn(),
}));

const mockAgentService = vi.hoisted(() => ({
  getById: vi.fn(),
}));

const mockFeedbackService = vi.hoisted(() => ({
  listIssueVotesForUser: vi.fn(async () => []),
  saveIssueVote: vi.fn(async () => ({ vote: null, consentEnabledNow: false, sharingEnabled: false })),
}));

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
  listCompanyIds: vi.fn(async () => ["company-1"]),
  getExperimental: async () => ({}),
}));

const mockIssueReferenceService = vi.hoisted(() => ({
  deleteDocumentSource: vi.fn(async () => undefined),
  diffIssueReferenceSummary: vi.fn(() => ({
    addedReferencedIssues: [],
    removedReferencedIssues: [],
    currentReferencedIssues: [],
  })),
  emptySummary: vi.fn(() => ({ outbound: [], inbound: [] })),
  listIssueReferenceSummary: vi.fn(),
  syncComment: vi.fn(async () => undefined),
  syncDocument: vi.fn(async () => undefined),
  syncIssue: vi.fn(async () => undefined),
}));

const mockLogActivity = vi.hoisted(() => vi.fn(async () => undefined));

const mockRoutineService = vi.hoisted(() => ({
  syncRunStatusForIssue: vi.fn(async () => undefined),
}));

const mockWorkProductService = vi.hoisted(() => ({
  listForIssue: vi.fn(async () => []),
}));

const mockEnvironmentService = vi.hoisted(() => ({}));

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  execute: vi.fn(),
}));

vi.mock("../services/index.js", () => ({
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
  environmentService: () => mockEnvironmentService,
  executionWorkspaceService: () => mockExecutionWorkspaceService,
  feedbackService: () => mockFeedbackService,
  goalService: () => mockGoalService,
  heartbeatService: () => mockHeartbeatService,
  instanceSettingsService: () => mockInstanceSettingsService,
  issueApprovalService: () => ({}),
  issueRecoveryActionService: () => ({
    getActiveForIssue: vi.fn(async () => null),
    listActiveForIssues: vi.fn(async () => new Map()),
  }),
  issueThreadInteractionService: () => ({
    listForIssue: vi.fn(async () => []),
    expireRequestConfirmationsSupersededByComment: vi.fn(async () => []),
    expireStaleRequestConfirmationsForIssueDocument: vi.fn(async () => []),
  }),
  issueReferenceService: () => mockIssueReferenceService,
  issueService: () => mockIssueService,
  logActivity: mockLogActivity,
  projectService: () => mockProjectService,
  routineService: () => mockRoutineService,
  workProductService: () => mockWorkProductService,
}));

vi.mock("../services/instance-settings.js", () => ({
  instanceSettingsService: () => mockInstanceSettingsService,
}));

vi.mock("../services/execution-workspaces.js", () => ({
  executionWorkspaceService: () => mockExecutionWorkspaceService,
  STALE_REOPEN_PENDING_CONSUMPTION_GRACE_MS: 5 * 60 * 1000,
}));

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = {
      type: "board",
      userId: "local-board",
      companyIds: ["company-1"],
      source: "local_implicit",
      isInstanceAdmin: false,
    };
    next();
  });
  app.use("/api", issueRoutes(mockDb as any, {} as any));
  app.use(errorHandler);
  return app;
}

const issueId = "11111111-1111-4111-8111-111111111111";

const busyIssue = {
  id: issueId,
  companyId: "company-1",
  identifier: "PAP-483",
  title: "Busy register",
  description: null,
  status: "in_progress",
  workMode: "standard",
  priority: "medium",
  projectId: null,
  goalId: null,
  parentId: null,
  assigneeAgentId: null,
  assigneeUserId: null,
  updatedAt: new Date("2026-12-22T12:00:00Z"),
  executionWorkspaceId: null,
  labels: [],
  labelIds: [],
};

function relatedItems(prefix: string, count: number) {
  // Already in service order: highest mention count first.
  return Array.from({ length: count }, (_, index) => ({
    issue: {
      id: `${prefix}-${index}`,
      identifier: `${prefix.toUpperCase()}-${index}`,
      title: `${prefix} ${index}`,
      status: "todo",
      priority: "medium",
      assigneeAgentId: null,
      assigneeUserId: null,
    },
    mentionCount: count - index,
    sources: [{ kind: "comment", sourceRecordId: null, label: "comment", matchedText: `${prefix}-${index}` }],
  }));
}

const fullSummary = {
  outbound: relatedItems("out", 45),
  inbound: relatedItems("in", 30),
};

// One plain related row is about 300 bytes; this is 20 rows each way with headroom.
const ISSUE_GET_BYTES_BUDGET = 20_000;

describe.sequential("issue related-work paging routes (GRE-9593)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccessService.decide.mockResolvedValue({
      allowed: true,
      action: "issue:read",
      reason: "allow_test",
      explanation: "Allowed by test mock.",
    });
    mockIssueService.getById.mockResolvedValue(busyIssue);
    mockIssueService.getAncestors.mockResolvedValue([]);
    mockIssueService.getRelationSummaries.mockResolvedValue({ blockedBy: [], blocks: [] });
    mockIssueService.findMentionedProjectIds.mockResolvedValue([]);
    mockIssueService.listBlockerAttention.mockResolvedValue(new Map());
    mockIssueService.listReviewAttention.mockResolvedValue(new Map());
    mockIssueService.getCurrentScheduledRetry.mockResolvedValue(null);
    mockIssueService.getActiveInboxArchiveFields.mockResolvedValue({});
    mockDocumentsService.getIssueDocumentPayload.mockResolvedValue({});
    mockExecutionWorkspaceService.getById.mockResolvedValue(null);
    const emptyQuery: any = {};
    emptyQuery.from = vi.fn(() => emptyQuery);
    emptyQuery.innerJoin = vi.fn(() => emptyQuery);
    emptyQuery.leftJoin = vi.fn(() => emptyQuery);
    emptyQuery.where = vi.fn(() => emptyQuery);
    emptyQuery.orderBy = vi.fn(() => emptyQuery);
    emptyQuery.limit = vi.fn(async () => []);
    emptyQuery.then = (resolve: (rows: unknown[]) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve([]).then(resolve, reject);
    mockDb.select.mockReturnValue(emptyQuery);
    mockDb.execute.mockResolvedValue([]);
    mockProjectService.listByIds.mockResolvedValue([]);
    mockGoalService.getDefaultCompanyGoal.mockResolvedValue(null);
    mockIssueReferenceService.listIssueReferenceSummary.mockResolvedValue(fullSummary);
  });

  it("GET /issues/:id returns 20 related rows per direction with the full totals", async () => {
    const res = await request(createApp()).get(`/api/issues/${issueId}`);

    expect(res.status).toBe(200);
    expect(res.body.relatedWork.outbound).toHaveLength(20);
    expect(res.body.relatedWork.inbound).toHaveLength(20);
    expect(res.body.relatedWork.outboundTotal).toBe(45);
    expect(res.body.relatedWork.inboundTotal).toBe(30);
    expect(res.body.relatedWork.outbound.map((item: any) => item.issue.id)).toEqual(
      fullSummary.outbound.slice(0, 20).map((item) => item.issue.id),
    );
    expect(res.body.referencedIssueIdentifiers).toHaveLength(20);
    expect(res.text.length).toBeLessThan(ISSUE_GET_BYTES_BUDGET);
  });

  it("GET /issues/:id/related-work returns the rest in order, page by page", async () => {
    const app = createApp();
    const seen: string[] = [];
    let offset: number | null = 20;
    const pages: number[] = [];
    while (offset !== null) {
      const res = await request(app)
        .get(`/api/issues/${issueId}/related-work`)
        .query({ direction: "outbound", offset, limit: 10 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ direction: "outbound", total: 45, offset, limit: 10 });
      pages.push(res.body.items.length);
      seen.push(...res.body.items.map((item: any) => item.issue.id));
      offset = res.body.nextOffset;
    }

    expect(pages).toEqual([10, 10, 5]);
    expect(seen).toEqual(fullSummary.outbound.slice(20).map((item) => item.issue.id));

    const inbound = await request(app)
      .get(`/api/issues/${issueId}/related-work`)
      .query({ direction: "inbound", offset: 20 });
    expect(inbound.status).toBe(200);
    expect(inbound.body.items.map((item: any) => item.issue.id)).toEqual(
      fullSummary.inbound.slice(20).map((item) => item.issue.id),
    );
    expect(inbound.body.nextOffset).toBeNull();
  });

  it("rejects a missing direction or an oversized page", async () => {
    const app = createApp();
    const noDirection = await request(app).get(`/api/issues/${issueId}/related-work`);
    expect(noDirection.status).toBe(400);
    const tooBig = await request(app)
      .get(`/api/issues/${issueId}/related-work`)
      .query({ direction: "inbound", limit: 500 });
    expect(tooBig.status).toBe(400);
  });

  it("refuses the paged list when the caller may not read the issue", async () => {
    mockAccessService.decide.mockResolvedValue({
      allowed: false,
      action: "issue:read",
      reason: "deny_test",
      explanation: "Denied by test mock.",
    });
    const res = await request(createApp())
      .get(`/api/issues/${issueId}/related-work`)
      .query({ direction: "outbound" });
    expect(res.status).toBe(403);
    expect(mockIssueReferenceService.listIssueReferenceSummary).not.toHaveBeenCalled();
  });
});
