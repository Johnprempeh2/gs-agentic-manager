// GRE-7019 (register row 176): any pending ask_agent question counted as a
// live wait with no age limit, so a blocked task never reached the attention
// list. GRE-2790, GRE-2896, GRE-2903 and GRE-3064 were hidden 36 to 38 days;
// GRE-2790's question had already been answered outside the app.
//
// Now a question counts as live for 24 hours, or until the asked agent has
// finished a run on the task after it. Then the task shows as needing
// attention, the asker is woken once and, if it does not act, its manager once.
import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  agentRuntimeState,
  agentTaskSessions,
  agentWakeupRequests,
  companies,
  companyMemberships,
  companySkills,
  costEvents,
  createDb,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issueThreadInteractions,
  issues,
  workspaceOperations,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

vi.mock("../telemetry.ts", () => ({
  getTelemetryClient: () => ({ track: vi.fn(), hashPrivateRef: vi.fn(() => "hashed") }),
}));

vi.mock("@greatstone/shared/telemetry", async () => {
  const actual = await vi.importActual<typeof import("@greatstone/shared/telemetry")>(
    "@greatstone/shared/telemetry",
  );
  return { ...actual, trackAgentFirstHeartbeat: vi.fn() };
});

vi.mock("../adapters/index.ts", async () => {
  const actual = await vi.importActual<typeof import("../adapters/index.ts")>("../adapters/index.ts");
  return {
    ...actual,
    getServerAdapter: vi.fn(() => ({
      supportsLocalAgentJwt: false,
      // The woken agent runs and does nothing about the question.
      execute: vi.fn(async () => ({
        exitCode: 0,
        signal: null,
        timedOut: false,
        errorMessage: null,
        summary: "Looked at the task.",
        provider: "test",
        model: "test-model",
      })),
    })),
  };
});

import { attentionService } from "../services/attention.ts";
import { heartbeatService } from "../services/heartbeat.ts";
import { issueService } from "../services/issues.ts";
import { runningProcesses } from "../adapters/index.ts";

