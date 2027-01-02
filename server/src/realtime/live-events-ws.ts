import { localAgentProcessBoundary } from "../middleware/local-agent-process-boundary.js";
import { localOperatorCredential } from "../middleware/local-operator-credential.js";
import { trustedWebSocketUpgradeOrigin } from "../middleware/board-mutation-guard.js";
import {
  LOCAL_OPERATOR_SOCKET_PARAM,
  LOCAL_OPERATOR_SOCKET_PROTOCOL,
} from "@greatstone/shared/local-operator-credential";
import { createHash } from "node:crypto";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import { createRequire } from "node:module";
import type { Duplex } from "node:stream";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { createLiveEventProjectFilter, liveEventViewerUserId } from "./live-event-project-filter.js";
import { agentApiKeys, agents, companyMemberships, instanceUserRoles } from "@greatstone/db";
import type { DeploymentMode } from "@greatstone/shared";
import type { BetterAuthSessionResult } from "../auth/better-auth.js";
import { logger } from "../middleware/logger.js";
import { subscribeCompanyLiveEvents } from "../services/live-events.js";
import { isTwoStepExemptEmail, isTwoStepSignInRequired } from "../auth/two-step-requirement.js";

interface WsSocket {
  readyState: number;
  ping(): void;
  send(data: string): void;
  terminate(): void;
  close(code?: number, reason?: string): void;
  on(event: "pong", listener: () => void): void;
  on(event: "close", listener: () => void): void;
  on(event: "error", listener: (err: Error) => void): void;
}

interface WsServer {
  clients: Set<WsSocket>;
  on(event: "connection", listener: (socket: WsSocket, req: IncomingMessage) => void): void;
  on(event: "close", listener: () => void): void;
  handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    callback: (ws: WsSocket) => void,
  ): void;
  emit(event: "connection", ws: WsSocket, req: IncomingMessage): boolean;
}

const require = createRequire(import.meta.url);
const { WebSocket, WebSocketServer } = require("ws") as {
  WebSocket: { OPEN: number };
  WebSocketServer: new (opts: {
    noServer: boolean;
    handleProtocols?: (protocols: Set<string>, req: IncomingMessage) => string | false;
  }) => WsServer;
};

interface UpgradeContext {
  companyId: string;
  actorType: "board" | "agent";
  actorId: string;
}

/** Cloud-proxied browser identity resolved from trusted x-paperclip-cloud-* headers. */
export interface CloudUpgradeActor {
  userId: string;
  /** Companies this actor may subscribe to (primary stack company + real memberships). */
  companyIds: string[];
}

