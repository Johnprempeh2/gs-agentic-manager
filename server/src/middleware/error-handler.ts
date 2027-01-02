import type { Request, Response, NextFunction } from "express";
import type { Db } from "@greatstone/db";
import { ZodError } from "zod";
import { HttpError } from "../errors.js";
import { trackErrorHandlerCrash } from "@greatstone/shared/telemetry";
import { getTelemetryClient } from "../telemetry.js";
import { captureException } from "../sentry.js";
import { COMPANY_IMPORT_API_PATH } from "../routes/company-import-paths.js";
import { logger } from "./logger.js";
import { isSecretSensitiveHttpRequest } from "./http-log-policy.js";
import {
  collectSensitiveStringValues,
  redactSensitiveValueOccurrences,
} from "./redact-sensitive.js";
import { recordResponsibleUserDenialOnActiveRun } from "../services/responsible-user-denial-run-outcomes.js";
import { ToolGatewayHttpError } from "../services/tool-gateway.js";

export interface ErrorContext {
  error: {
    message: string;
    stack?: string;
    name?: string;
    details?: unknown;
    raw?: unknown;
  };
  method: string;
  url: string;
  reqBody?: unknown;
  reqParams?: unknown;
  reqQuery?: unknown;
}

function isRedactedSkillPolicyDenial(details: Record<string, unknown> | null) {
  return details?.code === "skill_policy_denied";
}

function readZodIssues(err: unknown): unknown[] | null {
  if (err instanceof ZodError) return err.issues;
  if (
    !err ||
    typeof err !== "object" ||
    (err as { name?: unknown }).name !== "ZodError"
  )
    return null;
  const issues = (err as { issues?: unknown }).issues;
  return Array.isArray(issues) ? issues : null;
}

const MAX_LOGGED_ZOD_ISSUES = 20;
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

/**
 * Why a request failed validation, for the log line: path and code only. An
 * issue's message can quote the input, and a record's key is input too, so a
 * path segment that is not a plain field name is masked (GRE-10669).
 */
function loggableZodIssues(issues: unknown[]) {
  return issues.slice(0, MAX_LOGGED_ZOD_ISSUES).map((issue) => {
    const { path, code } = (issue ?? {}) as { path?: unknown; code?: unknown };
    const segments = Array.isArray(path) ? path : [];
    return {
      path: segments
        .map((segment) =>
          typeof segment === "number" || FIELD_NAME.test(String(segment)) ? String(segment) : "[key]",
        )
        .join("."),
      code: typeof code === "string" ? code : "unknown",
    };
  });
}

function attachErrorContext(
  req: Request,
  res: Response,
  payload: ErrorContext["error"],
  rawError?: Error,
) {
  (res as any).__errorContext = {
    error: payload,
    method: req.method,
    url: req.originalUrl,
    reqBody: req.body,
    reqParams: req.params,
    reqQuery: req.query,
  } satisfies ErrorContext;
  if (rawError) {
    (res as any).err = rawError;
  }
}

function sanitizeSecretSensitiveError(req: Request, error: Error): Error {
  if (!isSecretSensitiveHttpRequest(req.method, req.originalUrl)) return error;
  const sanitized = new Error("Secret-sensitive request failed");
  // Both `name` and `message` are attacker/provider-controlled properties on
  // JavaScript errors. Do not preserve either on a credential-bearing route.
  sanitized.name = "Error";
  return sanitized;
}

function sanitizeSecretSensitiveResponse(
  req: Request,
  value: unknown,
): unknown {
  if (!isSecretSensitiveHttpRequest(req.method, req.originalUrl)) return value;
  return redactSensitiveValueOccurrences(
    value,
    collectSensitiveStringValues(req.body),
  );
}

/** Report a server-side crash to every error sink. */
function reportCrash(error: Error): void {
  const tc = getTelemetryClient();
  if (tc) trackErrorHandlerCrash(tc, { errorCode: error.name });
  captureException(error);
}

function getPaperclipDb(req: Request): Db | null {
  const locals = req.app?.locals as { paperclipDb?: Db; db?: Db } | undefined;
  return locals?.paperclipDb ?? locals?.db ?? null;
}

function recordResponsibleUserDenialFromHttpError(
  req: Request,
  details: Record<string, unknown> | null,
) {
  if (req.actor?.type !== "agent") return;
  const db = getPaperclipDb(req);
  if (!db) return;

  void recordResponsibleUserDenialOnActiveRun(db, {
    runId: req.actor.runId ?? null,
    agentId: req.actor.agentId ?? null,
    companyId: req.actor.companyId ?? null,
    code: details?.code,
  }).catch((recordErr) => {
    logger.warn(
      {
        err: recordErr,
        runId: req.actor?.runId ?? null,
        agentId:
          req.actor?.type === "agent" ? (req.actor.agentId ?? null) : null,
      },
      "failed to record responsible-user denial on heartbeat run",
    );
  });
}

