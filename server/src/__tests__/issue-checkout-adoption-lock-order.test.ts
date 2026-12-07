import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agents, companies, createDb, heartbeatRuns, issues } from "@greatstone/db";
import { issueService } from "../services/issues.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

// Pause the adoption transaction before it takes any lock, so a concurrent
// ownership check can lock the issue first.
const pauseGate = { armed: false, reached: () => {}, release: Promise.resolve() };
function pausingAdoption(db: ReturnType<typeof createDb>): ReturnType<typeof createDb> {
  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (prop !== "transaction") return typeof value === "function" ? value.bind(target) : value;
      return async (...args: Parameters<typeof target.transaction>) => {
        if (pauseGate.armed && new Error().stack?.includes("adoptUnownedCheckoutRun")) {
          pauseGate.armed = false;
          pauseGate.reached();
          await pauseGate.release;
        }
        return target.transaction(...args);
      };
    },
  });
}

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;

describeEmbeddedPostgres("checkout adoption lock order", () => {
  let db!: ReturnType<typeof createDb>;
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("gsam-checkout-adoption-lock-");
    db = createDb(database.connectionString);
  }, 30_000);

  afterAll(async () => {
    await database?.cleanup();
  });

  const lockWaiters = async () => (await db.execute<{ count: number }>(sql`select count(*)::int as count
    from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))[0]?.count ?? 0;

  it("adopting an unowned checkout does not deadlock with a concurrent ownership check", async () => {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const executionRunId = randomUUID();
    const issueId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "GS Agentic Manager",
      issuePrefix: `L${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(agents).values({
      id: agentId, companyId, name: "Assignee", role: "engineer", status: "active",
      adapterType: "codex_local", adapterConfig: {}, runtimeConfig: {}, permissions: {},
    });
    await db.insert(heartbeatRuns).values({
      id: executionRunId, companyId, agentId, status: "running", invocationSource: "manual", startedAt: new Date(),
    });
    // The execution run holds the issue but has not claimed checkout yet, so
    // its first mutation adopts the checkout.
    await db.insert(issues).values({
      id: issueId, companyId, title: "Adoption race", status: "in_progress", priority: "medium",
      assigneeAgentId: agentId, checkoutRunId: null, executionRunId, executionLockedAt: new Date(),
    });

    const svc = issueService(pausingAdoption(db));
    let release!: () => void;
    const reached = new Promise<void>((resolve) => { pauseGate.reached = resolve; });
    pauseGate.release = new Promise<void>((resolve) => { release = resolve; });
    pauseGate.armed = true;

    const adoption = svc.assertCheckoutOwner(issueId, agentId, executionRunId);
    void adoption.catch(() => undefined);
    // Surface an early failure of the adoption instead of waiting for a pause it never reaches.
    await Promise.race([reached, adoption.then(() => {
      throw new Error("adoption finished before it reached the paused transaction");
    })]);

    // A concurrent ownership check (like a terminal-lock clear) locks the
    // issue first and then the execution run.
    let issueLocked!: () => void;
    let lockRun!: () => void;
    const issueLockHeld = new Promise<void>((resolve) => { issueLocked = resolve; });
    const runLockWanted = new Promise<void>((resolve) => { lockRun = resolve; });
    const concurrent = db.transaction(async (tx) => {
      await tx.execute(sql`select ${issues.id} from ${issues} where ${issues.id} = ${issueId} for update`);
      issueLocked();
      await runLockWanted;
      await tx.execute(
        sql`select ${heartbeatRuns.id} from ${heartbeatRuns} where ${heartbeatRuns.id} = ${executionRunId} for update`,
      );
    });
    void concurrent.catch(() => undefined);
    await issueLockHeld;

    // The adoption now waits for a lock. Locking the run before the issue would
    // hold the run here, and the concurrent transaction would deadlock on it.
    release();
    await vi.waitFor(async () => expect(await lockWaiters()).toBeGreaterThan(0), { timeout: 10_000, interval: 25 });
    lockRun();

    const [other, adopted] = await Promise.allSettled([concurrent, adoption]);
    expect(other).toMatchObject({ status: "fulfilled" });
    expect(adopted).toMatchObject({ status: "fulfilled", value: { checkoutRunId: executionRunId, executionRunId } });

    const [row] = await db.select({ checkoutRunId: issues.checkoutRunId, executionRunId: issues.executionRunId })
      .from(issues).where(eq(issues.id, issueId));
    expect(row).toEqual({ checkoutRunId: executionRunId, executionRunId });
  }, 30_000);
});
