import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  agents,
  companies,
  createDb,
  heartbeatRuns,
  issueRelations,
  issueThreadInteractions,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { issueService } from "../services/issues.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres in-review blocked chain tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// GRE-7050 (register row 196): GRE-2614 sat in review for 25 days while
// blocked by GRE-2944. It showed "covered" by its agent reviewer, who is never
// woken while a blocker is open, and the tasks waiting on it showed
// stalled_review. The real wait was down the chain, on John's card (GRE-7002).
describeEmbeddedPostgres("GRE-7050: an in-review task with its own open blocker", () => {
  let db!: ReturnType<typeof createDb>;
  let svc!: ReturnType<typeof issueService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-in-review-blocked-chain-");
    db = createDb(tempDb.connectionString);
    svc = issueService(db);
  });

  afterEach(async () => {
    await db.delete(issueThreadInteractions);
    await db.delete(issueRelations);
    await db.delete(heartbeatRuns);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seed() {
    const companyId = randomUUID();
    const builderId = randomUUID();
    const reviewerId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "In-review chain Co",
      issuePrefix: "IRB",
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(agents).values([
      { id: builderId, companyId, name: "Builder", role: "engineer", status: "idle" },
      { id: reviewerId, companyId, name: "Mikey", role: "engineer", status: "idle" },
    ]);

    async function insertIssue(input: {
      identifier: string;
      status: string;
      parentId?: string | null;
      executionState?: Record<string, unknown> | null;
    }) {
      const id = randomUUID();
      await db.insert(issues).values({
        id,
        companyId,
        identifier: input.identifier,
        title: input.identifier,
        status: input.status,
        priority: "medium",
        parentId: input.parentId ?? null,
        assigneeAgentId: builderId,
        executionState: input.executionState ?? null,
      });
      return id;
    }

    async function block(blockerIssueId: string, blockedIssueId: string) {
      await db.insert(issueRelations).values({
        companyId,
        issueId: blockerIssueId,
        relatedIssueId: blockedIssueId,
        type: "blocks",
      });
    }

    async function johnCard(issueId: string) {
      await db.insert(issueThreadInteractions).values({
        companyId,
        issueId,
        kind: "request_confirmation",
        status: "pending",
        continuationPolicy: "wake_assignee",
        payload: { version: 1, prompt: "Grant the write credential?" },
      });
    }

    const reviewerPending = {
      status: "pending",
      currentParticipant: { type: "agent", agentId: reviewerId },
    };
    return { companyId, reviewerId, insertIssue, block, johnCard, reviewerPending };
  }

  async function listed(companyId: string, id: string) {
    return (await svc.list(companyId, {})).find((issue) => issue.id === id);
  }

  it("follows a straight chain to John's card", async () => {
    const { companyId, insertIssue, block, johnCard, reviewerPending } = await seed();
    const card = await insertIssue({ identifier: "IRB-1", status: "blocked" });
    await johnCard(card);
    const mid = await insertIssue({ identifier: "IRB-2", status: "blocked" });
    await block(card, mid);
    const review = await insertIssue({
      identifier: "IRB-3",
      status: "in_review",
      executionState: reviewerPending,
    });
    await block(mid, review);
    const dependent = await insertIssue({ identifier: "IRB-4", status: "blocked" });
    await block(review, dependent);

    const dependentRow = await listed(companyId, dependent);
    expect(dependentRow?.blockerAttention).toMatchObject({
      state: "covered",
      stalledBlockerCount: 0,
      terminalBlocker: expect.objectContaining({ identifier: "IRB-1" }),
    });
    expect(dependentRow?.blockerAttention?.reason).not.toBe("stalled_review");

    const reviewRow = await listed(companyId, review);
    expect(reviewRow?.reviewAttention?.state).toBe("covered");
    expect(reviewRow?.reviewAttention?.paths).toEqual([
      expect.objectContaining({ kind: "blocker", label: "Waiting on IRB-1", ref: card }),
    ]);
  });

  it("follows the GRE-2614 shape, where the review is a child of a task it waits on", async () => {
    // Real chain: GRE-2609 has child GRE-2614 (in review), which is blocked by
    // GRE-2944, which is blocked by GRE-2609. GRE-2609 itself waits on
    // GRE-2616 -> GRE-2651 -> GRE-7002 (John's card).
    const { companyId, insertIssue, block, johnCard, reviewerPending } = await seed();
    const card = await insertIssue({ identifier: "IRB-7002", status: "blocked" });
    await johnCard(card);
    const mid = await insertIssue({ identifier: "IRB-2616", status: "blocked" });
    await block(card, mid);
    const parent = await insertIssue({ identifier: "IRB-2609", status: "blocked" });
    await block(mid, parent);
    const review = await insertIssue({
      identifier: "IRB-2614",
      status: "in_review",
      parentId: parent,
      executionState: reviewerPending,
    });
    const waitsOnParent = await insertIssue({ identifier: "IRB-2944", status: "blocked" });
    await block(parent, waitsOnParent);
    await block(waitsOnParent, review);

    for (const id of [parent, waitsOnParent]) {
      const row = await listed(companyId, id);
      expect(row?.blockerAttention).toMatchObject({
        state: "covered",
        stalledBlockerCount: 0,
        terminalBlocker: expect.objectContaining({ identifier: "IRB-7002" }),
      });
      expect(row?.blockerAttention?.reason).not.toBe("stalled_review");
    }

    const reviewRow = await listed(companyId, review);
    expect(reviewRow?.reviewAttention?.paths).toEqual([
      expect.objectContaining({ kind: "blocker", label: "Waiting on IRB-7002", ref: card }),
    ]);
  });

  it("still flags a pure blocker cycle with no way out", async () => {
    const { companyId, insertIssue, block, reviewerPending } = await seed();
    const review = await insertIssue({
      identifier: "IRB-10",
      status: "in_review",
      executionState: reviewerPending,
    });
    const dependent = await insertIssue({ identifier: "IRB-11", status: "blocked" });
    await block(review, dependent);
    await block(dependent, review);

    const row = await listed(companyId, dependent);
    expect(row?.blockerAttention?.state).toBe("needs_attention");
  });

  it("keeps an unblocked agent review covered by its reviewer", async () => {
    const { companyId, reviewerId, insertIssue, reviewerPending } = await seed();
    const review = await insertIssue({
      identifier: "IRB-20",
      status: "in_review",
      executionState: reviewerPending,
    });
    // GRE-7242: the reviewer counts only after a run on the task in the last 24 hours.
    await db.insert(heartbeatRuns).values({
      companyId,
      agentId: reviewerId,
      status: "succeeded",
      contextSnapshot: { issueId: review },
    });

    const row = await listed(companyId, review);
    expect(row?.reviewAttention).toMatchObject({
      state: "covered",
      paths: [expect.objectContaining({ kind: "execution_participant", responder: "Mikey" })],
    });
  });
});
