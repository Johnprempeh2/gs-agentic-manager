import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  companies,
  createDb,
  documentRevisions,
  documents,
  issueDocuments,
  issues,
} from "@greatstone/db";
import { ISSUE_CONTINUATION_SUMMARY_DOCUMENT_KEY } from "@greatstone/shared";
import { sql } from "drizzle-orm";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { documentService } from "../services/documents.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres document service tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("documentService system issue documents", () => {
  let db!: ReturnType<typeof createDb>;
  let svc!: ReturnType<typeof documentService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-documents-service-");
    db = createDb(tempDb.connectionString);
    svc = documentService(db);
  });

  afterEach(async () => {
    await db.delete(documentRevisions);
    await db.delete(issueDocuments);
    await db.delete(documents);
    await db.delete(issues);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function createIssueWithDocuments() {
    const companyId = randomUUID();
    const issueId = randomUUID();

    await db.insert(companies).values({
      id: companyId,
      name: "GS Agentic Manager",
      issuePrefix: `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });

    await db.insert(issues).values({
      id: issueId,
      companyId,
      identifier: "PAP-1600",
      title: "System document filtering",
      description: "Validate document filtering",
      status: "in_progress",
      priority: "medium",
    });

    await svc.upsertIssueDocument({
      issueId,
      key: "plan",
      title: "Plan",
      format: "markdown",
      body: "# Plan",
    });
    await svc.upsertIssueDocument({
      issueId,
      key: ISSUE_CONTINUATION_SUMMARY_DOCUMENT_KEY,
      title: "Continuation Summary",
      format: "markdown",
      body: "# Handoff",
    });

    return { issueId };
  }

  it("filters continuation summaries from default document lists and issue payload summaries", async () => {
    const { issueId } = await createIssueWithDocuments();

    const defaultDocuments = await svc.listIssueDocuments(issueId);
    expect(defaultDocuments.map((doc) => doc.key)).toEqual(["plan"]);

    const payload = await svc.getIssueDocumentPayload({ id: issueId, description: null });
    expect(payload.planDocument?.key).toBe("plan");
    expect(payload.documentSummaries.map((doc) => doc.key)).toEqual(["plan"]);
  });

  it("keeps system documents available for includeSystem and direct fetch callers", async () => {
    const { issueId } = await createIssueWithDocuments();

    const debugDocuments = await svc.listIssueDocuments(issueId, { includeSystem: true });
    expect(debugDocuments.map((doc) => doc.key)).toEqual([
      ISSUE_CONTINUATION_SUMMARY_DOCUMENT_KEY,
      "plan",
    ]);

    const directHandoff = await svc.getIssueDocumentByKey(issueId, ISSUE_CONTINUATION_SUMMARY_DOCUMENT_KEY);
    expect(directHandoff).toEqual(expect.objectContaining({
      key: ISSUE_CONTINUATION_SUMMARY_DOCUMENT_KEY,
      body: "# Handoff",
    }));
  });

  it("explains the revision guard and rejects missing or stale update revisions without changing the document", async () => {
    const { issueId } = await createIssueWithDocuments();
    const current = (await svc.getIssueDocumentByKey(issueId, "plan"))!;
    const update = {
      issueId,
      key: "plan",
      title: "Plan",
      format: "markdown" as const,
      body: "# Revised plan",
    };

    await expect(svc.upsertIssueDocument(update)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("set baseRevisionId to that latestRevisionId"),
      details: { currentRevisionId: current.latestRevisionId },
    });
    expect(await svc.getIssueDocumentByKey(issueId, "plan")).toMatchObject({
      body: current.body,
      latestRevisionId: current.latestRevisionId,
    });

    const saved = await svc.upsertIssueDocument({ ...update, baseRevisionId: current.latestRevisionId });
    expect(saved.document.body).toBe(update.body);
    expect(saved.document.latestRevisionNumber).toBe(current.latestRevisionNumber + 1);
    await expect(svc.upsertIssueDocument({
      ...update,
      body: "# Stale replacement",
      baseRevisionId: current.latestRevisionId,
    })).rejects.toMatchObject({ status: 409, message: "Document was updated by someone else" });
    expect(await svc.getIssueDocumentByKey(issueId, "plan")).toMatchObject({
      body: saved.document.body,
      latestRevisionId: saved.document.latestRevisionId,
    });
  });

  async function waitForLockWaiter(count = 1) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const rows = await db.execute<{ waiting: number }>(sql`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`);
      if (Number(rows[0]?.waiting ?? 0) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`expected ${count} writer(s) to wait for a row lock`);
  }

  /**
   * Tracks the writes and lock holds a concurrency test starts. `settle()`
   * releases every hold and waits for every write, so a failing step never
   * leaves a transaction holding a row lock into `afterEach`.
   */
  function concurrentWrites() {
    const started: Promise<unknown>[] = [];
    const releases: Array<() => void> = [];
    return {
      track<T>(write: Promise<T>) {
        write.catch(() => undefined);
        started.push(write);
        return write;
      },
      hold() {
        let release!: () => void;
        const released = new Promise<void>((resolve) => { release = resolve; });
        releases.push(release);
        return { released, release };
      },
      async settle() {
        for (const release of releases) release();
        await Promise.allSettled(started);
      },
    };
  }

  /**
   * Holds the "plan" document row in a separate transaction until released.
   * Writers started meanwhile read the same unlocked revision head and then
   * queue on the row, in the order they started.
   */
  async function holdPlanDocumentRow(writes: ReturnType<typeof concurrentWrites>, issueId: string) {
    const { released, release } = writes.hold();
    let markHeld!: () => void;
    const held = new Promise<void>((resolve) => { markHeld = resolve; });
    const hold = writes.track(db.transaction(async (tx) => {
      await tx.execute(sql`
        select d.id from documents d
        join issue_documents i on i.document_id = d.id
        where i.issue_id = ${issueId} and i.key = 'plan'
        for update of d`);
      markHeld();
      await released;
    }));
    await Promise.race([
      held,
      hold.then(() => { throw new Error("the document hold finished before it locked the row"); }),
    ]);
    return { release: async () => { release(); await hold; } };
  }

  it("returns a 409 instead of a duplicate revision when two writers update from the same base revision", async () => {
    const { issueId } = await createIssueWithDocuments();
    const base = (await svc.getIssueDocumentByKey(issueId, "plan"))!;
    const writes = concurrentWrites();

    try {
      const hold = await holdPlanDocumentRow(writes, issueId);
      const first = writes.track(svc.upsertIssueDocument({
        issueId, key: "plan", title: "Plan", format: "markdown", body: "# First writer",
        baseRevisionId: base.latestRevisionId,
      }));
      await waitForLockWaiter(1);
      const second = writes.track(svc.upsertIssueDocument({
        issueId, key: "plan", title: "Plan", format: "markdown", body: "# Second writer",
        baseRevisionId: base.latestRevisionId,
      }));
      await waitForLockWaiter(2);
      await hold.release();

      const [firstResult, secondResult] = await Promise.allSettled([first, second]);
      expect(firstResult).toMatchObject({ status: "fulfilled", value: { document: { latestRevisionNumber: 2 } } });
      expect(secondResult).toMatchObject({
        status: "rejected",
        reason: { status: 409, message: "Document was updated by someone else" },
      });
    } finally {
      await writes.settle();
    }
    expect(await svc.getIssueDocumentByKey(issueId, "plan")).toMatchObject({ body: "# First writer", latestRevisionNumber: 2 });
    expect((await svc.listIssueDocumentRevisions(issueId, "plan")).map((revision) => revision.revisionNumber)).toEqual([2, 1]);
  });

  it("numbers a restore after a concurrent update instead of colliding with its revision", async () => {
    const { issueId } = await createIssueWithDocuments();
    const original = (await svc.getIssueDocumentByKey(issueId, "plan"))!;
    const second = await svc.upsertIssueDocument({
      issueId, key: "plan", title: "Plan", format: "markdown", body: "# Second plan", baseRevisionId: original.latestRevisionId,
    });
    const writes = concurrentWrites();

    try {
      const hold = await holdPlanDocumentRow(writes, issueId);
      const update = writes.track(svc.upsertIssueDocument({
        issueId, key: "plan", title: "Plan", format: "markdown", body: "# Third plan",
        baseRevisionId: second.document.latestRevisionId,
      }));
      await waitForLockWaiter(1);
      const restore = writes.track(svc.restoreIssueDocumentRevision({
        issueId, key: "plan", revisionId: original.latestRevisionId!,
      }));
      await waitForLockWaiter(2);
      await hold.release();

      const [updateResult, restoreResult] = await Promise.allSettled([update, restore]);
      expect(updateResult).toMatchObject({ status: "fulfilled", value: { document: { latestRevisionNumber: 3 } } });
      expect(restoreResult).toMatchObject({ status: "fulfilled", value: { document: { body: "# Plan", latestRevisionNumber: 4 } } });
    } finally {
      await writes.settle();
    }
    expect(await svc.getIssueDocumentByKey(issueId, "plan")).toMatchObject({ body: "# Plan", latestRevisionNumber: 4 });
  });

  it("rejects an update that waited behind a lock on the same document, without deadlock", async () => {
    const { issueId } = await createIssueWithDocuments();
    const base = (await svc.getIssueDocumentByKey(issueId, "plan"))!;
    const writes = concurrentWrites();

    try {
      const hold = await holdPlanDocumentRow(writes, issueId);
      const lock = writes.track(svc.lockIssueDocument({ issueId, key: "plan", lockedByUserId: "board-user" }));
      await waitForLockWaiter(1);
      // The update read the head before the lock committed, so it must re-check the lock under the row lock.
      const update = writes.track(svc.upsertIssueDocument({
        issueId, key: "plan", title: "Plan", format: "markdown", body: "# Late update",
        baseRevisionId: base.latestRevisionId,
      }));
      await waitForLockWaiter(2);
      await hold.release();

      const [lockResult, updateResult] = await Promise.allSettled([lock, update]);
      expect(lockResult).toMatchObject({ status: "fulfilled", value: { changed: true } });
      expect(updateResult).toMatchObject({ status: "rejected", reason: { status: 409, message: "Document is locked" } });
    } finally {
      await writes.settle();
    }
    expect(await svc.getIssueDocumentByKey(issueId, "plan")).toMatchObject({ body: "# Plan", latestRevisionNumber: 1 });
  });

  it("returns the saved document from update and restore exactly as a fresh read returns it", async () => {
    const { issueId } = await createIssueWithDocuments();
    const original = (await svc.getIssueDocumentByKey(issueId, "plan"))!;

    const updated = await svc.upsertIssueDocument({
      issueId,
      key: "plan",
      title: "Plan",
      format: "markdown",
      body: "# Second plan",
      baseRevisionId: original.latestRevisionId,
    });
    expect(updated.document).toEqual(await svc.getIssueDocumentByKey(issueId, "plan"));
    expect(updated.document).not.toHaveProperty("latestBody");

    const restored = await svc.restoreIssueDocumentRevision({
      issueId,
      key: "plan",
      revisionId: original.latestRevisionId!,
    });
    expect(restored.document.body).toBe(original.body);
    expect(restored.document).toEqual(await svc.getIssueDocumentByKey(issueId, "plan"));
    expect(restored.document).not.toHaveProperty("latestBody");
  });

  it("locks and unlocks issue documents", async () => {
    const { issueId } = await createIssueWithDocuments();

    const locked = await svc.lockIssueDocument({
      issueId,
      key: "plan",
      lockedByUserId: "board-user",
    });

    expect(locked.changed).toBe(true);
    expect(locked.document.lockedAt).toBeInstanceOf(Date);
    expect(locked.document.lockedByUserId).toBe("board-user");

    await expect(svc.upsertIssueDocument({
      issueId,
      key: "plan",
      title: "Plan",
      format: "markdown",
      body: "# Updated plan",
      baseRevisionId: locked.document.latestRevisionId,
      createdByUserId: "board-user",
    })).rejects.toMatchObject({
      status: 409,
      message: "Document is locked",
    });

    const unlocked = await svc.unlockIssueDocument(issueId, "plan");
    expect(unlocked.changed).toBe(true);
    expect(unlocked.document.lockedAt).toBeNull();

    const updated = await svc.upsertIssueDocument({
      issueId,
      key: "plan",
      title: "Plan",
      format: "markdown",
      body: "# Updated plan",
      baseRevisionId: unlocked.document.latestRevisionId,
      createdByUserId: "board-user",
    });

    expect(updated.created).toBe(false);
    expect(updated.document.body).toBe("# Updated plan");
  });

  it("creates a new document instead of updating a locked document when requested", async () => {
    const { issueId } = await createIssueWithDocuments();
    const locked = await svc.lockIssueDocument({
      issueId,
      key: "plan",
      lockedByUserId: "board-user",
    });

    const fallback = await svc.upsertIssueDocument({
      issueId,
      key: "plan",
      title: "Plan",
      format: "markdown",
      body: "# Agent replacement plan",
      baseRevisionId: locked.document.latestRevisionId,
      lockedDocumentStrategy: "create_new_document",
    });

    expect(fallback.created).toBe(true);
    expect(fallback.document.key).toBe("plan-2");
    expect(fallback.document.body).toBe("# Agent replacement plan");
    expect("redirectedFromLockedDocument" in fallback ? fallback.redirectedFromLockedDocument : null)
      .toEqual({ id: locked.document.id, key: "plan" });

    const originalPlan = await svc.getIssueDocumentByKey(issueId, "plan");
    expect(originalPlan).toEqual(expect.objectContaining({
      body: "# Plan",
      lockedAt: expect.any(Date),
    }));

    const newPlan = await svc.getIssueDocumentByKey(issueId, "plan-2");
    expect(newPlan).toEqual(expect.objectContaining({
      body: "# Agent replacement plan",
      lockedAt: null,
    }));
  });

  it("refuses a key that is another document's id instead of creating a shadow copy", async () => {
    const { issueId } = await createIssueWithDocuments();
    const plan = (await svc.getIssueDocumentByKey(issueId, "plan"))!;

    await expect(svc.upsertIssueDocument({
      issueId,
      key: plan.id,
      format: "markdown",
      body: "# Written to the id",
    })).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('Use the key "plan"'),
      details: { key: plan.id, documentKey: "plan" },
    });

    const docs = await svc.listIssueDocuments(issueId);
    expect(docs.map((doc) => doc.key)).toEqual(["plan"]);

    // A UUID-shaped key that is no document's id stays allowed.
    const unrelated = randomUUID();
    const created = await svc.upsertIssueDocument({
      issueId,
      key: unrelated,
      format: "markdown",
      body: "# Unrelated",
    });
    expect(created.document.key).toBe(unrelated);
  });
});
