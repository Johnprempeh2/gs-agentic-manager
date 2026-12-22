export const queryKeys = {
  teamChats: {
    all: ["team-chats"] as const,
    list: (companyId: string) => ["team-chats", "list", companyId] as const,
    detail: (chatId: string) => ["team-chats", "detail", chatId] as const,
    /** Agent chats for Messages: under "team-chats" so every chat invalidation reaches them too. */
    agentList: (companyId: string) => ["team-chats", "agent-chats", companyId] as const,
  },
  agentChats: {
    detail: (companyId: string | null, userId: string | null, agentId: string | undefined) =>
      ["agent-chat", companyId, userId, agentId] as const,
    /** A chat opened by its own id (GRE-8959). */
    byId: (chatId: string) => ["agent-chat", "by-id", chatId] as const,
  },
  companies: {
    /**
     * Prefix for everything company-shaped. Matches the list, details and stats
     * below, so an `invalidateQueries` against it still reaches all of them.
     * Not a cache entry of its own — the list lives under `list()`.
     */
    all: ["companies"] as const,
    /**
     * The company list, scoped to the account it was fetched for. Which
     * companies you belong to is an answer about *you*, and a single shared
     * entry made it look like an answer about the app: for 30 seconds after an
     * account change the previous account's list was served to anyone who
     * asked. A different account is a different entry, so there is nothing to
     * mistake. `null` is the signed-out/local_trusted key.
     */
    list: (userId: string | null) =>
      ["companies", "list", userId ?? "anonymous"] as const,
    directory: (userId: string | null) =>
      ["companies", "directory", userId ?? "anonymous"] as const,
    detail: (id: string) => ["companies", id] as const,
    stats: ["companies", "stats"] as const,
    exportFidelity: (companyId: string) =>
      ["companies", companyId, "export-fidelity"] as const,
  },
  apps: {
    gallery: (companyId: string) => ["apps", companyId, "gallery"] as const,
    attention: (companyId: string) => ["apps", companyId, "attention"] as const,
  },
  mailboxes: {
    list: (companyId: string) => ["mailboxes", companyId] as const,
    oauthApps: (companyId: string) => ["mailboxes", companyId, "oauth-apps"] as const,
  },
  chatEndpoints: {
    list: (companyId: string) => ["chat-endpoints", companyId] as const,
    detail: (endpointId: string) => ["chat-endpoints", "detail", endpointId] as const,
    resources: (endpointId: string) => ["chat-endpoints", endpointId, "resources"] as const,
    principals: (endpointId: string) => ["chat-endpoints", endpointId, "principals"] as const,
    conversations: (endpointId: string) => ["chat-endpoints", endpointId, "conversations"] as const,
    activity: (endpointId: string) => ["chat-endpoints", endpointId, "activity"] as const,
  },
  tools: {
    applications: (companyId: string) =>
      ["tools", companyId, "applications"] as const,
    agentAccess: (companyId: string) =>
      ["tools", companyId, "agent-access"] as const,
    connections: (companyId: string) =>
      ["tools", companyId, "connections"] as const,
    connection: (connectionId: string) =>
      ["tools", "connection", connectionId] as const,
    connectionInstalls: (connectionId: string) =>
      ["tools", "connection", connectionId, "installs"] as const,
    connectionGrants: (connectionId: string) =>
      ["tools", "connection", connectionId, "grants"] as const,
    catalog: (connectionId: string) => ["tools", "connection", connectionId, "catalog"] as const,
    connectionActivity: (connectionId: string) =>
      ["tools", "connection", connectionId, "activity"] as const,
    testAgents: (connectionId: string) =>
      ["tools", "connection", connectionId, "test-agents"] as const,
    testAgentAccesses: () => ["tools", "test-agent-access"] as const,
    testAgentAccessesForConnection: (connectionId: string) =>
      ["tools", "test-agent-access", connectionId] as const,
    testAgentAccess: (connectionId: string, agentId: string) =>
      ["tools", "test-agent-access", connectionId, agentId] as const,
    testCallStatus: (connectionId: string, actionRequestId: string) =>
      [
        "tools",
        "connection",
        connectionId,
        "test-calls",
        actionRequestId,
      ] as const,
    actionRequests: (companyId: string, status: string) =>
      ["tools", companyId, "action-requests", status] as const,
    gateways: (companyId: string) => ["tools", "gateways", companyId] as const,
    profiles: (companyId: string) => ["tools", companyId, "profiles"] as const,
    profileNewTools: (profileId: string) =>
      ["tools", "profiles", profileId, "new-tools"] as const,
    effectiveProfilesForAgent: (companyId: string, agentId: string) =>
      ["tools", companyId, "profiles", "effective", "agent", agentId] as const,
    stdioTemplates: (companyId: string) =>
      ["tools", companyId, "stdio-templates"] as const,
    runtimeSlots: (companyId: string) =>
      ["tools", companyId, "runtime-slots"] as const,
    runtimeHealth: (companyId: string) =>
      ["tools", companyId, "runtime-health"] as const,
    runDecisions: (companyId: string, runId: string) =>
      ["tools", companyId, "runs", runId, "decisions"] as const,
    liveRuntimeSlots: (companyId: string) =>
      ["tools", companyId, "runtime-slots", "live"] as const,
    policies: (companyId: string) => ["tools", companyId, "policies"] as const,
    trustRules: (companyId: string) =>
      ["tools", companyId, "trust-rules"] as const,
    audit: (companyId: string, limit: number) =>
      ["tools", companyId, "audit", limit] as const,
    activity: (
      companyId: string,
      filters: { gateway?: string; app?: string; agent?: string; outcome?: string; window?: string; search?: string },
    ) =>
      [
        "tools",
        companyId,
        "activity",
        filters.gateway ?? "__all",
        filters.app ?? "__all",
        filters.agent ?? "__all",
        filters.outcome ?? "__all",
        filters.window ?? "24h",
        filters.search ?? "",
      ] as const,
  },
  audit: {
    runs: (companyId: string, agentId?: string | null) =>
      ["audit", companyId, "runs", agentId ?? "__all"] as const,
    agentActions: (
      companyId: string,
      filters: {
        actorScope?: "agents" | "all" | null;
        agentId?: string | null;
        responsibleUserId?: string | null;
        runId?: string | null;
        entityType?: string | null;
        entityId?: string | null;
        action?: string | null;
        from?: string | null;
        to?: string | null;
        actorType?: string | null;
      },
    ) =>
      [
        "audit",
        companyId,
        "agent-actions",
        filters.actorScope ?? "agents",
        filters.agentId ?? "__all",
        filters.responsibleUserId ?? "__all",
        filters.runId ?? "__all",
        filters.entityType ?? "__all",
        filters.entityId ?? "__all",
        filters.action ?? "__all",
        filters.actorType ?? "__all",
        filters.from ?? "",
        filters.to ?? "",
      ] as const,
  },
  smokeLab: {
    services: (companyId: string) =>
      ["smoke-lab", companyId, "services"] as const,
    runs: (companyId: string) => ["smoke-lab", companyId, "runs"] as const,
    run: (companyId: string, runId: string) =>
      ["smoke-lab", companyId, "runs", runId] as const,
  },
  companySkills: {
    list: (companyId: string) => ["company-skills", companyId] as const,
    listRecent: (companyId: string) =>
      ["company-skills", companyId, "recent-updated"] as const,
    detail: (companyId: string, skillId: string) =>
      ["company-skills", companyId, skillId] as const,
    versions: (companyId: string, skillId: string) =>
      ["company-skills", companyId, skillId, "versions"] as const,
    comments: (companyId: string, skillId: string) =>
      ["company-skills", companyId, skillId, "comments"] as const,
    updateStatus: (companyId: string, skillId: string) =>
      ["company-skills", companyId, skillId, "update-status"] as const,
    forkPrecheck: (companyId: string, skillId: string) =>
      ["company-skills", companyId, skillId, "fork-precheck"] as const,
    file: (companyId: string, skillId: string, relativePath: string) =>
      ["company-skills", companyId, skillId, "file", relativePath] as const,
    catalog: (filters: { kind?: string; category?: string; q?: string } = {}) =>
      [
        "company-skills",
        "catalog",
        filters.kind ?? "__all-kinds__",
        filters.category ?? "__all-categories__",
        filters.q ?? "",
      ] as const,
    catalogDetail: (catalogRef: string) =>
      ["company-skills", "catalog", "detail", catalogRef] as const,
    catalogFile: (catalogRef: string, relativePath: string) =>
      ["company-skills", "catalog", "file", catalogRef, relativePath] as const,
    testInputs: (companyId: string, skillId: string) =>
      ["company-skills", companyId, skillId, "test-inputs"] as const,
    testRunTemplates: (companyId: string) =>
      ["company-skills", companyId, "test-run-templates"] as const,
    testRuns: (companyId: string, skillId: string, inputId?: string | null) =>
      [
        "company-skills",
        companyId,
        skillId,
        "test-runs",
        inputId ?? "__all-inputs__",
      ] as const,
    testRunDetail: (companyId: string, skillId: string, runId: string) =>
      ["company-skills", companyId, skillId, "test-run", runId] as const,
  },
  teamCatalog: {
    catalog: (filters: { kind?: string; category?: string; q?: string } = {}) =>
      [
        "team-catalog",
        "catalog",
        filters.kind ?? "__all-kinds__",
        filters.category ?? "__all-categories__",
        filters.q ?? "",
      ] as const,
    catalogDetail: (catalogRef: string) =>
      ["team-catalog", "catalog", "detail", catalogRef] as const,
    catalogFile: (catalogRef: string, relativePath: string) =>
      ["team-catalog", "catalog", "file", catalogRef, relativePath] as const,
    installed: (companyId: string) =>
      ["team-catalog", "installed", companyId] as const,
  },
  agents: {
    list: (companyId: string) => ["agents", companyId] as const,
    detail: (id: string) => ["agents", "detail", id] as const,
    qaLogin: (id: string) => ["agents", "qa-login", id] as const,
    runtimeState: (id: string) => ["agents", "runtime-state", id] as const,
    taskSessions: (id: string) => ["agents", "task-sessions", id] as const,
    watches: (id: string) => ["agents", "watches", id] as const,
    decisions: (id: string) => ["agents", "decisions", id] as const,
    skills: (id: string) => ["agents", "skills", id] as const,
    instructionsBundle: (id: string) =>
      ["agents", "instructions-bundle", id] as const,
    instructionsFile: (id: string, relativePath: string) =>
      ["agents", "instructions-bundle", id, "file", relativePath] as const,
    keys: (agentId: string) => ["agents", "keys", agentId] as const,
    configRevisions: (agentId: string) =>
      ["agents", "config-revisions", agentId] as const,
    adapterModels: (
      companyId: string,
      adapterType: string,
      environmentId?: string | null,
      provider?: string,
    ) =>
      [
        "agents",
        companyId,
        "adapter-models",
        adapterType,
        environmentId ?? null,
        provider ?? null,
      ] as const,
    detectModel: (companyId: string, adapterType: string) =>
      ["agents", companyId, "detect-model", adapterType] as const,
    authSignal: (companyId: string, adapterType: string, environmentId?: string | null) =>
      ["agents", companyId, "auth-signal", adapterType, environmentId ?? null] as const,
    activeLoginSession: (companyId: string, adapterType: string) =>
      ["agents", companyId, "active-login-session", adapterType] as const,
  },
  builtInAgents: {
    list: (companyId: string) => ["built-in-agents", companyId] as const,
  },
  summarySlots: {
    detail: (
      companyId: string,
      scopeKind: string,
      slotKey: string,
      scopeId?: string | null,
    ) =>
      [
        "summary-slots",
        companyId,
        scopeKind,
        slotKey,
        scopeId ?? null,
      ] as const,
    revisions: (
      companyId: string,
      scopeKind: string,
      slotKey: string,
      scopeId?: string | null,
    ) =>
      [
        "summary-slots",
        companyId,
        scopeKind,
        slotKey,
        scopeId ?? null,
        "revisions",
      ] as const,
  },
  statusCards: {
    list: (companyId: string, archived: boolean) =>
      ["status-cards", companyId, archived ? "archived" : "active"] as const,
    detail: (id: string) => ["status-cards", "detail", id] as const,
    updates: (id: string) => ["status-cards", "detail", id, "updates"] as const,
    summaryRevisions: (id: string) =>
      ["status-cards", "detail", id, "summary-revisions"] as const,
    dryRun: (id: string) => ["status-cards", "detail", id, "dry-run"] as const,
  },
  issues: {
    list: (companyId: string) => ["issues", companyId] as const,
    mentionPool: (companyId: string) =>
      ["issues", companyId, "mention-pool"] as const,
    search: (
      companyId: string,
      q: string,
      projectId?: string,
      limit?: number,
    ) =>
      [
        "issues",
        companyId,
        "search",
        q,
        projectId ?? "__all-projects__",
        limit ?? "__no-limit__",
      ] as const,
    listAssignedToMe: (companyId: string) =>
      ["issues", companyId, "assigned-to-me"] as const,
    listMineByMe: (companyId: string) =>
      ["issues", companyId, "mine-by-me"] as const,
    listTouchedByMe: (companyId: string) =>
      ["issues", companyId, "touched-by-me"] as const,
    listUnreadTouchedByMe: (companyId: string) =>
      ["issues", companyId, "unread-touched-by-me"] as const,
    listBlockedAttention: (companyId: string) =>
      ["issues", companyId, "blocked-attention"] as const,
    countBlockedAttention: (companyId: string) =>
      ["issues", companyId, "blocked-attention", "count"] as const,
    blockedWork: (companyId: string) =>
      ["issues", companyId, "blocked-work"] as const,
    recoveryHolds: (companyId: string) =>
      ["issues", companyId, "recovery-holds"] as const,
    labels: (companyId: string) => ["issues", companyId, "labels"] as const,
    listByProject: (companyId: string, projectId: string) =>
      ["issues", companyId, "project", projectId] as const,
    listPluginOperationsByProject: (
      companyId: string,
      projectId: string,
      originKindPrefix: string,
    ) =>
      [
        "issues",
        companyId,
        "project",
        projectId,
        "plugin-operations",
        originKindPrefix,
      ] as const,
    listByParent: (companyId: string, parentId: string) =>
      ["issues", companyId, "parent", parentId] as const,
    listCreatedFromIssue: (companyId: string, issueId: string) =>
      ["issues", companyId, "created-from", issueId] as const,
    listByDescendantRoot: (companyId: string, rootIssueId: string) =>
      ["issues", companyId, "descendants", rootIssueId] as const,
    listByExecutionWorkspace: (
      companyId: string,
      executionWorkspaceId: string,
    ) =>
      [
        "issues",
        companyId,
        "execution-workspace",
        executionWorkspaceId,
      ] as const,
    detail: (id: string) => ["issues", "detail", id] as const,
    comments: (issueId: string) => ["issues", "comments", issueId] as const,
    relatedWork: (issueId: string, direction: "outbound" | "inbound", total: number) =>
      ["issues", "related-work", issueId, direction, total] as const,
    commentsList: (issueId: string) =>
      ["issues", "comments", issueId, "list"] as const,
    queuedComments: (issueId: string) =>
      ["issues", "queued-comments", issueId] as const,
    typing: (issueId: string) => ["issues", "typing", issueId] as const,
    readReceipts: (issueId: string) =>
      ["issues", "read-receipts", issueId] as const,
    interactions: (issueId: string) =>
      ["issues", "interactions", issueId] as const,
    acceptedPlanDecompositions: (issueId: string) =>
      ["issues", "accepted-plan-decompositions", issueId] as const,
    feedbackVotes: (issueId: string) =>
      ["issues", "feedback-votes", issueId] as const,
    costSummary: (issueId: string, options: { excludeRoot?: boolean } = {}) =>
      options.excludeRoot
        ? (["issues", "cost-summary", issueId, "exclude-root"] as const)
        : (["issues", "cost-summary", issueId] as const),
    attachments: (issueId: string) =>
      ["issues", "attachments", issueId] as const,
    attachmentPreview: (attachmentId: string) =>
      ["issues", "attachment-preview", attachmentId] as const,
    documents: (issueId: string) => ["issues", "documents", issueId] as const,
    documentLinks: (issueId: string) =>
      ["issues", "document-links", issueId] as const,
    document: (issueId: string, key: string) =>
      ["issues", "document", issueId, key] as const,
    documentRevisions: (issueId: string, key: string) =>
      ["issues", "document-revisions", issueId, key] as const,
    documentEvidence: (issueId: string, key: string) =>
      ["issues", "document-evidence", issueId, key] as const,
    documentAnnotations: (
      issueId: string,
      key: string,
      status: "open" | "resolved" | "all" = "all",
    ) => ["issues", "document-annotations", issueId, key, status] as const,
    activity: (issueId: string) => ["issues", "activity", issueId] as const,
    runs: (issueId: string) => ["issues", "runs", issueId] as const,
    approvals: (issueId: string) => ["issues", "approvals", issueId] as const,
    liveRuns: (issueId: string) => ["issues", "live-runs", issueId] as const,
    runTranscriptDigests: (issueId: string, runIdsKey: string) =>
      ["issues", "run-transcript-digests", issueId, runIdsKey] as const,
    activeRun: (issueId: string) => ["issues", "active-run", issueId] as const,
    runnerGoal: (issueId: string, agentId?: string | null) =>
      ["issues", "runner-goal", issueId, agentId ?? "__effective__"] as const,
    workProducts: (issueId: string) =>
      ["issues", "work-products", issueId] as const,
    fileResources: (
      issueId: string,
      options: {
        workspace?: string;
        projectId?: string | null;
        workspaceId?: string | null;
        path?: string | null;
        mode?: string;
        q?: string | null;
        limit?: number;
        offset?: number;
      } = {},
    ) => ["issues", "file-resources", issueId, "list", options] as const,
    fileResource: (
      issueId: string,
      query: {
        path: string;
        workspace?: string;
        projectId?: string | null;
        workspaceId?: string | null;
      },
    ) => ["issues", "file-resources", issueId, "resolve", query] as const,
    fileResourceContent: (
      issueId: string,
      query: {
        path: string;
        workspace?: string;
        projectId?: string | null;
        workspaceId?: string | null;
      },
    ) => ["issues", "file-resources", issueId, "content", query] as const,
    /**
     * Batched availability preflight. `refKeys` are the deduplicated,
     * lexicographically sorted reference keys in the request so identical
     * batches share one cache entry.
     */
    fileResourceAvailability: (issueId: string, refKeys: readonly string[]) =>
      ["issues", "file-resources", issueId, "availability", refKeys] as const,
  },
  routines: {
    list: (companyId: string, filters?: { projectId?: string | null }) =>
      [
        "routines",
        companyId,
        filters?.projectId ?? "__all-projects__",
      ] as const,
    detail: (id: string) => ["routines", "detail", id] as const,
    runs: (id: string) => ["routines", "runs", id] as const,
    revisions: (id: string) => ["routines", "revisions", id] as const,
    activity: (companyId: string, id: string) =>
      ["routines", "activity", companyId, id] as const,
    documentAnnotations: (
      routineId: string,
      key: "description",
      status: "open" | "resolved" | "all" = "all",
    ) => ["routines", "document-annotations", routineId, key, status] as const,
  },
  folders: {
    list: (companyId: string, kind: string) =>
      ["folders", companyId, kind] as const,
  },
  pipelineAccess: (companyId: string) => ["pipeline-access", companyId] as const,
  organisations: {
    list: (companyId: string, filters: { q?: string; status?: string; pipelineId?: string; stageId?: string }) =>
      ["organisations", companyId, "list", filters] as const,
    all: (companyId: string) => ["organisations", companyId] as const,
    detail: (companyId: string, organisationId: string) =>
      ["organisations", companyId, "detail", organisationId] as const,
    history: (companyId: string, organisationId: string) =>
      ["organisations", companyId, "history", organisationId] as const,
    unassignedContacts: (companyId: string) => ["organisations", companyId, "unassigned-contacts"] as const,
    products: (companyId: string) => ["organisations", companyId, "products"] as const,
    people: (companyId: string, q: string) => ["organisations", companyId, "people", q] as const,
  },
  pipelines: {
    list: (companyId: string) => ["pipelines", companyId] as const,
    detail: (pipelineId: string) =>
      ["pipelines", "detail", pipelineId] as const,
    cases: (pipelineId: string) => ["pipelines", "cases", pipelineId] as const,
    fields: (pipelineId: string) => ["pipelines", "fields", pipelineId] as const,
    caseDetail: (caseId: string) => ["pipelines", "item", caseId] as const,
    caseChildren: (caseId: string) =>
      ["pipelines", "item", caseId, "children"] as const,
    caseEvents: (caseId: string) =>
      ["pipelines", "item", caseId, "events"] as const,
    caseIssueLinks: (caseId: string) =>
      ["pipelines", "item", caseId, "issue-links"] as const,
    caseProjectLinks: (caseId: string) =>
      ["pipelines", "item", caseId, "project-links"] as const,
    caseCrmSync: (caseId: string) =>
      ["pipelines", "item", caseId, "crm-sync"] as const,
    /** Open "Sync conflicts" items for a company, or for one case. */
    crmSyncConflicts: (companyId: string, caseId?: string) =>
      ["pipelines", "crm-sync-conflicts", companyId, caseId ?? "all"] as const,
    crmSyncFieldMap: (bindingId: string) =>
      ["pipelines", "crm-sync-field-map", bindingId] as const,
    caseContacts: (caseId: string) =>
      ["pipelines", "item", caseId, "contacts"] as const,
    projectCases: (projectId: string) =>
      ["pipelines", "project-cases", projectId] as const,
    caseCrmHistory: (caseId: string) =>
      ["pipelines", "item", caseId, "crm-history"] as const,
    caseOutputs: (caseId: string) =>
      ["pipelines", "item", caseId, "outputs"] as const,
    caseFiles: (caseId: string) =>
      ["pipelines", "item", caseId, "files"] as const,
    caseEvidenceCandidates: (caseId: string) =>
      ["pipelines", "item", caseId, "evidence-candidates"] as const,
    caseJourney: (caseId: string) =>
      ["pipelines", "item", caseId, "journey"] as const,
    casePortal: (caseId: string) =>
      ["pipelines", "item", caseId, "portal"] as const,
    casePublications: (caseId: string) =>
      ["pipelines", "item", caseId, "publications"] as const,
    caseTimeline: (caseId: string) =>
      ["pipelines", "item", caseId, "timeline"] as const,
    caseDocument: (caseId: string, key: string) =>
      ["pipelines", "item", caseId, "document", key] as const,
    caseDocumentRevisions: (caseId: string, key: string) =>
      ["pipelines", "item", caseId, "document-revisions", key] as const,
    intakeForm: (pipelineId: string) =>
      ["pipelines", "intake-form", pipelineId] as const,
    health: (pipelineId: string) =>
      ["pipelines", "health", pipelineId] as const,
    document: (pipelineId: string, key: string) =>
      ["pipelines", "document", pipelineId, key] as const,
    documentRevisions: (pipelineId: string, key: string) =>
      ["pipelines", "document-revisions", pipelineId, key] as const,
    attention: (companyId: string) =>
      ["pipelines", "attention", companyId] as const,
    reviewCases: (companyId: string) =>
      ["pipelines", "review-cases", companyId] as const,
    learnings: (companyId: string, offset: number) =>
      ["pipelines", "learnings", companyId, offset] as const,
  },
  executionWorkspaces: {
    list: (
      companyId: string,
      filters?: Record<string, string | boolean | undefined>,
    ) => ["execution-workspaces", companyId, filters ?? {}] as const,
    summaryList: (
      companyId: string,
      filters?: Record<string, string | boolean | undefined>,
    ) => ["execution-workspaces", companyId, "summary", filters ?? {}] as const,
    overview: (
      companyId: string,
      filters?: Record<string, string | number | boolean | undefined>,
    ) =>
      ["execution-workspaces", companyId, "overview", filters ?? {}] as const,
    detail: (id: string) => ["execution-workspaces", "detail", id] as const,
    closeReadiness: (id: string) =>
      ["execution-workspaces", "close-readiness", id] as const,
    workspaceOperations: (id: string) =>
      ["execution-workspaces", "workspace-operations", id] as const,
  },
  environments: {
    list: (companyId: string) => ["environments", companyId] as const,
    capabilities: (companyId: string) =>
      ["environment-capabilities", companyId] as const,
    customImageTemplate: (environmentId: string) =>
      ["environments", environmentId, "custom-image-template"] as const,
    customImageSetupSession: (sessionId: string) =>
      ["environment-custom-image-setup-sessions", sessionId] as const,
  },
  projects: {
    all: (companyId: string) => ["projects", companyId] as const,
    list: (companyId: string, opts: { includeArchived?: boolean } = {}) =>
      [
        "projects",
        companyId,
        { includeArchived: opts.includeArchived === true },
      ] as const,
    detail: (id: string) => ["projects", "detail", id] as const,
    checkoutHead: (projectId: string, workspaceId: string) =>
      ["projects", "checkout-head", projectId, workspaceId] as const,
  },
  cases: {
    list: (companyId: string) => ["cases", companyId] as const,
    detail: (id: string) => ["cases", "detail", id] as const,
    deepDiveFiles: (scope: { companyId: string; recordCaseId: string }) => ["cases", scope.companyId, "deep-dive-files", scope.recordCaseId] as const,
    documents: (id: string) => ["cases", "documents", id] as const,
    documentAnnotations: (
      caseId: string,
      key: string,
      status: "open" | "resolved" | "all" = "all",
    ) => ["cases", "document-annotations", caseId, key, status] as const,
    events: (id: string) => ["cases", "events", id] as const,
    children: (parentId: string) => ["cases", "children", parentId] as const,
    revisions: (id: string, key: string) =>
      ["cases", "revisions", id, key] as const,
    forIssue: (issueId: string) => ["cases", "for-issue", issueId] as const,
  },
  externalObjects: {
    byIssue: (issueId: string) =>
      ["external-objects", "by-issue", issueId] as const,
    issueSummary: (issueId: string) =>
      ["external-objects", "issue-summary", issueId] as const,
    issueSummaries: (companyId: string, issueIds: readonly string[]) =>
      ["external-objects", "issue-summaries", companyId, issueIds] as const,
    projectSummary: (projectId: string) =>
      ["external-objects", "project-summary", projectId] as const,
  },
  releases: (companyId: string) => ["releases", companyId] as const,
  releaseQueue: (companyId: string) => ["releases", companyId, "queue"] as const,
  clientVersion: (companyId: string) => ["client-version", companyId] as const,
  agentTeams: {
    list: (companyId: string) => ["agent-teams", companyId] as const,
  },
  workflowTemplates: {
    list: (companyId: string) => ["workflow-templates", companyId] as const,
  },
  goals: {
    list: (companyId: string) => ["goals", companyId] as const,
    detail: (id: string) => ["goals", "detail", id] as const,
    checkIns: (id: string) => ["goals", "check-ins", id] as const,
    readings: (id: string) => ["goals", "readings", id] as const,
  },
  strategyBoard: {
    summary: (companyId: string) => ["strategy-board", companyId] as const,
    members: (companyId: string) => ["strategy-board", companyId, "members"] as const,
    settings: (companyId: string) => ["strategy-board", companyId, "settings"] as const,
    emails: (companyId: string) => ["strategy-board", companyId, "emails"] as const,
    packs: (companyId: string) => ["strategy-board", companyId, "packs"] as const,
    pack: (id: string) => ["strategy-board", "pack", id] as const,
    whyRequests: (goalId: string) => ["strategy-board", "why-requests", goalId] as const,
    boardKpi: (goalId: string) => ["strategy-board", "board-kpi", goalId] as const,
    agents: (companyId: string) => ["strategy-board", companyId, "agents"] as const,
    chat: (companyId: string, agentId: string) => ["strategy-board", companyId, "chat", agentId] as const,
  },
  artifacts: {
    list: (
      companyId: string,
      kind?: string,
      q?: string,
      groupBy?: string,
      groupIssueId?: string,
    ) =>
      [
        "artifacts",
        companyId,
        kind ?? "all",
        q ?? "",
        groupBy ?? "none",
        groupIssueId ?? "",
      ] as const,
  },
  images: {
    all: (companyId: string) => ["images", companyId] as const,
    status: (companyId: string) => ["images", companyId, "status"] as const,
    list: (companyId: string, filters?: { q?: string; organisationId?: string; favourite?: boolean }) =>
      filters ? (["images", companyId, "list", filters] as const) : (["images", companyId, "list"] as const),
    detail: (imageId: string) => ["images", "detail", imageId] as const,
    covers: (companyId: string) => ["images", companyId, "covers"] as const,
  },
  videos: {
    status: (companyId: string) => ["videos", companyId, "status"] as const,
    list: (companyId: string, filters?: { favourite?: boolean }) =>
      filters ? (["videos", companyId, "list", filters] as const) : (["videos", companyId, "list"] as const),
  },
  studioLooks: {
    list: (companyId: string) => ["studio-looks", companyId] as const,
  },
  motionStudies: {
    list: (companyId: string) => ["motion-studies", companyId] as const,
  },
  links: {
    all: (companyId: string) => ["links", companyId] as const,
    list: (companyId: string, params: Record<string, string | undefined>) => ["links", companyId, "list", params] as const,
  },
  deliverables: {
    all: (companyId: string) => ["deliverables", companyId] as const,
    list: (companyId: string, params: Record<string, string | undefined>) =>
      ["deliverables", companyId, "list", params] as const,
    detail: (companyId: string, id: string) => ["deliverables", companyId, "detail", id] as const,
    comments: (companyId: string, id: string) => ["deliverables", companyId, "comments", id] as const,
  },
  builds: {
    all: (companyId: string) => ["builds", companyId] as const,
    list: (companyId: string, params: Record<string, string | undefined>) => ["builds", companyId, "list", params] as const,
  },
  prototypes: {
    all: (companyId: string) => ["prototypes", companyId] as const,
    list: (companyId: string, params: Record<string, string | undefined>) => ["prototypes", companyId, "list", params] as const,
  },
  intelligence: {
    all: (companyId: string) => ["intelligence", companyId] as const,
    report: (companyId: string, date: string, kind: string) => ["intelligence", companyId, "report", date, kind] as const,
    reports: (companyId: string) => ["intelligence", companyId, "reports"] as const,
    boards: (companyId: string, date: string | null) => ["intelligence", companyId, "boards", date] as const,
    boardHistory: (companyId: string, date: string | null) => ["intelligence", companyId, "boardHistory", date] as const,
    recommendations: (companyId: string) => ["intelligence", companyId, "recommendations"] as const,
    settings: (companyId: string) => ["intelligence", companyId, "settings"] as const,
  },
  website: {
    overview: (companyId: string) => ["website", companyId, "overview"] as const,
    report: (companyId: string, propertyId: string) =>
      ["website", companyId, "report", propertyId] as const,
    hub: (companyId: string, propertyId: string) =>
      ["website", companyId, "hub", propertyId] as const,
    sites: (companyId: string) => ["website", companyId, "sites"] as const,
    tokenSecrets: (companyId: string) => ["website", companyId, "token-secrets"] as const,
    access: (companyId: string, siteId: string | null) => ["website", companyId, "access", siteId] as const,
    pages: (companyId: string, siteId: string) => ["website", companyId, "pages", siteId] as const,
    deployChanges: (companyId: string, siteId: string) => ["website", companyId, "deploy-changes", siteId] as const,
    production: (companyId: string, siteId: string) => ["website", companyId, "production", siteId] as const,
    page: (companyId: string, siteId: string, pageId: string) => ["website", companyId, "page", siteId, pageId] as const,
    review: (companyId: string, siteId: string) => ["website", companyId, "review", siteId] as const,
    revisions: (companyId: string, siteId: string, pageId: string) =>
      ["website", companyId, "revisions", siteId, pageId] as const,
    media: (companyId: string, siteId: string) => ["website", companyId, "media", siteId] as const,
    redirects: (companyId: string, siteId: string) => ["website", companyId, "redirects", siteId] as const,
    /** A page's open comments for the agents (GRE-2350). */
    pageComments: (companyId: string, siteId: string, pageId: string) =>
      ["website", companyId, "page-comments", siteId, pageId] as const,
    /** Finished GS Studio images or Animate clips, for the media picker. */
    studioMedia: (companyId: string, source: "studio" | "animation") => ["website", companyId, "studio-media", source] as const,
    releases: (companyId: string, siteId: string) => ["website", companyId, "releases", siteId] as const,
    release: (companyId: string, siteId: string, releaseId: string) =>
      ["website", companyId, "releases", siteId, releaseId] as const,
    releasePlan: (companyId: string, siteId: string, releaseId: string, action: "retry" | "rollback") =>
      ["website", companyId, "releases", siteId, releaseId, action] as const,
    sitemapOptions: (companyId: string, siteId: string) => ["website", companyId, "sitemap-options", siteId] as const,
    sitemapXml: (companyId: string, siteId: string) => ["website", companyId, "sitemap-xml", siteId] as const,
    home: (companyId: string, siteId: string) => ["website", companyId, "home", siteId] as const,
    style: (companyId: string, siteId: string) => ["website", companyId, "style", siteId] as const,
    /** The website admin bridge's status (GRE-2323). */
    dataBridge: (companyId: string, siteId: string) => ["website", companyId, "data-bridge", siteId] as const,
    /** What a Deep Dive sync would send the website for one client (GRE-2439). */
    deepDiveSyncPreview: (companyId: string, siteId: string, clientCaseId: string) =>
      ["website", companyId, "deep-dive-sync-preview", siteId, clientCaseId] as const,
    /** Records read through the bridge (Commerce, GRE-2383). */
    data: (companyId: string, siteId: string, resource: string, ...rest: string[]) =>
      ["website", companyId, "data", siteId, resource, ...rest] as const,
    /** Every bridge read of one site: a commerce change (GRE-3972) refreshes them all. */
    siteData: (companyId: string, siteId: string) => ["website", companyId, "data", siteId] as const,
    /** Commerce reads through the bridge (GRE-2354): catalogue, FX, imports, payments. */
    commerce: (companyId: string, siteId: string, resource: string, ...rest: string[]) =>
      ["website", companyId, "data", siteId, "commerce", resource, ...rest] as const,
    /** Website features (GRE-2325): the registry, the Home cards and one feature page. */
    features: (companyId: string, siteId: string) => ["website", companyId, "features", siteId] as const,
    featureCards: (companyId: string, siteId: string) => ["website", companyId, "features", siteId, "cards"] as const,
    feature: (companyId: string, siteId: string, featureId: string) => ["website", companyId, "features", siteId, featureId] as const,
  },
  budgets: {
    overview: (companyId: string) =>
      ["budgets", "overview", companyId] as const,
  },
  memory: {
    settings: (companyId: string) => ["memory", companyId, "settings"] as const,
  },
  memoryReview: {
    all: (companyId: string) => ["memory-review", companyId] as const,
    queue: (companyId: string, filters: Record<string, string | undefined>) =>
      ["memory-review", companyId, "queue", filters] as const,
    stewards: (companyId: string) => ["memory-review", companyId, "stewards"] as const,
  },
  memoryGraph: {
    graph: (companyId: string, filters: Record<string, string | undefined>) =>
      ["memory-graph", companyId, "graph", filters] as const,
    node: (companyId: string, recordId: string) => ["memory-graph", companyId, "node", recordId] as const,
    scopes: (companyId: string) => ["memory-graph", companyId, "scopes"] as const,
    connections: (companyId: string) => ["memory-graph", companyId, "connections"] as const,
    connectionActivity: (companyId: string, agentId: string) => ["memory-graph", companyId, "connections", agentId, "activity"] as const,
    edge: (companyId: string, edgeId: string) => ["memory-graph", companyId, "edge", edgeId] as const,
    activity: (companyId: string, filters: Record<string, string | undefined>) =>
      ["memory-graph", companyId, "activity", filters] as const,
    activityCounts: (companyId: string, filters: Record<string, string | undefined>) =>
      ["memory-graph", companyId, "activity-counts", filters] as const,
  },
  missions: {
    list: (companyId: string) => ["missions", companyId] as const,
    standingOrders: (companyId: string) => ["missions", companyId, "standing-orders"] as const,
  },
  approvals: {
    list: (companyId: string, status?: string) =>
      ["approvals", companyId, status] as const,
    detail: (approvalId: string) =>
      ["approvals", "detail", approvalId] as const,
    comments: (approvalId: string) =>
      ["approvals", "comments", approvalId] as const,
    issues: (approvalId: string) =>
      ["approvals", "issues", approvalId] as const,
  },
  access: {
    invites: (companyId: string, state: string = "all", limit: number = 20) =>
      ["access", "invites", "paginated-v1", companyId, state, limit] as const,
    joinRequests: (companyId: string, status: string = "pending_approval") =>
      ["access", "join-requests", companyId, status] as const,
    companyMembers: (companyId: string) =>
      ["access", "company-members", companyId] as const,
    companyUserDirectory: (companyId: string) =>
      ["access", "company-user-directory", companyId] as const,
    adminUsers: (query: string) => ["access", "admin-users", query] as const,
    userCompanyAccess: (userId: string) =>
      ["access", "user-company-access", userId] as const,
    invite: (token: string) => ["access", "invite", token] as const,
    currentBoardAccess: ["access", "current-board-access"] as const,
  },
  auth: {
    preferences: (userId: string | null) => ["auth", "preferences", userId] as const,
    session: ["auth", "session"] as const,
    twoStep: ["auth", "two-step"] as const,
    devices: ["auth", "devices"] as const,
    signInHistory: ["auth", "sign-in-history"] as const,
  },
  inboxAgentPolicy: {
    mine: (companyId: string) =>
      ["inbox-agent-policy", companyId, "me"] as const,
  },
  sidebarPreferences: {
    companyOrder: (userId: string) =>
      ["sidebar-preferences", "company-order", userId] as const,
    sectionOrder: (userId: string) =>
      ["sidebar-preferences", "section-order", userId] as const,
    layout: (userId: string) =>
      ["sidebar-preferences", "layout", userId] as const,
    projectOrder: (companyId: string, userId: string) =>
      ["sidebar-preferences", "project-order", companyId, userId] as const,
  },
  tourDismissals: (userId: string) => ["tour-dismissals", userId] as const,
  onboarding: (companyId: string) => ["onboarding", companyId] as const,
  memberOnboarding: (companyId: string, memberId: string) => ["onboarding", companyId, "member", memberId] as const,
  resourceMemberships: {
    mine: (companyId: string) =>
      ["resource-memberships", companyId, "me"] as const,
  },
  chatPins: {
    mine: (companyId: string) => ["chat-pins", companyId, "me"] as const,
  },
  instance: {
    settings: ["instance", "settings"] as const,
    generalSettings: ["instance", "general-settings"] as const,
    experimentalSettings: ["instance", "experimental-settings"] as const,
    entitlements: ["instance", "entitlements"] as const,
    systemMemory: ["instance", "system-memory"] as const,
    signInActivity: ["instance", "sign-in-activity"] as const,
    runAdmissionRecommendation: ["instance", "run-admission-recommendation"] as const,
    runAdmissionStatus: ["instance", "run-admission-status"] as const,
    billingAccount: ["instance", "billing-account"] as const,
    fleetInstances: ["instance", "fleet-instances"] as const,
    fleetCatalogue: ["instance", "fleet-catalogue"] as const,
    taskDrain: ["instance", "task-drain"] as const,
  },
  clientSupport: {
    tickets: (companyId: string) => ["client-support", companyId, "tickets"] as const,
  },
  health: ["health"] as const,
  cloud: {
    stacks: ["cloud", "stacks"] as const,
  },
  secrets: {
    list: (companyId: string) => ["secrets", companyId] as const,
    providers: (companyId: string) => ["secret-providers", companyId] as const,
    providerConfigs: (companyId: string) =>
      ["secret-provider-configs", companyId] as const,
    usage: (secretId: string) => ["secrets", "usage", secretId] as const,
    accessEvents: (secretId: string) =>
      ["secrets", "access-events", secretId] as const,
    userDefinitions: (companyId: string) =>
      ["user-secret-definitions", companyId] as const,
    userDefinitionCoverage: (companyId: string, definitionId: string) =>
      ["user-secret-definitions", companyId, definitionId, "coverage"] as const,
    myUserSecrets: (companyId: string) =>
      ["my-user-secrets", companyId] as const,
    proposals: (companyId: string, status: string = "pending") =>
      ["secret-proposals", companyId, status] as const,
  },
  companySearch: {
    search: (
      companyId: string,
      q: string,
      scope: string,
      limit: number,
      offset: number,
    ) => ["company-search", companyId, q, scope, limit, offset] as const,
  },
  dashboard: (companyId: string) => ["dashboard", companyId] as const,
  /** "Since you were last here" (GRE-357). */
  agentWorkDigest: (companyId: string) => ["agent-work-digest", companyId] as const,
  calendar: (companyId: string, from: string, to: string) => ["calendar", companyId, from, to] as const,
  teamScorecard: (companyId: string, days: number) => ["team-scorecard", companyId, days] as const,
  notificationPreferences: (companyId: string) => ["notification-preferences", companyId] as const,
  myCalendar: (companyId: string) => ["my-calendar", companyId] as const,
  recentNotifications: (companyId: string) => ["recent-notifications", companyId] as const,
  morningSummary: (companyId: string, window: "24h" | "day" = "24h") => ["morning-summary", companyId, window] as const,
  weeklyReport: (companyId: string) => ["weekly-report", companyId] as const,
  agentDailyDigests: (companyId: string, from: string, to: string) => ["agent-daily-digests", companyId, from, to] as const,
  attention: (companyId: string) => ["attention", companyId] as const,
  /** One Decisions feed (GRE-263). Under the `attention` prefix so every
   *  existing attention invalidation also refreshes the feed and its count. */
  decisionsFeed: {
    feed: (companyId: string) => ["attention", companyId, "decisions-feed"] as const,
    memberFeed: (companyId: string, memberUserId: string) => ["attention", companyId, "decisions-feed", "member", memberUserId] as const,
    count: (companyId: string) => ["attention", companyId, "decisions-feed", "count"] as const,
    needsMe: (companyId: string) => ["attention", companyId, "needs-me"] as const,
  },
  /** Tasks set aside with "Not now" (GRE-262). */
  tabledIssues: (companyId: string) => ["attention", companyId, "tabled-issues"] as const,
  decisions: {
    list: (companyId: string, status?: string) =>
      ["decisions", companyId, status ?? "__all-statuses__"] as const,
    detail: (id: string) => ["decisions", "detail", id] as const,
    forTargetIssue: (companyId: string, issueId: string) =>
      ["decisions", companyId, "target", issueId] as const,
  },
  decisionQueues: {
    list: (companyId: string) => ["decision-queues", companyId] as const,
    items: (companyId: string, key: string) =>
      ["decision-queues", companyId, "items", key] as const,
    seedRules: (companyId: string) =>
      ["decision-queues", companyId, "seed-rules"] as const,
    triage: (companyId: string, sourceKind: string, sourceId: string) =>
      ["decision-triage", companyId, sourceKind, sourceId] as const,
  },
  workTimeline: (companyId: string, lens?: string) =>
    ["work-timeline", companyId, lens ?? "all"] as const,
  userProfile: (companyId: string, userSlug: string) =>
    ["user-profile", companyId, userSlug] as const,
  sidebarBadges: (companyId: string) => ["sidebar-badges", companyId] as const,
  /** Desk: tasks the user follows (with rollups), and the tasks they opened lately. */
  issueFollows: (companyId: string) => ["issue-follows", companyId] as const,
  /** Tree view: a task and its whole subtree. */
  issueTree: (issueKey: string) => ["issue-tree", issueKey] as const,
  /** Project tree: key tasks, their open work and the unsorted work. */
  projectTree: (projectId: string, finished: boolean) => ["project-tree", projectId, finished] as const,
  recentIssues: (companyId: string) => ["recent-issues", companyId] as const,
  projectFocus: (companyId: string, projectId: string) => ["project-focus", companyId, projectId] as const,
  inboxDismissals: (companyId: string) =>
    ["inbox-dismissals", companyId] as const,
  activity: (companyId: string) => ["activity", companyId] as const,
  costs: (companyId: string, from?: string, to?: string) =>
    ["costs", companyId, from, to] as const,
  apiEquivalent: (companyId: string, from?: string, to?: string) =>
    ["api-equivalent", companyId, from, to] as const,
  subscriptions: (companyId: string) => ["cost-subscriptions", companyId] as const,
  usageBreakdown: (companyId: string, from?: string, to?: string, projectId?: string | null) =>
    ["usage-breakdown", companyId, from, to, projectId ?? null] as const,
  usageByProvider: (companyId: string, from?: string, to?: string) =>
    ["usage-by-provider", companyId, from, to] as const,
  usageByBiller: (companyId: string, from?: string, to?: string) =>
    ["usage-by-biller", companyId, from, to] as const,
  financeSummary: (companyId: string, from?: string, to?: string) =>
    ["finance-summary", companyId, from, to] as const,
  financeByBiller: (companyId: string, from?: string, to?: string) =>
    ["finance-by-biller", companyId, from, to] as const,
  financeByKind: (companyId: string, from?: string, to?: string) =>
    ["finance-by-kind", companyId, from, to] as const,
  financeEvents: (
    companyId: string,
    from?: string,
    to?: string,
    limit: number = 100,
  ) => ["finance-events", companyId, from, to, limit] as const,
  usageWindowSpend: (companyId: string) =>
    ["usage-window-spend", companyId] as const,
  usageQuotaWindows: (companyId: string) =>
    ["usage-quota-windows", companyId] as const,
  heartbeats: (companyId: string, agentId?: string) =>
    ["heartbeats", companyId, agentId] as const,
  runDetail: (runId: string) => ["heartbeat-run", runId] as const,
  providerTraceMetadata: (companyId: string, runIds: readonly string[]) =>
    ["provider-trace-metadata", companyId, [...runIds].sort()] as const,
  runWorkspaceOperations: (runId: string) =>
    ["heartbeat-run", runId, "workspace-operations"] as const,
  liveRuns: (companyId: string) => ["live-runs", companyId] as const,
  runIssues: (runId: string) => ["run-issues", runId] as const,
  org: (companyId: string) => ["org", companyId] as const,
  skills: {
    available: ["skills", "available"] as const,
  },
  plugins: {
    all: ["plugins"] as const,
    examples: ["plugins", "examples"] as const,
    detail: (pluginId: string) => ["plugins", pluginId] as const,
    health: (pluginId: string) => ["plugins", pluginId, "health"] as const,
    uiContributions: ["plugins", "ui-contributions"] as const,
    config: (pluginId: string, companyId: string) =>
      ["plugins", pluginId, "companies", companyId, "config"] as const,
    localFolders: (pluginId: string, companyId: string) =>
      ["plugins", pluginId, "companies", companyId, "local-folders"] as const,
    dashboard: (pluginId: string) =>
      ["plugins", pluginId, "dashboard"] as const,
    logs: (pluginId: string) => ["plugins", pluginId, "logs"] as const,
  },
  adapters: {
    all: ["adapters"] as const,
  },
};
