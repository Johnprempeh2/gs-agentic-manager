// Everest in WhatsApp groups (John, 12 Dec 2026). Runs on the PC beside GSAM and
// holds Everest's own WhatsApp number as a linked device. Messages in the groups
// listed in the private config go to GSAM; GSAM posts what the linked chat says
// back here and this relay sends it to the group. Nothing else is read or sent.
//
//   node scripts/whatsapp-groups-relay.mjs --pair         link Everest's number (scan the QR)
//   node scripts/whatsapp-groups-relay.mjs --list-groups  print the groups the number is in
//   node scripts/whatsapp-groups-relay.mjs                run the relay
//
// Config: GSAM_WHATSAPP_GROUPS_RELAY_CONFIG_FILE, a 0600 JSON file. See doc/connections/WHATSAPP-GROUPS.md.
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, realpathSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

process.umask(0o077);
const phone = /^[1-9]\d{7,14}$/;
const groupJid = /^\d{5,40}(?:-\d{5,20})?@g\.us$/;
const providerId = /^[A-Za-z0-9_-]{1,128}$/;
const keyPattern = /^[0-9a-f]{64}$/;
const quietLog = () => {};
const logger = { level: "silent", trace: quietLog, debug: quietLog, info: quietLog, warn: quietLog, error: quietLog, fatal: quietLog, child: () => logger };
const mode = process.argv.includes("--pair") ? "pair" : process.argv.includes("--list-groups") ? "list" : "relay";

function readConfig() {
  const configPath = process.env.GSAM_WHATSAPP_GROUPS_RELAY_CONFIG_FILE;
  if (!configPath) throw new Error("Set GSAM_WHATSAPP_GROUPS_RELAY_CONFIG_FILE to the private relay config");
  const info = lstatSync(configPath);
  if (!info.isFile() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid() || info.size > 16_384)
    throw new Error("The relay config must be a private regular file (chmod 600)");
  const cfg = JSON.parse(readFileSync(configPath, "utf8"));
  const ingress = new URL(cfg.ingressUrl);
  const tailnet = ingress.protocol === "https:" && /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(ingress.hostname);
  const loopback = ingress.protocol === "http:" && ingress.hostname === "127.0.0.1";
  if (!(tailnet || loopback) ||
      ingress.pathname !== "/api/private-chat/whatsapp-groups/messages" ||
      ingress.username || ingress.password || ingress.search || ingress.hash ||
      !phone.test(cfg.bot ?? "") || !Array.isArray(cfg.groups) || cfg.groups.length > 50 ||
      !cfg.groups.every((jid) => groupJid.test(jid)) ||
      !keyPattern.test(cfg.ingressKey ?? "") || !keyPattern.test(cfg.replyKey ?? "") || cfg.ingressKey === cfg.replyKey ||
      !Number.isInteger(cfg.port) || cfg.port < 1024 || cfg.port > 65535) throw new Error("Invalid WhatsApp groups relay config");
  const bridge = realpathSync(cfg.bridgeDirectory);
  const session = realpathSync(cfg.sessionDirectory);
  if (lstatSync(session).mode & 0o077) throw new Error("The session directory must be private (chmod 700)");
  if (mode !== "pair" && !existsSync(join(session, "creds.json"))) throw new Error("Link Everest's number first: run with --pair");
  return { ...cfg, groups: new Set(cfg.groups), ingress, bridge, session };
}

