import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentRuntimeState,
  agents,
  agentWakeupRequests,
  companies,
  companySkills,
  createDb,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issueRelations,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

// GRE-9908 (register row 370). A task went `todo`, its run was queued, and the
// task was blocked again before the run started. The harness checkout refused
// with "Issue is blocked by unresolved blockers" and the run ended `failed`
// (`setup_failed`), counting as a failed run though nothing broke. It now ends
// `cancelled` with `wake_stale_blocked`. Other setup errors still fail.

// The readiness read in run setup happens before the checkout. Returning an
// empty readiness map stands in for a blocker that lands between the two.
const testState = vi.hoisted(() => ({
  staleReadiness: false,
  checkoutError: null as Error | null,
}));

vi.mock("../services/issues.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/issues.js")>();
  return {
    ...actual,
    issueService: (...args: Parameters<typeof actual.issueService>) => {
      const svc = actual.issueService(...args);
      return {
        ...svc,
        listDependencyReadiness: (
          ...readinessArgs: Parameters<typeof svc.listDependencyReadiness>
        ) =>
          testState.staleReadiness
            ? Promise.resolve(new Map())
            : svc.listDependencyReadiness(...readinessArgs),
        checkout: (...checkoutArgs: Parameters<typeof svc.checkout>) =>
          testState.checkoutError
            ? Promise.reject(testState.checkoutError)
            : svc.checkout(...checkoutArgs),
      };
    },
  };
});

const { heartbeatService } = await import("../services/heartbeat.ts");

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("wake for a task blocked again before the run starts", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("stale-blocked-wake-cancel-");
    db = createDb(tempDb.connectionString);
  }, 60_000);

  afterEach(async () => {
    testState.staleReadiness = false;
    testState.checkoutError = null;
    await heartbeatService(db).drainActiveRunExecutions();
    await db.delete(heartbeatRunEvents);
    await db.delete(activityLog);
    await db.delete(issueComments);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(issueRelations);
    await db.delete(issues);
    await db.delete(agentRuntimeState);
    await db.delete(agents);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => tempDb?.cleanup());

  async function seedTask(opts: { blocked: boolean }) {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const issueId = randomUUID();
    const blockerId = randomUUID();
    const issuePrefix = `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId, name: "GS Agentic Manager", issuePrefix,
      requireBoardApprovalForNewAgents: false, defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Everest", role: "engineer", status: "idle",
      adapterType: "process",
      adapterConfig: { command: process.execPath, args: ["-e", "process.exit(0)"] },
      runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, wakeOnDemand: true } },
      permissions: {},
    });
    await db.insert(issues).values([
      {
        id: issueId, companyId, title: "Ready task", status: "todo", priority: "medium",
        responsibleUserId: "responsible-user", assigneeAgentId: agentId,
        issueNumber: 1, identifier: `${issuePrefix}-1`,
      },
      {
        id: blockerId, companyId, title: "Blocker", status: "todo", priority: "medium",
        responsibleUserId: "responsible-user",
        issueNumber: 2, identifier: `${issuePrefix}-2`,
      },
    ]);
    if (opts.blocked) {
      await db.insert(issueRelations).values({
        companyId, issueId: blockerId, relatedIssueId: issueId, type: "blocks",
      });
    }
    return { agentId, issueId };
  }

  async function wakeAndSettle(opts: { blocked: boolean }) {
    const { agentId, issueId } = await seedTask(opts);
    const heartbeat = heartbeatService(db);
    const run = await heartbeat.wakeup(agentId, {
      source: "assignment", triggerDetail: "system", reason: "issue_assigned",
      payload: { issueId },
      contextSnapshot: { issueId, taskId: issueId, wakeReason: "issue_assigned", source: "issue.assigned" },
      requestedByActorType: "user", requestedByActorId: "user-1",
    });
    expect(run).not.toBeNull();
    await heartbeat.drainActiveRunExecutions();
    const [settled] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, run!.id));
    const [wakeup] = await db
      .select()
      .from(agentWakeupRequests)
      .where(eq(agentWakeupRequests.id, settled!.wakeupRequestId!));
    const [issue] = await db.select().from(issues).where(eq(issues.id, issueId));
    return { settled: settled!, wakeup: wakeup!, issue: issue! };
  }

  it("ends the run cancelled as a stale wake, not failed", async () => {
    testState.staleReadiness = true;
    const { settled, wakeup, issue } = await wakeAndSettle({ blocked: true });

    expect(settled).toMatchObject({ status: "cancelled", errorCode: "wake_stale_blocked" });
    expect(settled.status).not.toBe("failed");
    expect(wakeup.status).not.toBe("failed");
    // The task keeps waiting on its blocker; the run did not take it.
    expect(issue).toMatchObject({ status: "todo", checkoutRunId: null });
  }, 60_000);

  it("still ends another setup error failed", async () => {
    testState.checkoutError = new Error("workspace disk unavailable");
    const { settled } = await wakeAndSettle({ blocked: false });

    expect(settled).toMatchObject({ status: "failed", errorCode: "setup_failed" });
    expect(settled.error).toContain("workspace disk unavailable");
  }, 60_000);
});