/** GRE-601: a `Missing permission: <key>` refusal to an agent opens a Grant / Deny item. */
function recordMissingPermissionRefusal(req: Request, err: HttpError) {
  if (err.status !== 403 || req.actor?.type !== "agent") return;
  if (!err.message.startsWith("Missing permission: ")) return;
  const agentId = req.actor.agentId ?? null;
  const companyId = req.actor.companyId ?? null;
  const runId = req.actor.runId ?? null;
  const db = getPaperclipDb(req);
  if (!agentId || !companyId || !db) return;

  // Loaded lazily: the service pulls in the issue service, which the error
  // handler must not import at startup.
  void import("../services/permission-grant-requests.js")
    .then(({ parseMissingPermissionKey, permissionGrantRequestService }) => {
      const permissionKey = parseMissingPermissionKey(err.message);
      if (!permissionKey) return null;
      return permissionGrantRequestService(db).recordRefusal({ companyId, agentId, permissionKey, runId });
    })
    .catch((recordErr) => {
      logger.warn(
        { err: recordErr, agentId, companyId, message: err.message },
        "failed to open permission grant request after refusal",
      );
    });
}

/**
 * The tool gateway rejects requests with its own error type. A route that lets
 * one reach this handler (such as approving a tool review from a task card)
 * would otherwise turn an expected rejection, for example a 409 asking for a
 * new review, into a 500 crash report. Gateway server failures stay on the
 * crash path so their provider text is not exposed.
 */
function clientToolGatewayErrorAsHttpError(err: unknown): unknown {
  if (!(err instanceof ToolGatewayHttpError) || err.status < 400 || err.status >= 500) return err;
  const mapped = new HttpError(err.status, err.message, { ...err.details, code: err.reasonCode });
  mapped.stack = err.stack;
  return mapped;
}

