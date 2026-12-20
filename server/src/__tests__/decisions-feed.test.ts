import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agentWakeupRequests,
  agents,
  authUsers,
  companies,
  companyMemberships,
  connectionGrants,
  createDb,
  decisions,
  heartbeatRunEvents,
  heartbeatRuns,
  inboxDismissals,
  issueComments,
  issueExecutionDecisions,
  issueRecoveryActions,
  issueRelations,
  issueThreadInteractions,
  issues,
  toolApplications,
  toolConnections,
} from "@greatstone/db";
import type { DecisionCard, DecisionCardAction, DecisionsFeed } from "@greatstone/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

// Wakes are recorded, never executed: no adapter process starts in this test.
const wakeup = vi.hoisted(() => vi.fn(async () => ({ id: "wake-1" })));
vi.mock("../services/heartbeat.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => ({
      ...actual.heartbeatService(...args),
      wakeup,
    }),
  };
});

const { errorHandler } = await import("../middleware/index.js");
const { issueRoutes } = await import("../routes/issues.js");
const { inboxDismissalRoutes } = await import("../routes/inbox-dismissals.js");
const { issueTablingRoutes } = await import("../routes/issue-tabling.js");
const { decisionsFeedRoutes } = await import("../routes/decisions-feed.js");
const { sidebarBadgeRoutes } = await import("../routes/sidebar-badges.js");
const { decisionsFeedService, taskIdOf } = await import("../services/decisions-feed.js");

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres decisions feed tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const USER_ID = "board-user";
const HOUR = 60 * 60 * 1000;
const RECONNECT = "Reconnect the selected AI account or choose an available connection, then continue the task.";

