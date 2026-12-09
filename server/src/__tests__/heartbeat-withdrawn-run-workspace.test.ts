import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { and, eq, ne } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentRuntimeState,
  agentTaskSessions,
  agentWakeupRequests,
  agents,
  companies,
  companySkills,
  createDb,
  environmentLeases,
  environments,
  executionWorkspaces,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issues,
  projects,
  projectWorkspaces,
  workspaceOperations,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { drainHeartbeatRunsToQuiescence } from "./helpers/drain-heartbeat-runs.js";
import { heartbeatService } from "../services/heartbeat.ts";
import { instanceSettingsService } from "../services/instance-settings.ts";

const execFileAsync = promisify(execFile);

const adapterExecute = vi.hoisted(() =>
  vi.fn(async () => ({
    exitCode: 0,
    signal: null,
    timedOut: false,
    summary: "Withdrawn run workspace test run.",
    provider: "test",
    model: "test-model",
  })),
);

// Per-agent hold applied after the real realization, so a test can stop a run
// between realizing its folder and recording it.
const realizeHolds = vi.hoisted(
  () => new Map<string, { reached: () => void; release: Promise<void> }>(),
);

vi.mock("../adapters/index.js", () => ({
  getServerAdapter: () => ({
    type: "codex_local",
    execute: adapterExecute,
    supportsLocalAgentJwt: false,
  }),
  findActiveServerAdapter: () => ({
    type: "codex_local",
    execute: adapterExecute,
    supportsLocalAgentJwt: false,
  }),
  runningProcesses: new Map(),
}));

vi.mock("../services/workspace-runtime.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/workspace-runtime.js")>();
  return {
    ...actual,
    realizeExecutionWorkspace: async (
      input: Parameters<typeof actual.realizeExecutionWorkspace>[0],
    ) => {
      const realized = await actual.realizeExecutionWorkspace(input);
      const hold = realizeHolds.get(input.agent.id);
      if (hold) {
        hold.reached();
        await hold.release;
      }
      return realized;
    },
  };
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres withdrawn run workspace tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

type Db = ReturnType<typeof createDb>;
type Heartbeat = ReturnType<typeof heartbeatService>;

function holdRealization(agentId: string) {
  let reached!: () => void;
  let release!: () => void;
  const reachedPromise = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const releasePromise = new Promise<void>((resolve) => {
    release = resolve;
  });
  realizeHolds.set(agentId, { reached, release: releasePromise });
  return { reached: reachedPromise, release };
}

async function runGit(cwd: string, args: string[]) {
  await execFileAsync("git", args, { cwd });
}

async function createGitRepo() {
  const repoRoot = await mkdtemp(path.join(os.tmpdir(), "paperclip-withdrawn-run-repo-"));
  await runGit(repoRoot, ["init"]);
  await runGit(repoRoot, ["config", "user.email", "paperclip-test@example.com"]);
  await runGit(repoRoot, ["config", "user.name", "GS Agentic Manager Test"]);
  await writeFile(path.join(repoRoot, "README.md"), "withdrawn run workspace\n", "utf8");
  await runGit(repoRoot, ["add", "README.md"]);
  await runGit(repoRoot, ["commit", "-m", "initial"]);
  return repoRoot;
}

async function waitFor<T>(read: () => Promise<T | null | undefined | false>, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for condition");
}

