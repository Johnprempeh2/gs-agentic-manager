import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import type { Db } from "@greatstone/db";
import { agents, heartbeatRuns, issues, projects } from "@greatstone/db";
import { DEFAULT_TRUST_PRESET, isUuidLike } from "@greatstone/shared";
import { forbidden } from "../errors.js";
import { readObject } from "../lib/objects.js";
import { resolveCoreTrustPreset, type TrustPresetResolution } from "../services/trust-preset-resolver.js";

export const LOW_TRUST_CONTROL_PLANE_DENIED_CODE = "low_trust_control_plane_denied";

const STANDARD_TRUST: TrustPresetResolution = {
  kind: "standard",
  preset: DEFAULT_TRUST_PRESET,
  boundary: null,
  sourcePresets: {},
};

const requestTrustCache = new WeakMap<Request, Map<string, Promise<TrustPresetResolution>>>();

function readRunIssueId(context: Record<string, unknown> | null) {
  const directIssueId = context?.issueId;
  if (typeof directIssueId === "string" && isUuidLike(directIssueId)) return directIssueId;
  const nestedIssueId = readObject(context?.paperclipIssue)?.id;
  return typeof nestedIssueId === "string" && isUuidLike(nestedIssueId) ? nestedIssueId : null;
}

function deniedTrust(detail: string): TrustPresetResolution {
  return { kind: "denied", reason: "invalid_authorization_policy", source: "agent", detail, sourcePresets: {} };
}

async function computeAgentRequestTrust(db: Db, req: Request, companyId: string): Promise<TrustPresetResolution> {
  const actor = req.actor;
  if (actor.type !== "agent") return STANDARD_TRUST;
  // An agent credential we cannot tie to an agent row fails closed.
  if (!actor.agentId || !isUuidLike(actor.agentId)) return deniedTrust("Agent identity is missing.");

  const runId = actor.runId && isUuidLike(actor.runId) ? actor.runId : null;
  const [agent, run] = await Promise.all([
    db
      .select({ companyId: agents.companyId, permissions: agents.permissions })
      .from(agents)
      .where(eq(agents.id, actor.agentId))
      .then((rows) => rows[0] ?? null),
    runId
      ? db
          .select({ contextSnapshot: heartbeatRuns.contextSnapshot })
          .from(heartbeatRuns)
          .where(and(
            eq(heartbeatRuns.id, runId),
            eq(heartbeatRuns.companyId, companyId),
            eq(heartbeatRuns.agentId, actor.agentId),
          ))
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
  ]);
  if (!agent || agent.companyId !== companyId) return deniedTrust("Agent does not belong to this company.");

  const runContext = readObject(run?.contextSnapshot);
  const runExecutionPolicy = readObject(runContext?.executionPolicy);
  const runIssueId = readRunIssueId(runContext);
  const runIssue = runIssueId
    ? await db
        .select({
          companyId: issues.companyId,
          projectId: issues.projectId,
          executionPolicy: issues.executionPolicy,
          projectExecutionWorkspacePolicy: projects.executionWorkspacePolicy,
        })
        .from(issues)
        .leftJoin(projects, and(eq(projects.id, issues.projectId), eq(projects.companyId, issues.companyId)))
        .where(and(eq(issues.id, runIssueId), eq(issues.companyId, companyId)))
        .then((rows) => rows[0] ?? null)
    : null;

  return resolveCoreTrustPreset({
    companyId,
    agent,
    project: runIssue?.projectId
      ? { companyId, executionWorkspacePolicy: runIssue.projectExecutionWorkspacePolicy }
      : null,
    issue: runIssue ? { companyId, executionPolicy: runIssue.executionPolicy } : null,
    run: runExecutionPolicy ? { companyId, executionPolicy: runExecutionPolicy } : null,
  });
}

/**
 * The trust of the caller, not of the thing it touches (upstream #27098): the
 * agent's own policy, its run's policy, and the run's task and project, merged
 * by `resolveCoreTrustPreset`. Board users and other non-agent callers are
 * standard. Resolved once per request and company.
 */
export function resolveAgentRequestTrust(db: Db, req: Request, companyId: string): Promise<TrustPresetResolution> {
  if (req.actor.type !== "agent") return Promise.resolve(STANDARD_TRUST);
  let byCompany = requestTrustCache.get(req);
  if (!byCompany) {
    byCompany = new Map();
    requestTrustCache.set(req, byCompany);
  }
  let cached = byCompany.get(companyId);
  if (!cached) {
    cached = computeAgentRequestTrust(db, req, companyId);
    byCompany.set(companyId, cached);
  }
  return cached;
}

/**
 * Company structure (projects, goals, folders) is not inside any low-trust
 * boundary: a boundary names projects and tasks to work in, not to reshape.
 * So only a standard-trust caller may change it; `low_trust_review` and a
 * denied (broken) policy both get 403.
 */
export async function assertStandardTrustForControlPlaneWrite(
  db: Db,
  req: Request,
  companyId: string,
  what: "projects" | "goals" | "folders",
) {
  if (req.actor.type !== "agent") return;
  const trust = await resolveAgentRequestTrust(db, req, companyId);
  if (trust.kind === "standard") return;
  throw forbidden(`Low-trust agents cannot create, change or delete ${what}`, {
    code: LOW_TRUST_CONTROL_PLANE_DENIED_CODE,
    trust: trust.kind,
    remediation: `This run is low trust, so it cannot change company ${what}. Do not retry with another route. Say on your task what should change and who should do it.`,
  });
}
