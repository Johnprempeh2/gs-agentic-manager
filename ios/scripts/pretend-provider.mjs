#!/usr/bin/env node
// A made-up app for `ConnectorLiveTests`: a sign-in (OAuth 2.1 with PKCE and
// self-registration) and tools behind it. Loopback only, keeps nothing.
//   node ios/scripts/pretend-provider.mjs [port]
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 34227);
const origin = `http://127.0.0.1:${port}`;
const clients = new Map(), codes = new Map(), tokens = new Set();
const tools = [
  { name: "look_up_note", description: "Finds a note.", annotations: { readOnlyHint: true } },
  { name: "write_note", description: "Writes a note.", annotations: { readOnlyHint: false } },
  { name: "delete_note", description: "Deletes a note.", annotations: { readOnlyHint: false, destructiveHint: true } },
].map((tool) => ({ ...tool, inputSchema: { type: "object", properties: {} } }));

// The chat apps' own servers, for the bots `ChatBotLiveTests` sets up. The
// throwaway server is sent here by `pretend-chat-apps.mjs`. Every token but
// one that says "wrong" is accepted.
const telegram = { messages: [] };
const discordGuild = "100000000000000002", slackScopes = [
  "app_mentions:read", "assistant:write", "channels:history", "channels:read", "chat:write", "commands", "files:read", "files:write", "groups:history", "groups:read",
  "im:history", "im:read", "mpim:history", "mpim:read", "reactions:read", "reactions:write", "users:read",
].join(",");
function chatApps(path, request, body, json) {
  const sent = () => (request.headers["content-type"] ?? "").includes("json") ? JSON.parse(body || "{}") : Object.fromEntries(new URLSearchParams(body));
  const wrong = `${path} ${request.headers.authorization ?? ""} ${body}`.includes("wrong");
  if (path === "/telegram/seen") return json(telegram);
  if (path.startsWith("/api.telegram.org/")) {
    if (wrong) return json({ ok: false, error_code: 401, description: "Unauthorized" }, 401);
    const method = path.split("/").at(-1);
    if (method === "setWebhook") telegram.webhook = sent();
    if (method === "deleteWebhook") delete telegram.webhook;
    // New messages and edits of them alike.
    if (/message/i.test(method)) telegram.messages.push({ text: JSON.stringify(sent()) });
    const result = {
      getMe: { id: 7001, is_bot: true, first_name: "Sage", username: "sage_test_bot" },
      getWebhookInfo: { url: telegram.webhook?.url ?? "", pending_update_count: 0 },
      sendMessage: { message_id: 9000 + telegram.messages.length, date: Math.floor(Date.now() / 1000), chat: { id: 501, type: "private" }, text: sent().text },
      getUpdates: [],
    }[method] ?? true;
    return json({ ok: true, result });
  }
  if (path.startsWith("/discord.com/api/v10/")) {
    if (wrong) return json({ message: "401: Unauthorized", code: 0 }, 401);
    const id = "100000000000000001";
    const answers = {
      "users/@me": { id, bot: true, username: "sage-bot" },
      "oauth2/applications/@me": { id, name: "Sage", flags: 1 << 19 },
      [`guilds/${discordGuild}`]: { id: discordGuild, name: "Fernway" },
      [`guilds/${discordGuild}/members/${id}`]: { user: { id }, roles: [] },
      [`guilds/${discordGuild}/roles`]: [{ id: discordGuild, permissions: "8" }],
      [`guilds/${discordGuild}/channels`]: [{ id: "100000000000000003", type: 0, name: "help" }, { id: "100000000000000004", type: 0, name: "general" }],
    };
    const asked = path.slice("/discord.com/api/v10/".length);
    if (asked in answers) return json(answers[asked]);
    if (request.method === "GET") return asked.endsWith("commands") ? json([]) : json({ message: "Not Found", code: 0 }, 404);
    return json({ id: "100000000000000009", application_id: id, ...sent() });
  }
  if (path.startsWith("/slack.com/api/")) {
    if (wrong) return json({ ok: false, error: "invalid_auth" });
    const user = { id: "U501", name: "pat", real_name: "Pat Owner", profile: { real_name: "Pat Owner", display_name: "pat" } };
    return json({
      "auth.test": { ok: true, url: "https://fernway-test.slack.com/", team: "Fernway", team_id: "T100", user: "sage", user_id: "U100", bot_id: "B100" },
      "conversations.list": { ok: true, channels: [{ id: "C100", name: "help", is_channel: true, is_member: true }], response_metadata: { next_cursor: "" } },
      "users.info": { ok: true, user },
    }[path.split("/").at(-1)] ?? { ok: true }, 200, { "x-oauth-scopes": slackScopes });
  }
  if (path.startsWith("/login.microsoftonline.com/")) {
    return wrong ? json({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." }, 401)
      : json({ token_type: "Bearer", expires_in: 3600, access_token: `made-up-${randomUUID()}` });
  }
}

createServer(async (request, response) => {
  const url = new URL(request.url, origin);
  let body = "";
  for await (const part of request) body += part;
  const json = (value, status = 200, headers = {}) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(value === undefined ? "" : JSON.stringify(value));
  };

  if (/^\/(telegram\/seen|api\.telegram\.org\/|discord\.com\/|slack\.com\/|login\.microsoftonline\.com\/)/.test(url.pathname)) return chatApps(url.pathname, request, body, json);
  switch (url.pathname) {
    case "/.well-known/oauth-protected-resource/signed-in":
      return json({ resource: `${origin}/signed-in`, authorization_servers: [origin] });
    case "/.well-known/oauth-authorization-server":
      return json({
        issuer: origin,
        // The app opens https pages only. The test plays the browser and comes back over http.
        authorization_endpoint: `https://127.0.0.1:${port}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        code_challenge_methods_supported: ["S256"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        scopes_supported: ["notes"],
      });
    case "/register": {
      const client = { ...JSON.parse(body), client_id: `client-${randomUUID()}` };
      clients.set(client.client_id, client);
      return json(client, 201);
    }
    case "/authorize": {
      const asked = Object.fromEntries(url.searchParams);
      if (!clients.get(asked.client_id)?.redirect_uris.includes(asked.redirect_uri)) return json({ error: "redirect_uri_mismatch" }, 400);
      const back = new URL(asked.redirect_uri);
      back.searchParams.set("state", asked.state);
      if (asked.answer === "no") back.searchParams.set("error", "access_denied");
      else {
        const code = randomUUID();
        codes.set(code, asked);
        back.searchParams.set("code", code);
      }
      response.writeHead(302, { location: back.href });
      return response.end();
    }
    case "/token": {
      const sent = Object.fromEntries(new URLSearchParams(body));
      const asked = codes.get(sent.code);
      codes.delete(sent.code);
      const proof = createHash("sha256").update(sent.code_verifier ?? "").digest("base64url");
      if (sent.grant_type !== "refresh_token" && (!asked || proof !== asked.code_challenge || sent.redirect_uri !== asked.redirect_uri)) {
        return json({ error: "invalid_grant" }, 400);
      }
      const token = `token-${randomUUID()}`;
      tokens.add(token);
      return json({ access_token: token, refresh_token: `refresh-${randomUUID()}`, token_type: "Bearer", expires_in: 3600, scope: "notes" });
    }
    case "/new-tool":
      tools.push({ ...tools[1], name: "share_note", description: "Shares a note." });
      return json({ ok: true });
    case "/signed-in":
    case "/keyed":
    case "/open": {
      const sent = (request.headers.authorization ?? "").replace(/^Bearer /, "");
      const allowed = url.pathname === "/open"
        || (url.pathname === "/keyed" ? sent === "good-key" || request.headers["x-team-key"] === "good-key" : tokens.has(sent));
      if (!allowed) {
        return json({ error: "unauthorized" }, 401, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/signed-in"` });
      }
      if (request.method !== "POST") return json(undefined, 405);
      const { id, method, params } = JSON.parse(body);
      if (id === undefined) return json(undefined, 202);
      const result = method === "initialize"
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "pretend", version: "1" } }
        : method === "tools/list" ? { tools } : {};
      return json({ jsonrpc: "2.0", id, result });
    }
    default:
      return json({ error: "not_found" }, 404);
  }
}).listen(port, "127.0.0.1", () => console.log(origin));