async function deleteHeartbeatRowsAfterActivityLogDrains(db: Db) {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await db.delete(activityLog);
    await db.delete(heartbeatRunEvents);
    try {
      await db.delete(heartbeatRuns);
      await db.delete(agentWakeupRequests);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  throw lastError;
}

async function insertAgent(db: Db, companyId: string, name: string) {
  const agentId = randomUUID();
  await db.insert(agents).values({
    id: agentId,
    companyId,
    name,
    role: "engineer",
    status: "idle",
    adapterType: "codex_local",
    adapterConfig: {},
    runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1 } },
    permissions: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return agentId;
}

async function seedRunTarget(db: Db, repoRoot: string) {
  const companyId = randomUUID();
  const projectId = randomUUID();
  const projectWorkspaceId = randomUUID();
  const issueId = randomUUID();

  await instanceSettingsService(db).updateExperimental({ enableIsolatedWorkspaces: true });
  await db.insert(companies).values({
    id: companyId,
    name: "Acme",
    issuePrefix: `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
    status: "active",
    defaultResponsibleUserId: "responsible-user",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.insert(projects).values({
    id: projectId,
    companyId,
    name: "Withdrawn Run Workspace",
    status: "active",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.insert(projectWorkspaces).values({
    id: projectWorkspaceId,
    companyId,
    projectId,
    name: "Primary",
    cwd: repoRoot,
    isPrimary: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const firstAgentId = await insertAgent(db, companyId, "Reviewer");
  const secondAgentId = await insertAgent(db, companyId, "Verifier");
  await db.insert(issues).values({
    id: issueId,
    companyId,
    projectId,
    projectWorkspaceId,
    title: "Hand the task to a second agent mid-setup",
    status: "in_progress",
    workMode: "standard",
    priority: "medium",
    assigneeAgentId: firstAgentId,
    identifier: `PAP-${issueId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
    executionWorkspaceSettings: { mode: "isolated_workspace" },
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  return { companyId, issueId, firstAgentId, secondAgentId };
}

async function wakeIssue(heartbeat: Heartbeat, agentId: string, issueId: string) {
  return heartbeat.wakeup(agentId, {
    source: "automation",
    triggerDetail: "system",
    reason: "issue_assigned",
    payload: { issueId },
    contextSnapshot: {
      issueId,
      taskId: issueId,
      wakeReason: "issue_assigned",
      skipIssueComment: true,
    },
  });
}

describeEmbeddedPostgres("heartbeat run withdrawn during workspace setup (GRE-7974)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const tempRoots: string[] = [];

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-withdrawn-run-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    realizeHolds.clear();
    await drainHeartbeatRunsToQuiescence(db, heartbeatService(db));
    adapterExecute.mockReset();
    while (tempRoots.length > 0) {
      const root = tempRoots.pop();
      if (root) await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
    await db.delete(agentTaskSessions);
    await db.delete(environmentLeases);
    await db.delete(workspaceOperations);
    await deleteHeartbeatRowsAfterActivityLogDrains(db);
    await db.delete(issueComments);
    await db.delete(issues);
    await db.delete(projectWorkspaces);
    await db.delete(projects);
    await db.delete(agentWakeupRequests);
    await db.delete(agentRuntimeState);
    await db.delete(agents);
    await db.delete(executionWorkspaces);
    await db.delete(environments);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => {
    await db.$client.end();
    await tempDb?.cleanup();
  }, 60_000);

  it("records one open row on the worktree folder when the first run is withdrawn for reassignment", async () => {
    const repoRoot = await createGitRepo();
    tempRoots.push(repoRoot);
    const { issueId, firstAgentId, secondAgentId } = await seedRunTarget(db, repoRoot);
    const heartbeat = heartbeatService(db);
    const adapterRuns: Array<{ runId: unknown; executionWorkspaceId: unknown }> = [];
    adapterExecute.mockImplementation(async (input: unknown) => {
      const { runId, context } = input as { runId?: unknown; context?: Record<string, unknown> };
      adapterRuns.push({ runId, executionWorkspaceId: context?.executionWorkspaceId });
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        summary: "Withdrawn run workspace test run.",
        provider: "test",
        model: "test-model",
      };
    });

    // 1. The first owner's run realizes the worktree folder, then pauses
    //    before recording it.
    const firstHold = holdRealization(firstAgentId);
    const firstRun = await wakeIssue(heartbeat, firstAgentId, issueId);
    expect(firstRun).not.toBeNull();
    await firstHold.reached;

    // 2. The task is reassigned and the first run is withdrawn, as the issue
    //    update route does.
    await db
      .update(issues)
      .set({ assigneeAgentId: secondAgentId, updatedAt: new Date() })
      .where(eq(issues.id, issueId));
    await heartbeat.cancelRun(firstRun!.id, "Cancelled for task reassignment", {
      errorCode: "issue_reassigned",
      suppressImmediateRecovery: true,
      resultJson: { reassignmentStopConfirmed: true },
    });

    // 3. The new owner's run realizes the same folder before the withdrawn
    //    run has recorded anything, then pauses too.
    const secondHold = holdRealization(secondAgentId);
    const secondRun = await wakeIssue(heartbeat, secondAgentId, issueId);
    expect(secondRun).not.toBeNull();
    await secondHold.reached;

    // 4. The withdrawn run resumes first. Wait until it has either recorded
    //    a row (the defect) or said it stopped without one (the fix).
    firstHold.release();
    await waitFor(async () => {
      const recorded = await db
        .select({ id: executionWorkspaces.id })
        .from(executionWorkspaces)
        .where(eq(executionWorkspaces.sourceIssueId, issueId));
      if (recorded.length > 0) return true;
      const stopped = await db
        .select({ id: heartbeatRunEvents.id })
        .from(heartbeatRunEvents)
        .where(and(
          eq(heartbeatRunEvents.runId, firstRun!.id),
          eq(heartbeatRunEvents.message, "Run was stopped during workspace setup; the workspace was not recorded"),
        ));
      return stopped.length > 0;
    });

    // 5. The new owner's run finishes.
    secondHold.release();
    await waitFor(async () => {
      const run = await heartbeat.getRun(secondRun!.id);
      return run && run.status !== "queued" && run.status !== "running" ? run : null;
    });
    await drainHeartbeatRunsToQuiescence(db, heartbeat);

    expect(await heartbeat.getRun(firstRun!.id)).toMatchObject({
      status: "cancelled",
      errorCode: "issue_reassigned",
    });
    expect(await heartbeat.getRun(secondRun!.id)).toMatchObject({ status: "succeeded" });
    // The withdrawn run never reaches the provider. The new owner's run may be
    // followed by its own repair wake; every call uses the same row.
    expect(adapterRuns.map((call) => call.runId)).not.toContain(firstRun!.id);
    const secondRunWorkspaceId = adapterRuns.find((call) => call.runId === secondRun!.id)
      ?.executionWorkspaceId;
    expect(typeof secondRunWorkspaceId).toBe("string");
    expect(new Set(adapterRuns.map((call) => call.executionWorkspaceId))).toEqual(
      new Set([secondRunWorkspaceId]),
    );

    const openRows = await db
      .select({
        id: executionWorkspaces.id,
        providerRef: executionWorkspaces.providerRef,
      })
      .from(executionWorkspaces)
      .where(and(
        eq(executionWorkspaces.companyId, (await heartbeat.getRun(secondRun!.id))!.companyId),
        ne(executionWorkspaces.status, "archived"),
      ));
    expect(openRows).toHaveLength(1);
    expect(openRows[0]!.id).toBe(secondRunWorkspaceId);
    // The withdrawn run left the folder in place for the new owner.
    await expect(access(openRows[0]!.providerRef!)).resolves.toBeUndefined();

    const issue = await db
      .select({ executionWorkspaceId: issues.executionWorkspaceId })
      .from(issues)
      .where(eq(issues.id, issueId))
      .then((rows) => rows[0] ?? null);
    expect(issue?.executionWorkspaceId).toBe(secondRunWorkspaceId);
  }, 30_000);
});
