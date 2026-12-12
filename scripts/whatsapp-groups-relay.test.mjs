import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("groups relay passes only linked groups to GSAM and sends each chat message once", { timeout: 15_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "gsam-wa-groups-"));
  const session = join(dir, "session");
  const bridge = join(dir, "bridge");
  const pkg = join(bridge, "node_modules", "@whiskeysockets", "baileys");
  const events = join(dir, "events.jsonl");
  const boot = join(dir, "mock-fetch.mjs");
  const configPath = join(dir, "private.json");
  const bot = "447700900111";
  const linked = "120363025555555555@g.us";
  const ingressKey = "1".repeat(64);
  const replyKey = "2".repeat(64);
  const ingressUrl = "https://gsam.example-tail.ts.net/api/private-chat/whatsapp-groups/messages";
  const errors = [];
  const records = () => readFileSync(events, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
  const waitFor = async (check) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const value = await check();
      if (value) return value;
      await setTimeout(25);
    }
    throw new Error(`The relay fixture did not reach the expected state. ${errors.join("")}`);
  };
  const log = `import { appendFileSync } from "node:fs";
    const record = (event) => appendFileSync(${JSON.stringify(events)}, JSON.stringify(event) + "\\n");`;

  mkdirSync(session, { mode: 0o700 });
  mkdirSync(pkg, { recursive: true });
  writeFileSync(events, "");
  writeFileSync(join(session, "creds.json"), "{}");
  writeFileSync(join(bridge, "package.json"), '{"type":"module"}');
  writeFileSync(join(pkg, "package.json"), '{"type":"module","main":"index.js"}');
  writeFileSync(join(pkg, "index.js"), `${log}
    import { EventEmitter } from "node:events";
    const id = "${bot}@s.whatsapp.net";
    export const DisconnectReason = { loggedOut: 401 };
    export const jidNormalizedUser = (jid) => jid;
    export async function useMultiFileAuthState() { return { state: { creds: { me: { id } } }, saveCreds() {} }; }
    export function makeWASocket() {
      const ev = new EventEmitter();
      setImmediate(() => {
        ev.emit("connection.update", { connection: "open" });
        const fake = (remoteJid, id, extra = {}) => ({ key: { remoteJid, id, participant: "233201234567@s.whatsapp.net", ...extra }, pushName: "Kofi", message: { conversation: "Morning all" } });
        ev.emit("messages.upsert", { type: "notify", messages: [
          fake("${linked}", "LINKED"), fake("120363000000000000@g.us", "OTHER_GROUP"), fake("233201234567@s.whatsapp.net", "DIRECT"),
          fake("${linked}", "MINE", { fromMe: true }), fake("${linked}", "LINKED"),
        ] });
      });
      return { ev, user: { id }, end() {}, async sendMessage(jid, message, options) {
        record({ kind: "send", jid, messageId: options.messageId, text: message.text });
        return { key: { id: options.messageId } };
      } };
    }`);
  writeFileSync(boot, `${log}
    globalThis.fetch = async (url, options) => {
      if (String(url) !== ${JSON.stringify(ingressUrl)} || options.headers.authorization !== "Bearer ${ingressKey}")
        throw new Error("Unexpected request");
      record({ ...JSON.parse(options.body), kind: "inbound" });
      return new Response(null, { status: 204 });
    };`);
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  writeFileSync(configPath, JSON.stringify({
    ingressUrl, ingressKey, replyKey, bot, port, groups: [linked],
    sessionDirectory: session, bridgeDirectory: bridge,
  }), { mode: 0o600 });
  const entry = join(dirname(fileURLToPath(import.meta.url)), "whatsapp-groups-relay.mjs");
  const child = spawn(process.execPath, ["--import", boot, entry], {
    env: { ...process.env, GSAM_WHATSAPP_GROUPS_RELAY_CONFIG_FILE: configPath }, stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr.on("data", (data) => errors.push(data.toString()));
  const post = (body, key = replyKey) => fetch(`http://127.0.0.1:${port}/v1/whatsapp-groups/messages`, {
    method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  const payload = { id: "c0ffee00-0000-4000-8000-000000000001", bot, group: linked, text: "*John*: Morning Kofi" };

  try {
    await waitFor(() => records().some((event) => event.kind === "inbound"));
    await setTimeout(100);
    assert.deepEqual(records().filter((event) => event.kind === "inbound"), [
      { id: "LINKED", bot, group: linked, from: "233201234567", name: "Kofi", text: "Morning all", kind: "inbound" },
    ]);
    const ready = await waitFor(async () => {
      const response = await post(payload);
      return response?.ok ? response.json() : null;
    });
    assert.equal((await post(payload, ingressKey)).status, 401);
    assert.equal((await post({ ...payload, group: "120363000000000000@g.us" })).status, 400);
    assert.deepEqual(await (await post(payload)).json(), ready);
    assert.equal((await post({ ...payload, text: "Something else" })).status, 409);
    assert.deepEqual(records().filter((event) => event.kind === "send").map((event) => [event.jid, event.text]), [[linked, "*John*: Morning Kofi"]]);
  } finally {
    if (child.exitCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