export function errorHandler(
  thrown: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
) {
  const err = clientToolGatewayErrorAsHttpError(thrown);
  if (err instanceof HttpError) {
    const details =
      err.details &&
      typeof err.details === "object" &&
      !Array.isArray(err.details)
        ? (err.details as Record<string, unknown>)
        : null;
    const redactedSkillPolicyDenial = isRedactedSkillPolicyDenial(details);
    const workspaceRepairPreconditionFailure =
      details?.code === "workspace_repair_precondition_failed";
    // Its code and remediation are already top-level; repeating them only lengthens agent context.
    const boardAccessDenial = details?.code === "board_access_required";
    const structuredConnectionError = new Set([
      "user_authorization_required",
      "organization_authorization_required",
      "grant_audience_denied",
      "grant_revoked",
      "needs_reauthorization",
      "installation_required",
      "connection_not_installed",
      "subject_not_permitted",
      "standing_delegation_required",
      "grant_owner_membership_inactive",
    ]).has(typeof details?.code === "string" ? details.code : "");
    const responseDetailsValue = sanitizeSecretSensitiveResponse(
      req,
      err.details,
    );
    const responseDetails =
      responseDetailsValue &&
      typeof responseDetailsValue === "object" &&
      !Array.isArray(responseDetailsValue)
        ? (responseDetailsValue as Record<string, unknown>)
        : null;
    recordResponsibleUserDenialFromHttpError(req, details);
    recordMissingPermissionRefusal(req, err);
    if (err.status >= 500) {
      const reportableError = sanitizeSecretSensitiveError(req, err);
      attachErrorContext(
        req,
        res,
        isSecretSensitiveHttpRequest(req.method, req.originalUrl)
          ? { message: reportableError.message, name: reportableError.name }
          : {
              message: err.message,
              stack: err.stack,
              name: err.name,
              details: err.details,
            },
        reportableError,
      );
      reportCrash(reportableError);
    }
    const secretSensitiveServerError =
      err.status >= 500 &&
      isSecretSensitiveHttpRequest(req.method, req.originalUrl);
    res.status(err.status).json(
      secretSensitiveServerError
        ? { error: "Internal server error" }
        : {
            error: sanitizeSecretSensitiveResponse(req, err.message),
            ...(typeof responseDetails?.code === "string"
              ? { code: responseDetails.code }
              : {}),
            ...(responseDetails?.code === "not_entitled" &&
            typeof responseDetails.feature === "string"
              ? { feature: responseDetails.feature }
              : {}),
            ...(redactedSkillPolicyDenial &&
            typeof responseDetails?.reason === "string"
              ? { reason: responseDetails.reason }
              : {}),
            ...(workspaceRepairPreconditionFailure &&
            typeof responseDetails?.reason === "string"
              ? { reason: responseDetails.reason }
              : {}),
            ...(workspaceRepairPreconditionFailure &&
            typeof responseDetails?.repairPhase === "string"
              ? { repairPhase: responseDetails.repairPhase }
              : {}),
            ...(typeof responseDetails?.remediation === "string" ||
            (structuredConnectionError &&
              responseDetails?.remediation &&
              typeof responseDetails.remediation === "object")
              ? { remediation: responseDetails.remediation }
              : {}),
            ...(structuredConnectionError && responseDetails?.connection
              ? { connection: responseDetails.connection }
              : {}),
            ...(structuredConnectionError && responseDetails?.subject
              ? { subject: responseDetails.subject }
              : {}),
            ...(structuredConnectionError &&
            typeof responseDetails?.grantId === "string"
              ? { grantId: responseDetails.grantId }
              : {}),
            ...(!redactedSkillPolicyDenial &&
            !workspaceRepairPreconditionFailure &&
            !boardAccessDenial &&
            responseDetailsValue
              ? { details: responseDetailsValue }
              : {}),
          },
    );
    return;
  }

  const zodIssues = readZodIssues(err);
  if (zodIssues) {
    (res as any).__validationIssues = loggableZodIssues(zodIssues);
    res.status(400).json({
      error: "Validation error",
      details: sanitizeSecretSensitiveResponse(req, zodIssues),
    });
    return;
  }

  // Only body-parser's malformed-JSON errors are client input failures.
  // Parser messages can quote request bytes; return a constant response and
  // keep the raw error out of crash reporting and HTTP error context.
  if (
    err instanceof SyntaxError &&
    "status" in err && err.status === 400 &&
    "type" in err && err.type === "entity.parse.failed"
  ) {
    res.status(400).json({ error: "Invalid JSON body" });
    return;
  }

  const rootError = err instanceof Error ? err : new Error(String(err));

  // The client tore down the connection mid-request (closed tab, dropped
  // mobile network, cancelled upload): Node surfaces it as `Error: aborted`
  // with ECONNRESET. There is no server fault to report and nobody left to
  // answer, so skip the error sinks and just close out the response.
  if (
    rootError.message === "aborted" &&
    (rootError as NodeJS.ErrnoException).code === "ECONNRESET"
  ) {
    if (!res.headersSent) res.status(499);
    res.end();
    return;
  }

  if (isMalformedMultipartBody(rootError, req)) {
    logger.warn(
      { method: req.method, route: req.route?.path, contentLength: req.headers["content-length"], reason: rootError.message },
      "Rejected a malformed multipart request body",
    );
    if (!res.headersSent) {
      res.status(400).json({ error: "Malformed multipart body" });
    } else {
      res.end();
    }
    return;
  }

  const reportableError = sanitizeSecretSensitiveError(req, rootError);
  attachErrorContext(
    req,
    res,
    isSecretSensitiveHttpRequest(req.method, req.originalUrl)
      ? { message: reportableError.message, name: reportableError.name }
      : err instanceof Error
        ? { message: err.message, stack: err.stack, name: err.name }
        : {
            message: String(err),
            raw: err,
            stack: rootError.stack,
            name: rootError.name,
          },
    reportableError,
  );

  reportCrash(reportableError);

  res.status(500).json({
    error: "Internal server error",
    ...(shouldExposeTrustedCloudTenantImportError(req)
      ? { message: rootError.message }
      : {}),
  });
}

const MALFORMED_MULTIPART_BODY_MESSAGES = new Set([
  "Unexpected end of form",
  "Unexpected end of file",
  "Malformed part header",
  "Multipart: Boundary not found",
  "Malformed content type",
]);

function isMalformedMultipartBody(error: Error, req: Request) {
  return (
    error.name === "Error" &&
    MALFORMED_MULTIPART_BODY_MESSAGES.has(error.message) &&
    (error as NodeJS.ErrnoException).code === undefined &&
    /^multipart\/form-data\b/i.test(req.headers["content-type"] ?? "")
  );
}

function shouldExposeTrustedCloudTenantImportError(req: Request) {
  return (
    req.actor?.source === "cloud_tenant" &&
    req.method === "POST" &&
    req.originalUrl.split("?")[0] === COMPANY_IMPORT_API_PATH
  );
}
