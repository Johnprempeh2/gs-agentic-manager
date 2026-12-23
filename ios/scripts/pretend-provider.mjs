#!/usr/bin/env node
// A made-up app for `ConnectorLiveTests`: a sign-in (OAuth 2.1 with PKCE and
// self-registration) and tools behind it. Loopback only, keeps nothing.
//   node ios/scripts/pretend-provider.mjs [port]
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createServer as createSocketServer } from "node:net";
import { tmpdir } from "node:os";
import { createServer as createSecureMailServer } from "node:tls";

const port = Number(process.argv[2] ?? 34227);
const origin = `http://127.0.0.1:${port}`;
const clients = new Map(), codes = new Map(), tokens = new Set();
// A certificate of its own, so a real browser can open the sign-in page:
// `/certificate` gives it, and `xcrun simctl keychain <device> add-root-cert` trusts it.
const secure = (() => {
  const folder = mkdtempSync(`${tmpdir()}/pretend-provider-`), [key, cert] = ["key", "cert"].map((name) => `${folder}/${name}.pem`);
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Pretend provider", "-addext", "subjectAltName=IP:127.0.0.1", "-addext", "extendedKeyUsage=serverAuth", "-keyout", key, "-out", cert], { stdio: "ignore" });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally { rmSync(folder, { recursive: true }); }
})();
const tools = [
  { name: "look_up_note", description: "Finds a note.", annotations: { readOnlyHint: true } },
  { name: "write_note", description: "Writes a note.", annotations: { readOnlyHint: false } },
  { name: "delete_note", description: "Deletes a note.", annotations: { readOnlyHint: false, destructiveHint: true } },
].map((tool) => ({ ...tool, inputSchema: { type: "object", properties: {} } }));

