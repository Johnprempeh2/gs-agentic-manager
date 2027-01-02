import { and, eq, inArray, sql } from "drizzle-orm";
import { type Db, companyMemberships, executionWorkspaces, heartbeatRuns, instanceUserRoles, issues } from "@greatstone/db";
import type { LiveEvent } from "@greatstone/shared";
import {
  AGENTS_NEED_PROJECT_ACCESS,
  bypassesProjectRestrictions,
  hiddenProjectIdsFor,
  type ProjectViewerInput,
} from "../services/project-access.js";

/**
 * Live events and restricted projects (2 Jan 2027). Every company event goes
 * to every signed-in member's socket, and some carry a task title or a piece
 * of a comment. For a person who is not on a restricted project, drop the
 * events about it, its tasks and the agent runs on those tasks. An agent
 * socket gets only the projects the agent works on (same switch as the API).
 * Leadership, the local board and instance admins see every event.
 */

const HIDDEN_TTL_MS = 10_000;
const LOOKUP_CACHE_LIMIT = 2_000;

type Lookup = Map<string, string | null>;

function remember(cache: Lookup, key: string, value: string | null) {
  if (cache.size >= LOOKUP_CACHE_LIMIT) cache.clear();
  cache.set(key, value);
}

function stringField(record: unknown, key: string): string | null {
  if (!record || typeof record !== "object") return null;
  const value = (record as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The project, task and run an event names, wherever the publisher put them. */
export function liveEventSubjects(event: LiveEvent): {
  projectIds: string[];
  issueIds: string[];
  runIds: string[];
  workspaceIds: string[];
} {
  const payload = event.payload ?? {};
  const details = (payload as Record<string, unknown>).details;
  const projectIds = new Set<string>();
  const issueIds = new Set<string>();
  const runIds = new Set<string>();
  const workspaceIds = new Set<string>();
  for (const source of [payload, details]) {
    const projectId = stringField(source, "projectId");
    if (projectId) projectIds.add(projectId);
    for (const key of ["issueId", "sourceIssueId"]) {
      const issueId = stringField(source, key);
      if (issueId) issueIds.add(issueId);
    }
    const workspaceId = stringField(source, "executionWorkspaceId");
    if (workspaceId) workspaceIds.add(workspaceId);
    const runId = stringField(source, "runId");
    if (runId) runIds.add(runId);
  }
  const entityType = stringField(payload, "entityType");
  const entityId = stringField(payload, "entityId");
  if (entityId && entityType === "project") projectIds.add(entityId);
  if (entityId && entityType === "issue") issueIds.add(entityId);
  if (entityId && entityType === "heartbeat_run") runIds.add(entityId);
  if (entityId && entityType === "execution_workspace") workspaceIds.add(entityId);
  return { projectIds: [...projectIds], issueIds: [...issueIds], runIds: [...runIds], workspaceIds: [...workspaceIds] };
}

/** Who a socket's events are filtered for, or null when nothing is hidden from it. */
export async function liveEventViewer(
  db: Pick<Db, "select">,
  context: { companyId: string; actorType: "board" | "agent"; actorId: string },
): Promise<ProjectViewerInput> {
  if (context.actorType === "agent") {
    return AGENTS_NEED_PROJECT_ACCESS ? { userIds: [], agentId: context.actorId } : null;
  }
  if (context.actorId === "board") return null;
  const userId = context.actorId;
  const [adminRow, membership] = await Promise.all([
    db
      .select({ id: instanceUserRoles.id })
      .from(instanceUserRoles)
      .where(and(eq(instanceUserRoles.userId, userId), eq(instanceUserRoles.role, "instance_admin")))
      .then((rows) => rows[0] ?? null),
    db
      .select({ role: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(and(
        eq(companyMemberships.companyId, context.companyId),
        eq(companyMemberships.principalType, "user"),
        eq(companyMemberships.principalId, userId),
        eq(companyMemberships.status, "active"),
      ))
      .then((rows) => rows[0] ?? null),
  ]);
  if (adminRow) return null;
  return bypassesProjectRestrictions(membership?.role) ? null : userId;
}

/**
 * A check for one socket: resolves whether an event may be sent. Hidden
 * projects, and which project a task, run or work folder is in, are re-read
 * at most every ten seconds, so a changed access list or a task moved into a
 * restricted project reaches open sockets quickly without a query per event.
 */
export function createLiveEventProjectFilter(db: Pick<Db, "select">, companyId: string, viewer: ProjectViewerInput) {
  let hidden: Set<string> = new Set();
  let hiddenAt = 0;
  let hiddenLoad: Promise<Set<string>> | null = null;
  const issueProject: Lookup = new Map();
  const runIssue: Lookup = new Map();
  const workspaceProject: Lookup = new Map();

  async function hiddenProjects() {
    if (Date.now() - hiddenAt < HIDDEN_TTL_MS) return hidden;
    if (!hiddenLoad) {
      hiddenLoad = hiddenProjectIdsFor(db, companyId, viewer)
        .then((ids) => {
          hidden = ids;
          hiddenAt = Date.now();
          // Tasks move between projects: look them up again with the list.
          issueProject.clear();
          runIssue.clear();
          workspaceProject.clear();
          return ids;
        })
        .finally(() => {
          hiddenLoad = null;
        });
    }
    return hiddenLoad;
  }

  async function projectsOfIssues(issueIds: string[]) {
    const missing = issueIds.filter((id) => !issueProject.has(id));
    if (missing.length > 0) {
      const rows = await db
        .select({ id: issues.id, projectId: issues.projectId })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), inArray(issues.id, missing)));
      for (const id of missing) remember(issueProject, id, rows.find((row) => row.id === id)?.projectId ?? null);
    }
    return issueIds.map((id) => issueProject.get(id) ?? null);
  }

  async function issuesOfRuns(runIds: string[]) {
    const missing = runIds.filter((id) => !runIssue.has(id));
    if (missing.length > 0) {
      const rows = await db
        .select({ id: heartbeatRuns.id, issueId: sql<string | null>`${heartbeatRuns.contextSnapshot} ->> 'issueId'` })
        .from(heartbeatRuns)
        .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.id, missing)));
      for (const id of missing) remember(runIssue, id, rows.find((row) => row.id === id)?.issueId ?? null);
    }
    return runIds.map((id) => runIssue.get(id) ?? null);
  }

  async function projectsOfWorkspaces(workspaceIds: string[]) {
    const missing = workspaceIds.filter((id) => !workspaceProject.has(id));
    if (missing.length > 0) {
      const rows = await db
        .select({ id: executionWorkspaces.id, projectId: executionWorkspaces.projectId })
        .from(executionWorkspaces)
        .where(and(eq(executionWorkspaces.companyId, companyId), inArray(executionWorkspaces.id, missing)));
      for (const id of missing) remember(workspaceProject, id, rows.find((row) => row.id === id)?.projectId ?? null);
    }
    return workspaceIds.map((id) => workspaceProject.get(id) ?? null);
  }

  return async function allowed(event: LiveEvent): Promise<boolean> {
    const hiddenIds = await hiddenProjects();
    if (hiddenIds.size === 0) return true;
    const subjects = liveEventSubjects(event);
    if (subjects.projectIds.some((id) => hiddenIds.has(id))) return false;
    if (subjects.workspaceIds.length > 0) {
      const workspaceProjects = await projectsOfWorkspaces(subjects.workspaceIds);
      if (workspaceProjects.some((id) => id !== null && hiddenIds.has(id))) return false;
    }
    const runIssueIds = subjects.runIds.length > 0
      ? (await issuesOfRuns(subjects.runIds)).filter((id): id is string => Boolean(id))
      : [];
    const issueIds = [...new Set([...subjects.issueIds, ...runIssueIds])];
    if (issueIds.length === 0) return true;
    const projectIds = await projectsOfIssues(issueIds);
    return !projectIds.some((id) => id !== null && hiddenIds.has(id));
  };
}
