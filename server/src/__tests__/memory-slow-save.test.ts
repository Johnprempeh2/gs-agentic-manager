import request from "supertest";
import { expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  activityLog,
  agents,
  memoryIngestOutbox,
  memoryOperations,
  memoryRecords,
  memoryReviewEvents,
  memoryScopes,
  memorySettings,
  principalPermissionGrants,
} from "@greatstone/db";
import type { MemoryScope } from "@greatstone/shared";
import { memoryRoutes } from "../routes/memory.js";
import {
  createEngineCallSlots,
  MEMORY_ENGINE_RETAIN_TIMEOUT_MS,
  MemoryEngineUnavailableError,
  type MemoryEngine,
  type MemoryEngineRetainResult,
} from "../services/memory-gateway/engine.js";
import { drainMemoryIngestOutbox, getDailyPlanUsage, memoryIngestEngineFor } from "../services/memory-gateway/ingest-outbox.js";
import { createDbMemoryIngestStore } from "../services/memory-gateway/ingest-outbox-db.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

const USAGE = { usage: { inputTokens: 1200, outputTokens: 300 } };

/** An engine whose retains answer only when the test says so, like Hindsight while it extracts facts. */
function slowEngine() {
  const calls: Array<{ documentId: string; finish: (result?: MemoryEngineRetainResult) => void; fail: (error: Error) => void }> = [];
  const log: string[] = [];
  const engine: MemoryEngine = {
    retain: (document) =>
      new Promise((resolve, reject) => {
        calls.push({
          documentId: document.documentId,
          finish: (result = USAGE) => {
            log.push(`retain:${document.documentId}`);
            resolve(result);
          },
          fail: reject,
        });
      }),
    async recall() {
      return [];
    },
    async deleteDocument(_bankId, documentId) {
      log.push(`delete:${documentId}`);
    },
  };
  return { engine, calls, log };
}