// The chat apps' own servers, for the bots `ChatBotLiveTests` sets up. The
// throwaway server is sent here by `pretend-chat-apps.mjs`. Every token but
// one that says "wrong" is accepted.
const telegram = { messages: [] };
const mail = { inboxes: [], sends: [], messages: [] };
const github = {
  permissions: { issues: "write", pull_requests: "write", metadata: "read", contents: "read", checks: "write" },
  installed: false,
  repository: { id: 301, name: "notes", full_name: "fernway/notes", private: true, owner: { id: 201, login: "fernway", type: "Organization" } },
  installation: () => ({ id: 401, account: github.repository.owner, permissions: github.permissions, suspended_at: null }),
};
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
  if (path === "/agentmail/seen") return json(mail);
  if (path === "/agentmail/arrive") {
    const now = new Date().toISOString();
    mail.messages.push({ thread_id: randomUUID(), message_id: randomUUID(), labels: ["received"], headers: {}, timestamp: now, created_at: now,
      authentication_results: { spf: "pass", dkim: "pass", dmarc: "pass" }, ...sent() });
    return json({ ok: true });
  }
  if (path.startsWith("/api.agentmail.to/v0/")) {
    if (wrong) return json({ message: "Forbidden" }, 403);
    const asked = path.slice("/api.agentmail.to/v0/".length), [, id, what] = asked.split("/").map(decodeURIComponent);
    if (/send|reply/.test(asked)) {
      // "LOSE" in the words: it goes out, but the answer never reaches the server.
      const lost = /LOSE/.test(sent().text), mark = JSON.stringify(sent().headers);
      if (lost && mail.messages.some((m) => JSON.stringify(m.headers) === mark)) return json({ message: "Down" }, 502);
      mail.sends.push(asked);
      const answered = mail.messages.find((m) => asked.includes(`/${encodeURIComponent(m.message_id)}/reply`));
      const message = { inbox_id: id, thread_id: answered?.thread_id ?? randomUUID(), message_id: randomUUID(), from: id, subject: answered?.subject ?? sent().subject,
        to: sent().to, cc: sent().cc, text: sent().text, files: sent().attachments?.length ?? 0, headers: sent().headers, labels: ["sent"], timestamp: new Date().toISOString(), created_at: new Date().toISOString() };
      mail.messages.push(message);
      if (lost) return json({ message: "Down" }, 502);
      return json({ message_id: message.message_id, thread_id: message.thread_id });
    }
    // The key an inbox was given says which inbox it is for.
    const own = (request.headers.authorization ?? "").match(/key-for-(.+)$/)?.[1];
    if (asked === "auth/me") return json({ scope_type: own ? "inbox" : "organization", organization_id: "o1", ...(own ? { inbox_id: own } : {}) });
    if (what === "api-keys") return json({ api_key: `key-for-${id}`, api_key_id: "k1" });
    if (asked === "domains") return json({ domains: [{ domain_id: "d1", domain: "mail.fernway.example" }] });
    if (asked === "domains/d1") return json({ domain_id: "d1", domain: "mail.fernway.example", status: "VERIFIED" });
    if (asked === "inboxes" && request.method === "POST") {
      const inbox = { inbox_id: `${sent().username}@${sent().domain ?? "agentmail.to"}` };
      mail.inboxes.push(inbox);
      return json(inbox);
    }
    if (asked === "inboxes") return json({ inboxes: mail.inboxes });
    if (what === undefined) return json({ inbox_id: id });
    const messages = mail.messages.filter((m) => m.inbox_id === id), which = decodeURIComponent(asked.split("/")[3] ?? "");
    if (what === "messages" && which) return json(messages.find((m) => m.message_id === which) ?? { message: "Not found" }, messages.some((m) => m.message_id === which) ? 200 : 404);
    if (what === "threads" && which) return json({ messages: messages.filter((m) => m.thread_id === which) });
    return json({ messages, threads: [], count: messages.length });
  }
  if (path === "/github/key") return json({ key: generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey });
  if (path === "/github/install") { github.installed = true; return json({ ok: true }); }
  if (path.startsWith("/api.github.com/")) {
    const asked = path.slice("/api.github.com/".length);
    const found = {
      "app": { id: 101, slug: "sage-test", name: "Sage test", owner: { login: "fernway" }, permissions: github.permissions, events: ["issue_comment", "pull_request_review_comment", "pull_request"] },
      "app/hook/config": { url: "https://chat.test.example/", content_type: "json", insecure_ssl: "0" },
      "app/hook/deliveries": [],
      "app/installations": github.installed ? [github.installation()] : [],
      "app/installations/401": github.installation(),
      "installation/repositories": { total_count: 1, repositories: [github.repository] },
    }[asked];
    if (found) return json(found);
    if (asked === "app/installations/401/access_tokens") return json({ token: "made-up", expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions: github.permissions }, 201);
    return json(request.method === "GET" ? { message: "Not Found" } : { id: 1 }, request.method === "GET" ? 404 : 201);
  }
  if (path.startsWith("/spectrum.photon.codes/projects/")) {
    // The secret travels in the header, encoded.
    const [, , , project, , tokens] = path.split("/");
    if (project.includes("refused")) return json({ succeed: false }, 401);
    if (!tokens) return json({ succeed: true, data: { id: project, name: "Fernway" } });
    return json({ succeed: true, data: project.includes("shared") ? { type: "shared", token: "made-up", expiresIn: 3600 }
      : { type: "dedicated", auth: { l1: "made-up-1", l2: "made-up-2" }, numbers: { l1: "+15550100142", l2: "+15550100177" }, expiresIn: 3600 } });
  }
  if (path.startsWith("/login.microsoftonline.com/")) {
    if (body.includes("grant_type=authorization_code")) return mailboxToken(sent(), json);
    return wrong ? json({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." }, 401)
      : json({ token_type: "Bearer", expires_in: 3600, access_token: `made-up-${randomUUID()}` });
  }
}

/** Google's and Microsoft's answer to a mailbox sign-in: who it is, and a token. */
function mailboxToken(sent, json) {
  const asked = codes.get(sent.code);
  codes.delete(sent.code);
  const proof = createHash("sha256").update(sent.code_verifier ?? "").digest("base64url");
  if (!asked || proof !== asked.code_challenge || sent.redirect_uri !== asked.redirect_uri) return json({ error: "invalid_grant" }, 400);
  if (sent.client_secret.includes("wrong")) return json({ error: "invalid_client" }, 401);
  const claims = Buffer.from(JSON.stringify({ email: sent.client_id.includes("microsoft") ? "sam@fernway.example" : "pat@fernway.example" })).toString("base64url");
  return json({ token_type: "Bearer", expires_in: 3600, access_token: `made-up-${randomUUID()}`, refresh_token: `refresh-${randomUUID()}`, id_token: `e30.${claims}.` });
}

/** The provider's page: a real browser gets the question, the tests answer in the address. */
function authorize(url, request, response) {
  const asked = Object.fromEntries(url.searchParams);
  if (!asked.answer && request.headers["user-agent"]?.startsWith("Mozilla")) {
    const link = (answer, words) => `<p><a href="${url.href.replaceAll("&", "&amp;")}&amp;answer=${answer}">${words}</a></p>`;
    response.writeHead(200, { "content-type": "text/html" });
    return response.end(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{font:24px system-ui;padding:24px}</style><h1>Pretend provider</h1>${link("yes", "Allow")}${link("no", "Do not allow")}${link("mixed", "Answer someone else's sign-in")}`);
  }
  const back = new URL(asked.redirect_uri);
  back.searchParams.set("state", asked.answer === "mixed" ? "someone-elses" : asked.state);
  if (asked.answer === "no") back.searchParams.set("error", "access_denied");
  else {
    const code = randomUUID();
    codes.set(code, asked);
    back.searchParams.set("code", code);
  }
  response.writeHead(302, { location: back.href });
  return response.end();
}

async function answer(request, response) {
  const url = new URL(request.url, request.socket.encrypted ? origin.replace("http:", "https:") : origin);
  let body = "";
  for await (const part of request) body += part;
  const json = (value, status = 200, headers = {}) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(value === undefined ? "" : JSON.stringify(value));
  };

  if (url.pathname === "/certificate") return response.end(secure.cert);
  if (/^\/(accounts\.google\.com|login\.microsoftonline\.com)\/.*(auth|authorize)$/.test(url.pathname)) return authorize(url, request, response);
  if (url.pathname === "/oauth2.googleapis.com/token") return mailboxToken(Object.fromEntries(new URLSearchParams(body)), json);
  if (/^\/(telegram\/seen|agentmail\/|github\/|api\.agentmail\.to\/|api\.github\.com\/|spectrum\.photon\.codes\/|api\.telegram\.org\/|discord\.com\/|slack\.com\/|login\.microsoftonline\.com\/)/.test(url.pathname)) return chatApps(url.pathname, request, body, json);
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
      return authorize(url, request, response);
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
}

// One port for http (the tests, the server) and https (a real browser): TLS starts with 22.
const plain = createServer(answer), overTLS = createSecureServer(secure, answer);
createSocketServer((socket) => {
  socket.on("error", () => {});
  socket.once("data", (first) => {
    socket.pause();
    socket.unshift(first);
    (first[0] === 22 ? overTLS : plain).emit("connection", socket);
    process.nextTick(() => socket.resume());
  });
}).listen(port, "127.0.0.1", () => console.log(origin));

// A mail server (IMAP) on the next port, for `MailLiveTests`: signs in, lists folders.
function postOffice(socket) {
  socket.on("error", () => {});
  socket.write("* OK pretend mail\r\n");
  let rest = "";
  socket.on("data", (part) => {
    rest += part;
    for (let end; (end = rest.indexOf("\r\n")) >= 0; rest = rest.slice(end + 2)) {
      const line = rest.slice(0, end), [tag, command = ""] = line.split(" "), verb = command.toUpperCase();
      if (verb === "LOGIN" && line.includes("wrong")) { socket.write(`${tag} NO [AUTHENTICATIONFAILED] refused\r\n`); continue; }
      if (verb === "CAPABILITY") socket.write("* CAPABILITY IMAP4rev1 SASL-IR AUTH=XOAUTH2\r\n");
      if (verb === "LIST" || verb === "LSUB") socket.write(`* ${verb} (\\HasNoChildren) "/" "INBOX"\r\n* ${verb} (\\HasNoChildren) "/" "Drafts"\r\n`);
      if (verb === "LOGOUT") { socket.end(`* BYE\r\n${tag} OK\r\n`); return; }
      socket.write(`${tag} OK done\r\n`);
    }
  });
}
createSocketServer(postOffice).listen(port + 1, "127.0.0.1");
// The same over TLS, as Google and Microsoft have it.
createSecureMailServer(secure, postOffice).listen(port + 2, "127.0.0.1");
