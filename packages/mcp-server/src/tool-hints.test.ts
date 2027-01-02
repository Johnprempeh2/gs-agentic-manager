import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { hasMcpToolHints } from "@greatstone/shared";
import { describe, expect, it } from "vitest";
import { createPaperclipMcpServer } from "./index.js";

const config = {
  apiUrl: "http://localhost:3100/api",
  apiKey: "token-123",
  companyId: "11111111-1111-1111-1111-111111111111",
  agentId: "22222222-2222-2222-2222-222222222222",
  runId: "33333333-3333-3333-3333-333333333333",
};

// Pinned so a changed effect is a deliberate, reviewed edit. Every other tool is a read.
const DESTRUCTIVE = ["paperclipApiRequest", "paperclipUnlinkIssueApproval"];
const WRITES = [
  "connection_request",
  "deep_dive_log_interview",
  "deep_dive_propose_record",
  "messaging_send",
  "messaging_cancel_scheduled",
  "watch_cancel",
  "watch_create",
  "decision_log",
  "decision_review",
  "claude_chat_wake",
  "calendar_connect",
  "calendar_disconnect",
  "missions_propose",
  "missions_start_from_reply",
  "missions_update",
  "standing_orders_create",
  "standing_orders_stop",
  "paperclipControlIssueWorkspaceServices",
  "paperclipCreateApproval",
  "paperclipCreateIssue",
  "paperclipUpdateIssue",
  "paperclipCheckoutIssue",
  "paperclipReleaseIssue",
  "paperclipAddComment",
  "paperclipSuggestTasks",
  "paperclipAskUserQuestions",
  "paperclipRequestConfirmation",
  "paperclipRequestCheckboxConfirmation",
  "request_draft_review",
  "paperclipRequestSteps",
  "paperclipUpsertIssueDocument",
  "paperclipRestoreIssueDocumentRevision",
  "paperclipLinkIssueApproval",
  "paperclipApprovalDecision",
  "paperclipAddApprovalComment",
  "studio_attach_to_task",
  "studio_favourite_image",
  "studio_favourite_video",
  "studio_make_image",
  "studio_make_video",
  "studio_save_look",
];

async function listTools() {
  const { server } = createPaperclipMcpServer(config);
  const client = new Client({ name: "test-client", version: "0.1.0" }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
    await server.close();
  }
}

describe("paperclip MCP tool hints", () => {
  it("advertises effect hints for every tool over tools/list", async () => {
    const tools = await listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.filter((tool) => !hasMcpToolHints(tool.annotations)).map((tool) => tool.name)).toEqual([]);
  });

  it("declares the reviewed effect for each tool", async () => {
    const tools = await listTools();
    const effect = (annotations: typeof tools[number]["annotations"]) =>
      annotations?.readOnlyHint ? "read" : annotations?.destructiveHint ? "destructive" : "write";
    const byEffect = (wanted: string) =>
      tools.filter((tool) => effect(tool.annotations) === wanted).map((tool) => tool.name).sort();
    expect(byEffect("destructive")).toEqual([...DESTRUCTIVE].sort());
    expect(byEffect("write")).toEqual([...WRITES].sort());
    expect(tools.find((tool) => tool.name === "paperclipGetIssue")?.annotations).toEqual({
      readOnlyHint: true,
      openWorldHint: false,
    });
  });
});
