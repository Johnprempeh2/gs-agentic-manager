import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PaperclipApiClient } from "./client.js";
import { readConfigFromEnv, type PaperclipMcpConfig } from "./config.js";
import { deepDiveTools } from "./deep-dive-tools.js";
import { messagingTools } from "./messaging-tools.js";
import { watchTools } from "./watch-tools.js";
import { decisionTools } from "./decision-tools.js";
import { claudeTools } from "./claude-tools.js";
import { calendarTools } from "./calendar-tools.js";
import { studioTools } from "./studio-tools.js";
import { createToolDefinitions } from "./tools.js";

export function createPaperclipMcpServer(config: PaperclipMcpConfig = readConfigFromEnv()) {
  const server = new McpServer({
    name: "paperclip",
    version: "0.1.0",
  });

  const client = new PaperclipApiClient(config);
  const tools = [...createToolDefinitions(client), ...studioTools(client), ...deepDiveTools(client), ...messagingTools(client), ...watchTools(client), ...decisionTools(client), ...calendarTools(client), ...claudeTools(client)];
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.schema.shape, annotations: tool.annotations },
      tool.execute,
    );
  }

  return {
    server,
    tools,
    client,
  };
}

export async function runServer(config: PaperclipMcpConfig = readConfigFromEnv()) {
  const { server } = createPaperclipMcpServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