function authenticated(header, key) {
  if (typeof header !== "string") return false;
  const provided = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${key}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function envelope(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 24_000) return null;
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

/** The words of a message: plain text, a reply's text, or a photo or video caption. */
function textOf(message) {
  return (message?.conversation ?? message?.extendedTextMessage?.text ?? message?.imageMessage?.caption ??
    message?.videoMessage?.caption ?? message?.documentMessage?.caption ?? "").trim();
}

const digits = (jid) => (jid ?? "").split("@")[0].split(":")[0];

async function main() {
  const cfg = readConfig();
  const requireBridge = createRequire(join(cfg.bridge, "package.json"));
  const { makeWASocket, useMultiFileAuthState, DisconnectReason, jidNormalizedUser } =
    await import(pathToFileURL(requireBridge.resolve("@whiskeysockets/baileys")).href);
  const { state, saveCreds } = await useMultiFileAuthState(cfg.session);
  const botJid = `${cfg.bot}@s.whatsapp.net`;

  if (mode === "pair" || mode === "list") {
    let qrcode = null;
    try { qrcode = (await import(pathToFileURL(requireBridge.resolve("qrcode-terminal")).href)).default; } catch { /* print the raw code instead */ }
    const ws = makeWASocket({ auth: state, logger, syncFullHistory: false, markOnlineOnConnect: false });
    ws.ev.on("creds.update", saveCreds);
    await new Promise((resolve, reject) => {
      ws.ev.on("connection.update", async ({ connection, qr, lastDisconnect }) => {
        if (qr && mode === "pair") {
          console.log("On Everest's phone: WhatsApp > Linked devices > Link a device, then scan:");
          if (qrcode) qrcode.generate(qr, { small: true }); else console.log(qr);
        }
        if (connection === "open") {
          if (jidNormalizedUser(ws.user?.id ?? "") !== botJid) return reject(new Error("The linked number is not the configured bot"));
          if (mode === "list") {
            const groups = await ws.groupFetchAllParticipating();
            for (const group of Object.values(groups)) console.log(`${group.id}\t${group.subject}\t${group.participants?.length ?? 0} people`);
          } else console.log("Linked. Now run --list-groups to see Everest's groups.");
          setTimeout(resolve, 1500);
        }
        if (connection === "close" && lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut)
          reject(new Error("WhatsApp logged this device out"));
      });
    });
    ws.end?.(undefined);
    process.exit(0);
  }

  // Same number, same GSAM: a new config never inherits old queued messages.
  const binding = createHash("sha256").update(JSON.stringify([cfg.bot, cfg.ingress.href])).digest("hex");
  const queue = new DatabaseSync(join(cfg.session, `gsam-groups-${binding}.sqlite`));
  queue.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, payload TEXT, received_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, digest TEXT NOT NULL, message_id TEXT);
  `);
  const recordInbound = queue.prepare("INSERT OR IGNORE INTO inbox VALUES (?, ?, ?)");
  const nextInbound = queue.prepare("SELECT id, payload FROM inbox WHERE payload IS NOT NULL ORDER BY rowid LIMIT 1");
  const acknowledge = queue.prepare("UPDATE inbox SET payload = NULL WHERE id = ?");
  const addSend = queue.prepare("INSERT OR IGNORE INTO outbox VALUES (?, ?, NULL)");
  const getSend = queue.prepare("SELECT digest, message_id FROM outbox WHERE id = ?");
  const markSent = queue.prepare("UPDATE outbox SET message_id = ? WHERE id = ?");
  let socket = null;
  let pumping = false;
  let reconnect = true;
  let sending = Promise.resolve();

  async function drain() {
    if (pumping) return;
    pumping = true;
    try {
      for (;;) {
        const row = nextInbound.get();
        if (!row) return;
        const response = await fetch(cfg.ingress, {
          method: "POST",
          headers: { authorization: `Bearer ${cfg.ingressKey}`, "content-type": "application/json" },
          body: row.payload,
          redirect: "error",
          signal: AbortSignal.timeout(12_000),
        });
        // 403: GSAM no longer links that group, so retrying cannot help.
        if (!response.ok && response.status !== 403 && response.status !== 400) return;
        acknowledge.run(row.id);
      }
    } catch {
      // Keep the row for retry once GSAM is reachable again.
    } finally {
      pumping = false;
    }
  }

  async function connect() {
    if (jidNormalizedUser(state.creds.me?.id ?? "") !== botJid) throw new Error("The linked WhatsApp number is not the configured bot");
    const ws = makeWASocket({ auth: state, logger, syncFullHistory: false, markOnlineOnConnect: false, defaultQueryTimeoutMs: 7_000 });
    ws.ev.on("creds.update", saveCreds);
    ws.ev.on("connection.update", ({ connection, lastDisconnect }) => {
      if (connection === "open") {
        if (jidNormalizedUser(ws.user?.id ?? "") === botJid) socket = ws;
        else {
          reconnect = false;
          ws.end(new Error("Linked number does not match"));
        }
      }
      if (connection !== "close") return;
      if (socket === ws) socket = null;
      if (lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut) reconnect = false;
      if (reconnect) setTimeout(() => void connect().catch(() => { reconnect = false; }), 3_000);
    });
    ws.ev.on("messages.upsert", ({ type, messages }) => {
      if (type !== "notify" || socket !== ws) return;
      for (const { key, message, pushName } of messages) {
        const group = key.remoteJid ?? "";
        if (key.fromMe || !providerId.test(key.id ?? "") || !cfg.groups.has(group)) continue;
        const from = digits(key.participantAlt?.endsWith("@s.whatsapp.net") ? key.participantAlt : key.participant);
        if (!/^\d{5,20}$/.test(from) || from === cfg.bot) continue;
        const text = textOf(message);
        if (!text || text.length > 4000) continue;
        const name = typeof pushName === "string" ? pushName.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80) : "";
        recordInbound.run(key.id, JSON.stringify({ id: key.id, bot: cfg.bot, group, from, ...(name ? { name } : {}), text }), Date.now());
      }
      void drain();
    });
  }

  const server = createServer(async (request, response) => {
    const finish = (status, body = "") => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(body);
    if (request.method !== "POST" || request.url !== "/v1/whatsapp-groups/messages") return finish(404);
    if (!authenticated(request.headers.authorization, cfg.replyKey)) return finish(401);
    const event = await envelope(request);
    if (!event || !providerId.test(event.id ?? "") || event.bot !== cfg.bot || !cfg.groups.has(event.group) ||
        typeof event.text !== "string" || !event.text.trim() || event.text.length > 4000) return finish(400);
    // One send at a time keeps the group's order the same as the chat's.
    const run = sending.then(async () => {
      const digest = createHash("sha256").update(`${event.group}\n${event.text}`).digest("hex");
      addSend.run(event.id, digest);
      const existing = getSend.get(event.id);
      if (existing.digest !== digest) return finish(409);
      if (existing.message_id) return finish(200, JSON.stringify({ messageId: existing.message_id }));
      if (!socket) return finish(503);
      const messageId = createHash("sha256").update(`gsam-whatsapp-group:${cfg.bot}:${event.id}`).digest("hex").slice(0, 32).toUpperCase();
      const sent = await socket.sendMessage(event.group, { text: event.text }, { messageId });
      if (sent?.key?.id !== messageId) return finish(502);
      markSent.run(messageId, event.id);
      return finish(200, JSON.stringify({ messageId }));
    }).catch(() => finish(503));
    sending = run;
    await run;
  });
  server.requestTimeout = 20_000;
  server.listen(cfg.port, "127.0.0.1");
  server.on("error", () => { console.error("WhatsApp groups relay listener failed."); process.exit(1); });
  await connect();
  setInterval(() => void drain(), 5_000);
}

main().catch((err) => {
  console.error(`WhatsApp groups relay could not start: ${err?.message ?? "check the private config and the linked number"}`);
  process.exit(1);
});
