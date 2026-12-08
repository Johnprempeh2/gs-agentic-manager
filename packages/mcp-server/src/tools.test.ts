import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaperclipApiClient } from "./client.js";
import { studioTools } from "./studio-tools.js";
import { createToolDefinitions } from "./tools.js";

function makeClient() {
  return new PaperclipApiClient({
    apiUrl: "http://localhost:3100/api",
    apiKey: "token-123",
    companyId: "11111111-1111-1111-1111-111111111111",
    agentId: "22222222-2222-2222-2222-222222222222",
    runId: "33333333-3333-3333-3333-333333333333",
  });
}

function getTool(name: string) {
  const client = makeClient();
  const tool = [...createToolDefinitions(client), ...studioTools(client)].find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool;
}

function mockJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("paperclip MCP tools", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("adds auth headers and run id to mutating requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipUpdateIssue");
    await tool.execute({
      issueId: "PAP-1135",
      status: "done",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/issues/PAP-1135");
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer token-123");
    expect((init.headers as Record<string, string>)["X-Paperclip-Run-Id"]).toBe(
      "33333333-3333-3333-3333-333333333333",
    );
  });

  it("lists the company skill library with the default company id", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse([{ key: "paperclipai/bundled/product/wireframe", name: "wireframe" }]),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipListSkills");
    const response = await tool.execute({});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(String(url)).toBe(
      "http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/skills",
    );
    expect(response.content[0]?.text).toContain("wireframe");
  });

  it("uses default company id for company-scoped list tools", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse([{ id: "issue-1" }]),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipListIssues");
    const response = await tool.execute({});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(String(url)).toBe(
      "http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/issues",
    );
    expect(response.content[0]?.text).toContain("issue-1");
  });

  it("uses default agent id for checkout requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "PAP-1135", status: "in_progress" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipCheckoutIssue");
    await tool.execute({
      issueId: "PAP-1135",
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      agentId: "22222222-2222-2222-2222-222222222222",
      expectedStatuses: ["todo", "backlog", "blocked"],
    });
  });

  it("allows create issue requests to omit status so the API applies assignee defaults", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "issue-1", status: "todo" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipCreateIssue");
    await tool.execute({
      title: "Assigned follow-up",
      assigneeAgentId: "22222222-2222-2222-2222-222222222222",
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe(
      "http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/issues",
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      title: "Assigned follow-up",
      workMode: "standard",
      priority: "medium",
      assigneeAgentId: "22222222-2222-2222-2222-222222222222",
      requestDepth: 0,
      allowDuplicate: false,
    });
  });

  it("defaults issue document format to markdown", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ key: "plan", latestRevisionNumber: 2 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipUpsertIssueDocument");
    await tool.execute({
      issueId: "PAP-1135",
      key: "plan",
      body: "# Updated",
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      format: "markdown",
      body: "# Updated",
    });
  });

  it("controls issue workspace services through the current execution workspace", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mockJsonResponse({
        currentExecutionWorkspace: {
          id: "44444444-4444-4444-8444-444444444444",
          runtimeServices: [],
        },
      }))
      .mockResolvedValueOnce(mockJsonResponse({
        operation: { id: "operation-1" },
        workspace: {
          id: "44444444-4444-4444-8444-444444444444",
          runtimeServices: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              serviceName: "web",
              status: "running",
              url: "http://127.0.0.1:5173",
            },
          ],
        },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipControlIssueWorkspaceServices");
    await tool.execute({
      issueId: "PAP-1135",
      action: "restart",
      workspaceCommandId: "web",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [lookupUrl, lookupInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(lookupUrl)).toBe("http://localhost:3100/api/issues/PAP-1135/heartbeat-context");
    expect(lookupInit.method).toBe("GET");

    const [controlUrl, controlInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(String(controlUrl)).toBe(
      "http://localhost:3100/api/execution-workspaces/44444444-4444-4444-8444-444444444444/runtime-services/restart",
    );
    expect(controlInit.method).toBe("POST");
    expect(JSON.parse(String(controlInit.body))).toEqual({
      workspaceCommandId: "web",
    });
  });

  it("waits for an issue workspace runtime service URL", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mockJsonResponse({
        currentExecutionWorkspace: {
          id: "44444444-4444-4444-8444-444444444444",
          runtimeServices: [
            {
              id: "55555555-5555-4555-8555-555555555555",
              serviceName: "web",
              status: "running",
              healthStatus: "healthy",
              url: "http://127.0.0.1:5173",
            },
          ],
        },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipWaitForIssueWorkspaceService");
    const response = await tool.execute({
      issueId: "PAP-1135",
      serviceName: "web",
      timeoutSeconds: 1,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.content[0]?.text).toContain("http://127.0.0.1:5173");
  });

  it("creates suggest_tasks interactions with the expected issue-scoped payload", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "interaction-1", kind: "suggest_tasks" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipSuggestTasks");
    await tool.execute({
      issueId: "PAP-1135",
      idempotencyKey: "run-1:suggest",
      payload: {
        version: 1,
        tasks: [{ clientKey: "task-1", title: "One" }],
      },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/issues/PAP-1135/interactions");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "suggest_tasks",
      continuationPolicy: "wake_assignee",
      idempotencyKey: "run-1:suggest",
      payload: {
        version: 1,
        tasks: [{ clientKey: "task-1", title: "One" }],
      },
    });
  });

  it("creates request_confirmation interactions with plan target payloads", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "interaction-1", kind: "request_confirmation" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipRequestConfirmation");
    await tool.execute({
      issueId: "PAP-1135",
      idempotencyKey: "confirmation:PAP-1135:plan:33333333-3333-4333-8333-333333333333",
      title: "Plan approval",
      payload: {
        version: 1,
        prompt: "Accept this plan?",
        acceptLabel: "Accept plan",
        allowDeclineReason: true,
        rejectLabel: "Request changes",
        rejectRequiresReason: true,
        supersedeOnUserComment: true,
        target: {
          type: "issue_document",
          key: "plan",
          revisionId: "33333333-3333-4333-8333-333333333333",
          revisionNumber: 3,
        },
      },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/issues/PAP-1135/interactions");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "request_confirmation",
      continuationPolicy: "none",
      idempotencyKey: "confirmation:PAP-1135:plan:33333333-3333-4333-8333-333333333333",
      title: "Plan approval",
      payload: {
        version: 1,
        prompt: "Accept this plan?",
        acceptLabel: "Accept plan",
        allowDeclineReason: true,
        rejectLabel: "Request changes",
        rejectRequiresReason: true,
        supersedeOnUserComment: true,
        target: {
          type: "issue_document",
          key: "plan",
          revisionId: "33333333-3333-4333-8333-333333333333",
          revisionNumber: 3,
        },
      },
    });
  });

  it("creates request_checkbox_confirmation interactions with checkbox payloads", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "interaction-1", kind: "request_checkbox_confirmation" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipRequestCheckboxConfirmation");
    await tool.execute({
      issueId: "PAP-1135",
      idempotencyKey: "confirmation:PAP-1135:files",
      title: "Choose files",
      payload: {
        version: 1,
        prompt: "Which files should be included?",
        detailsMarkdown: "Pick the files to attach.",
        options: [
          { id: "file-a", label: "File A", description: "Primary draft" },
          { id: "file-b", label: "File B" },
        ],
        defaultSelectedOptionIds: ["file-a"],
        minSelected: 1,
        maxSelected: 2,
        acceptLabel: "Use selected files",
        rejectLabel: "Do not attach files",
        rejectRequiresReason: true,
        allowDeclineReason: false,
      },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/issues/PAP-1135/interactions");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "request_checkbox_confirmation",
      continuationPolicy: "wake_assignee",
      idempotencyKey: "confirmation:PAP-1135:files",
      title: "Choose files",
      payload: {
        version: 1,
        prompt: "Which files should be included?",
        detailsMarkdown: "Pick the files to attach.",
        options: [
          { id: "file-a", label: "File A", description: "Primary draft" },
          { id: "file-b", label: "File B" },
        ],
        defaultSelectedOptionIds: ["file-a"],
        minSelected: 1,
        maxSelected: 2,
        acceptLabel: "Use selected files",
        rejectLabel: "Do not attach files",
        rejectRequiresReason: true,
        allowDeclineReason: false,
      },
    });
  });

  it("creates request_draft_review interactions with draft payloads", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "interaction-2", kind: "request_draft_review" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("request_draft_review");
    await tool.execute({
      issueId: "PAP-1135",
      title: "Draft email to Globex",
      payload: {
        version: 1,
        purpose: "Email to Globex",
        body: "Hi Sam,\n\nThanks for the call.",
        subject: "Next steps",
        recipients: ["sam@example.com"],
        channel: "email",
      },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/issues/PAP-1135/interactions");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "request_draft_review",
      continuationPolicy: "wake_assignee",
      title: "Draft email to Globex",
      payload: {
        version: 1,
        purpose: "Email to Globex",
        body: "Hi Sam,\n\nThanks for the call.",
        subject: "Next steps",
        recipients: ["sam@example.com"],
        channel: "email",
      },
    });
  });

  it("creates request_steps cards for a person with paperclipRequestSteps", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "interaction-3", kind: "request_steps" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipRequestSteps");
    expect(tool.description).toContain("a person");
    expect(tool.description).toContain("guiding-john");
    const payload = {
      version: 1,
      title: "Stripe test key",
      why: "So the agents can test checkout.",
      minutes: 2,
      risk: "safe",
      steps: [{ text: "Open **Developers → API keys**.", copy: ["GSAM agents"] }],
      secret: { secretName: "stripe/sandbox-agents", description: "Stripe sandbox key", expectedPrefix: "rk_test_" },
    };
    await tool.execute({ issueId: "PAP-1135", addresseeUserId: "user-2", payload });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/issues/PAP-1135/interactions");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "request_steps",
      addresseeUserId: "user-2",
      continuationPolicy: "wake_assignee",
      payload,
    });
  });

  it("creates approvals with the expected company-scoped payload", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({ id: "approval-1" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tool = getTool("paperclipCreateApproval");
    await tool.execute({
      type: "hire_agent",
      payload: { branch: "pap-1167" },
      issueIds: ["44444444-4444-4444-4444-444444444444"],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe(
      "http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/approvals",
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      type: "hire_agent",
      payload: { branch: "pap-1167" },
      issueIds: ["44444444-4444-4444-4444-444444444444"],
    });
  });

  it("rejects invalid generic request paths", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const tool = getTool("paperclipApiRequest");
    const response = await tool.execute({
      method: "GET",
      path: "issues",
    });

    expect(response.content[0]?.text).toContain("path must start with /");
  });

  it("rejects generic request paths that escape /api", async () => {
    vi.stubGlobal("fetch", vi.fn());

    const tool = getTool("paperclipApiRequest");
    const response = await tool.execute({
      method: "GET",
      path: "/../../secret",
    });

    expect(response.content[0]?.text).toContain("must not contain '..'");
  });

  it("makes several studio images with camera picks for the default company", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ images: [{ id: "a" }, { id: "b" }] }, 202));
    vi.stubGlobal("fetch", fetchMock);

    const response = await getTool("studio_make_image").execute({
      prompt: "A rooftop garden at dusk",
      aspectRatio: "16:9",
      camera: { lens: "classic-anamorphic", focalLength: 35 },
      count: 2,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/generated-images/variations");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      prompt: "A rooftop garden at dusk",
      aspectRatio: "16:9",
      camera: { lens: "classic-anamorphic", focalLength: 35 },
      count: 2,
    });
    expect(JSON.parse(response.content[0]!.text).images).toHaveLength(2);
  });

  it("compares house looks in one studio request", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ images: [{ id: "a" }, { id: "b" }] }, 202));
    vi.stubGlobal("fetch", fetchMock);
    const lookIds = ["33333333-3333-4333-8333-333333333331", "33333333-3333-4333-8333-333333333332"];
    await getTool("studio_make_image").execute({ prompt: "A lighthouse", lookIds });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/\/generated-images\/variations$/);
    expect(JSON.parse(String(init.body))).toEqual({ prompt: "A lighthouse", aspectRatio: "1:1", lookIds });

    await getTool("studio_make_image").execute({ prompt: "Acme coffee", shots: ["A barista pours", "A commuter sips"] });
    const [, shotsInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(shotsInit.body))).toEqual({ prompt: "Acme coffee", aspectRatio: "1:1", shots: ["A barista pours", "A commuter sips"] });
  });

  it("refuses an unknown studio lens before calling the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await getTool("studio_make_image").execute({ prompt: "A cat", camera: { lens: "fisheye" } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.content[0]?.text).toMatch(/lens/i);
  });

  it("animates a studio image as a video clip", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ id: "vid", status: "pending" }, 202));
    vi.stubGlobal("fetch", fetchMock);

    await getTool("studio_make_video").execute({
      prompt: "The boat drifts across the harbour",
      model: "kling-2.5-turbo-standard",
      duration: 10,
      motion: "orbit",
      sourceImageId: "33333333-3333-4333-8333-333333333333",
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/generated-videos");
    expect(JSON.parse(String(init.body))).toEqual({
      prompt: "The boat drifts across the harbour",
      model: "kling-2.5-turbo-standard",
      duration: 10,
      motion: "orbit",
      sourceImageId: "33333333-3333-4333-8333-333333333333",
    });
  });

  it("refuses a video length the model does not offer before calling the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await getTool("studio_make_video").execute({ prompt: "A city at night", model: "hailuo-2.3", duration: 5 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.content[0]?.text).toMatch(/6 or 10 second/);
  });

  it("saves a house look and passes its id when making an image", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ id: "look-1" }, 201));
    vi.stubGlobal("fetch", fetchMock);
    await getTool("studio_save_look").execute({ name: "Acme", style: "photo", words: "navy and gold" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/studio-looks");
    expect(JSON.parse(String(init.body))).toEqual({ name: "Acme", style: "photo", words: "navy and gold" });

    await getTool("studio_make_image").execute({ prompt: "A bottle of oil", lookId: "77777777-7777-4777-8777-777777777777" });
    const [, imageInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(imageInit.body))).toMatchObject({ lookId: "77777777-7777-4777-8777-777777777777" });
  });

  it("attaches a finished studio image to the task it was made for", async () => {
    const issueId = "44444444-4444-4444-8444-444444444444";
    const fetchMock = vi.fn().mockImplementation(async (url: URL) => {
      const path = String(url);
      if (path.endsWith("/generated-images/55555555-5555-4555-8555-555555555555")) {
        return mockJsonResponse({
          companyId: "11111111-1111-1111-1111-111111111111",
          prompt: "A lighthouse at dawn!",
          status: "completed",
          assetId: "asset-1",
          issue: { id: issueId },
        });
      }
      if (path.endsWith("/assets/asset-1/content")) {
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "content-type": "image/png" } });
      }
      return mockJsonResponse({ id: "attachment-1" }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await getTool("studio_attach_to_task").execute({ imageId: "55555555-5555-4555-8555-555555555555" });

    const [url, init] = fetchMock.mock.calls[2] as [URL, RequestInit];
    expect(String(url)).toBe(`http://localhost:3100/api/companies/11111111-1111-1111-1111-111111111111/issues/${issueId}/attachments`);
    expect(init.method).toBe("POST");
    const file = (init.body as FormData).get("file") as File;
    expect(file.name).toBe("a-lighthouse-at-dawn.png");
    expect(file.type).toBe("image/png");
    expect(JSON.parse(response.content[0]!.text)).toMatchObject({ issueId, attachment: { id: "attachment-1" } });
  });

  it("will not attach a studio image that is still being made", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      mockJsonResponse({ companyId: "c", prompt: "x", status: "pending", assetId: null, issue: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await getTool("studio_attach_to_task").execute({ imageId: "55555555-5555-4555-8555-555555555555" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.content[0]?.text).toContain("not finished yet");
    const both = await getTool("studio_attach_to_task").execute({});
    expect(both.content[0]?.text).toContain("Give imageId or videoId");
  });

  it("stars a studio image and lists the favourites", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ id: "55555555-5555-4555-8555-555555555555", favourite: true }));
    vi.stubGlobal("fetch", fetchMock);

    await getTool("studio_favourite_image").execute({ imageId: "55555555-5555-4555-8555-555555555555", favourite: true });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe("http://localhost:3100/api/generated-images/55555555-5555-4555-8555-555555555555/favourite");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ favourite: true });

    await getTool("studio_list_images").execute({ favourite: true });
    expect(String(fetchMock.mock.calls[1]![0])).toContain("favourite=true");

    await getTool("studio_favourite_video").execute({ videoId: "66666666-6666-4666-8666-666666666666", favourite: false });
    const [videoUrl, videoInit] = fetchMock.mock.calls[2] as [URL, RequestInit];
    expect(String(videoUrl)).toBe("http://localhost:3100/api/generated-videos/66666666-6666-4666-8666-666666666666/favourite");
    expect(JSON.parse(String(videoInit.body))).toEqual({ favourite: false });
    await getTool("studio_list_videos").execute({ favourite: true });
    expect(String(fetchMock.mock.calls[3]![0])).toContain("favourite=true");
  });
  it("api_search finds admin endpoints in the OpenAPI spec, ready for paperclipApiRequest", async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({
      paths: {
        "/api/companies/{companyId}/member-teams": {
          get: { summary: "List the company's teams of people" },
          post: { summary: "Create a team of people", requestBody: { content: { "application/json": { schema: { type: "object" } } } } },
        },
        "/api/issues/{id}": { get: { summary: "Get an issue" } },
      },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const tool = getTool("api_search");
    const result = await tool.execute({ query: "team CREATE" });
    expect(String(fetchMock.mock.calls[0]![0])).toBe("http://localhost:3100/api/openapi.json");
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      total: 1,
      results: [{ method: "POST", path: "/companies/{companyId}/member-teams", summary: "Create a team of people", body: { type: "object" } }],
    });
  });
});