const HOUR_MS = 60 * 60 * 1000;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres unanswered agent-question tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("an unanswered agent question does not hide a blocked task (GRE-7019)", () => {
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-agent-question-stale-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await heartbeatService(db).drainActiveRunExecutions();
    runningProcesses.clear();
    await db.delete(activityLog);
    await db.delete(heartbeatRunEvents);
    await db.delete(costEvents);
    await db.delete(workspaceOperations);
    await db.delete(issueComments);
    await db.delete(issueThreadInteractions);
    await db.delete(agentTaskSessions);
    await db.delete(issues);
    await db.delete(heartbeatRuns);
    await db.delete(agentWakeupRequests);
    await db.delete(agentRuntimeState);
    await db.delete(agents);
    await db.delete(companyMemberships);
    await db.delete(companySkills);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedCompany() {
    const companyId = randomUUID();
    const asker = randomUUID();
    const addressee = randomUUID();
    const manager = randomUUID();
    const issuePrefix = `Q${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({
      id: companyId,
      name: "Greatstone",
      issuePrefix,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: "board-user",
      membershipRole: "owner",
      status: "active",
    });
    const agent = (id: string, name: string, reportsTo: string | null) => ({
      id,
      companyId,
      name,
      role: "engineer",
      status: "idle",
      reportsTo,
      adapterType: "test_adapter",
      adapterConfig: {},
      runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1 } },
      permissions: {},
    });
    await db.insert(agents).values(agent(manager, "Everest", null));
    await db.insert(agents).values([
      agent(asker, "Ridge", manager),
      agent(addressee, "Bedrock", manager),
    ]);
    return { companyId, asker, addressee, manager, issuePrefix, next: 1 };
  }

  async function seedBlockedTaskWithQuestion(
    company: Awaited<ReturnType<typeof seedCompany>>,
    opts: { askedHoursAgo: number },
  ) {
    const issueId = randomUUID();
    const interactionId = randomUUID();
    const number = company.next++;
    const askedAt = new Date(Date.now() - opts.askedHoursAgo * HOUR_MS);
    await db.insert(issues).values({
      id: issueId,
      companyId: company.companyId,
      title: "Waits on Bedrock's answer",
      status: "blocked",
      priority: "medium",
      assigneeAgentId: company.asker,
      issueNumber: number,
      identifier: `${company.issuePrefix}-${number}`,
      blockedTransitionAt: askedAt,
      createdAt: askedAt,
      updatedAt: askedAt,
    });
    await db.insert(issueThreadInteractions).values({
      id: interactionId,
      companyId: company.companyId,
      issueId,
      kind: "ask_agent",
      status: "pending",
      continuationPolicy: "none",
      requestedResolverPolicy: "not_creator",
      effectiveResolverPolicy: "not_creator",
      resolverPolicyProvenance: "inherited",
      effectiveResolverPolicySource: "requested",
      createdByAgentId: company.asker,
      addresseeAgentId: company.addressee,
      payload: { version: 1, question: "Which migration broke the board?" },
      createdAt: askedAt,
      updatedAt: askedAt,
    });
    return { issueId, interactionId, askedAt };
  }

  async function blockerAttentionIssueIds(companyId: string) {
    const feed = await attentionService(db).list(companyId, { userId: "board-user" });
    return feed.items
      .filter((item) => item.sourceKind === "blocker_attention")
      .map((item) => item.subject.id);
  }

  async function blockingTreeLive(companyId: string, issueId: string) {
    const [issue] = await issueService(db).list(companyId, { status: "blocked", includeBlockedBy: true })
      .then((rows) => rows.filter((row) => row.id === issueId));
    return (issue as { blockerAttention?: { blockingTreeLive?: boolean } }).blockerAttention?.blockingTreeLive;
  }

  async function staleWakes(companyId: string) {
    return db
      .select()
      .from(agentWakeupRequests)
      .where(and(
        eq(agentWakeupRequests.companyId, companyId),
        like(agentWakeupRequests.idempotencyKey, "agent-question-stale%"),
      ));
  }

  async function sweep(opts: { now?: Date } = {}) {
    const result = await heartbeatService(db).reconcileStaleAgentQuestions(opts);
    await heartbeatService(db).drainActiveRunExecutions();
    return result;
  }

  it("shows a blocked task whose question is 25 hours old in the attention list", async () => {
    const company = await seedCompany();
    const { issueId } = await seedBlockedTaskWithQuestion(company, { askedHoursAgo: 25 });

    expect(await blockingTreeLive(company.companyId, issueId)).toBe(false);
    expect(await blockerAttentionIssueIds(company.companyId)).toContain(issueId);
  });

  it("keeps a question under 24 hours, with no run by the asked agent, as a live wait", async () => {
    const company = await seedCompany();
    const { issueId } = await seedBlockedTaskWithQuestion(company, { askedHoursAgo: 2 });

    expect(await blockingTreeLive(company.companyId, issueId)).toBe(true);
    expect(await blockerAttentionIssueIds(company.companyId)).not.toContain(issueId);

    const result = await sweep();
    expect(result.checked).toBe(0);
    expect(await staleWakes(company.companyId)).toHaveLength(0);
  });

  it("stops counting the question as live once the asked agent ran on the task after it", async () => {
    const company = await seedCompany();
    const { issueId, askedAt } = await seedBlockedTaskWithQuestion(company, { askedHoursAgo: 2 });
    await db.insert(heartbeatRuns).values({
      companyId: company.companyId,
      agentId: company.addressee,
      invocationSource: "automation",
      status: "succeeded",
      contextSnapshot: { issueId, taskId: issueId, wakeReason: "agent_question" },
      startedAt: new Date(askedAt.getTime() + 60_000),
      finishedAt: new Date(askedAt.getTime() + 120_000),
    });

    expect(await blockingTreeLive(company.companyId, issueId)).toBe(false);
    expect(await blockerAttentionIssueIds(company.companyId)).toContain(issueId);
  });

  it("wakes the asker exactly once, then its manager exactly once", async () => {
    const company = await seedCompany();
    const { issueId, interactionId } = await seedBlockedTaskWithQuestion(company, { askedHoursAgo: 25 });

    const first = await sweep();
    expect(first.askerWoken).toBe(1);
    expect(first.managerWoken).toBe(0);
    let wakes = await staleWakes(company.companyId);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({
      agentId: company.asker,
      reason: "agent_question_stale",
      idempotencyKey: `agent-question-stale:${interactionId}`,
    });

    // The asker's run was told the question.
    const [askerRun] = await db
      .select({ contextSnapshot: heartbeatRuns.contextSnapshot })
      .from(heartbeatRuns)
      .where(and(eq(heartbeatRuns.companyId, company.companyId), eq(heartbeatRuns.agentId, company.asker)));
    expect(askerRun?.contextSnapshot).toMatchObject({
      interactionId,
      paperclipWake: { agentQuestion: { interactionId, question: "Which migration broke the board?" } },
    });

    // The asker ran and blocked the task again without acting on the
    // question: its manager is woken once.
    await db.update(issues).set({ status: "blocked" }).where(eq(issues.id, issueId));
    const second = await sweep();
    expect(second.askerWoken).toBe(0);
    expect(second.managerWoken).toBe(1);
    wakes = await staleWakes(company.companyId);
    expect(wakes.filter((wake) => wake.agentId === company.asker)).toHaveLength(1);
    const managerWakes = wakes.filter((wake) => wake.agentId === company.manager);
    expect(managerWakes).toHaveLength(1);
    expect(managerWakes[0]).toMatchObject({
      reason: "agent_question_stale_manager",
      idempotencyKey: `agent-question-stale-manager:${interactionId}`,
    });

    // The manager is not the assignee; its run is not cancelled as a reassignment.
    const managerRuns = await db
      .select({ status: heartbeatRuns.status, errorCode: heartbeatRuns.errorCode })
      .from(heartbeatRuns)
      .where(and(eq(heartbeatRuns.companyId, company.companyId), eq(heartbeatRuns.agentId, company.manager)));
    expect(managerRuns).toHaveLength(1);
    expect(managerRuns[0]?.status).toBe("succeeded");

    // Later sweeps wake nobody again, even a day on.
    await sweep();
    await sweep({ now: new Date(Date.now() + 48 * HOUR_MS) });
    wakes = await staleWakes(company.companyId);
    expect(wakes).toHaveLength(2);

    // The task still shows for the board.
    expect(await blockerAttentionIssueIds(company.companyId)).toContain(issueId);
  });

  it("does not wake the manager when the asker withdraws the question", async () => {
    const company = await seedCompany();
    const { interactionId } = await seedBlockedTaskWithQuestion(company, { askedHoursAgo: 25 });

    await sweep();
    await db
      .update(issueThreadInteractions)
      .set({ status: "withdrawn", resolvedAt: new Date() })
      .where(eq(issueThreadInteractions.id, interactionId));
    const second = await sweep();

    expect(second.managerWoken).toBe(0);
    const wakes = await staleWakes(company.companyId);
    expect(wakes.map((wake) => wake.agentId)).toEqual([company.asker]);
  });
});
