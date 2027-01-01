import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect, type ClientHttp2Session } from "node:http2";
import path from "node:path";
import { resolveDefaultSecretsKeyFilePath } from "../home-paths.js";
import type { PushSender } from "./push-notifications.js";
import type { PushSendResult } from "./web-push.js";

/**
 * Apple push (APNs) for the native iPhone app, with no dependency: HTTP/2 and
 * an ES256 provider token. An iPhone is stored as a push subscription whose
 * endpoint is `apns://<production|sandbox>/<device token>`, so every message
 * that reaches a browser also reaches the app through the same `deliver`.
 *
 * Configured by the operator (off until set):
 * - GSAM_APNS_KEY_ID, GSAM_APNS_TEAM_ID: from the Apple developer portal key
 * - GSAM_APNS_KEY_FILE: the .p8 file (default `<instance>/secrets/apns-key.p8`)
 * - GSAM_APNS_TOPIC: the app's bundle id (default com.greatstone.gsam)
 *
 * Or, with no restart of a long-running server (whose environment a hot
 * release keeps), `<instance>/secrets/apns.json`: `{ "keyId", "teamId", "topic"? }`.
 * The environment wins when both are set.
 */

export const APNS_SCHEME = "apns:";
const HOSTS = { production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" } as const;
export type ApnsEnvironment = keyof typeof HOSTS;

export function apnsEndpoint(environment: ApnsEnvironment, deviceToken: string) {
  return `apns://${environment}/${deviceToken.toLowerCase()}`;
}

export function parseApnsEndpoint(endpoint: string): { environment: ApnsEnvironment; deviceToken: string } | null {
  const match = /^apns:\/\/(production|sandbox)\/([0-9a-f]{32,200})$/.exec(endpoint);
  return match ? { environment: match[1] as ApnsEnvironment, deviceToken: match[2]! } : null;
}

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  topic: string;
  key: KeyObject;
}

function readSettingsFile(file: string): { keyId?: string; teamId?: string; topic?: string } {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function loadApnsConfig(env: NodeJS.ProcessEnv = process.env, secretsDir = path.dirname(resolveDefaultSecretsKeyFilePath())): ApnsConfig | null {
  const saved = readSettingsFile(path.join(secretsDir, "apns.json"));
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const keyId = env.GSAM_APNS_KEY_ID?.trim() || text(saved.keyId);
  const teamId = env.GSAM_APNS_TEAM_ID?.trim() || text(saved.teamId);
  if (!keyId || !teamId) return null;
  const file = env.GSAM_APNS_KEY_FILE?.trim() || path.join(secretsDir, "apns-key.p8");
  const topic = env.GSAM_APNS_TOPIC?.trim() || text(saved.topic) || "com.greatstone.gsam";
  return { keyId, teamId, topic, key: createPrivateKey(readFileSync(file, "utf8")) };
}

/** Whether the operator set an APNs key the server can read. */
export function apnsConfigured(env: NodeJS.ProcessEnv = process.env) {
  try {
    return loadApnsConfig(env) !== null;
  } catch {
    return false;
  }
}

/** The provider token; Apple wants it refreshed between 20 and 60 minutes. */
export function apnsProviderToken(config: ApnsConfig, nowSeconds: number) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "ES256", kid: config.keyId })}.${part({ iss: config.teamId, iat: nowSeconds })}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key: config.key, dsaEncoding: "ieee-p1363" });
  return `${unsigned}.${signature.toString("base64url")}`;
}

export interface ApnsMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
  badge?: number;
  companyId?: string;
  /** Set for a push about one decision card. */
  cardId?: string;
  /** Who wrote a chat message, so the phone can show their face and name. */
  sender?: PushSender;
  /** The agent it is about: its picture, and "Try again" when it stopped. */
  agent?: { id: string; name: string; pictureUrl?: string };
  /** `also` wakes the app as well as showing the push; `only` shows nothing. */
  wake?: "also" | "only";
}

/** The app's notification categories, which give the long-press actions. */
export const APNS_CATEGORY_AGENT_MESSAGE = "GSAM_AGENT_MESSAGE";
export const APNS_CATEGORY_DECISION = "GSAM_DECISION";
export const APNS_CATEGORY_AGENT_STUCK = "GSAM_AGENT_STUCK";
const CHAT_TAG = "chat:";
const STUCK_TAG = "stuck-agent:";

/**
 * What the phone gets. `url` and `companyId` let the app open the right screen.
 * A chat message (tag `chat:<issueId>`) gets the reply category and `issueId`;
 * one decision card gets the decision category, `cardId` and `companyId`;
 * one stuck agent gets its own category, `agentId`, `agentName` and `companyId`.
 * A chat message is `mutable-content`, so the app's notification service
 * extension can show the sender (`senderName`, `senderAgentId` or
 * `senderUserId`, `senderAvatarUrl`, `senderPhotoUrl`, `senderGroup`) as an
 * iMessage-style communication notification. Apps before build 233 read only
 * the agent's name, id and gem.
 */