describeEmbeddedPostgres("one Decisions feed (GRE-263)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-decisions-feed-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    wakeup.mockClear();
    await db.delete(inboxDismissals);
    await db.delete(decisions);
    await db.delete(issueComments);
    await db.delete(issueExecutionDecisions);
    await db.delete(issueThreadInteractions);
    await db.delete(issueRecoveryActions);
    await db.delete(issueRelations);
    await db.delete(agentWakeupRequests);
    await db.delete(heartbeatRunEvents);
    await db.delete(heartbeatRuns);
    await db.delete(activityLog);
    await db.delete(connectionGrants);
    await db.delete(toolConnections);
    await db.delete(toolApplications);
    await db.delete(issues);
    await db.delete(companyMemberships);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  /**
   * The live board on 29 Sep: the Anthropic login failed, the board
   * reconnected it, and the old cards stayed. GRE-138 is blocked with a
   * connection request and a recovery; GRE-241 only asked to connect.
   */
  async function seedLiveScenario(input: { withQuestion?: boolean } = {}) {
    const companyId = randomUUID();
    const workerId = randomUUID();
    const peerId = randomUUID();
    const failedAt = new Date(Date.now() - 3 * HOUR);
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values([workerId, peerId].map((id) => ({
      id,
      companyId,
      name: id === workerId ? "Worker" : "Peer",
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: { aiConnection: { provider: "anthropic" } },
      permissions: {},
    })));
    await db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner",
    });
    const gre138 = randomUUID();
    const gre241 = randomUUID();
    await db.insert(issues).values([
      { id: gre138, companyId, identifier: "GRE-138", issueNumber: 138, title: "Cost ledger", status: "blocked", priority: "high", assigneeAgentId: workerId },
      { id: gre241, companyId, identifier: "GRE-241", issueNumber: 241, title: "Fetch main", status: "in_progress", priority: "medium", assigneeAgentId: workerId },
    ]);
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: runId,
      companyId,
      agentId: workerId,
      invocationSource: "assignment",
      status: "failed",
      errorCode: "configuration_incomplete",
      error: "No usable AI connection for this agent.",
      resultJson: { configurationIncomplete: { reason: "ai_connection_unavailable" } },
      contextSnapshot: { issueId: gre138 },
      createdAt: failedAt,
      finishedAt: failedAt,
    });
    const recoveryId = randomUUID();
    await db.insert(issueRecoveryActions).values({
      id: recoveryId,
      companyId,
      sourceIssueId: gre138,
      kind: "stranded_assigned_issue",
      status: "active",
      ownerType: "board",
      previousOwnerAgentId: workerId,
      returnOwnerAgentId: workerId,
      cause: "configuration_incomplete",
      fingerprint: `stranded:${gre138}:ai`,
      evidence: { latestRunId: runId, failureSummary: "The run stopped: no usable AI connection for this agent." },
      nextAction: RECONNECT,
      createdAt: failedAt,
      updatedAt: failedAt,
    });
    const intent = (issueId: string) => ({
      companyId,
      issueId,
      kind: "connection_intent",
      status: "pending",
      title: "Connect Anthropic",
      addresseeUserId: USER_ID,
      createdByAgentId: workerId,
      payload: {
        version: 1, purpose: "ai", serviceSlug: "anthropic", serviceName: "Anthropic",
        requestingAgentId: workerId, requestingAgentName: "Worker", phase: "requested",
      },
      createdAt: failedAt,
      updatedAt: failedAt,
    });
    await db.insert(issueThreadInteractions).values([intent(gre138), intent(gre241)]);
    if (input.withQuestion) {
      await db.insert(issueThreadInteractions).values({
        companyId,
        issueId: gre138,
        kind: "ask_user_questions",
        status: "pending",
        title: "Which month should the ledger export first?",
        createdByAgentId: workerId,
        payload: { version: 1, questions: [{ id: "month", prompt: "Which month?", selectionMode: "single", options: [{ id: "sep", label: "September" }] }] },
      });
    }
    const [app] = await db.insert(toolApplications).values({ companyId, name: "Claude", type: "mcp_http" }).returning();
    const connectionId = randomUUID();
    await db.insert(toolConnections).values({
      id: connectionId,
      companyId,
      applicationId: app!.id,
      name: "Company Claude",
      uid: `ai-${connectionId}`,
      connectionPurpose: "ai",
      transport: "runtime_auth",
      status: "active",
      enabled: true,
      healthStatus: "error",
      healthMessage: "The provider rejected this account's login during a run.",
      config: { ai: { provider: "anthropic", method: "subscription" }, aiCredential: { source: "imported_login", expiresAt: null, recordedAt: failedAt.toISOString() } },
      updatedAt: failedAt,
    });
    await db.insert(connectionGrants).values({ companyId, connectionId, kind: "organization" });
    return { companyId, workerId, peerId, gre138, gre241, runId, recoveryId, connectionId, failedAt };
  }

  async function reconnect(connectionId: string, at: Date) {
    await db.update(toolConnections).set({ healthStatus: "ok", healthMessage: null, updatedAt: at, healthCheckedAt: at })
      .where(eq(toolConnections.id, connectionId));
  }

  function build(companyId: string) {
    return decisionsFeedService(db).build(companyId, { userId: USER_ID });
  }

  /** The stall router handed this task to the lead agent at `at`. */
  async function routedToLead(companyId: string, issueId: string, at: Date) {
    await db.insert(activityLog).values({
      companyId,
      actorType: "system",
      actorId: "decisions_stall_router",
      action: "issue.stall_routed_to_lead",
      entityType: "issue",
      entityId: issueId,
      details: {},
      createdAt: at,
    });
  }

  function cardFor(feed: DecisionsFeed, issueId: string) {
    return feed.cards.find((card) => card.task?.id === issueId) ?? null;
  }

  function app(companyId: string, actor?: Record<string, unknown>) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor ?? {
        type: "board",
        source: "session",
        userId: USER_ID,
        companyIds: [companyId],
        memberships: [{ companyId, status: "active", membershipRole: "owner" }],
        isInstanceAdmin: false,
      };
      next();
    });
    testApp.use("/api", decisionsFeedRoutes(db));
    testApp.use("/api", inboxDismissalRoutes(db));
    testApp.use("/api", sidebarBadgeRoutes(db));
    testApp.use("/api", issueTablingRoutes(db));
    testApp.use("/api", issueRoutes(db, {} as any, {}));
    testApp.use(errorHandler);
    return testApp;
  }

  function action(card: DecisionCard | null, id: DecisionCardAction["id"]) {
    const found = card?.actions.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`card ${card?.id} has no ${id} action: ${card?.actions.map((a) => a.id).join(",")}`);
    return found;
  }

  async function run(testApp: express.Express, found: DecisionCardAction, value?: string) {
    const responses = [];
    for (const call of found.requests) {
      const body = found.input && value !== undefined ? { ...call.body, [found.input.field]: value } : call.body;
      const agent = request(testApp);
      const response = call.method === "PATCH" ? await agent.patch(call.path).send(body) : await agent.post(call.path).send(body);
      expect(response.status, `${call.method} ${call.path}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
      responses.push(response);
    }
    return responses;
  }

  it("shows an internet outage as one dismissable notice card (GRE-999)", async () => {
    const companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    const dir = mkdtempSync(join(tmpdir(), "feed-outage-"));
    const connectivityStateFile = join(dir, "outages.json");
    writeFileSync(connectivityStateFile, JSON.stringify({
      offlineSince: null,
      lastCheckAt: null,
      outages: [{ id: "outage-1", startedAt: "2026-10-07T13:02:00.000Z", endedAt: "2026-10-07T14:05:00.000Z", endIsApproximate: false, checks: [] }],
    }));
    try {
      const feedNow = () => decisionsFeedService(db, { connectivityStateFile, now: () => Date.parse("2026-10-07T14:06:00.000Z") })
        .build(companyId, { userId: USER_ID });
      const feed = await feedNow();
      expect(feed.cards).toHaveLength(1);
      const [card] = feed.cards;
      expect(card).toMatchObject({
        kind: "outage",
        title: "GSAM was offline from 14:02 to 15:05",
        reason: "GSAM was offline from 14:02 to 15:05, 1 h 3 min, London time. Agent runs in that time: 0 failed, 0 retried.",
      });
      await run(app(companyId), action(card!, "dismiss"));
      expect((await feedNow()).cards).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("merges a task's question, connection request and recovery into one card, and counts cards once", async () => {
    const seeded = await seedLiveScenario({ withQuestion: true });

    const feed = await build(seeded.companyId);

    const gre138 = feed.cards.filter((card) => card.task?.id === seeded.gre138);
    expect(gre138).toHaveLength(1);
    expect(gre138[0]).toMatchObject({
      id: `task:${seeded.gre138}`,
      kind: "question",
      title: "GRE-138 Cost ledger",
      reason: "Which month should the ledger export first?",
      waiting: { id: seeded.workerId, name: "Worker" },
    });
    expect(gre138[0]!.kinds).toEqual(["question", "connection", "recovery"]);
    expect(gre138[0]!.items).toHaveLength(3);
    expect(cardFor(feed, seeded.gre241)).toMatchObject({ kind: "connection", title: "GRE-241 Fetch main" });
    // The broken connection itself is one company-level card.
    expect(feed.cards.filter((card) => card.task === null).map((card) => card.kind)).toEqual(["connection"]);

    // One count, from the same build, for the badge, the list header and Focus.
    expect(feed.count).toBe(3);
    expect(feed.count).toBe(feed.cards.length);
    const countResponse = await request(app(seeded.companyId)).get(`/api/companies/${seeded.companyId}/decisions-feed/count`).expect(200);
    const feedResponse = await request(app(seeded.companyId)).get(`/api/companies/${seeded.companyId}/decisions-feed`).expect(200);
    expect(countResponse.body.count).toBe(3);
    const badgeResponse = await request(app(seeded.companyId)).get(`/api/companies/${seeded.companyId}/sidebar-badges`).expect(200);
    expect(badgeResponse.body.decisions).toBe(3);
    expect(feedResponse.body.count).toBe(feedResponse.body.cards.length);
    expect(feed.countsByKind).toMatchObject({ question: 1, connection: 2 });
  });

  it("clears connection cards once the connection is healthy, and keeps one retry card for the task it left blocked", async () => {
    const seeded = await seedLiveScenario();
    const before = await build(seeded.companyId);
    // GRE-138, GRE-241 and the company-level alert: three connection-led cards.
    expect(before.cards.map((card) => card.kind)).toEqual(["connection", "connection", "connection"]);
    expect(before.count).toBe(3);
    expect(cardFor(before, seeded.gre138)!.kinds).toEqual(["connection", "recovery"]);

    await reconnect(seeded.connectionId, new Date(seeded.failedAt.getTime() + HOUR));
    const after = await build(seeded.companyId);

    // GRE-241 only asked to connect and is still running: its card is gone.
    expect(cardFor(after, seeded.gre241)).toBeNull();
    // No company-level connection alert is left.
    expect(after.cards.filter((card) => card.task === null)).toEqual([]);
    // GRE-138 is still blocked, so it keeps exactly one card that says so and offers a retry.
    expect(after.cards).toHaveLength(1);
    expect(after.count).toBe(1);
    const card = cardFor(after, seeded.gre138)!;
    expect(card).toMatchObject({ kind: "recovery", kinds: ["recovery"], items: [] });
    expect(card.decision).not.toContain("GRE-138");
    expect(card.reason).toContain("The AI connection works again");
    expect(card.reason).not.toContain("Reconnect");
    expect(action(card, "retry").requests).toEqual([{
      method: "POST",
      path: `/api/issues/${seeded.gre138}/recovery-actions/resolve`,
      body: expect.objectContaining({ actionId: seeded.recoveryId, outcome: "restored", sourceIssueStatus: "todo" }),
    }]);
    // Two connection requests and the recovery (cause fixed). GRE-138 has no
    // blocker row to clear: its own pending card already waits on a person (GRE-1868).
    expect(after.staleCleared).toBe(3);
  });

  it("keeps the cards when the connection was saved before the failure", async () => {
    const seeded = await seedLiveScenario();
    await reconnect(seeded.connectionId, new Date(seeded.failedAt.getTime() - HOUR));

    const feed = await build(seeded.companyId);

    expect(cardFor(feed, seeded.gre138)!.kinds).toEqual(["connection", "recovery"]);
    expect(cardFor(feed, seeded.gre241)).not.toBeNull();
  });

  it("drops the recovery and connection rows of a task that is done", async () => {
    const seeded = await seedLiveScenario();
    await reconnect(seeded.connectionId, new Date(seeded.failedAt.getTime() - HOUR));
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, seeded.gre138));

    const feed = await build(seeded.companyId);

    expect(cardFor(feed, seeded.gre138)).toBeNull();
  });

  it("gives a stalled blocker real actions: reassign and cancel, and no instruction while no agent owns it", async () => {
    const seeded = await seedLiveScenario();
    await reconnect(seeded.connectionId, new Date(seeded.failedAt.getTime() + HOUR));
    const blocker = randomUUID();
    const blocked = randomUUID();
    await db.insert(issues).values([
      { id: blocker, companyId: seeded.companyId, identifier: "GRE-158", issueNumber: 158, title: "Pick a ledger owner", status: "todo", priority: "high" },
      { id: blocked, companyId: seeded.companyId, identifier: "GRE-159", issueNumber: 159, title: "Ledger export", status: "blocked", priority: "high", assigneeAgentId: seeded.workerId },
    ]);
    await db.insert(issueRelations).values({ companyId: seeded.companyId, issueId: blocker, relatedIssueId: blocked, type: "blocks" });

    // An agent-side stall goes to the lead first; a day later it reaches the board.
    expect(cardFor(await build(seeded.companyId), blocker)).toBeNull();
    await routedToLead(seeded.companyId, blocker, new Date(Date.now() - 25 * HOUR));
    const card = cardFor(await build(seeded.companyId), blocker)!;

    expect(card).toMatchObject({ kind: "blocked", title: "GRE-158 Pick a ledger owner", waiting: { name: "Worker" } });
    expect(card.reason).toContain("blocks 1 task");
    expect(card.nextStep).toContain("1 blocked task waits");
    expect(card.actions.map((candidate) => candidate.id)).toEqual(["reassign", "ask_clarity", "cancel_task", "not_now"]);
    expect(action(card, "ask_clarity").disabledReason).toBe("No agent owns this task, so there is no one to ask. Reassign it first.");
    expect(action(card, "cancel_task").description).toContain("The task waiting on it stops waiting");

    // Cancel works on a task that blocks another: the waiting task stops waiting on it.
    await run(app(seeded.companyId), action(card, "cancel_task"));
    const [cancelled] = await db.select().from(issues).where(eq(issues.id, blocker));
    expect(cancelled?.status).toBe("cancelled");
    const relations = await db.select().from(issueRelations).where(eq(issueRelations.issueId, blocker));
    expect(relations).toEqual([]);
    expect(cardFor(await build(seeded.companyId), blocker)).toBeNull();
  });

  it("keeps Retry on a merged card when the fixed connection left the task blocked", async () => {
    const seeded = await seedLiveScenario({ withQuestion: true });
    // GRE-139 waits on GRE-138. GRE-138 already asks the person a question,
    // so it is not also a stalled blocker (GRE-1868).
    const waiting = randomUUID();
    await db.insert(issues).values({
      id: waiting, companyId: seeded.companyId, identifier: "GRE-139", issueNumber: 139, title: "Ledger export", status: "blocked", priority: "high", assigneeAgentId: seeded.peerId,
    });
    await db.insert(issueRelations).values({ companyId: seeded.companyId, issueId: seeded.gre138, relatedIssueId: waiting, type: "blocks" });
    await reconnect(seeded.connectionId, new Date(seeded.failedAt.getTime() + HOUR));

    const card = cardFor(await build(seeded.companyId), seeded.gre138)!;

    // The question keeps the card; the connection and recovery rows are gone.
    expect(card.kinds).toEqual(["question"]);
    expect(action(card, "retry").requests).toEqual([{
      method: "POST",
      path: `/api/issues/${seeded.gre138}/recovery-actions/resolve`,
      body: expect.objectContaining({ actionId: seeded.recoveryId, outcome: "restored", sourceIssueStatus: "todo" }),
    }]);

    await run(app(seeded.companyId), action(card, "retry"));
    const [retried] = await db.select().from(issues).where(eq(issues.id, seeded.gre138));
    expect(retried?.status).toBe("todo");
  });

  /** X is blocked by Y; Y has no owner, so nothing moves without the board. */
  async function seedBlockedPair() {
    const companyId = randomUUID();
    const workerId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({
      id: workerId, companyId, name: "Worker", role: "engineer", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    });
    await db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner",
    });
    const blocker = randomUUID();
    const blocked = randomUUID();
    await db.insert(issues).values([
      { id: blocker, companyId, identifier: "GRE-158", issueNumber: 158, title: "Pick a ledger owner", status: "todo", priority: "high" },
      { id: blocked, companyId, identifier: "GRE-159", issueNumber: 159, title: "Ledger export", status: "blocked", priority: "high", assigneeAgentId: workerId },
    ]);
    await db.insert(issueRelations).values({ companyId, issueId: blocker, relatedIssueId: blocked, type: "blocks" });
    return { companyId, workerId, blocker, blocked };
  }

  async function addOpenDecision(seeded: { companyId: string; workerId: string }, issueId: string) {
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({ id: runId, companyId: seeded.companyId, agentId: seeded.workerId, status: "succeeded", contextSnapshot: { issueId } });
    const decisionId = randomUUID();
    await db.insert(decisions).values({
      id: decisionId,
      companyId: seeded.companyId,
      originAgentId: seeded.workerId,
      originIssueId: issueId,
      originRunId: runId,
      title: "Which ledger format?",
      body: "CSV or JSON.",
      options: [],
      status: "open",
      expiresAt: new Date(Date.now() + 24 * HOUR),
      signedSpec: "test",
      targetSnapshots: {},
    });
    return decisionId;
  }

  async function expectBadge(companyId: string, count: number) {
    const testApp = app(companyId);
    expect((await request(testApp).get(`/api/companies/${companyId}/decisions-feed/count`).expect(200)).body.count).toBe(count);
    expect((await request(testApp).get(`/api/companies/${companyId}/sidebar-badges`).expect(200)).body.decisions).toBe(count);
  }

  it("shows one card for a blocked task with its own question and a stalled blocker (GRE-431)", async () => {
    const seeded = await seedBlockedPair();
    await db.insert(issueThreadInteractions).values({
      companyId: seeded.companyId,
      issueId: seeded.blocked,
      kind: "ask_user_questions",
      status: "pending",
      title: "Which month should the ledger export first?",
      createdByAgentId: seeded.workerId,
      payload: { version: 1, questions: [{ id: "month", prompt: "Which month?", selectionMode: "single", options: [{ id: "sep", label: "September" }] }] },
    });

    const feed = await build(seeded.companyId);

    // Both rows are about GRE-159: its question, and the blocker it waits on.
    expect(feed.cards).toHaveLength(1);
    expect(feed.count).toBe(1);
    const card = feed.cards[0]!;
    expect(card).toMatchObject({ id: `task:${seeded.blocked}`, kind: "question", kinds: ["question", "blocked"], title: "GRE-159 Ledger export" });
    expect(card.items.map((item) => item.sourceKind).sort()).toEqual(["blocker_attention", "issue_thread_interaction"]);
    expect(card.nextStep).toContain("blocked by GRE-158");
    // A question is answered, not reassigned or instructed (a comment would
    // close it unanswered); the blocker keeps its own way forward.
    expect(card.actions.map((candidate) => candidate.id)).toEqual(["open", "reassign_blocker", "instruct_blocker", "cancel_task", "not_now"]);
    // A pending question on a blocked task is a real ask of John (GRE-2342).
    expect(card.decision).toMatch(/^.+ is waiting on you: Which month\?$/);
    expect(card.questions).toEqual([{ prompt: "Which month?", options: [{ id: "sep", label: "September", description: null, recommended: false }] }]);
    expect(card.facts.blockerChain.map((ref) => ref.identifier)).toEqual(["GRE-158"]);
    // The blocker's actions act on the blocker; the task's own act on the task.
    expect(action(card, "reassign_blocker").requests[0]!.path).toBe(`/api/issues/${seeded.blocker}`);
    expect(action(card, "instruct_blocker").requests[0]!.path).toBe(`/api/issues/${seeded.blocker}/comments`);
    expect(action(card, "cancel_task").requests[0]!.path).toBe(`/api/issues/${seeded.blocked}`);
    await expectBadge(seeded.companyId, 1);

    await run(app(seeded.companyId), action(card, "reassign_blocker"), seeded.workerId);
    const [reassigned] = await db.select().from(issues).where(eq(issues.id, seeded.blocker));
    expect(reassigned?.assigneeAgentId).toBe(seeded.workerId);
  });

  it("keeps a stalled blocker on its own card when the blocked task has nothing else", async () => {
    const seeded = await seedBlockedPair();
    await routedToLead(seeded.companyId, seeded.blocker, new Date(Date.now() - 25 * HOUR));

    const feed = await build(seeded.companyId);

    expect(feed.cards.map((card) => card.id)).toEqual([`task:${seeded.blocker}`]);
    expect(feed.cards[0]!.actions.map((candidate) => candidate.id)).not.toContain("reassign_blocker");
  });

  it("names the agent-owned blocker, not \"waiting on you\", for a plan with a step for John (GRE-2342)", async () => {
    const seeded = await seedBlockedPair();
    const keystoneId = randomUUID();
    await db.insert(agents).values({
      id: keystoneId, companyId: seeded.companyId, name: "Keystone", role: "engineer", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    });
    await db.update(issues).set({ assigneeAgentId: keystoneId }).where(eq(issues.id, seeded.blocker));
    await addOpenDecision(seeded, seeded.blocked);
    await db.insert(authUsers).values({ id: USER_ID, name: "John Prempeh", email: "john@example.com", createdAt: new Date(), updatedAt: new Date() });
    await db.insert(issueComments).values({
      companyId: seeded.companyId, issueId: seeded.blocked, authorAgentId: seeded.workerId,
      body: "Plan:\n1. Keystone merges #99.\n2. I open the connection card.\n3. John: accept the card.",
    });

    try {
      const card = cardFor(await build(seeded.companyId), seeded.blocked)!;
      expect(card).toMatchObject({ kind: "blocked", title: "GRE-159 Ledger export" });
      expect(card.decision).not.toMatch(/waiting on you/i);
      expect(card.decision).toBe("Blocked by GRE-158 (Keystone): choose who takes it on, give an instruction, or cancel it.");
    } finally {
      await db.delete(authUsers).where(eq(authUsers.id, USER_ID));
    }
  });

  it("groups a decision row into its origin issue's card, even without a related issue (GRE-431)", async () => {
    const seeded = await seedBlockedPair();
    await addOpenDecision(seeded, seeded.blocked);

    const feed = await build(seeded.companyId);

    expect(feed.cards).toHaveLength(1);
    expect(feed.cards[0]).toMatchObject({ id: `task:${seeded.blocked}`, kinds: ["blocked", "decision"] });
    const decisionRow = feed.cards[0]!.items.find((item) => item.sourceKind === "decision")!;
    expect(taskIdOf({ ...decisionRow, relatedIssue: null })).toBe(seeded.blocked);
  });

  it("shows one card for a blocker that waits on an open decision, with no extra blocker card (GRE-431)", async () => {
    const seeded = await seedBlockedPair();
    await addOpenDecision(seeded, seeded.blocker);

    const feed = await build(seeded.companyId);

    // The open decision is a live wait on the board, so GRE-158 is not a stalled blocker.
    expect(feed.cards).toHaveLength(1);
    expect(feed.cards[0]).toMatchObject({ id: `task:${seeded.blocker}`, kind: "decision", kinds: ["decision"] });
    await expectBadge(seeded.companyId, 1);
  });

  it("runs each action against the real endpoints", async () => {
    const seeded = await seedLiveScenario();
    const testApp = app(seeded.companyId);
    const feed = await build(seeded.companyId);
    expect(feed.assignableAgents.map((agent) => agent.name)).toEqual(["Peer", "Worker"]);

    // Give an instruction: a comment on the task that wakes the owner.
    await run(testApp, action(cardFor(feed, seeded.gre241), "instruct"), "Use the main branch.");
    const [instruction] = await db.select().from(issueComments).where(eq(issueComments.issueId, seeded.gre241));
    expect(instruction?.body).toBe("Use the main branch.");

    // A connection is fixed by connecting it: no reassign or cancel on its card.
    expect(cardFor(feed, seeded.gre241)!.actions.map((candidate) => candidate.id)).toEqual(["reconnect", "instruct", "ask_clarity", "not_now"]);

    // Retry: the recovery closes and the task goes back to its owner.
    await run(testApp, action(cardFor(feed, seeded.gre138), "retry"));
    const [retried] = await db.select().from(issues).where(eq(issues.id, seeded.gre138));
    const [recovery] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, seeded.recoveryId));
    expect(retried?.status).toBe("todo");
    expect(recovery?.status).toBe("resolved");
    expect(cardFor(await build(seeded.companyId), seeded.gre138)?.kinds ?? []).not.toContain("recovery");

    // Dismiss the company-level connection alert.
    const alert = feed.cards.find((card) => card.task === null)!;
    await run(testApp, action(alert, "dismiss"));
    expect((await build(seeded.companyId)).cards.find((card) => card.id === alert.id)).toBeUndefined();

    // Not now: the task is tabled and its card leaves.
    await run(testApp, action(cardFor(feed, seeded.gre241), "not_now"));
    const [tabled] = await db.select().from(issues).where(eq(issues.id, seeded.gre241));
    expect(tabled?.tabledAt).not.toBeNull();
    expect(cardFor(await build(seeded.companyId), seeded.gre241)).toBeNull();
  });

  // GRE-320: the card sent every instruction as a resume, and the comment route
  // refuses resume for in_review and backlog with a 409.
  it.each(["in_review", "backlog"] as const)("posts an instruction on a %s task and wakes its owner without moving it", async (status) => {
    const seeded = await seedLiveScenario();
    await db.update(issues).set({ status }).where(eq(issues.id, seeded.gre241));
    const testApp = app(seeded.companyId);
    const instruct = action(cardFor(await build(seeded.companyId), seeded.gre241), "instruct");

    const [response] = await run(testApp, instruct, "Use the main branch.");

    expect(response!.status).toBe(201);
    const [instruction] = await db.select().from(issueComments).where(eq(issueComments.issueId, seeded.gre241));
    expect(instruction?.body).toBe("Use the main branch.");
    // The comment route sends its wakes after it responds.
    await vi.waitFor(() => expect(wakeup).toHaveBeenCalledWith(seeded.workerId, expect.objectContaining({
      reason: "issue_commented",
      contextSnapshot: expect.objectContaining({ issueId: seeded.gre241, wakeCommentId: instruction!.id }),
    })));
    const [task] = await db.select().from(issues).where(eq(issues.id, seeded.gre241));
    expect(task?.status).toBe(status);
  });

  it.each(["todo", "in_progress", "blocked"] as const)("keeps the instruction a resume on a %s task", async (status) => {
    const seeded = await seedLiveScenario();
    await db.update(issues).set({ status }).where(eq(issues.id, seeded.gre241));
    const instruct = action(cardFor(await build(seeded.companyId), seeded.gre241), "instruct");
    expect(instruct.requests).toEqual([expect.objectContaining({ method: "POST", body: { resume: true } })]);
  });

  it("marks a recovery resolved and sends the task where the board chooses", async () => {
    const seeded = await seedLiveScenario();
    const testApp = app(seeded.companyId);
    const card = cardFor(await build(seeded.companyId), seeded.gre138);

    const resolve = action(card, "resolve");
    expect(resolve.input?.options?.map((option) => option.value)).toEqual(["done", "in_review", "todo"]);
    await run(testApp, resolve, "in_review");

    const [issue] = await db.select().from(issues).where(eq(issues.id, seeded.gre138));
    const [recovery] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, seeded.recoveryId));
    expect(issue?.status).toBe("in_review");
    expect(recovery?.status).toBe("resolved");
  });

  it("asks the owning agent for clarity, wakes it, and links its answer back to the same card", async () => {
    const seeded = await seedLiveScenario();
    const testApp = app(seeded.companyId);
    const card = cardFor(await build(seeded.companyId), seeded.gre138)!;
    const ask = action(card, "ask_clarity");
    const clientRequestId = randomUUID();

    const [response] = await run(testApp, {
      ...ask,
      requests: ask.requests.map((call) => ({ ...call, body: { ...call.body, clientRequestId } })),
    }, "Why does the ledger need a new table?");

    expect(response!.status).toBe(201);
    expect(response!.body).toMatchObject({ cardId: card.id, issueId: seeded.gre138, agentId: seeded.workerId, woken: true });
    expect(wakeup).toHaveBeenCalledWith(seeded.workerId, expect.objectContaining({
      reason: "issue_commented",
      contextSnapshot: expect.objectContaining({ issueId: seeded.gre138, wakeCommentId: response!.body.commentId }),
    }));
    const [question] = await db.select().from(issueComments).where(eq(issueComments.id, response!.body.commentId));
    expect(question?.body).toContain("Why does the ledger need a new table?");

    // A repeated click is the same question, not a second one.
    const repeat = await request(testApp).post(ask.requests[0]!.path)
      .send({ question: "Why does the ledger need a new table?", clientRequestId }).expect(200);
    expect(repeat.body.commentId).toBe(response!.body.commentId);
    expect(wakeup).toHaveBeenCalledTimes(1);

    const waiting = cardFor(await build(seeded.companyId), seeded.gre138)!;
    expect(waiting.id).toBe(card.id);
    expect(waiting.clarity).toMatchObject({ question: "Why does the ledger need a new table?", agent: { name: "Worker" }, answer: null });
    expect(waiting.nextStep).toMatch(/^Waiting for Worker to answer your question\./);

    await db.insert(issueComments).values({
      companyId: seeded.companyId,
      issueId: seeded.gre138,
      authorAgentId: seeded.workerId,
      authorType: "agent",
      body: "Costs need one row per client per month.",
      createdAt: new Date(Date.now() + 1000),
    });
    const answered = cardFor(await build(seeded.companyId), seeded.gre138)!;
    expect(answered.clarity?.answer?.body).toBe("Costs need one row per client per month.");
    expect(answered.nextStep).not.toMatch(/^Waiting for/);
  });

  // GRE-316: Mica had no GitHub access, and each of three tasks sent its own card.
  it("shows one card when three tasks of one agent wait for the same missing connection", async () => {
    const companyId = randomUUID();
    const micaId = randomUUID();
    const otherId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values([micaId, otherId].map((id) => ({
      id, companyId, name: id === micaId ? "Mica" : "Other", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    })));
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner" });
    const tasks = [303, 304, 305].map((number) => ({ id: randomUUID(), number }));
    const otherTask = randomUUID();
    await db.insert(issues).values([
      ...tasks.map(({ id, number }) => ({ id, companyId, identifier: `GRE-${number}`, issueNumber: number, title: `Task ${number}`, status: "in_review", priority: "medium", assigneeAgentId: micaId })),
      { id: otherTask, companyId, identifier: "GRE-306", issueNumber: 306, title: "Task 306", status: "in_progress", priority: "medium", assigneeAgentId: otherId },
    ]);
    const intent = (issueId: string, agentId: string) => ({
      companyId, issueId, kind: "connection_intent", status: "pending", title: "Connect GitHub",
      addresseeUserId: USER_ID, createdByAgentId: agentId,
      payload: { version: 1, serviceSlug: "github", serviceName: "GitHub", requestingAgentId: agentId, requestingAgentName: "Agent", phase: "requested" },
    });
    await db.insert(issueThreadInteractions).values([...tasks.map(({ id }) => intent(id, micaId)), intent(otherTask, otherId)]);
    // A question on one of the tasks stays on that task's own card.
    await db.insert(issueThreadInteractions).values({
      companyId, issueId: tasks[0]!.id, kind: "ask_user_questions", status: "pending", title: "Which branch?", createdByAgentId: micaId,
      payload: { version: 1, questions: [{ id: "branch", prompt: "Which branch?", selectionMode: "single", options: [{ id: "main", label: "main" }] }] },
    });

    const feed = await build(companyId);

    const shared = feed.cards.filter((card) => card.id.startsWith("connection:"));
    expect(shared).toHaveLength(1);
    expect(shared[0]).toMatchObject({
      id: `connection:${micaId}:github:`,
      kind: "connection",
      task: null,
      title: "Mica needs GitHub for 3 tasks",
      reason: "3 tasks wait for the same GitHub connection: GRE-303, GRE-304, GRE-305. One answer covers all of them.",
      waiting: { id: micaId, name: "Mica" },
    });
    expect(shared[0]!.items).toHaveLength(3);
    expect(action(shared[0]!, "reconnect")).toMatchObject({ type: "link", label: "Connect" });
    // No task card repeats the connection request.
    for (const { id } of tasks) {
      expect(cardFor(feed, id)?.kinds ?? []).not.toContain("connection");
    }
    expect(cardFor(feed, tasks[0]!.id)).toMatchObject({ kind: "question", kinds: ["question"] });
    // Another agent's single request keeps its own task card.
    expect(cardFor(feed, otherTask)).toMatchObject({ kind: "connection" });
    expect(feed.count).toBe(3);
    expect(feed.countsByKind).toMatchObject({ connection: 2, question: 1 });
  });

  it("refuses clarity on a card that is gone, and refuses agent callers", async () => {
    const seeded = await seedLiveScenario();
    await request(app(seeded.companyId))
      .post(`/api/companies/${seeded.companyId}/decisions-feed/cards/${encodeURIComponent(`task:${randomUUID()}`)}/clarity`)
      .send({ question: "Anything?" })
      .expect(404);
    await request(app(seeded.companyId, { type: "agent", source: "agent_key", companyId: seeded.companyId, agentId: seeded.workerId }))
      .get(`/api/companies/${seeded.companyId}/decisions-feed`)
      .expect(403);
    expect(wakeup).not.toHaveBeenCalled();
  });

  // GRE-450: asks that need John at the computer stay off the phone count.
  it("keeps 'at your desk' cards apart: out of the count, with the command and a Done that wakes the agent", async () => {
    const companyId = randomUUID();
    const workerId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({
      id: workerId, companyId, name: "Ridge", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    });
    await db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner",
    });
    const deskTask = randomUUID();
    const phoneTask = randomUUID();
    await db.insert(issues).values([
      { id: deskTask, companyId, identifier: "GRE-407", issueNumber: 407, title: "Restart WSL", status: "in_review", priority: "high", assigneeAgentId: workerId },
      { id: phoneTask, companyId, identifier: "GRE-408", issueNumber: 408, title: "Pick a name", status: "in_review", priority: "medium", assigneeAgentId: workerId },
    ]);
    const testApp = app(companyId);

    // The field rides on request_confirmation; "none" becomes a wake so Done reaches the agent.
    const created = await request(testApp)
      .post(`/api/issues/${deskTask}/interactions`)
      .send({
        kind: "request_confirmation",
        continuationPolicy: "none",
        payload: { version: 1, prompt: "Restart WSL on the host, then press Done.", atDesk: { command: "wsl --shutdown" } },
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ continuationPolicy: "wake_assignee", payload: { atDesk: { command: "wsl --shutdown" } } });
    // And on ask_user_questions.
    await request(testApp)
      .post(`/api/issues/${deskTask}/interactions`)
      .send({
        kind: "ask_user_questions",
        payload: {
          version: 1,
          atDesk: {},
          questions: [{ id: "wsl", prompt: "Did WSL come back?", selectionMode: "single", options: [{ id: "yes", label: "Yes" }] }],
        },
      })
      .expect(201);
    await request(testApp)
      .post(`/api/issues/${phoneTask}/interactions`)
      .send({ kind: "request_confirmation", payload: { version: 1, prompt: "Use the name Atlas?" } })
      .expect(201);

    const feed = await build(companyId);
    expect(feed.cards).toHaveLength(2);
    expect(cardFor(feed, phoneTask)?.atDesk).toBeNull();
    const desk = cardFor(feed, deskTask)!;
    expect(desk.atDesk).toEqual({ command: "wsl --shutdown" });
    // Only the phone card counts: badge, needs-me and the count route agree.
    expect(feed).toMatchObject({ count: 1, atDeskCount: 1 });
    const badge = await request(testApp).get(`/api/companies/${companyId}/sidebar-badges`).expect(200);
    expect(badge.body.decisions).toBe(1);
    const needsMe = await request(testApp).get(`/api/companies/${companyId}/needs-me`).expect(200);
    expect(needsMe.body.count).toBe(1);
    const count = await request(testApp).get(`/api/companies/${companyId}/decisions-feed/count`).expect(200);
    expect(count.body.count).toBe(1);

    // Done accepts the confirmation and wakes the agent to check.
    await run(testApp, action(desk, "done"));
    const [accepted] = await db.select().from(issueThreadInteractions)
      .where(eq(issueThreadInteractions.id, created.body.id));
    expect(accepted?.status).toBe("accepted");
    await vi.waitFor(() => expect(wakeup).toHaveBeenCalledWith(workerId, expect.anything()));
  });

  it("keeps a card on the phone when an at-desk ask shares it with phone work", async () => {
    const seeded = await seedLiveScenario();
    await db.insert(issueThreadInteractions).values({
      companyId: seeded.companyId,
      issueId: seeded.gre138,
      kind: "request_confirmation",
      status: "pending",
      createdByAgentId: seeded.workerId,
      payload: { version: 1, prompt: "Save the token on the host.", atDesk: { command: null } },
    });
    const feed = await build(seeded.companyId);
    const card = cardFor(feed, seeded.gre138)!;
    expect(card.kinds).toContain("recovery");
    expect(card.atDesk).toBeNull();
    expect(card.actions.map((candidate) => candidate.id)).not.toContain("done");
    expect(feed.atDeskCount).toBe(0);
  });

  /**
   * The live board on 3-4 Oct (GRE-504): one agent's runs stopped on setup
   * again and again, one failed run per wake, on several tasks.
   */
  const NO_DEFAULT = "Connect an account and choose your personal default";
  const NOT_PERMITTED = "This connection is not permitted for this agent";

  async function seedSetupFailures() {
    const companyId = randomUUID();
    const everestId = randomUUID();
    const beaconId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values([everestId, beaconId].map((id) => ({
      id,
      companyId,
      name: id === everestId ? "Everest" : "Beacon",
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: { aiConnection: { provider: "openai" } },
      permissions: {},
    })));
    await db.insert(companyMemberships).values({
      companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner",
    });
    let issueNumber = 600;
    async function task(agentId: string) {
      const id = randomUUID();
      issueNumber += 1;
      await db.insert(issues).values({
        id, companyId, identifier: `GRE-${issueNumber}`, issueNumber, title: `Task ${issueNumber}`, status: "blocked", priority: "medium", assigneeAgentId: agentId,
      });
      return id;
    }
    async function fail(agentId: string, issueId: string, error: string, at: Date) {
      const runId = randomUUID();
      await db.insert(heartbeatRuns).values({
        id: runId,
        companyId,
        agentId,
        invocationSource: "assignment",
        status: "failed",
        errorCode: "configuration_incomplete",
        error,
        resultJson: { configurationIncomplete: { reason: "ai_connection_unavailable", actionUrl: `/agents/${agentId}/runtime` } },
        contextSnapshot: { issueId },
        createdAt: at,
        finishedAt: at,
      });
      return runId;
    }
    /** The recovery the failure left on the task; it points at the newest run. */
    async function recover(agentId: string, issueId: string, latestRunId: string, at: Date) {
      const id = randomUUID();
      await db.insert(issueRecoveryActions).values({
        id,
        companyId,
        sourceIssueId: issueId,
        kind: "configuration_validation",
        status: "active",
        ownerType: "board",
        previousOwnerAgentId: agentId,
        returnOwnerAgentId: agentId,
        cause: "configuration_incomplete",
        fingerprint: `setup:${issueId}`,
        evidence: { latestRunId, failureSummary: "The run stopped before it started: setup is not complete." },
        nextAction: RECONNECT,
        createdAt: at,
        updatedAt: at,
      });
      return id;
    }
    const t0 = Date.now() - 6 * HOUR;
    const at = (hours: number) => new Date(t0 + hours * HOUR);
    const first = await task(everestId);
    const second = await task(everestId);
    await fail(everestId, first, NO_DEFAULT, at(0));
    const firstRun = await fail(everestId, first, NO_DEFAULT, at(1));
    const secondRun = await fail(everestId, second, NO_DEFAULT, at(2));
    const firstRecovery = await recover(everestId, first, firstRun, at(1));
    const secondRecovery = await recover(everestId, second, secondRun, at(2));
    return { companyId, everestId, beaconId, first, second, firstRecovery, secondRecovery, at, task, fail, recover };
  }

  function setupCards(feed: DecisionsFeed) {
    return feed.cards.filter((card) => card.setup);
  }

  it("shows repeated setup failures of one agent and cause as one card with a count, last seen and the fix link (GRE-504)", async () => {
    const seeded = await seedSetupFailures();

    const feed = await build(seeded.companyId);

    expect(feed.cards).toHaveLength(1);
    const card = feed.cards[0]!;
    expect(card.id).toMatch(new RegExp(`^setup:${seeded.everestId}:ai_connection_unavailable:`));
    expect(card).toMatchObject({
      kind: "recovery",
      task: null,
      title: "Everest cannot start: setup is not complete",
      reason: NO_DEFAULT,
      waiting: { id: seeded.everestId, name: "Everest" },
    });
    expect(card.setup).toEqual({
      agent: { id: seeded.everestId, name: "Everest" },
      cause: NO_DEFAULT,
      failureCount: 3,
      lastSeenAt: seeded.at(2).toISOString(),
      fixHref: `/agents/${seeded.everestId}/runtime`,
      tasks: [
        { id: seeded.first, identifier: "GRE-601", title: "Task 601" },
        { id: seeded.second, identifier: "GRE-602", title: "Task 602" },
      ],
      fixedAt: null,
    });
    expect(card.actions[0]).toMatchObject({ id: "fix_setup", type: "link", href: `/agents/${seeded.everestId}/runtime` });
    expect(feed.count).toBe(1);

    // A later failure with the same cause adds to the count, not a new card.
    await seeded.fail(seeded.everestId, seeded.second, NO_DEFAULT, seeded.at(3));
    const later = await build(seeded.companyId);
    expect(later.cards).toHaveLength(1);
    expect(later.cards[0]!.setup).toMatchObject({ failureCount: 4, lastSeenAt: seeded.at(3).toISOString() });

    // Retry all sends every stopped task back to its owner, through the same endpoint as one task's Retry.
    const retry = action(card, "retry");
    expect(retry.label).toBe("Retry all 2");
    await run(app(seeded.companyId), retry);
    const retried = await db.select({ status: issues.status }).from(issues).where(eq(issues.assigneeAgentId, seeded.everestId));
    expect(retried.map((row) => row.status)).toEqual(["todo", "todo"]);
  });

  it("keeps a different cause or a different agent on its own card (GRE-504)", async () => {
    const seeded = await seedSetupFailures();
    const third = await seeded.task(seeded.everestId);
    const thirdRun = await seeded.fail(seeded.everestId, third, NOT_PERMITTED, seeded.at(3));
    await seeded.recover(seeded.everestId, third, thirdRun, seeded.at(3));
    const beaconTask = await seeded.task(seeded.beaconId);
    const beaconRun = await seeded.fail(seeded.beaconId, beaconTask, NO_DEFAULT, seeded.at(4));
    await seeded.recover(seeded.beaconId, beaconTask, beaconRun, seeded.at(4));

    const feed = await build(seeded.companyId);

    const cards = setupCards(feed);
    expect(cards).toHaveLength(3);
    expect(feed.count).toBe(3);
    const byCause = (agentId: string, cause: string) =>
      cards.filter((card) => card.setup!.agent?.id === agentId && card.setup!.cause === cause);
    expect(byCause(seeded.everestId, NO_DEFAULT)).toHaveLength(1);
    expect(byCause(seeded.everestId, NO_DEFAULT)[0]!.setup!.failureCount).toBe(3);
    // One task of its own keeps its task card, with the setup count and fix link on it.
    const notPermitted = byCause(seeded.everestId, NOT_PERMITTED)[0]!;
    expect(notPermitted).toMatchObject({ id: `task:${third}`, title: "GRE-603 Task 603" });
    expect(notPermitted.setup).toMatchObject({ failureCount: 1, fixHref: `/agents/${seeded.everestId}/runtime` });
    expect(notPermitted.actions.map((candidate) => candidate.id)).toEqual(expect.arrayContaining(["fix_setup", "retry", "reassign"]));
    const beacon = byCause(seeded.beaconId, NO_DEFAULT)[0]!;
    expect(beacon).toMatchObject({ id: `task:${beaconTask}`, waiting: { name: "Beacon" } });
    expect(beacon.setup).toMatchObject({ failureCount: 1, fixHref: `/agents/${seeded.beaconId}/runtime` });
  });

  it("clears the setup card once the agent's next run succeeds (GRE-504)", async () => {
    const seeded = await seedSetupFailures();
    await db.insert(heartbeatRuns).values({
      companyId: seeded.companyId,
      agentId: seeded.everestId,
      invocationSource: "assignment",
      status: "succeeded",
      createdAt: seeded.at(4),
      finishedAt: seeded.at(4),
    });

    const fixed = await build(seeded.companyId);

    // The setup item is gone. The two tasks it stopped are still blocked, so
    // one card says the setup works again and offers one Retry for both.
    expect(fixed.cards).toHaveLength(1);
    const card = fixed.cards[0]!;
    expect(card.title).toBe("Everest's setup works again: 2 tasks still stopped");
    expect(card.reason).toContain("The setup works again");
    expect(card.setup?.fixedAt).toBe(seeded.at(4).toISOString());
    expect(card.actions.map((candidate) => candidate.id)).not.toContain("fix_setup");
    expect(action(card, "retry").requests).toHaveLength(2);

    // Once the tasks move on, nothing is left.
    await db.update(issues).set({ status: "todo" }).where(eq(issues.assigneeAgentId, seeded.everestId));
    expect((await build(seeded.companyId)).cards).toEqual([]);
  });

  describe("a stopped chat conversation (GRE-6508)", () => {
    /**
     * GRE-6273 "Chat with Everest" on 27 Nov: a run stopped on an incomplete
     * setup, the recovery blocked the chat, and the setup later worked again.
     */
    let seeds = 0;
    async function seedStoppedChat(input: { setupFixed: boolean }) {
      // One test may press each option on a fresh chat; prefixes are unique.
      const prefix = `GC${(seeds += 1)}`;
      const companyId = randomUUID();
      const everestId = randomUUID();
      const chat = randomUUID();
      const failedAt = new Date(Date.now() - 3 * HOUR);
      await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: prefix, requireBoardApprovalForNewAgents: false });
      await db.insert(agents).values({
        id: everestId, companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "codex_local",
        adapterConfig: {}, runtimeConfig: { aiConnection: { provider: "anthropic" } }, permissions: {},
      });
      await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner" });
      await db.insert(issues).values({
        id: chat, companyId, identifier: `${prefix}-6273`, issueNumber: 6273, title: "Chat with Everest", status: "blocked", priority: "medium",
        assigneeAgentId: everestId, conversationAgentId: everestId, conversationUserId: USER_ID, conversationState: "active",
        blockedTransitionAt: failedAt,
      });
      const runId = randomUUID();
      await db.insert(heartbeatRuns).values({
        id: runId, companyId, agentId: everestId, invocationSource: "assignment", status: "failed",
        errorCode: "configuration_incomplete", error: NO_DEFAULT,
        resultJson: { configurationIncomplete: { reason: "ai_connection_unavailable", actionUrl: `/agents/${everestId}/runtime` } },
        contextSnapshot: { issueId: chat }, createdAt: failedAt, finishedAt: failedAt,
      });
      const recoveryId = randomUUID();
      await db.insert(issueRecoveryActions).values({
        id: recoveryId, companyId, sourceIssueId: chat, kind: "configuration_validation", status: "active", ownerType: "board",
        previousOwnerAgentId: everestId, returnOwnerAgentId: everestId, cause: "configuration_incomplete",
        fingerprint: `setup:${chat}`, evidence: { latestRunId: runId, failureSummary: "The run stopped before it started: setup is not complete." },
        nextAction: RECONNECT, wakePolicy: { type: "board_escalation", reason: "configuration_incomplete", preservesSourceAssignee: true },
        createdAt: failedAt, updatedAt: failedAt,
      });
      if (input.setupFixed) {
        const fixedAt = new Date(failedAt.getTime() + HOUR);
        await db.insert(heartbeatRuns).values({
          companyId, agentId: everestId, invocationSource: "assignment", status: "succeeded", createdAt: fixedAt, finishedAt: fixedAt,
        });
      }
      return { companyId, everestId, chat, recoveryId, failedAt };
    }

    /** Runs an action as the UI does, with a fresh clientRequestId where the request asks for one. */
    async function press(testApp: express.Express, found: DecisionCardAction, value?: string) {
      for (const call of found.requests) {
        const body = {
          ...call.body,
          ...(found.input && value !== undefined ? { [found.input.field]: value } : {}),
          ...(call.clientRequestId ? { clientRequestId: randomUUID() } : {}),
        };
        const agent = request(testApp);
        const response = call.method === "PATCH" ? await agent.patch(call.path).send(body) : await agent.post(call.path).send(body);
        expect(response.status, `${found.id} ${call.method} ${call.path}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
      }
    }

    it("dates a ready-to-retry card from the failure, never 1 Jan 1970", async () => {
      const seeded = await seedStoppedChat({ setupFixed: true });
      const card = cardFor(await build(seeded.companyId), seeded.chat)!;
      expect(card).toMatchObject({ kind: "recovery", items: [] });
      expect(card.activityAt).toBe(seeded.failedAt.toISOString());
      expect(card.why.waitingSince).toBe(seeded.failedAt.toISOString());
    });

    for (const setupFixed of [false, true]) {
      it(`offers only options that work on a chat${setupFixed ? " after the setup is fixed" : ""}`, async () => {
        const first = await seedStoppedChat({ setupFixed });
        const shown = cardFor(await build(first.companyId), first.chat)!;
        const ids = shown.actions.filter((candidate) => candidate.type !== "link").map((candidate) => candidate.id);
        // A chat keeps its agent and is never cancelled.
        expect(ids).not.toContain("reassign");
        expect(ids).not.toContain("cancel_task");
        expect(ids).toEqual(expect.arrayContaining(["retry", "instruct", "resolve", "not_now"]));
        // Mark resolved asks nothing: a chat has no "Done" to move to.
        expect(action(shown, "resolve").input).toBeNull();

        for (const id of ids) {
          const seeded = id === ids[0] ? first : await seedStoppedChat({ setupFixed });
          const card = cardFor(await build(seeded.companyId), seeded.chat)!;
          const found = action(card, id);
          await press(app(seeded.companyId), found, found.input?.type === "text" ? "Carry on with the reply." : undefined);
        }
      });
    }

    it("Mark resolved clears the card and puts the chat back to waiting with the same agent", async () => {
      const seeded = await seedStoppedChat({ setupFixed: true });
      const card = cardFor(await build(seeded.companyId), seeded.chat)!;
      await press(app(seeded.companyId), action(card, "resolve"));

      const [chat] = await db.select().from(issues).where(eq(issues.id, seeded.chat));
      const [recovery] = await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, seeded.recoveryId));
      expect(chat).toMatchObject({ status: "in_review", conversationState: "waiting", assigneeAgentId: seeded.everestId, conversationAgentId: seeded.everestId });
      expect(recovery?.status).toBe("resolved");
      expect(cardFor(await build(seeded.companyId), seeded.chat)).toBeNull();
    });

    it("parks the chat when an older card still sends Done", async () => {
      const seeded = await seedStoppedChat({ setupFixed: false });
      const response = await request(app(seeded.companyId))
        .post(`/api/issues/${seeded.chat}/recovery-actions/resolve`)
        .send({ actionId: seeded.recoveryId, outcome: "restored", sourceIssueStatus: "done", resolutionNote: "Marked resolved from Decisions." });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const [chat] = await db.select().from(issues).where(eq(issues.id, seeded.chat));
      expect(chat).toMatchObject({ status: "in_review", conversationState: "waiting", assigneeAgentId: seeded.everestId });
    });
  });

  describe("review cards (GRE-870)", () => {
    const OTHER_USER_ID = "other-user";

    afterEach(async () => {
      // The agent's run is named by its activity rows: clear them before the runs go.
      await db.delete(activityLog);
      await db.delete(authUsers).where(inArray(authUsers.id, [USER_ID, OTHER_USER_ID]));
    });

    /**
     * GRE-800 on 5 Oct: the task waits on John's review stage, Mason gets it
     * back. The card showed Reassign and Cancel but no Approve.
     */
    async function seedReview(input: {
      reviewer: { type: "user"; userId: string } | { type: "agent" };
      responsibleUserId?: string;
      changesRequestedCount?: number;
      /** Holds the stage though not listed in it (the old round-cap escalation). */
      escalatedTo?: string;
    }) {
      const companyId = randomUUID();
      const masonId = randomUUID();
      const keystoneId = randomUUID();
      const issueId = randomUUID();
      const stageId = randomUUID();
      const now = new Date();
      await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
      await db.insert(agents).values([[masonId, "Mason"], [keystoneId, "Keystone"]].map(([id, name]) => ({
        id: id!, companyId, name: name!, role: "engineer", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
      })));
      await db.insert(authUsers).values([
        { id: USER_ID, name: "John Prempeh", email: "john@example.com", createdAt: now, updatedAt: now },
        { id: OTHER_USER_ID, name: "Other User", email: "other@example.com", createdAt: now, updatedAt: now },
      ]);
      await db.insert(companyMemberships).values([USER_ID, OTHER_USER_ID].map((principalId) => ({
        companyId, principalType: "user", principalId, status: "active", membershipRole: "owner",
      })));
      const stageParticipant = input.reviewer.type === "user"
        ? { type: "user" as const, userId: input.reviewer.userId, agentId: null }
        : { type: "agent" as const, userId: null, agentId: keystoneId };
      const participant = input.escalatedTo
        ? { type: "user" as const, userId: input.escalatedTo, agentId: null }
        : stageParticipant;
      await db.insert(issues).values({
        id: issueId,
        companyId,
        identifier: "GRE-800",
        issueNumber: 800,
        title: "Approval card shows the full send",
        status: "in_review",
        priority: "high",
        responsibleUserId: input.responsibleUserId ?? null,
        assigneeAgentId: participant.agentId,
        assigneeUserId: participant.userId,
        executionPolicy: {
          mode: "normal",
          commentRequired: true,
          stages: [{ id: stageId, type: "review", approvalsNeeded: 1, participants: [{ id: randomUUID(), ...stageParticipant }] }],
        },
        executionState: {
          status: "pending",
          currentStageId: stageId,
          currentStageIndex: 0,
          currentStageType: "review",
          currentParticipant: participant,
          returnAssignee: { type: "agent", agentId: masonId, userId: null },
          completedStageIds: [],
          lastDecisionId: null,
          lastDecisionOutcome: null,
          changesRequestedCount: input.changesRequestedCount ?? 0,
        },
      });
      return { companyId, masonId, keystoneId, issueId };
    }

    function otherUserApp(companyId: string) {
      return app(companyId, {
        type: "board",
        source: "session",
        userId: OTHER_USER_ID,
        companyIds: [companyId],
        memberships: [{ companyId, status: "active", membershipRole: "owner" }],
        isInstanceAdmin: false,
      });
    }

    // GRE-844: a review with no reviewer left showed only Reassign and Cancel.
    async function seedStalledReview() {
      const companyId = randomUUID();
      const ridgeId = randomUUID();
      const issueId = randomUUID();
      const now = new Date();
      await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: "GRE", requireBoardApprovalForNewAgents: false });
      await db.insert(agents).values({
        id: ridgeId, companyId, name: "Ridge", role: "engineer", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
      });
      await db.insert(authUsers).values({ id: USER_ID, name: "John Prempeh", email: "john@example.com", createdAt: now, updatedAt: now });
      await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner" });
      await db.insert(issues).values({
        id: issueId, companyId, identifier: "GRE-844", issueNumber: 844, title: "Billing page", status: "in_review", priority: "medium", assigneeAgentId: ridgeId,
      });
      return { companyId, ridgeId, issueId };
    }

    // GRE-6542: John asks the agent a question on his review card and gets the
    // answer there, while Approve and Request changes stay on the card.
    it("asks the agent that sent a review a question, keeps the review, and shows the mini chat", async () => {
      const seeded = await seedReview({ reviewer: { type: "user", userId: USER_ID } });
      const testApp = app(seeded.companyId);
      const card = cardFor(await build(seeded.companyId), seeded.issueId)!;
      const ask = action(card, "ask_clarity");
      expect(ask.disabledReason).toBeNull();
      expect(ask.description).toContain("The review stays with you.");

      const [response] = await run(testApp, ask, "Which source did you use for the prices?");
      expect(response!.status).toBe(201);
      expect(response!.body).toMatchObject({ agentId: seeded.masonId, woken: true });
      expect(wakeup).toHaveBeenCalledWith(seeded.masonId, expect.objectContaining({ reason: "issue_commented" }));
      const [still] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(still).toMatchObject({ status: "in_review", assigneeUserId: USER_ID, assigneeAgentId: null });

      await db.insert(issueComments).values({
        companyId: seeded.companyId,
        issueId: seeded.issueId,
        authorAgentId: seeded.masonId,
        authorType: "agent",
        body: "The 2026 supplier list.",
        createdAt: new Date(),
      });
      // Keep the follow-up question strictly after the answer.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const [second] = await run(testApp, ask, "Is that list current?");
      expect(second!.status).toBe(201);

      const answered = cardFor(await build(seeded.companyId), seeded.issueId)!;
      expect(answered.clarity?.thread?.map((message) => [message.from, message.body])).toEqual([
        ["you", "Which source did you use for the prices?"],
        ["agent", "The 2026 supplier list."],
        ["you", "Is that list current?"],
      ]);
      expect(answered.actions.map((candidate) => candidate.id)).toEqual(expect.arrayContaining(["approve", "request_changes"]));
    });

    it("gives a review with no reviewer a plain ask and Approve, Request changes and Send back (GRE-1421)", async () => {
      const seeded = await seedStalledReview();
      const card = cardFor(await build(seeded.companyId), seeded.issueId);

      expect(card?.kind).toBe("review");
      expect(card?.reason).toBe("Ridge says the work is finished. No reviewer is set, so the task waits for you.");
      expect(card?.nextStep).toBe("Check the result. Then approve it, ask for changes, or send it back to work.");
      expect(card!.actions.map((candidate) => candidate.id).slice(0, 3)).toEqual(["approve", "request_changes", "send_back"]);
      expect(action(card, "approve").description).toBe("The task is marked done.");
      expect(action(card, "request_changes").description).toBe("The task goes back to Ridge with your note. Write a note first.");
      expect(action(card, "request_changes").input).toEqual(expect.objectContaining({ field: "note", required: true }));
      expect(action(card, "send_back").description).toBe("The task goes back to Ridge to continue. No note is necessary.");
      // No internal words in what John reads.
      expect([card!.reason, card!.nextStep, ...card!.actions.map((candidate) => candidate.description)].join(" "))
        .not.toMatch(/stalled|execution policy/i);

      await run(app(seeded.companyId), action(card, "request_changes"), "Show the allowance too.");
      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(task?.status).toBe("todo");
      const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, seeded.issueId));
      expect(comments.map((comment) => comment.body)).toContain("Show the allowance too.");
    });

    it("approves a review with no reviewer from the card", async () => {
      const seeded = await seedStalledReview();
      await run(app(seeded.companyId), action(cardFor(await build(seeded.companyId), seeded.issueId), "approve"));
      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(task?.status).toBe("done");
      expect(cardFor(await build(seeded.companyId), seeded.issueId)).toBeNull();
    });

    it("shows the reviewer Approve and Request changes, names them, and approving finishes the review", async () => {
      const seeded = await seedReview({ reviewer: { type: "user", userId: USER_ID } });
      const card = cardFor(await build(seeded.companyId), seeded.issueId);

      expect(card?.kind).toBe("review");
      expect(card?.reviewer).toEqual({ type: "user", id: USER_ID, name: "John Prempeh", isYou: true });
      // Mason gets the task back, so Mason is the one waiting.
      expect(card?.waiting?.name).toBe("Mason");
      const ids = card!.actions.map((candidate) => candidate.id);
      expect(ids.slice(0, 2)).toEqual(["approve", "request_changes"]);
      expect(action(card, "request_changes").input).toEqual(expect.objectContaining({ field: "comment", required: true }));

      await run(app(seeded.companyId), action(card, "approve"));

      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(task?.status).toBe("done");
      expect((task?.executionState as { status?: string } | null)?.status).toBe("completed");
      const [decision] = await db.select().from(issueExecutionDecisions).where(eq(issueExecutionDecisions.issueId, seeded.issueId));
      expect(decision).toEqual(expect.objectContaining({ outcome: "approved", actorUserId: USER_ID, body: "Approved from Decisions." }));
      expect(cardFor(await build(seeded.companyId), seeded.issueId)).toBeNull();
    });

    it("sends the task back to its owner with the reason, and refuses Request changes with no reason", async () => {
      const seeded = await seedReview({ reviewer: { type: "user", userId: USER_ID } });
      const testApp = app(seeded.companyId);
      const requestChanges = action(cardFor(await build(seeded.companyId), seeded.issueId), "request_changes");

      const empty = await request(testApp).patch(requestChanges.requests[0]!.path).send(requestChanges.requests[0]!.body);
      expect(empty.status).toBe(422);
      const [unchanged] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(unchanged?.status).toBe("in_review");

      await run(testApp, requestChanges, "Render the HTML part as a page.");

      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(task?.status).toBe("in_progress");
      expect(task?.assigneeAgentId).toBe(seeded.masonId);
      expect((task?.executionState as { status?: string } | null)?.status).toBe("changes_requested");
      const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, seeded.issueId));
      expect(comments.map((comment) => comment.body)).toContain("Render the HTML part as a page.");
    });

    it("gives another user no verdict buttons, names the reviewer, and the server refuses their approval", async () => {
      const seeded = await seedReview({ reviewer: { type: "user", userId: USER_ID } });
      const card = cardFor(await decisionsFeedService(db).build(seeded.companyId, { userId: OTHER_USER_ID }), seeded.issueId);

      expect(card?.reviewer).toEqual({ type: "user", id: USER_ID, name: "John Prempeh", isYou: false });
      expect(card?.nextStep).toBe("The task stays in review until John Prempeh approves it or asks for changes.");
      const ids = card!.actions.map((candidate) => candidate.id);
      expect(ids).not.toContain("approve");
      expect(ids).not.toContain("request_changes");

      // The reviewer's own action, sent by an agent that is not the reviewer, is refused.
      const reviewerCard = cardFor(await build(seeded.companyId), seeded.issueId);
      const approve = action(reviewerCard, "approve").requests[0]!;
      const agentApp = app(seeded.companyId, { type: "agent", agentId: seeded.keystoneId, companyId: seeded.companyId, source: "agent_key" });
      const refused = await request(agentApp).patch(approve.path).send(approve.body);
      expect([403, 422]).toContain(refused.status);
      const [stillPending] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(stillPending?.status).toBe("in_review");
      expect((stillPending?.executionState as { status?: string } | null)?.status).toBe("pending");

      // Another board user may still force-close the task (existing board
      // override), but that dissolves the review: it is never recorded as approved.
      const forced = await request(otherUserApp(seeded.companyId)).patch(approve.path).send(approve.body);
      expect(forced.status).toBe(200);
      const [closed] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(closed?.executionState).toBeNull();
      expect(await db.select().from(issueExecutionDecisions).where(eq(issueExecutionDecisions.issueId, seeded.issueId))).toEqual([]);
    });

    function agentAppFor(seeded: { companyId: string; issueId: string }, agentId: string) {
      const runId = randomUUID();
      return db.insert(heartbeatRuns).values({
        id: runId, companyId: seeded.companyId, agentId, invocationSource: "assignment",
        status: "running", contextSnapshot: { issueId: seeded.issueId },
      }).then(() => app(seeded.companyId, { type: "agent", agentId, companyId: seeded.companyId, source: "agent_key", runId }));
    }

    // GRE-2161: on GRE-2118 the author's resubmit after three rounds handed
    // Keystone's PR review to John, who was not in the stage.
    it("keeps an agent stage with its agent reviewer after the agent's last round", async () => {
      const seeded = await seedReview({ reviewer: { type: "agent" }, responsibleUserId: USER_ID, changesRequestedCount: 2 });

      const third = await request(await agentAppFor(seeded, seeded.keystoneId)).patch(`/api/issues/${seeded.issueId}`)
        .send({ status: "in_progress", comment: "Not ready: the branch conflicts with main." });
      expect(third.status, JSON.stringify(third.body)).toBe(200);
      const [returned] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(returned?.status).toBe("in_progress");
      expect(returned?.assigneeAgentId).toBe(seeded.masonId);

      const resubmit = await request(await agentAppFor(seeded, seeded.masonId)).patch(`/api/issues/${seeded.issueId}`)
        .send({ status: "in_review", comment: "Merged main; mergeable again." });
      expect(resubmit.status, JSON.stringify(resubmit.body)).toBe(200);

      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      const state = task?.executionState as { status?: string; currentParticipant?: { type: string; agentId: string | null } } | null;
      expect(task?.status).toBe("in_review");
      expect(state?.status).toBe("pending");
      expect(state?.currentParticipant).toEqual(expect.objectContaining({ type: "agent", agentId: seeded.keystoneId }));
      expect(task?.assigneeAgentId).toBe(seeded.keystoneId);
      expect(task?.assigneeUserId).toBeNull();
    });

    // GRE-2164: the loop still needs a signal, but for agent work it goes to
    // the author's manager, not to John, and once per loop.
    describe("review loop notice", () => {
      const NOTICE_TEXT = "times in a row on this review";

      async function noticeComments(issueId: string) {
        const rows = await db.select().from(issueComments).where(eq(issueComments.issueId, issueId));
        return rows.filter((row) => row.body.includes(NOTICE_TEXT));
      }

      async function loopRound(seeded: { companyId: string; issueId: string; keystoneId: string; masonId: string }, round: number) {
        const verdict = await request(await agentAppFor(seeded, seeded.keystoneId)).patch(`/api/issues/${seeded.issueId}`)
          .send({ status: "in_progress", comment: `Round ${round}: the branch conflicts with main.` });
        expect(verdict.status, JSON.stringify(verdict.body)).toBe(200);
        const resubmit = await request(await agentAppFor(seeded, seeded.masonId)).patch(`/api/issues/${seeded.issueId}`)
          .send({ status: "in_review", comment: `Round ${round}: merged main.` });
        expect(resubmit.status, JSON.stringify(resubmit.body)).toBe(200);
      }

      it("tells the author's manager agent once at round 3, not a board user, and keeps the stage with the reviewer", async () => {
        const seeded = await seedReview({ reviewer: { type: "agent" }, responsibleUserId: USER_ID, changesRequestedCount: 1 });
        const everestId = randomUUID();
        await db.insert(agents).values({
          id: everestId, companyId: seeded.companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
        });
        await db.update(agents).set({ reportsTo: everestId }).where(eq(agents.id, seeded.masonId));

        await loopRound(seeded, 2);
        expect(await noticeComments(seeded.issueId)).toEqual([]);

        await loopRound(seeded, 3);
        const [notice, ...extra] = await noticeComments(seeded.issueId);
        expect(extra).toEqual([]);
        expect(notice?.authorAgentId).toBeNull();
        expect(notice?.authorUserId).toBeNull();
        expect(notice?.body).toContain(`(agent://${everestId}`);
        expect(notice?.body).toContain("Keystone has asked Mason for changes 3 times in a row");
        expect(notice?.body).not.toContain("user://");
        await vi.waitFor(() => expect(wakeup).toHaveBeenCalledWith(everestId, expect.objectContaining({
          reason: "issue_comment_mentioned",
          payload: expect.objectContaining({ issueId: seeded.issueId, commentId: notice!.id }),
        })));

        wakeup.mockClear();
        await loopRound(seeded, 4);
        await loopRound(seeded, 5);
        expect(await noticeComments(seeded.issueId)).toHaveLength(1);
        expect(wakeup).not.toHaveBeenCalledWith(everestId, expect.anything());

        const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
        const state = task?.executionState as { status?: string; changesRequestedCount?: number; currentParticipant?: { type: string; agentId: string | null } } | null;
        expect(task?.status).toBe("in_review");
        expect(task?.assigneeAgentId).toBe(seeded.keystoneId);
        expect(task?.assigneeUserId).toBeNull();
        expect(state?.changesRequestedCount).toBe(5);
        expect(state?.currentParticipant).toEqual(expect.objectContaining({ type: "agent", agentId: seeded.keystoneId }));
      });

      it("tells John when John created the issue", async () => {
        const seeded = await seedReview({ reviewer: { type: "agent" }, responsibleUserId: USER_ID, changesRequestedCount: 2 });
        await db.update(issues).set({ createdByUserId: USER_ID }).where(eq(issues.id, seeded.issueId));

        await loopRound(seeded, 3);
        const notices = await noticeComments(seeded.issueId);
        expect(notices).toHaveLength(1);
        expect(notices[0]?.body).toContain(`(user://${USER_ID})`);
        expect(notices[0]?.body).not.toContain("agent://");
      });
    });

    it("lets the listed agent reviewer take back a stage left on a person outside it", async () => {
      // The GRE-2118 data: Keystone's stage, held by John after the old round cap.
      const seeded = await seedReview({ reviewer: { type: "agent" }, escalatedTo: USER_ID, changesRequestedCount: 3 });

      const res = await request(await agentAppFor(seeded, seeded.keystoneId)).patch(`/api/issues/${seeded.issueId}`)
        .send({ status: "in_review" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);

      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      const state = task?.executionState as { status?: string; currentParticipant?: { type: string; agentId: string | null } } | null;
      expect(task?.status).toBe("in_review");
      expect(task?.assigneeAgentId).toBe(seeded.keystoneId);
      expect(task?.assigneeUserId).toBeNull();
      expect(state?.status).toBe("pending");
      expect(state?.currentParticipant).toEqual(expect.objectContaining({ type: "agent", agentId: seeded.keystoneId }));
    });

    it("says a comment sent with a refused reassignment was not saved, and a plain comment still posts", async () => {
      const seeded = await seedReview({ reviewer: { type: "agent" } });
      const masonApp = await agentAppFor(seeded, seeded.masonId);

      const refused = await request(masonApp).patch(`/api/issues/${seeded.issueId}`)
        .send({ comment: "looks like we are good to go", assigneeAgentId: seeded.masonId });
      expect(refused.status).toBe(422);
      expect(refused.body.error).toMatch(/^Comment not saved\./);
      expect(await db.select().from(issueComments).where(eq(issueComments.issueId, seeded.issueId))).toEqual([]);

      const posted = await request(otherUserApp(seeded.companyId)).post(`/api/issues/${seeded.issueId}/comments`)
        .send({ body: "looks like we are good to go" });
      expect(posted.status).toBe(201);
      const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
      expect(task?.status).toBe("in_review");
      expect((task?.executionState as { currentParticipant?: { agentId: string | null } } | null)?.currentParticipant?.agentId).toBe(seeded.keystoneId);
    });

    describe("a review left on the legacy local-board user", () => {
      const BEN_ID = "ben-admin";

      afterEach(async () => {
        await db.delete(authUsers).where(eq(authUsers.id, BEN_ID));
      });

      /**
       * Live on 6 Oct: GRE-800, GRE-656 and GRE-822 wait on `local-board`,
       * which nobody can sign in as. John (owner) must get the verdict; Ben
       * (admin) and an owner of another company must not.
       */
      async function seedLocalBoardReview() {
        const seeded = await seedReview({ reviewer: { type: "user", userId: "local-board" } });
        const now = new Date();
        await db.insert(authUsers).values({ id: BEN_ID, name: "Ben", email: "ben@example.com", createdAt: now, updatedAt: now });
        // John stays owner; the second user becomes Ben's kind of member: an admin.
        await db.update(companyMemberships).set({ membershipRole: "admin" })
          .where(eq(companyMemberships.principalId, OTHER_USER_ID));
        await db.insert(companyMemberships).values([
          { companyId: seeded.companyId, principalType: "user", principalId: "local-board", status: "active", membershipRole: "owner" },
          { companyId: seeded.companyId, principalType: "user", principalId: BEN_ID, status: "active", membershipRole: "admin" },
        ]);
        return seeded;
      }

      function boardApp(companyId: string, userId: string, membershipRole: string) {
        return app(companyId, {
          type: "board",
          source: "session",
          userId,
          companyIds: [companyId],
          memberships: [{ companyId, status: "active", membershipRole }],
          isInstanceAdmin: false,
        });
      }

      it("gives the owner Approve and Request changes, and the approval is recorded as theirs", async () => {
        const seeded = await seedLocalBoardReview();
        const card = cardFor(await build(seeded.companyId), seeded.issueId);

        expect(card?.reviewer).toEqual({ type: "user", id: "local-board", name: "Board", isYou: true });
        expect(card?.nextStep).toBe("The task stays in review until you approve it or ask for changes.");
        expect(card!.actions.map((candidate) => candidate.id).slice(0, 2)).toEqual(["approve", "request_changes"]);

        await run(app(seeded.companyId), action(card, "approve"));

        const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
        expect(task?.status).toBe("done");
        expect((task?.executionState as { status?: string } | null)?.status).toBe("completed");
        const [decision] = await db.select().from(issueExecutionDecisions).where(eq(issueExecutionDecisions.issueId, seeded.issueId));
        expect(decision).toEqual(expect.objectContaining({ outcome: "approved", actorUserId: USER_ID }));
      });

      it("lets the owner request changes on a local-board review", async () => {
        const seeded = await seedLocalBoardReview();
        const requestChanges = action(cardFor(await build(seeded.companyId), seeded.issueId), "request_changes");

        await run(app(seeded.companyId), requestChanges, "Render the HTML part as a page.");

        const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
        expect(task?.status).toBe("in_progress");
        expect(task?.assigneeAgentId).toBe(seeded.masonId);
        expect((task?.executionState as { status?: string } | null)?.status).toBe("changes_requested");
      });

      it("gives an admin no verdict, and never records the admin's approval", async () => {
        const seeded = await seedLocalBoardReview();
        const card = cardFor(await decisionsFeedService(db).build(seeded.companyId, { userId: BEN_ID }), seeded.issueId);

        expect(card?.reviewer).toEqual(expect.objectContaining({ id: "local-board", isYou: false }));
        expect(card!.actions.map((candidate) => candidate.id)).not.toContain("approve");
        expect(card!.actions.map((candidate) => candidate.id)).not.toContain("request_changes");

        // A comment that reads as an approval does not finish the review for Ben.
        const comment = await request(boardApp(seeded.companyId, BEN_ID, "admin"))
          .post(`/api/issues/${seeded.issueId}/comments`)
          .send({ body: "## Review: APPROVED\n\nLooks good." });
        expect(comment.status).toBe(201);
        const [task] = await db.select().from(issues).where(eq(issues.id, seeded.issueId));
        expect(task?.status).toBe("in_review");
        expect(await db.select().from(issueExecutionDecisions).where(eq(issueExecutionDecisions.issueId, seeded.issueId))).toEqual([]);
      });

      it("gives an owner of another company nothing for this company's local-board review", async () => {
        const seeded = await seedLocalBoardReview();
        const elsewhereId = randomUUID();
        const strangerId = "other-company-owner";
        await db.insert(companies).values({ id: elsewhereId, name: "Else Co", issuePrefix: "ELS", requireBoardApprovalForNewAgents: false });
        await db.insert(companyMemberships).values({
          companyId: elsewhereId, principalType: "user", principalId: strangerId, status: "active", membershipRole: "owner",
        });

        // Review cards go to the person they wait on (Ben's access, Nov 2026): a stranger gets none.
        const card = cardFor(await decisionsFeedService(db).build(seeded.companyId, { userId: strangerId }), seeded.issueId);
        expect(card).toBeNull();
      });

      it("counts the owner's local-board tasks as theirs in Needs me and the my-tasks list", async () => {
        const seeded = await seedLocalBoardReview();
        const assignedId = randomUUID();
        await db.insert(issues).values({
          id: assignedId, companyId: seeded.companyId, identifier: "GRE-656", issueNumber: 656,
          title: "Old board task", status: "todo", priority: "medium", assigneeUserId: "local-board",
        });

        const mine = await request(app(seeded.companyId)).get(`/api/companies/${seeded.companyId}/issues?assigneeUserId=me`);
        expect(mine.status).toBe(200);
        expect((mine.body as Array<{ id: string }>).map((row) => row.id)).toEqual(expect.arrayContaining([assignedId, seeded.issueId]));
        const bens = await request(boardApp(seeded.companyId, BEN_ID, "admin")).get(`/api/companies/${seeded.companyId}/issues?assigneeUserId=me`);
        expect(bens.status).toBe(200);
        expect(bens.body).toEqual([]);

        const needsMe = await request(app(seeded.companyId)).get(`/api/companies/${seeded.companyId}/needs-me`);
        expect(needsMe.status).toBe(200);
        expect((needsMe.body.assignedTasks as Array<{ id: string }>).map((row) => row.id)).toContain(assignedId);
      });
    });

    it("leaves an agent review alone: no card and no verdict buttons for the board", async () => {
      const seeded = await seedReview({ reviewer: { type: "agent" } });
      const card = cardFor(await build(seeded.companyId), seeded.issueId);
      expect(card?.actions.map((candidate) => candidate.id) ?? []).not.toContain("approve");
      expect(card?.actions.map((candidate) => candidate.id) ?? []).not.toContain("request_changes");
    });
  });

  /**
   * 21 Oct: John's Decisions held agent stalls with generic copy, a chat
   * thread's old Google Drive card with Cancel and Reassign on it, and
   * questions that showed only a title. Each kind below is one of those.
   */
  describe("decision cards that are real decisions (21 Oct)", () => {
    afterEach(async () => {
      await db.delete(activityLog);
      await db.delete(authUsers).where(eq(authUsers.id, USER_ID));
    });

    async function seedKinds(prefix = "GRE") {
      const companyId = randomUUID();
      const [everestId, flintId, lintelId] = [randomUUID(), randomUUID(), randomUUID()];
      const now = new Date();
      await db.insert(companies).values({ id: companyId, name: "GRE Co", issuePrefix: prefix, requireBoardApprovalForNewAgents: false });
      await db.insert(agents).values([[everestId, "Everest", "ceo"], [flintId, "Flint", "engineer"], [lintelId, "Lintel", "engineer"]].map(([id, name, role]) => ({
        id: id!, companyId, name: name!, role: role!, status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
      })));
      await db.insert(authUsers).values({ id: USER_ID, name: "John Prempeh", email: "john@example.com", createdAt: now, updatedAt: now });
      await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: USER_ID, status: "active", membershipRole: "owner" });
      const ids = { stall: randomUUID(), dep1: randomUUID(), dep2: randomUUID(), question: randomUUID(), review: randomUUID(), chat: randomUUID() };
      const stageId = randomUUID();
      await db.insert(issues).values([
        { id: ids.stall, companyId, identifier: `${prefix}-1770`, issueNumber: 1770, title: "Review guarded first-member invitation route", status: "blocked", priority: "high", assigneeAgentId: flintId },
        { id: ids.dep1, companyId, identifier: `${prefix}-1771`, issueNumber: 1771, title: "Ship member invitations", status: "blocked", priority: "high", assigneeAgentId: lintelId },
        { id: ids.dep2, companyId, identifier: `${prefix}-1772`, issueNumber: 1772, title: "Invitation docs", status: "blocked", priority: "high", assigneeAgentId: lintelId },
        { id: ids.question, companyId, identifier: `${prefix}-1237`, issueNumber: 1237, title: "Pick the launch month", status: "in_progress", priority: "medium", assigneeAgentId: flintId },
        {
          id: ids.review, companyId, identifier: `${prefix}-800`, issueNumber: 800, title: "Homepage copy", status: "in_review", priority: "medium",
          assigneeUserId: USER_ID,
          executionPolicy: { mode: "normal", commentRequired: true, stages: [{ id: stageId, type: "review", approvalsNeeded: 1, participants: [{ id: randomUUID(), type: "user", userId: USER_ID, agentId: null }] }] },
          executionState: {
            status: "pending", currentStageId: stageId, currentStageIndex: 0, currentStageType: "review",
            currentParticipant: { type: "user", userId: USER_ID, agentId: null },
            returnAssignee: { type: "agent", agentId: flintId, userId: null },
            completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null, changesRequestedCount: 0,
          },
        },
        {
          id: ids.chat, companyId, identifier: `${prefix}-296`, issueNumber: 296, title: "Chat with Everest", status: "in_review", priority: "medium",
          assigneeAgentId: everestId, conversationAgentId: everestId, conversationUserId: USER_ID, conversationState: "waiting",
        },
      ]);
      await db.insert(issueRelations).values([ids.dep1, ids.dep2].map((relatedIssueId) => ({ companyId, issueId: ids.stall, relatedIssueId, type: "blocks" as const })));
      await db.insert(issueThreadInteractions).values([
        {
          companyId, issueId: ids.question, kind: "ask_user_questions", status: "pending", title: "Questions need answers", createdByAgentId: flintId,
          payload: {
            version: 1,
            recommendation: "November: the holiday slowdown starts in December.",
            questions: [{ id: "month", prompt: "Which month should we launch?", selectionMode: "single", options: [{ id: "nov", label: "November" }, { id: "dec", label: "December" }] }],
          },
        },
        {
          companyId, issueId: ids.chat, kind: "connection_intent", status: "pending", title: "Connect Google Drive",
          addresseeUserId: USER_ID, createdByAgentId: everestId,
          payload: { version: 1, purpose: "tool", serviceSlug: "google-drive", serviceName: "Google Drive", requestingAgentId: everestId, requestingAgentName: "Everest", phase: "requested" },
        },
      ]);
      return { companyId, everestId, flintId, lintelId, ...ids };
    }

    /** Runs an action as the UI does, with a fresh clientRequestId where the request asks for one. */
    async function press(testApp: express.Express, found: DecisionCardAction, value?: string) {
      for (const call of found.requests) {
        const body = {
          ...call.body,
          ...(found.input && value !== undefined ? { [found.input.field]: value } : {}),
          ...(call.clientRequestId ? { clientRequestId: randomUUID() } : {}),
        };
        const agent = request(testApp);
        const response = call.method === "PATCH" ? await agent.patch(call.path).send(body) : await agent.post(call.path).send(body);
        expect(response.status, `${found.id} ${call.method} ${call.path}: ${JSON.stringify(response.body)}`).toBeLessThan(300);
      }
    }

    /** No live agent owns GRE-1770 any more: its owner Flint is paused (GRE-6961). */
    async function strand(seeded: { flintId: string }) {
      await db.update(agents).set({ status: "paused" }).where(eq(agents.id, seeded.flintId));
    }

    it("hands an agent-side stall to the lead agent first, and shows it a day later with the lead's summary", async () => {
      const seeded = await seedKinds();
      await strand(seeded);
      const { stallRecoveryService } = await import("../services/stall-recovery.js");

      let feed = await build(seeded.companyId);
      expect(cardFor(feed, seeded.stall)).toBeNull();
      expect(feed.routedToLead).toEqual([expect.objectContaining({ taskId: seeded.stall, lead: { id: seeded.everestId, name: "Everest" } })]);

      // The router gives Everest one recovery task and does not repeat itself.
      expect(await stallRecoveryService(db).routeCompany(seeded.companyId)).toEqual({ routed: 1 });
      expect(await stallRecoveryService(db).routeCompany(seeded.companyId)).toEqual({ routed: 0 });
      const recovery = await db.select().from(issues).where(eq(issues.originKind, "decision_stall_recovery"));
      expect(recovery).toHaveLength(1);
      expect(recovery[0]).toMatchObject({ assigneeAgentId: seeded.everestId, status: "todo" });
      expect(recovery[0]!.description).toContain("GRE-1770 Review guarded first-member invitation route (holds up 2 tasks)");
      expect(recovery[0]!.description).not.toMatch(/[–—]/);
      // Routed just now: still the lead's.
      expect(cardFor(await build(seeded.companyId), seeded.stall)).toBeNull();

      // A day on, it reaches the person with Everest's summary and a real ask.
      await db.update(activityLog).set({ createdAt: new Date(Date.now() - 25 * HOUR) }).where(eq(activityLog.action, "issue.stall_routed_to_lead"));
      await db.insert(issueComments).values([
        { companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.flintId, body: "The staging key is rejected.\n\nRecommendation: reassign it to Lintel, who has the key.", createdAt: new Date(Date.now() - 2 * HOUR) },
        { companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.everestId, body: "Flint is stuck on the staging key; Lintel has it.", createdAt: new Date(Date.now() - HOUR) },
      ]);
      feed = await build(seeded.companyId);
      const card = cardFor(feed, seeded.stall)!;
      expect(card.escalation).toEqual({ reason: "stall_threshold", lead: { id: seeded.everestId, name: "Everest" }, summary: "Flint is stuck on the staging key; Lintel has it." });
      // The heading names the task, so the sentence starts with what is asked.
      expect(card.title).toBe("GRE-1770 Review guarded first-member invitation route");
      expect(card.decision).toBe("Not moved for over a day and Everest could not get it going: choose who takes it on, tell Flint what to do, or cancel it.");
      expect(card.why.text).toBe("It holds up GRE-1771 Ship member invitations and GRE-1772 Invitation docs.");
      expect(card.why.holdsUp.map((ref) => ref.href)).toEqual(["/GRE/issues/GRE-1771", "/GRE/issues/GRE-1772"]);
      // The latest agent comment is Everest's; Flint's recommendation is read from Flint's own latest comment.
      expect(card.facts.latestComment).toMatchObject({ agent: { name: "Everest" }, excerpt: "Flint is stuck on the staging key; Lintel has it." });
      expect(card.recommendation).toMatchObject({ by: { name: "Flint" }, text: "reassign it to Lintel, who has the key.", actionId: "reassign" });
      expect(action(card, "reassign").recommended).toBe(true);
      expect(card.actions.map((candidate) => candidate.id)).toEqual(["reassign", "instruct", "ask_clarity", "cancel_task", "not_now"]);
      expect(action(card, "reassign").description).toBe("Give it to another agent. The task goes back to To do and the new owner starts now.");
      expect(feed.count).toBe(4);
      for (const text of [card.decision, card.why.text, ...card.actions.map((candidate) => candidate.description)]) {
        expect(text).not.toMatch(/[–—]/);
      }
    });

    it("shows one needs-you number everywhere: count route, sidebar badge, needs-me, morning summary and push (22 Oct)", async () => {
      const seeded = await seedKinds();
      await strand(seeded);
      const { needsMeService } = await import("../services/needs-me.js");
      const { morningSummaryService } = await import("../services/morning-summary.js");
      const testApp = app(seeded.companyId);
      // The agent stall has been with the lead for over a day: it reaches the person.
      await routedToLead(seeded.companyId, seeded.stall, new Date(Date.now() - 25 * HOUR));
      // A tabled task's question leaves the feed and the count.
      const tabled = randomUUID();
      // A task merely assigned to the person is a task, not a decision.
      const assigned = randomUUID();
      // An "At your desk" ask stays out of the count (GRE-450).
      const desk = randomUUID();
      await db.insert(issues).values([
        { id: tabled, companyId: seeded.companyId, identifier: "GRE-901", issueNumber: 901, title: "Pick a venue", status: "in_progress", priority: "medium", assigneeAgentId: seeded.flintId },
        { id: assigned, companyId: seeded.companyId, identifier: "GRE-902", issueNumber: 902, title: "Sign the lease", status: "todo", priority: "medium", assigneeUserId: USER_ID },
        { id: desk, companyId: seeded.companyId, identifier: "GRE-903", issueNumber: 903, title: "Restart WSL", status: "in_review", priority: "high", assigneeAgentId: seeded.flintId },
      ]);
      await db.insert(issueThreadInteractions).values({
        companyId: seeded.companyId, issueId: tabled, kind: "ask_user_questions", status: "pending", title: "Which venue?", createdByAgentId: seeded.flintId,
        payload: { version: 1, questions: [{ id: "venue", prompt: "Which venue?", selectionMode: "single", options: [{ id: "a", label: "Hall A" }] }] },
      });
      await request(testApp).post(`/api/issues/${tabled}/table`).send({ returnAt: null }).expect(200);
      await request(testApp)
        .post(`/api/issues/${desk}/interactions`)
        .send({ kind: "request_confirmation", continuationPolicy: "none", payload: { version: 1, prompt: "Restart WSL, then press Done.", atDesk: { command: "wsl --shutdown" } } })
        .expect(201);

      const feed = await build(seeded.companyId);
      // Stall, question to the board, review and chat connection card.
      for (const id of [seeded.stall, seeded.question, seeded.review, seeded.chat]) expect(cardFor(feed, id), id).not.toBeNull();
      expect(cardFor(feed, tabled)).toBeNull();
      expect(cardFor(feed, desk)?.atDesk).toEqual({ command: "wsl --shutdown" });

      const mine = await needsMeService(db).build(seeded.companyId, { userId: USER_ID });
      expect(mine.decisionCount).toBe(4);
      expect(mine.assignedTasks.map((task) => task.id)).toEqual([assigned]);
      expect(mine.count).toBe(5);
      // The listed items are exactly the number: cards outside At your desk, waits, expired questions.
      const cardTasks = new Set(mine.decisions.map((card) => card.task?.id));
      const cardlessWaits = mine.overdueWaits.filter((wait) => !cardTasks.has(wait.id));
      expect(mine.decisions.filter((card) => !card.atDesk).length + cardlessWaits.length + (mine.expiredCards?.length ?? 0)).toBe(4);

      expect((await request(testApp).get(`/api/companies/${seeded.companyId}/decisions-feed/count`).expect(200)).body.count).toBe(4);
      expect((await request(testApp).get(`/api/companies/${seeded.companyId}/sidebar-badges`).expect(200)).body.decisions).toBe(4);
      expect((await request(testApp).get(`/api/companies/${seeded.companyId}/needs-me`).expect(200)).body.decisionCount).toBe(4);
      const morning = await morningSummaryService(db).build(seeded.companyId, USER_ID);
      expect(morning.needsYou.count).toBe(4);
      expect(morning.needsYou.items.map((item) => item.id)).not.toContain(assigned);
    });

    it("does not route a blocked task that already asks a person (GRE-1868)", async () => {
      const seeded = await seedKinds();
      const { stallRecoveryService } = await import("../services/stall-recovery.js");
      await db.insert(issueThreadInteractions).values({
        companyId: seeded.companyId, issueId: seeded.stall, kind: "ask_user_questions", status: "pending", title: "Which key?", createdByAgentId: seeded.flintId,
        payload: { version: 1, questions: [{ id: "key", prompt: "Which staging key should Flint use?", selectionMode: "single", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }] },
      });

      expect(await stallRecoveryService(db).stallsOf(seeded.companyId)).toEqual([]);
      expect(await stallRecoveryService(db).routeCompany(seeded.companyId)).toEqual({ routed: 0 });
      expect(await db.select().from(issues).where(eq(issues.originKind, "decision_stall_recovery"))).toHaveLength(0);
    });

    it("does not route an in-review blocker that has a scheduled monitor (GRE-1868)", async () => {
      const seeded = await seedKinds();
      const { stallRecoveryService } = await import("../services/stall-recovery.js");
      const [measure, root] = [randomUUID(), randomUUID()];
      await db.insert(issues).values([
        { id: measure, companyId: seeded.companyId, identifier: "GRE-1819", issueNumber: 1819, title: "Verify R1 = 0 for two weeks", status: "in_review", priority: "medium", assigneeAgentId: seeded.lintelId },
        { id: root, companyId: seeded.companyId, identifier: "GRE-3", issueNumber: 3, title: "Keep R1 at zero", status: "blocked", priority: "medium", assigneeAgentId: seeded.everestId },
      ]);
      await db.insert(issueRelations).values({ companyId: seeded.companyId, issueId: measure, relatedIssueId: root, type: "blocks" });
      // No run and no monitor: a real stall.
      const stallIds = async () => (await stallRecoveryService(db).stallsOf(seeded.companyId)).map((stall) => stall.id);
      expect(await stallIds()).toEqual([seeded.stall, measure]);

      // The seeded GRE-1770 stall stays; only the monitored blocker drops out.
      await db.update(issues).set({ monitorNextCheckAt: new Date(Date.now() + 6 * 24 * HOUR) }).where(eq(issues.id, measure));
      expect(await stallIds()).toEqual([seeded.stall]);
    });

    it("keeps a blocked task with an agent owner and a future recheck date off the person's list until the date passes (GRE-3727)", async () => {
      const seeded = await seedKinds();
      const { stallRecoveryService } = await import("../services/stall-recovery.js");
      const { attentionService } = await import("../services/attention.js");
      const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 24 * HOUR).toISOString().slice(0, 10);
      const [wait, kickoff] = [randomUUID(), randomUUID()];
      const descriptor = (expectedBy: string) => ({
        owner: { agentId: seeded.everestId },
        action: "Check for Gordon's reply by the recheck date.",
        waitingOn: "client" as const,
        expectedBy,
      });
      await db.insert(issues).values([
        {
          id: wait, companyId: seeded.companyId, identifier: "GRE-1825", issueNumber: 1825, title: "Acme: wait for Gordon's kick-off date",
          status: "blocked", priority: "medium", assigneeAgentId: seeded.everestId, unblockDescriptor: descriptor(day(4)),
        },
        { id: kickoff, companyId: seeded.companyId, identifier: "GRE-1238", issueNumber: 1238, title: "North Star kick-off", status: "blocked", priority: "medium", assigneeAgentId: seeded.lintelId },
      ]);
      await db.insert(issueRelations).values({ companyId: seeded.companyId, issueId: wait, relatedIssueId: kickoff, type: "blocks" });
      const stallIds = async () => (await stallRecoveryService(db).stallsOf(seeded.companyId)).map((stall) => stall.id);
      const onList = async () => (await attentionService(db).list(seeded.companyId, { userId: USER_ID, all: true, allowUnscopedAll: true }))
        .items.some((item) => item.subject.id === wait);

      // Before the date: Everest owns it and the waiting-date sweep will wake Everest, so nobody else is asked.
      expect(await stallIds()).toEqual([seeded.stall]);
      expect(await onList()).toBe(false);
      // The recheck day itself is still on time.
      await db.update(issues).set({ unblockDescriptor: descriptor(day(0)) }).where(eq(issues.id, wait));
      expect(await onList()).toBe(false);

      // After the date: if it is still blocked, it is a stall again and reaches the lead, then the person.
      await db.update(issues).set({ unblockDescriptor: descriptor(day(-1)) }).where(eq(issues.id, wait));
      expect(await stallIds()).toEqual([seeded.stall, wait]);
      expect(await onList()).toBe(true);

      // A future date with no agent owner is not a wake path.
      await db.update(issues).set({ unblockDescriptor: { ...descriptor(day(4)), owner: "board" as const } }).where(eq(issues.id, wait));
      expect(await stallIds()).toContain(wait);
    });

    it("does not route the same stall again after its recovery task closes, unless the stall changed (GRE-1868)", async () => {
      const seeded = await seedKinds();
      const { stallRecoveryService } = await import("../services/stall-recovery.js");
      const closeRecovery = () => db.update(issues).set({ status: "done" }).where(eq(issues.originKind, "decision_stall_recovery"));

      expect(await stallRecoveryService(db).routeCompany(seeded.companyId)).toEqual({ routed: 1 });
      await closeRecovery();
      // Everest notes it on the task; a comment is not a change of state.
      await db.insert(issueComments).values({ companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.everestId, body: "Asked Flint for the key." });
      expect(await stallRecoveryService(db).routeCompany(seeded.companyId)).toEqual({ routed: 0 });
      expect(await db.select().from(issues).where(eq(issues.originKind, "decision_stall_recovery"))).toHaveLength(1);

      // It moved and then stuck again: the lead gets it once more.
      await db.update(issues).set({ status: "todo" }).where(eq(issues.id, seeded.stall));
      await db.update(issues).set({ status: "blocked" }).where(eq(issues.id, seeded.stall));
      expect(await stallRecoveryService(db).routeCompany(seeded.companyId)).toEqual({ routed: 1 });
      expect(await db.select().from(issues).where(eq(issues.originKind, "decision_stall_recovery"))).toHaveLength(2);
    });

    it("reads the recommendation from the owning agent's latest comment and marks that option", async () => {
      const seeded = await seedKinds();
      await strand(seeded);
      await db.insert(activityLog).values({ companyId: seeded.companyId, actorType: "system", actorId: "x", action: "issue.stall_routed_to_lead", entityType: "issue", entityId: seeded.stall, createdAt: new Date(Date.now() - 25 * HOUR) });
      await db.insert(issueComments).values({ companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.flintId, body: "The staging key is rejected.\n\n**Recommendation:** reassign it to Lintel, who has the key." });
      const card = cardFor(await build(seeded.companyId), seeded.stall)!;
      expect(card.recommendation).toEqual({ by: { id: seeded.flintId, name: "Flint" }, text: "reassign it to Lintel, who has the key.", actionId: "reassign", source: "comment" });
      expect(card.actions.filter((candidate) => candidate.recommended).map((candidate) => candidate.id)).toEqual(["reassign"]);
    });

    it("shows a stall to the person at once when the agent's latest comment names them and an action (GRE-1799)", async () => {
      const seeded = await seedKinds();
      await strand(seeded);
      await db.insert(issueComments).values({
        companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.lintelId,
        body: "I sent a test email. Waiting for John to reply \"Received\" to the test email in his inbox before I continue.",
      });
      const card = cardFor(await build(seeded.companyId), seeded.stall)!;
      expect(card.escalation?.reason).toBe("named_in_comment");
      // The card reaches John, but comment text never makes it "waiting on you" (GRE-2342).
      expect(card.decision).toBe("Flint has no live next step on this task: choose who takes it on, give an instruction, or cancel it.");
    });

    /**
     * GRE-2342, 25 Oct: GRE-2323's blocked card told John "Ridge is waiting on
     * you: accept the card". The card did not exist yet; the real blocker was
     * Keystone merging #99 (GRE-2338). The line came from Ridge's comment.
     */
    describe("says \"waiting on you\" only from a real ask or blocker (GRE-2342)", () => {
      const JOHNS_COMMENT = [
        "**Another false \"waiting on John\" (25 Oct, 23:28).** GRE-2323's blocked card told John \"Ridge is waiting on you: accept the card\". But the card didn't exist yet: the real blocker was Keystone merging #99 (GRE-2338). The \"waiting on you\" line came from parsing \"John: accept the card\" (step 3 of a plan) out of Ridge's latest comment.",
        "",
        "Rule for the John-facing card: say \"waiting on you\" **only** when there is a pending interaction or approval addressed to John on that task, or a blocker assigned to John. Never infer it from comment text. Otherwise show the real blocker (task and agent). Please add a test with exactly this comment.",
      ].join("\n");

      /** GRE-1770 belongs to Ridge and holds up two tasks, as GRE-2323 did. */
      async function seedRidge() {
        const seeded = await seedKinds();
        const [ridgeId, keystoneId] = [randomUUID(), randomUUID()];
        await db.insert(agents).values([[ridgeId, "Ridge"], [keystoneId, "Keystone"]].map(([id, name]) => ({
          id: id!, companyId: seeded.companyId, name: name!, role: "engineer", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
        })));
        await db.update(issues).set({ assigneeAgentId: ridgeId }).where(eq(issues.id, seeded.stall));
        await db.insert(issueComments).values({ companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: ridgeId, body: JOHNS_COMMENT });
        return { ...seeded, ridgeId, keystoneId };
      }

      /** GRE-2338 "Merge #99" blocks GRE-1770. */
      async function addBlocker(seeded: { companyId: string; stall: string }, assignee: { assigneeAgentId?: string; assigneeUserId?: string }) {
        const blocker = randomUUID();
        await db.insert(issues).values({
          id: blocker, companyId: seeded.companyId, identifier: "GRE-2338", issueNumber: 2338, title: "Merge #99", status: "in_review", priority: "high", ...assignee,
        });
        await db.insert(issueRelations).values({ companyId: seeded.companyId, issueId: blocker, relatedIssueId: seeded.stall, type: "blocks" });
        return blocker;
      }

      it("never says \"waiting on you\" for John's exact comment, and names the real blocker and its agent", async () => {
        const seeded = await seedRidge();
        // Ridge and Keystone are paused, so nobody live owns the chain and it
        // reaches John (a chain live agents own stays with the lead, GRE-6961).
        await db.update(agents).set({ status: "paused" }).where(inArray(agents.id, [seeded.ridgeId, seeded.keystoneId]));

        // As on 25 Oct: nothing records the blocker, and the comment names John.
        const before = cardFor(await build(seeded.companyId), seeded.stall)!;
        expect(before.escalation?.reason).toBe("named_in_comment");
        expect(before.decision).not.toMatch(/waiting on you/i);
        expect(before.decision).toBe("Ridge has no live next step on this task: choose who takes it on, give an instruction, or cancel it.");

        // With Keystone's merge recorded as the blocker, John sees that task and Keystone.
        const blocker = await addBlocker(seeded, { assigneeAgentId: seeded.keystoneId });
        const feed = await build(seeded.companyId);
        expect(feed.cards.map((card) => card.decision).join("\n")).not.toMatch(/waiting on you/i);
        const card = cardFor(feed, blocker)!;
        expect(card).toMatchObject({ kind: "blocked", title: "GRE-2338 Merge #99", waiting: { id: seeded.keystoneId, name: "Keystone" } });
        expect(card.decision).toBe("Keystone has no live next step on this task: choose who takes it on, give an instruction, or cancel it.");
      });

      it("says \"waiting on you\" when the unblock step is assigned to John", async () => {
        const seeded = await seedRidge();
        await db.update(issues).set({
          unblockDescriptor: { owner: { userId: USER_ID }, action: "Accept the staging upload card." },
          blockedTransitionAt: new Date(),
        }).where(eq(issues.id, seeded.stall));
        const card = cardFor(await build(seeded.companyId), seeded.stall)!;
        expect(card.decision).toBe("Ridge is waiting on you to unblock this task: Accept the staging upload card.");
      });
    });

    it("puts the question itself on a question card, with its options and the agent's recommendation", async () => {
      const seeded = await seedKinds();
      const card = cardFor(await build(seeded.companyId), seeded.question)!;
      expect(card.decision).toBe("Which month should we launch?");
      expect(card.questions).toEqual([{
        prompt: "Which month should we launch?",
        options: [
          { id: "nov", label: "November", description: null, recommended: false },
          { id: "dec", label: "December", description: null, recommended: false },
        ],
      }]);
      expect(card.recommendation).toEqual({ by: { id: seeded.flintId, name: "Flint" }, text: "November: the holiday slowdown starts in December.", actionId: null, source: "interaction" });
      expect(card.why.text).toBe("Flint cannot carry on with GRE-1237 Pick the launch month until this is decided.");
      expect(card.actions.map((candidate) => candidate.id)).toEqual(["open", "cancel_task", "not_now"]);
    });

    it("never recommends Cancel or Not now on a question card, so no tap or swipe ends the task (GRE-8805)", async () => {
      const seeded = await seedKinds();
      for (const recommendation of ["Cancel the November launch and go later.", "Not now: set it aside until January."]) {
        await db.update(issueThreadInteractions)
          .set({ payload: { version: 1, recommendation, questions: [{ id: "month", prompt: "Which month should we launch?", selectionMode: "single", options: [{ id: "nov", label: "November" }] }] } })
          .where(eq(issueThreadInteractions.issueId, seeded.question));
        const card = cardFor(await build(seeded.companyId), seeded.question)!;
        expect(card.recommendation).toMatchObject({ text: recommendation, actionId: null });
        expect(card.actions.filter((candidate) => candidate.recommended)).toEqual([]);
      }
    });

    it("stores an agent's recommendation set on the interaction through the API", async () => {
      const seeded = await seedKinds();
      const response = await request(app(seeded.companyId)).post(`/api/issues/${seeded.review}/interactions`).send({
        kind: "request_confirmation",
        recommendation: "Approve: the copy matches the brief.",
        payload: { version: 1, prompt: "Publish the homepage copy?" },
      });
      expect(response.status).toBeLessThan(300);
      const [row] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, response.body.id));
      expect((row!.payload as Record<string, unknown>).recommendation).toBe("Approve: the copy matches the brief.");
      const card = cardFor(await build(seeded.companyId), seeded.review)!;
      expect(card.recommendation).toMatchObject({ text: "Approve: the copy matches the brief.", actionId: "approve", source: "interaction" });
    });

    it("gives a chat thread's connection card the connection fix, never Cancel or Reassign, and clears it once the chat moved on", async () => {
      const seeded = await seedKinds();
      const card = cardFor(await build(seeded.companyId), seeded.chat)!;
      expect(card.kind).toBe("connection");
      expect(card.title).toBe("GRE-296 Chat with Everest");
      expect(card.decision).toBe("Connect Google Drive so Everest can carry on with this task, or tell Everest to do without it.");
      expect(card.actions.map((candidate) => candidate.id)).toEqual(["reconnect", "instruct", "ask_clarity", "not_now"]);
      expect(action(card, "reconnect")).toMatchObject({ label: "Connect", description: expect.stringContaining("connect Google Drive"), href: expect.stringMatching(/^\/GRE\/issues\/GRE-296#interaction-/) });
      expect(card.task).toMatchObject({ id: seeded.chat, href: "/GRE/issues/GRE-296" });

      // John answered in the chat after the ask (Greatstone uses OneDrive): the card clears.
      await db.insert(issueComments).values({ companyId: seeded.companyId, issueId: seeded.chat, authorUserId: USER_ID, body: "We use OneDrive now." });
      expect(cardFor(await build(seeded.companyId), seeded.chat)).toBeNull();
    });

    it("clears a tool connection card once a working connection by that name changed after the ask", async () => {
      const seeded = await seedKinds();
      await db.update(issues).set({ conversationAgentId: null, conversationUserId: null, conversationState: null }).where(eq(issues.id, seeded.chat));
      expect(cardFor(await build(seeded.companyId), seeded.chat)).not.toBeNull();
      const [application] = await db.insert(toolApplications).values({ companyId: seeded.companyId, name: "Google Drive", type: "mcp_http" }).returning();
      const connectionId = randomUUID();
      await db.insert(toolConnections).values({
        id: connectionId, companyId: seeded.companyId, applicationId: application!.id, name: "Google Drive", uid: "google-drive-main",
        connectionPurpose: "tool", transport: "mcp_remote", status: "active", enabled: true, healthStatus: "ok", config: {}, updatedAt: new Date(Date.now() + 1000),
      });
      expect(cardFor(await build(seeded.companyId), seeded.chat)).toBeNull();
    });

    it("drops every card of a done task, a question included", async () => {
      const seeded = await seedKinds();
      await db.update(issues).set({ status: "done" }).where(eq(issues.id, seeded.question));
      expect(cardFor(await build(seeded.companyId), seeded.question)).toBeNull();
    });

    it("never shows a tabled task", async () => {
      const seeded = await seedKinds();
      await request(app(seeded.companyId)).post(`/api/issues/${seeded.question}/table`).send({ returnAt: null }).expect(200);
      expect(cardFor(await build(seeded.companyId), seeded.question)).toBeNull();
    });

    /**
     * GRE-6961, register row 158: a blocked task shows on John's Desk only
     * when it waits on a person (a user unblock owner, or a card addressed to
     * a user). Waits on agents, CI or other tasks stay with the lead.
     */
    describe("keeps tasks that wait on agents off the Desk (GRE-6961)", () => {
      async function needsMe(companyId: string) {
        const { needsMeService } = await import("../services/needs-me.js");
        return needsMeService(db).build(companyId, { userId: USER_ID });
      }
      function listed(feed: { decisions: DecisionsFeed["cards"]; overdueWaits: Array<{ id: string }> }, issueId: string) {
        return feed.decisions.some((card) => card.task?.id === issueId) || feed.overdueWaits.some((wait) => wait.id === issueId);
      }

      it("keeps a blocked task a live agent owns with the lead, a day after routing and with John named in a comment", async () => {
        const seeded = await seedKinds();
        await routedToLead(seeded.companyId, seeded.stall, new Date(Date.now() - 25 * HOUR));
        await db.insert(issueComments).values({
          companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.flintId,
          body: "Waiting for John to reply before I continue.",
        });
        const feed = await build(seeded.companyId);
        expect(cardFor(feed, seeded.stall)).toBeNull();
        expect(feed.routedToLead).toEqual([expect.objectContaining({ taskId: seeded.stall })]);
        expect(listed(await needsMe(seeded.companyId), seeded.stall)).toBe(false);
      });

      it("shows a stall a live agent owns to the lead's sweep after 7 quiet days, never on the Desk (GRE-6977)", async () => {
        const { blockCheckService } = await import("../services/block-check.js");
        const quietOnSweep = async (companyId: string, issueId: string) => (await blockCheckService(db).check(companyId))
          .projects.flatMap((project) => project.items)
          .some((item) => item.kind === "quiet_lead_stall" && item.issue.id === issueId);
        const seeded = await seedKinds();
        const quietFor = (days: number) => db.update(issues)
          .set({ blockedTransitionAt: new Date(Date.now() - days * 24 * HOUR), updatedAt: new Date(Date.now() - days * 24 * HOUR) })
          .where(eq(issues.id, seeded.stall));
        await routedToLead(seeded.companyId, seeded.stall, new Date(Date.now() - 9 * 24 * HOUR));

        await quietFor(6);
        let feed = await build(seeded.companyId);
        expect(cardFor(feed, seeded.stall)).toBeNull();
        expect(feed.routedToLead).toEqual([expect.objectContaining({ taskId: seeded.stall })]);
        expect(await quietOnSweep(seeded.companyId, seeded.stall)).toBe(false);

        await quietFor(8);
        feed = await build(seeded.companyId);
        expect(cardFor(feed, seeded.stall)).toBeNull();
        expect(feed.routedToLead).toEqual([expect.objectContaining({ taskId: seeded.stall })]);
        expect(listed(await needsMe(seeded.companyId), seeded.stall)).toBe(false);
        expect(await quietOnSweep(seeded.companyId, seeded.stall)).toBe(true);
        expect(wakeup).not.toHaveBeenCalled();

        // A comment two days ago is movement: off the sweep again.
        await db.insert(issueComments).values({
          companyId: seeded.companyId, issueId: seeded.stall, authorAgentId: seeded.flintId,
          body: "Still waiting on the CI fix.", createdAt: new Date(Date.now() - 2 * 24 * HOUR),
        });
        expect(await quietOnSweep(seeded.companyId, seeded.stall)).toBe(false);
      });

      it("leaves a stall no live agent owns off the quiet sweep list: it reaches a person after a day instead", async () => {
        const { blockCheckService } = await import("../services/block-check.js");
        const seeded = await seedKinds();
        await strand(seeded);
        await db.update(issues).set({ blockedTransitionAt: new Date(Date.now() - 8 * 24 * HOUR) }).where(eq(issues.id, seeded.stall));
        await routedToLead(seeded.companyId, seeded.stall, new Date(Date.now() - 8 * 24 * HOUR));
        const items = (await blockCheckService(db).check(seeded.companyId)).projects.flatMap((project) => project.items);
        expect(items.some((item) => item.kind === "quiet_lead_stall")).toBe(false);
        expect(cardFor(await build(seeded.companyId), seeded.stall)?.escalation?.reason).toBe("stall_threshold");
      });

      it("keeps GRE-2580 off the Desk: blocked on a red-CI fix, then on Keystone's merge, with a routing from an earlier block", async () => {
        const seeded = await seedKinds();
        const [keystoneId, ridgeId, task, ciFix, reviewStage] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
        await db.insert(agents).values([[keystoneId, "Keystone"], [ridgeId, "Ridge"]].map(([id, name]) => ({
          id: id!, companyId: seeded.companyId, name: name!, role: "engineer", status: "idle", adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
        })));
        await db.insert(issues).values([
          { id: task, companyId: seeded.companyId, identifier: "GRE-2580", issueNumber: 2580, title: "Stripe id guard", status: "blocked", priority: "medium", assigneeAgentId: keystoneId, blockedTransitionAt: new Date() },
          {
            id: ciFix, companyId: seeded.companyId, identifier: "GRE-3967", issueNumber: 3967, title: "CI red on main", status: "in_review", priority: "high", assigneeAgentId: ridgeId,
            // Keystone reviews it and merges when CI is green.
            executionPolicy: { mode: "normal", commentRequired: true, stages: [{ id: reviewStage, type: "review", approvalsNeeded: 1, participants: [{ id: randomUUID(), type: "agent", agentId: keystoneId, userId: null }] }] },
            executionState: {
              status: "pending", currentStageId: reviewStage, currentStageIndex: 0, currentStageType: "review",
              currentParticipant: { type: "agent", agentId: keystoneId, userId: null },
              returnAssignee: { type: "agent", agentId: ridgeId, userId: null },
              completedStageIds: [], lastDecisionId: null, lastDecisionOutcome: null, changesRequestedCount: 0,
            },
          },
        ]);
        await db.insert(issueRelations).values({ companyId: seeded.companyId, issueId: ciFix, relatedIssueId: task, type: "blocks" });
        // GRE-7242: Keystone is a live reviewer only with a recent run on the fix.
        await db.insert(heartbeatRuns).values({ companyId: seeded.companyId, agentId: keystoneId, status: "succeeded", contextSnapshot: { issueId: ciFix } });
        // Routed to the lead ten days ago, during an earlier block (as on 25 Oct).
        await routedToLead(seeded.companyId, task, new Date(Date.now() - 10 * 24 * HOUR));
        await routedToLead(seeded.companyId, ciFix, new Date(Date.now() - 25 * HOUR));

        let feed = await build(seeded.companyId);
        expect(cardFor(feed, task)).toBeNull();
        expect(cardFor(feed, ciFix)).toBeNull();
        expect(listed(await needsMe(seeded.companyId), task)).toBe(false);

        // The fix merged; now it waits only on Keystone's own merge (no blockers, no unblock owner).
        await db.update(issues).set({ status: "done" }).where(eq(issues.id, ciFix));
        feed = await build(seeded.companyId);
        expect(cardFor(feed, task)).toBeNull();
        expect(listed(await needsMe(seeded.companyId), task)).toBe(false);
      });

      it("shows a blocked task whose unblock owner is the user", async () => {
        const seeded = await seedKinds();
        await db.update(issues).set({
          unblockDescriptor: { owner: { userId: USER_ID }, action: "Approve the staging key." },
          blockedTransitionAt: new Date(),
        }).where(eq(issues.id, seeded.stall));
        expect(cardFor(await build(seeded.companyId), seeded.stall)).not.toBeNull();
        expect(listed(await needsMe(seeded.companyId), seeded.stall)).toBe(true);
      });

      it("shows a blocked task a live agent owns when it has a pending card for the user", async () => {
        const seeded = await seedKinds();
        await db.insert(issueThreadInteractions).values({
          companyId: seeded.companyId, issueId: seeded.stall, kind: "request_confirmation", status: "pending", title: "Use the staging key?",
          addresseeUserId: USER_ID, createdByAgentId: seeded.flintId,
          payload: { version: 1, prompt: "Use the staging key?" },
        });
        expect(cardFor(await build(seeded.companyId), seeded.stall)).not.toBeNull();
        expect(listed(await needsMe(seeded.companyId), seeded.stall)).toBe(true);
      });

      it("counts a stranded stall's day with the lead from its current block, not an earlier one", async () => {
        const seeded = await seedKinds();
        await strand(seeded);
        const [row] = await db.select().from(issues).where(eq(issues.id, seeded.stall));
        const routed = (at: Date, state: string) => db.insert(activityLog).values({
          companyId: seeded.companyId, actorType: "system", actorId: "decisions_stall_router", action: "issue.stall_routed_to_lead",
          entityType: "issue", entityId: seeded.stall, details: { state }, createdAt: at,
        });
        await routed(new Date(Date.now() - 10 * 24 * HOUR), `${row!.statusVersion - 1}:${seeded.flintId}`);
        let feed = await build(seeded.companyId);
        expect(cardFor(feed, seeded.stall)).toBeNull();
        expect(feed.routedToLead).toEqual([expect.objectContaining({ taskId: seeded.stall, routedAt: null })]);

        await routed(new Date(Date.now() - 25 * HOUR), `${row!.statusVersion}:${seeded.flintId}`);
        feed = await build(seeded.companyId);
        expect(cardFor(feed, seeded.stall)?.escalation?.reason).toBe("stall_threshold");
      });
    });

    // "Sometimes it doesn't work": every option on every card kind, pressed
    // as the UI presses it, on a fresh company each time.
    const MATRIX: Array<[string, "stall" | "question" | "review" | "chat"]> = [
      ["a stall that reached the person", "stall"],
      ["a question", "question"],
      ["a review", "review"],
      ["a chat thread's connection request", "chat"],
    ];
    it.each(MATRIX)("every option on %s works", async (_name, kind) => {
      let round = 0;
      const probe = await seedKinds(`M${round++}`);
      if (kind === "stall") {
        await strand(probe);
        await routedToLead(probe.companyId, probe.stall, new Date(Date.now() - 25 * HOUR));
      }
      const actionIds = cardFor(await build(probe.companyId), probe[kind])!.actions
        .filter((candidate) => candidate.type === "request" && !candidate.disabledReason)
        .map((candidate) => candidate.id);
      expect(actionIds.length).toBeGreaterThan(0);
      await db.delete(authUsers).where(eq(authUsers.id, USER_ID));
      for (const actionId of actionIds) {
        const seeded = await seedKinds(`M${round++}`);
        if (kind === "stall") {
          await strand(seeded);
          await routedToLead(seeded.companyId, seeded.stall, new Date(Date.now() - 25 * HOUR));
        }
        const card = cardFor(await build(seeded.companyId), seeded[kind])!;
        const found = action(card, actionId);
        const value = found.input?.type === "agent" ? seeded.lintelId : found.input?.type === "choice" ? found.input.options![0]!.value : found.input ? "Carry on with the main branch." : undefined;
        await press(app(seeded.companyId), found, value);
        // Something moved: the card left, or the task changed.
        const after = cardFor(await build(seeded.companyId), seeded[kind]);
        const [task] = await db.select().from(issues).where(eq(issues.id, seeded[kind]));
        const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, seeded[kind]));
        expect(after === null || task!.updatedAt > new Date(Date.now() - 60_000) || comments.length > 0, `${kind} ${actionId}`).toBe(true);
        if (kind === "stall" && actionId === "reassign") expect(task).toMatchObject({ assigneeAgentId: seeded.lintelId, status: "todo" });
        await db.delete(activityLog);
        await db.delete(authUsers).where(eq(authUsers.id, USER_ID));
      }
    });
  });
});