interface IncomingMessageWithContext extends IncomingMessage {
  paperclipWebSocketHandled?: boolean;
  paperclipUpgradeContext?: UpgradeContext;
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function isWritableUpgradeSocket(socket: Duplex) {
  const maybeWritableState = socket as Duplex & { writable?: boolean; writableEnded?: boolean; writableDestroyed?: boolean };
  return !socket.destroyed && maybeWritableState.writable !== false && !maybeWritableState.writableEnded && !maybeWritableState.writableDestroyed;
}

function closeUpgradeSocket(socket: Duplex) {
  if (!socket.destroyed) {
    socket.destroy();
  }
}

function rejectUpgrade(socket: Duplex, statusLine: string, message: string) {
  const safe = message.replace(/[\r\n]+/g, " ").trim();
  if (!isWritableUpgradeSocket(socket)) {
    closeUpgradeSocket(socket);
    return;
  }

  try {
    socket.once("finish", () => closeUpgradeSocket(socket));
    socket.end(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${safe}`);
  } catch (err) {
    logger.warn({ err }, "failed to reject live websocket upgrade");
    closeUpgradeSocket(socket);
  }
}

function parseCompanyId(pathname: string) {
  const match = pathname.match(/^\/api\/companies\/([^/]+)\/events\/ws$/);
  if (!match) return null;

  try {
    return decodeURIComponent(match[1] ?? "");
  } catch {
    return null;
  }
}

function parseBearerToken(rawAuth: string | string[] | undefined) {
  const auth = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  if (!auth) return null;
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const token = auth.slice("bearer ".length).trim();
  return token.length > 0 ? token : null;
}

const OPERATOR_PROTOCOL_PREFIX = `${LOCAL_OPERATOR_SOCKET_PROTOCOL}.`;

function offeredProtocols(req: IncomingMessage): string[] {
  const raw = req.headers["sec-websocket-protocol"];
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return values.flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
}

/** The board page's operator token, offered as a `Sec-WebSocket-Protocol` entry rather than in the URL. */
function operatorTokenFromProtocols(req: IncomingMessage): string | null {
  const offered = offeredProtocols(req).find((value) => value.startsWith(OPERATOR_PROTOCOL_PREFIX));
  return offered ? offered.slice(OPERATOR_PROTOCOL_PREFIX.length) : null;
}

/** Selects a subprotocol for the handshake response without ever echoing the operator token. */
function selectProtocol(protocols: Set<string>): string | false {
  if (protocols.has(LOCAL_OPERATOR_SOCKET_PROTOCOL)) return LOCAL_OPERATOR_SOCKET_PROTOCOL;
  for (const protocol of protocols) {
    if (!protocol.startsWith(OPERATOR_PROTOCOL_PREFIX)) return protocol;
  }
  return false;
}

function headersFromIncomingMessage(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, raw] of Object.entries(req.headers)) {
    if (!raw) continue;
    if (Array.isArray(raw)) {
      for (const value of raw) headers.append(key, value);
      continue;
    }
    headers.set(key, raw);
  }
  return headers;
}

export async function authorizeUpgrade(
  db: Db,
  req: IncomingMessage,
  companyId: string,
  opts: {
    deploymentMode: DeploymentMode;
    resolveSessionFromHeaders?: (headers: Headers) => Promise<BetterAuthSessionResult | null>;
    resolveCloudActor?: (req: IncomingMessage) => Promise<CloudUpgradeActor | null>;
  },
): Promise<UpgradeContext | null> {
  const token = parseBearerToken(req.headers.authorization);

  // Browser board context has no bearer token in local_trusted and authenticated modes.
  if (!token) {
    if (opts.deploymentMode === "local_trusted") {
      const operator = localOperatorCredential();
      if (operator.required && !operator.hasBrowserToken(operatorTokenFromProtocols(req))) return null;
      if (!(await localAgentProcessBoundary().grantsImplicitBoard(req.socket))) return null;
      return {
        companyId,
        actorType: "board",
        actorId: "board",
      };
    }

    // Cloud-managed deployments authenticate proxied browsers with trusted
    // x-paperclip-cloud-* headers, never a local Better Auth session — the
    // session fallback below can only 403 them, which left the live-events
    // socket permanently unreachable behind the Cloud front door. A resolved
    // cloud actor is authoritative: authorize against its membership scope.
    // Absent/invalid cloud headers fall through to the session path, so
    // self-hosted behavior is unchanged.
    if (opts.resolveCloudActor) {
      const cloudActor = await opts.resolveCloudActor(req);
      if (cloudActor) {
        if (!cloudActor.companyIds.includes(companyId)) return null;
        return {
          companyId,
          actorType: "board",
          actorId: cloudActor.userId,
        };
      }
    }

    if (opts.deploymentMode !== "authenticated" || !opts.resolveSessionFromHeaders) {
      return null;
    }

    // A session cookie rides along on any cross-site upgrade, so the browser
    // Origin must be one the board mutation guard trusts (upstream #25885).
    if (!trustedWebSocketUpgradeOrigin(req)) return null;

    const session = await opts.resolveSessionFromHeaders(headersFromIncomingMessage(req));
    const userId = session?.user?.id;
    if (!userId) return null;
    // Same hold as the API: a password-only session sees nothing while an
    // admin requires two-step sign-in.
    if (
      session?.user?.twoFactorEnabled !== true &&
      !isTwoStepExemptEmail(session?.user?.email) &&
      (await isTwoStepSignInRequired(db))
    ) {
      return null;
    }

    const [roleRow, memberships] = await Promise.all([
      db
        .select({ id: instanceUserRoles.id })
        .from(instanceUserRoles)
        .where(and(eq(instanceUserRoles.userId, userId), eq(instanceUserRoles.role, "instance_admin")))
        .then((rows) => rows[0] ?? null),
      db
        .select({ companyId: companyMemberships.companyId })
        .from(companyMemberships)
        .where(
          and(
            eq(companyMemberships.principalType, "user"),
            eq(companyMemberships.principalId, userId),
            eq(companyMemberships.status, "active"),
          ),
        ),
    ]);

    const hasCompanyMembership = memberships.some((row) => row.companyId === companyId);
    if (!roleRow && !hasCompanyMembership) return null;

    return {
      companyId,
      actorType: "board",
      actorId: userId,
    };
  }

  const tokenHash = hashToken(token);
  const key = await db
    .select()
    .from(agentApiKeys)
    .where(and(eq(agentApiKeys.keyHash, tokenHash), isNull(agentApiKeys.revokedAt)))
    .then((rows) => rows[0] ?? null);

  if (!key || key.companyId !== companyId || !key.responsibleUserId?.trim()) {
    return null;
  }

  // Same holds as the HTTP agent-key path (middleware/auth.ts): a terminated
  // or pending-approval agent must not keep a live event stream.
  const agentRecord = await db
    .select({ companyId: agents.companyId, status: agents.status })
    .from(agents)
    .where(eq(agents.id, key.agentId))
    .then((rows) => rows[0] ?? null);
  if (
    !agentRecord
    || agentRecord.companyId !== companyId
    || agentRecord.status === "terminated"
    || agentRecord.status === "pending_approval"
  ) {
    return null;
  }

  await db
    .update(agentApiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(agentApiKeys.id, key.id));

  return {
    companyId,
    actorType: "agent",
    actorId: key.agentId,
  };
}

export function setupLiveEventsWebSocketServer(
  server: HttpServer,
  db: Db,
  opts: {
    deploymentMode: DeploymentMode;
    resolveSessionFromHeaders?: (headers: Headers) => Promise<BetterAuthSessionResult | null>;
    /**
     * Resolves a Cloud-proxied browser's identity from the trusted
     * x-paperclip-cloud-* headers on the upgrade request. Wired by managed
     * deployments; self-hosted instances leave it unset.
     */
    resolveCloudActor?: (req: IncomingMessage) => Promise<CloudUpgradeActor | null>;
  },
) {
  const wss = new WebSocketServer({ noServer: true, handleProtocols: selectProtocol });
  const cleanupByClient = new Map<WsSocket, () => void>();
  const aliveByClient = new Map<WsSocket, boolean>();

  const pingInterval = setInterval(() => {
    for (const socket of wss.clients) {
      if (!aliveByClient.get(socket)) {
        socket.terminate();
        continue;
      }
      aliveByClient.set(socket, false);
      socket.ping();
    }
  }, 30000);

  wss.on("connection", (socket: WsSocket, req: IncomingMessage) => {
    const context = (req as IncomingMessageWithContext).paperclipUpgradeContext;
    if (!context) {
      socket.close(1008, "missing context");
      return;
    }

    // Restricted projects (2 Jan 2027): a person not on a project gets no
    // events about it. Sends stay in order through one promise chain.
    const viewerReady = liveEventViewerUserId(db, context)
      .then((viewerUserId) => (viewerUserId ? createLiveEventProjectFilter(db, context.companyId, viewerUserId) : null))
      .catch((err: unknown) => {
        logger.warn({ err, companyId: context.companyId }, "live websocket viewer lookup failed");
        return "closed" as const;
      });
    let sendChain: Promise<void> = Promise.resolve();
    const unsubscribe = subscribeCompanyLiveEvents(context.companyId, (event) => {
      sendChain = sendChain
        .then(async () => {
          const filter = await viewerReady;
          if (filter === "closed") return;
          if (filter && !(await filter(event))) return;
          if (socket.readyState !== WebSocket.OPEN) return;
          socket.send(JSON.stringify(event));
        })
        .catch((err: unknown) => {
          // Fail closed: an event that can't be checked is not sent.
          logger.warn({ err, companyId: context.companyId }, "live websocket project filter failed");
        });
    });

    cleanupByClient.set(socket, unsubscribe);
    aliveByClient.set(socket, true);

    socket.on("pong", () => {
      aliveByClient.set(socket, true);
    });

    socket.on("close", () => {
      const cleanup = cleanupByClient.get(socket);
      if (cleanup) cleanup();
      cleanupByClient.delete(socket);
      aliveByClient.delete(socket);
    });

    socket.on("error", (err: Error) => {
      logger.warn({ err, companyId: context.companyId }, "live websocket client error");
    });
  });

  wss.on("close", () => {
    clearInterval(pingInterval);
  });

  server.on("upgrade", (req, socket, head) => {
    if ((req as IncomingMessageWithContext).paperclipWebSocketHandled) {
      return;
    }

    const logPath = req.url?.split("?")[0];
    const onRawSocketError = (err: Error) => {
      logger.warn({ err, path: logPath }, "live websocket upgrade socket error");
    };
    const cleanupRawSocketListeners = () => {
      socket.off("error", onRawSocketError);
      socket.off("close", cleanupRawSocketListeners);
    };

    socket.on("error", onRawSocketError);
    socket.once("close", cleanupRawSocketListeners);

    if (!req.url) {
      rejectUpgrade(socket, "400 Bad Request", "missing url");
      return;
    }

    const url = new URL(req.url, "http://localhost");
    const companyId = parseCompanyId(url.pathname);
    if (!companyId) {
      closeUpgradeSocket(socket);
      return;
    }

    if (url.searchParams.has("token") || url.searchParams.has(LOCAL_OPERATOR_SOCKET_PARAM)) {
      rejectUpgrade(socket, "400 Bad Request", "credentials are not accepted in the URL");
      return;
    }

    void authorizeUpgrade(db, req, companyId, {
      deploymentMode: opts.deploymentMode,
      resolveSessionFromHeaders: opts.resolveSessionFromHeaders,
      resolveCloudActor: opts.resolveCloudActor,
    })
      .then((context) => {
        if (!context) {
          rejectUpgrade(socket, "403 Forbidden", "forbidden");
          return;
        }

        if (!isWritableUpgradeSocket(socket)) {
          cleanupRawSocketListeners();
          return;
        }

        const reqWithContext = req as IncomingMessageWithContext;
        reqWithContext.paperclipUpgradeContext = context;

        cleanupRawSocketListeners();
        wss.handleUpgrade(req, socket, head, (ws: WsSocket) => {
          wss.emit("connection", ws, reqWithContext);
        });
      })
      .catch((err) => {
        logger.error({ err, path: logPath }, "failed websocket upgrade authorization");
        rejectUpgrade(socket, "500 Internal Server Error", "upgrade failed");
      });
  });

  return wss;
}