// GRE-10712: a save the engine is still working on was logged as an outage,
// its answer was dropped, and the queue sent the same record again.
describeEmbeddedPostgres("memory save on a slow engine (GRE-10712)", () => {
  const ctx = useEmbeddedPostgres("gsam-memory-slow-save-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(memoryReviewEvents);
      await db.delete(memoryIngestOutbox);
      await db.delete(memoryOperations);
      await db.delete(memoryRecords);
      await db.delete(memoryScopes);
      await db.delete(memorySettings);
      await db.delete(principalPermissionGrants);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  async function setup(options: { slots?: number } = {}) {
    const seeded = await seedCompanyWithBoardAccess(ctx.db, "SlowSave");
    const fake = slowEngine();
    const directRetainSlots = createEngineCallSlots(options.slots ?? 2);
    const board = routeApp(ctx.db, seeded.actor, (db: typeof ctx.db) =>
      memoryRoutes(db, { engine: fake.engine, engineTimeoutMs: 100, directRetainSlots }),
    );
    const base = `/api/companies/${seeded.companyId}/memory`;
    expect((await request(board).patch(`${base}/settings`).send({ enabled: true })).status).toBe(200);
    const scopes = (await request(board).get(`${base}/scopes`)).body as MemoryScope[];
    const org = scopes.find((scope) => scope.kind === "organization")!;

    const save = async (content: string) => {
      const res = await request(board).post(`${base}/records`).send({ scopeId: org.id, content, topics: ["terms"] });
      expect(res.status).toBe(201);
      return res.body;
    };
    const record = (id: string) => ctx.db.select().from(memoryRecords).where(eq(memoryRecords.id, id)).then((rows) => rows[0]!);
    const entry = (id: string, op = "retain") =>
      ctx.db
        .select()
        .from(memoryIngestOutbox)
        .where(and(eq(memoryIngestOutbox.recordId, id), eq(memoryIngestOutbox.op, op)))
        .then((rows) => rows[0]!);
    const outcomes = (operation: string) =>
      ctx.db
        .select()
        .from(memoryOperations)
        .where(eq(memoryOperations.operation, operation))
        .then((rows) => rows.map((row) => row.outcome));
    const store = createDbMemoryIngestStore(ctx.db);
    const drainAt = (at: Date) =>
      drainMemoryIngestOutbox({ store, engine: memoryIngestEngineFor(fake.engine, { timeoutMs: 1_000 }), now: () => at });
    const planUse = (now = new Date()) => getDailyPlanUsage({ store, companyId: seeded.companyId, days: 2, now });
    return { ...seeded, fake, board, base, save, record, entry, outcomes, drainAt, planUse };
  }

  it("answers the caller as queued, then syncs the record and counts its tokens once when the engine finishes", async () => {
    const { fake, save, record, entry, outcomes, drainAt, planUse } = await setup();
    const saved = await save("Kestrel Works pays on net 30 terms.");
    expect(saved).toMatchObject({ engineAvailable: true, record: { syncState: "pending" } });
    expect(saved.message).toMatch(/^Saved\. /);
    expect(await outcomes("contribute")).toEqual(["queued"]);

    // The queue leaves the record alone for as long as the first call may run.
    const held = await entry(saved.record.id);
    expect(held).toMatchObject({ state: "pending", attempts: 0, lastErrorKind: null });
    const limit = held.createdAt.getTime() + MEMORY_ENGINE_RETAIN_TIMEOUT_MS;
    expect((await drainAt(new Date(limit))).claimed).toBe(0);

    fake.calls[0]!.finish();
    await vi.waitFor(async () => expect((await record(saved.record.id)).syncState).toBe("synced"));
    expect(await entry(saved.record.id)).toMatchObject({ state: "synced", inputTokens: 1200, outputTokens: 300 });

    expect((await drainAt(new Date(Date.now() + 24 * 60 * 60 * 1000))).claimed).toBe(0);
    expect(fake.calls).toHaveLength(1);
    expect(await planUse()).toEqual([expect.objectContaining({ deliveries: 1, modelCalls: 1, inputTokens: 1200, outputTokens: 300 })]);
    expect(await outcomes("contribute")).toEqual(["queued"]);
    expect(await outcomes("ingest_late_failure")).toEqual([]);
  });

  it("queues a retry and records the failure when the engine fails after the caller has gone", async () => {
    const { fake, save, record, entry, outcomes, drainAt } = await setup();
    const saved = await save("Kestrel Works ships from Leeds.");
    fake.calls[0]!.fail(new MemoryEngineUnavailableError("Memory engine answered 500", { status: 500 }));
    await vi.waitFor(async () => expect(await outcomes("ingest_late_failure")).toEqual(["unavailable"]));

    const deferred = await entry(saved.record.id);
    expect(deferred).toMatchObject({ state: "pending", attempts: 1, lastErrorKind: "engine_unavailable" });
    expect(await record(saved.record.id)).toMatchObject({ syncState: "pending", syncError: expect.stringMatching(/^engine_unavailable:/) });
    expect(await outcomes("contribute")).toEqual(["queued"]);

    const retry = drainAt(new Date(deferred.nextAttemptAt.getTime() + 1_000));
    await vi.waitFor(() => expect(fake.calls).toHaveLength(2));
    fake.calls[1]!.finish();
    expect(await retry).toMatchObject({ claimed: 1, synced: 1 });
    expect((await record(saved.record.id)).syncState).toBe("synced");
  });

  it("still logs a real outage as unavailable", async () => {
    const { fake, save, entry, outcomes } = await setup();
    fake.engine.retain = async () => {
      throw new MemoryEngineUnavailableError("Memory engine is not reachable", {
        cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:18888"), { code: "ECONNREFUSED" }),
      });
    };
    const saved = await save("Kestrel Works opens at nine.");
    expect(saved).toMatchObject({ engineAvailable: false, record: { syncState: "pending" } });
    expect(await outcomes("contribute")).toEqual(["unavailable"]);
    expect(await outcomes("ingest_late_failure")).toEqual([]);
    expect(await entry(saved.record.id)).toMatchObject({ state: "pending", attempts: 1, lastErrorKind: "engine_unavailable" });
  });

  it("keeps a record deleted during the call deleted, and deletes the engine copy after the call ends", async () => {
    const { fake, board, base, save, record, entry, drainAt, planUse } = await setup();
    const saved = await save("Kestrel Works has a private contact.");
    const id = saved.record.id as string;
    const removed = await request(board).post(`${base}/records/${id}/delete`).send({ reason: "Not ours to keep" });
    expect(removed.status).toBe(200);
    expect(fake.log).toEqual([]);

    // The engine delete waits until the first call can no longer write the document.
    const queuedDelete = await entry(id, "delete");
    expect(queuedDelete.nextAttemptAt).toEqual((await entry(id)).nextAttemptAt);
    expect((await drainAt(new Date(queuedDelete.nextAttemptAt.getTime() - 1))).claimed).toBe(0);

    fake.calls[0]!.finish();
    await vi.waitFor(async () => expect((await entry(id)).state).toBe("synced"));
    // The late answer speaks for the retain only: the engine copy is not deleted yet.
    expect(await record(id)).toMatchObject({ status: "deleted", content: null, title: null, syncState: "pending" });
    expect(JSON.stringify((await entry(id)).payload)).not.toContain("Kestrel");
    expect(await planUse()).toEqual([expect.objectContaining({ modelCalls: 1, inputTokens: 1200 })]);

    expect(await drainAt(new Date(queuedDelete.nextAttemptAt.getTime() + 1))).toMatchObject({ claimed: 1, synced: 1 });
    expect(fake.log).toEqual([`retain:${id}`, `delete:${id}`]);
    expect(await record(id)).toMatchObject({ status: "deleted", content: null, syncState: "synced" });
    expect(fake.calls).toHaveLength(1);
  });

  it("does not mark a newer version as synced, or revive a record replaced during the call", async () => {
    const { fake, save, record } = await setup();
    const first = (await save("Kestrel Works pays on net 30.")).record.id as string;
    const second = (await save("Kestrel Works pays on net 45.")).record.id as string;
    await ctx.db.update(memoryRecords).set({ status: "superseded", supersededById: second }).where(eq(memoryRecords.id, first));

    fake.calls.find((call) => call.documentId === first)!.finish();
    await vi.waitFor(async () => expect((await record(first)).syncState).toBe("synced"));
    expect(await record(first)).toMatchObject({ status: "superseded", supersededById: second });
    expect((await record(second)).syncState).toBe("pending");
  });

  it("leaves the outcome to the queue once the queue has taken the record over", async () => {
    const { fake, save, record, entry, drainAt, planUse } = await setup();
    const saved = await save("Kestrel Works closes at five.");
    const held = await entry(saved.record.id);
    const at = new Date(held.nextAttemptAt.getTime() + 1);
    const second = drainAt(at);
    await vi.waitFor(() => expect(fake.calls).toHaveLength(2));

    fake.calls[0]!.finish({ usage: { inputTokens: 9, outputTokens: 9 } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await entry(saved.record.id)).toMatchObject({ state: "in_flight", inputTokens: null });
    fake.calls[1]!.finish();
    expect(await second).toMatchObject({ synced: 1, lostClaims: 0 });
    expect((await record(saved.record.id)).syncState).toBe("synced");
    expect(await planUse(at)).toEqual([expect.objectContaining({ modelCalls: 1, inputTokens: 1200, outputTokens: 300 })]);
  });

  it("does not hold a record it never sent because the engine was busy", async () => {
    const { fake, save, entry } = await setup({ slots: 1 });
    await save("Kestrel Works has two vans.");
    const waiting = await entry((await save("Kestrel Works has three vans.")).record.id);
    expect(fake.calls).toHaveLength(1);
    expect(waiting.nextAttemptAt.getTime() - waiting.createdAt.getTime()).toBeLessThan(30_000);
  });
});
