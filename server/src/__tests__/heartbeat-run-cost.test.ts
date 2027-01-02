import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  agentRuntimeState,
  agents,
  companies,
  costEvents,
  createDb,
  heartbeatRuns,
} from "@greatstone/db";
import type { AdapterExecutionResult, ServerAdapterModule } from "../adapters/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { drainHeartbeatRunsToQuiescence } from "./helpers/drain-heartbeat-runs.js";
import {
  registerServerAdapter,
  unregisterServerAdapter,
} from "../adapters/index.js";
import { heartbeatService } from "../services/heartbeat.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported
  ? describe
  : describe.skip;
const ADAPTER_TYPE = "claude_local";

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping run cost tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

async function waitForRunToFinish(
  heartbeat: ReturnType<typeof heartbeatService>,
  runId: string,
  timeoutMs = 10_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const run = await heartbeat.getRun(runId);
    if (run && !["queued", "running"].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return heartbeat.getRun(runId);
}

describeEmbeddedPostgres("recorded run cost", () => {
  let db!: ReturnType<typeof createDb>;
  let heartbeat!: ReturnType<typeof heartbeatService>;
  let tempDb: Awaited<
    ReturnType<typeof startEmbeddedPostgresTestDatabase>
  > | null = null;
  const execute = vi.fn<ServerAdapterModule["execute"]>();

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase(
      "heartbeat-run-cost-",
    );
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
    registerServerAdapter({
      type: ADAPTER_TYPE,
      supportsLocalAgentJwt: false,
      execute,
      testEnvironment: async () => ({
        adapterType: ADAPTER_TYPE,
        status: "pass",
        checks: [],
        testedAt: new Date(0).toISOString(),
      }),
    });
  });

  afterEach(async () => {
    await drainHeartbeatRunsToQuiescence(db, heartbeat);
    const runStatuses = await db
      .select({ status: heartbeatRuns.status })
      .from(heartbeatRuns);
    const pendingRuns = runStatuses.filter(
      (run) => run.status === "queued" || run.status === "running",
    );
    expect(pendingRuns).toEqual([]);
    vi.clearAllMocks();
    await db.execute(
      sql.raw(`
      TRUNCATE TABLE
        "cost_events",
        "environment_leases",
        "environments",
        "activity_log",
        "heartbeat_run_events",
        "heartbeat_runs",
        "agent_wakeup_requests",
        "agent_runtime_state",
        "company_skills",
        "agents",
        "companies"
      RESTART IDENTITY CASCADE
    `),
    );
  });

  afterAll(async () => {
    await drainHeartbeatRunsToQuiescence(db, heartbeat);
    unregisterServerAdapter(ADAPTER_TYPE);
    await tempDb?.cleanup();
  });

  async function runOnce(result: Partial<AdapterExecutionResult>) {
    const companyId = randomUUID();
    const agentId = randomUUID();
    execute.mockResolvedValue({
      exitCode: 0,
      signal: null,
      timedOut: false,
      summary: "Done.",
      usageBasis: "per_run",
      ...result,
    });
    await db.insert(companies).values({
      id: companyId,
      name: "Run cost",
      issuePrefix: `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: "responsible-user",
    });
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Cost agent",
      role: "engineer",
      status: "idle",
      adapterType: ADAPTER_TYPE,
      adapterConfig: {},
      runtimeConfig: {},
      permissions: {},
    });
    const queued = await heartbeat.invoke(agentId, "on_demand", {}, "manual");
    await waitForRunToFinish(heartbeat, queued!.id);
    // The ledger row is written after the run is marked finished.
    await drainHeartbeatRunsToQuiescence(db, heartbeat);
    const run = await heartbeat.getRun(queued!.id);
    const events = await db.select().from(costEvents).where(eq(costEvents.agentId, agentId));
    const [state] = await db
      .select()
      .from(agentRuntimeState)
      .where(eq(agentRuntimeState.agentId, agentId));
    expect(run?.status).toBe("succeeded");
    expect(events).toHaveLength(1);
    return { usage: run!.usageJson as Record<string, unknown>, event: events[0]!, state: state! };
  }

  it("records a Haiku 5.5 subscription run at the table figure, not Claude Code's", async () => {
    // Token counts from live run fd0f5d3a.
    const { usage, event } = await runOnce({
      provider: "anthropic",
      model: "claude-haiku-5-5",
      billingType: "subscription",
      costUsd: 0.24,
      usage: {
        inputTokens: 4 + 51_687,
        cacheWriteInputTokens: 51_687,
        cachedInputTokens: 85_797,
        outputTokens: 1_022,
      },
    });
    expect(usage.cacheAdjustedCostUsd).toBeCloseTo(0.0078, 4);
    expect(usage.costUsd).toBe(usage.cacheAdjustedCostUsd);
    expect(usage).toMatchObject({
      reportedCostUsd: 0.24,
      costStatus: "estimated",
      cacheWriteInputTokens: 51_687,
      rawCacheWriteInputTokens: 51_687,
    });
    expect(event).toMatchObject({ costStatus: "estimated", costCents: 0 });
  });

  it("bills a metered Claude run the table figure", async () => {
    const { usage, event, state } = await runOnce({
      provider: "anthropic",
      model: "claude-sonnet-5-6",
      billingType: "metered_api",
      costUsd: 24,
      usage: { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 1_000_000 },
    });
    expect(usage).toMatchObject({
      costUsd: 12,
      cacheAdjustedCostUsd: 12,
      reportedCostUsd: 24,
      costStatus: "estimated",
    });
    expect(event).toMatchObject({ costStatus: "estimated", costCents: 1200 });
    expect(Number(state.totalCostCents)).toBe(1200);
  });

  it("keeps the reported figure for a metered Claude model with no table row", async () => {
    const { usage, event } = await runOnce({
      provider: "anthropic",
      model: "claude-mystery-9",
      billingType: "metered_api",
      costUsd: 24,
      usage: { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 1_000_000 },
    });
    expect(usage).toMatchObject({ costUsd: 24, cacheAdjustedCostUsd: 24, costStatus: "reported" });
    expect(usage).not.toHaveProperty("reportedCostUsd");
    expect(event).toMatchObject({ costStatus: "reported", costCents: 2400 });
  });
});