export function apnsPayload(message: ApnsMessage) {
  if (message.wake === "only") return { aps: { "content-available": 1 } };
  const issueId = message.tag.startsWith(CHAT_TAG) ? message.tag.slice(CHAT_TAG.length) : "";
  const decision = Boolean(message.cardId && message.companyId);
  const category = decision ? APNS_CATEGORY_DECISION : issueId ? APNS_CATEGORY_AGENT_MESSAGE : message.agent && message.tag.startsWith(STUCK_TAG) ? APNS_CATEGORY_AGENT_STUCK : null;
  return {
    aps: {
      alert: { title: message.title, body: message.body },
      sound: "default",
      "thread-id": message.tag,
      // What a Focus filter in the iPhone app sorts by (`AlertKind`).
      "filter-criteria": issueId ? "message" : message.cardId || message.tag === "decisions" ? "decision" : "update",
      ...(message.badge === undefined ? {} : { badge: message.badge }),
      ...(category ? { category } : {}),
      // The app puts the sender's or the agent's picture on it.
      ...(category === APNS_CATEGORY_AGENT_MESSAGE || (!decision && message.agent?.pictureUrl) ? { "mutable-content": 1 } : {}),
      // A decision or a finished plan also wakes the iPhone app in the background,
      // so its Live Activity, widgets and badge catch up at once (iOS build 47).
      ...(decision || message.wake ? { "content-available": 1 } : {}),
    },
    url: message.url,
    ...(message.companyId ? { companyId: message.companyId } : {}),
    ...(decision ? { cardId: message.cardId } : issueId ? { issueId } : message.agent ? {
      agentId: message.agent.id,
      agentName: message.agent.name,
      ...(message.agent.pictureUrl ? { agentPictureUrl: message.agent.pictureUrl } : {}),
    } : {}),
    ...(!decision && issueId && message.sender
      ? {
        senderName: message.sender.name,
        ...(message.sender.agentId ? { senderAgentId: message.sender.agentId } : {}),
        ...(message.sender.userId ? { senderUserId: message.sender.userId } : {}),
        ...(message.sender.avatarUrl ? { senderAvatarUrl: message.sender.avatarUrl } : {}),
        ...(message.sender.photoUrl ? { senderPhotoUrl: message.sender.photoUrl } : {}),
        ...(message.sender.group ? { senderGroup: message.sender.group } : {}),
      }
      : {}),
  };
}

type Post = (environment: ApnsEnvironment, deviceToken: string, headers: Record<string, string>, body: string) => Promise<{ status: number; reason?: string }>;

/** One HTTP/2 connection per environment, reopened when it drops. */
function http2Post(): Post {
  const sessions = new Map<ApnsEnvironment, ClientHttp2Session>();
  const session = (environment: ApnsEnvironment) => {
    const existing = sessions.get(environment);
    if (existing && !existing.closed && !existing.destroyed) return existing;
    const created = connect(HOSTS[environment]);
    created.on("error", () => sessions.delete(environment));
    created.on("close", () => sessions.delete(environment));
    created.unref();
    sessions.set(environment, created);
    return created;
  };
  return (environment, deviceToken, headers, body) =>
    new Promise((resolve, reject) => {
      const request = session(environment).request({ ":method": "POST", ":path": `/3/device/${deviceToken}`, ...headers });
      let status = 0;
      let text = "";
      request.setEncoding("utf8");
      request.setTimeout(10_000, () => request.close());
      request.on("response", (response) => { status = Number(response[":status"]); });
      request.on("data", (chunk: string) => { text += chunk; });
      request.on("end", () => {
        let reason: string | undefined;
        try { reason = text ? (JSON.parse(text) as { reason?: string }).reason : undefined; } catch { /* not JSON */ }
        resolve({ status, reason });
      });
      request.on("error", reject);
      request.end(body);
    });
}

export function apnsSender(options: { config?: () => ApnsConfig | null; post?: Post; now?: () => number } = {}) {
  let cached: { config: ApnsConfig | null } | null = null;
  const config = options.config ?? (() => (cached ??= { config: loadApnsConfig() }).config);
  const post = options.post ?? http2Post();
  const now = options.now ?? (() => Date.now());
  let token: { value: string; at: number } | null = null;

  return async (endpoint: string, message: ApnsMessage): Promise<PushSendResult> => {
    const target = parseApnsEndpoint(endpoint);
    const settings = config();
    // Not configured yet: keep the phone registered, send nothing.
    if (!target || !settings) return { ok: false, status: 0, gone: false };
    if (!token || now() - token.at > 40 * 60_000) token = { value: apnsProviderToken(settings, Math.floor(now() / 1000)), at: now() };
    const { status, reason } = await post(target.environment, target.deviceToken, {
      authorization: `bearer ${token.value}`,
      "apns-topic": settings.topic,
      // Apple refuses a silent push sent as an alert, or at top priority.
      "apns-push-type": message.wake === "only" ? "background" : "alert",
      "apns-priority": message.wake === "only" ? "5" : "10",
      "apns-collapse-id": message.tag.slice(0, 64),
    }, JSON.stringify(apnsPayload(message)));
    if (status === 200) return { ok: true, status };
    if (status === 403 && reason === "ExpiredProviderToken") token = null;
    // 410: the app was removed. BadDeviceToken: a token from the other environment.
    return { ok: false, status, gone: status === 410 || reason === "BadDeviceToken" || reason === "Unregistered" };
  };
}
