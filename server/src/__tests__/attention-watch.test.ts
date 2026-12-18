import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityLog, agentWatches, agents, authUsers, issueComments, issueThreadInteractions, issues } from "@greatstone/db";
import { createAgentWatchSchema, type LiveEvent } from "@greatstone/shared";
import { logActivity } from "../services/activity-log.js";
import { AGENT_WATCH_ISSUE_ORIGIN_KIND, agentWatchService } from "../services/agent-watches.js";
import {
  attentionState,
  attentionWatchService,
  fieldChange,
  isQuietHours,
  quietHoursEnd,
  reviewIncludesUser,
  startAttentionWatchListener,
} from "../services/attention-watch.js";
import {
  describeEmbeddedPostgres,
  resetCompanyIssueFixtures,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

describe("attention watch rules", () => {
  it("is quiet from 21:00 to 07:00 UK time, in winter and summer", () => {
    expect(isQuietHours(new Date("2026-12-18T20:59:00Z"))).toBe(false);
    expect(isQuietHours(new Date("2026-12-18T21:00:00Z"))).toBe(true);
    expect(isQuietHours(new Date("2026-12-19T06:59:00Z"))).toBe(true);
    expect(isQuietHours(new Date("2026-12-19T07:00:00Z"))).toBe(false);
    // BST: 20:30 UTC is 21:30 in London.
    expect(isQuietHours(new Date("2026-07-01T20:30:00Z"))).toBe(true);
    expect(quietHoursEnd(new Date("2026-12-18T22:10:00Z")).toISOString()).toBe("2026-12-19T07:00:00.000Z");
    expect(quietHoursEnd(new Date("2026-12-19T03:00:00Z")).toISOString()).toBe("2026-12-19T07:00:00.000Z");
  });

  it("reads a field change from changes or _previous, and finds a person among the reviewers", () => {
    expect(fieldChange({ changes: { status: { from: "in_progress", to: "in_review" } } }, "status")).toEqual({ from: "in_progress", to: "in_review" });
    expect(fieldChange({ status: "blocked", _previous: { status: "todo" } }, "status")).toEqual({ from: "todo", to: "blocked" });
    expect(fieldChange({ status: "blocked" }, "status")).toBeNull();
    const policy = { stages: [{ type: "review", participants: [{ type: "user", userId: "u1" }] }] };
    expect(reviewIncludesUser(policy, "u1")).toBe(true);
    expect(reviewIncludesUser(policy, "u2")).toBe(false);
    expect(reviewIncludesUser(null, "u1")).toBe(false);
  });

  it("needs a person and a wake for an attention watch", () => {
    expect(createAgentWatchSchema.safeParse({ label: "John", kind: "attention", target: {} }).success).toBe(false);
    expect(createAgentWatchSchema.safeParse({ label: "John", kind: "attention", target: {}, userId: "u1", onChange: "message" }).success).toBe(false);
    expect(createAgentWatchSchema.safeParse({ label: "John", kind: "attention", target: { url: "https://a.b" }, userId: "u1" }).success).toBe(false);
    expect(createAgentWatchSchema.safeParse({ label: "John", kind: "attention", target: {}, userId: "u1" }).success).toBe(true);
  });
});

describeEmbeddedPostgres("attention watches", () => {
  const ctx = useEmbeddedPostgres("gsam-attention-watch-", {
    resetEach: async (db) => {
      await db.delete(activityLog);
      await db.delete(agentWatches);
      await db.delete(issueThreadInteractions);
      await db.delete(issueComments);
      await db.delete(issues);
      await db.delete(agents);
      await db.delete(authUsers);
      await resetCompanyIssueFixtures(db);
    },
  });

  // 18 Dec 2026, 10:00 in London (GMT).
  let clock = new Date("2026-12-18T10:00:00Z");
  const wakes: Array<{ agentId: string; reason: string | null | undefined; payload: Record<string, unknown> | null | undefined }> = [];
  beforeEach(() => {
    clock = new Date("2026-12-18T10:00:00Z");
    wakes.length = 0;
  });
  const later = (minutes: number) => { clock = new Date(clock.getTime() + minutes * 60_000); };

  const watches = () => agentWatchService(ctx.db, {
    heartbeat: { wakeup: async (agentId, opts) => { wakes.push({ agentId, reason: opts.reason, payload: opts.payload }); return null; } },
    assertMayMessage: async () => undefined,
    now: () => clock,
  });
  const attention = () => attentionWatchService(ctx.db, { now: () => clock });

  async function seed() {
    const { companyId, userId } = await seedCompanyWithBoardAccess(ctx.db, "Attention");
    await ctx.db.insert(authUsers).values({ id: userId, name: "John Example", email: `${userId}@example.com`, createdAt: clock, updatedAt: clock });
    const agent = async (name: string) => (await ctx.db.insert(agents).values({ companyId, name, role: "general", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning())[0]!;
    const everest = await agent("Everest");
    const mason = await agent("Mason");
    const watch = await watches().create(companyId, everest.id, createAgentWatchSchema.parse({ label: "John", kind: "attention", target: {}, userId }));
    return { companyId, userId, everest, mason, watch };
  }

  let eventId = 0;
  function activity(companyId: string, input: { action: string; entityType: string; entityId: string; actorType?: string; actorId?: string; details?: Record<string, unknown> }): LiveEvent {
    eventId += 1;
    return {
      id: eventId,
      companyId,
      type: "activity.logged",
      createdAt: clock.toISOString(),
      payload: { activityId: randomUUID(), actorType: input.actorType ?? "agent", actorId: input.actorId ?? "someone", action: input.action, entityType: input.entityType, entityId: input.entityId, details: input.details ?? {} },
    };
  }

  async function task(companyId: string, values: Partial<typeof issues.$inferInsert> = {}) {
    return (await ctx.db.insert(issues).values({ companyId, title: "Pricing page", status: "in_progress", ...values }).returning())[0]!;
  }

  /** Lets the 5-minute window pass and runs the sweep. */
  async function settle() {
    later(5);
    return watches().sweep();
  }

  async function expectOneWake(everestId: string, kind: string, summary: string) {
    expect(await settle()).toEqual({ fired: 1 });
    expect(wakes).toHaveLength(1);
    expect(wakes[0]!.agentId).toBe(everestId);
    expect(wakes[0]!.reason).toBe("attention_events");
    const events = wakes[0]!.payload!.attentionEvents as Array<{ kind: string; summary: string }>;
    expect(events).toHaveLength(1);
    expect(events[0]!.kind).toBe(kind);
    expect(events[0]!.summary).toContain(summary);
    // Nothing more to send: the next sweeps stay quiet.
    later(30);
    expect(await watches().sweep()).toEqual({});
    expect(wakes).toHaveLength(1);
  }

  it("1. wakes once when a task goes to in_review with the person as reviewer, or is assigned to them", async () => {
    const { companyId, userId, everest } = await seed();
    const review = await task(companyId, {
      status: "in_review",
      executionPolicy: { stages: [{ type: "review", participants: [{ type: "user", userId }] }] },
    });
    await attention().handleLiveEvent(activity(companyId, {
      action: "issue.updated", entityType: "issue", entityId: review.id,
      details: { status: "in_review", changes: { status: { from: "in_progress", to: "in_review" } } },
    }));
    await expectOneWake(everest.id, "review", "ready for your review");

    const [created] = await ctx.db.select().from(issues).where(eq(issues.originKind, AGENT_WATCH_ISSUE_ORIGIN_KIND));
    expect(created!.assigneeAgentId).toBe(everest.id);
    expect(created!.description).toContain("ready for your review");

    wakes.length = 0;
    const assigned = await task(companyId, { assigneeUserId: userId });
    await attention().handleLiveEvent(activity(companyId, {
      action: "issue.updated", entityType: "issue", entityId: assigned.id,
      details: { assigneeUserId: userId, changes: { assigneeUserId: { from: null, to: userId } } },
    }));
    await expectOneWake(everest.id, "review", "assigned to you");
  });

  it("ignores reviews for someone else and the person's own changes", async () => {
    const { companyId, userId } = await seed();
    const other = await task(companyId, { status: "in_review", executionPolicy: { stages: [{ type: "review", participants: [{ type: "user", userId: "ben" }] }] } });
    expect(await attention().handleLiveEvent(activity(companyId, {
      action: "issue.updated", entityType: "issue", entityId: other.id,
      details: { status: "in_review", changes: { status: { from: "in_progress", to: "in_review" } } },
    }))).toBe(0);
    const own = await task(companyId, { assigneeUserId: userId });
    expect(await attention().handleLiveEvent(activity(companyId, {
      action: "issue.updated", entityType: "issue", entityId: own.id, actorType: "user", actorId: userId,
      details: { changes: { assigneeUserId: { from: null, to: userId } } },
    }))).toBe(0);
    expect(await settle()).toEqual({});
    expect(wakes).toEqual([]);
  });

  it("2. wakes once when a card opens that waits on the person", async () => {
    const { companyId, everest, mason } = await seed();
    const parent = await task(companyId, { identifier: "GRE-1" });
    const [card] = await ctx.db.insert(issueThreadInteractions).values({
      companyId, issueId: parent.id, kind: "request_confirmation", status: "pending", title: "Approve the plan", payload: {} as never,
    }).returning();
    const [agentCard] = await ctx.db.insert(issueThreadInteractions).values({
      companyId, issueId: parent.id, kind: "ask_agent", status: "pending", addresseeAgentId: mason.id, payload: {} as never,
    }).returning();
    expect(await attention().handleLiveEvent(activity(companyId, {
      action: "issue.thread_interaction_created", entityType: "issue", entityId: parent.id, details: { interactionId: agentCard!.id },
    }))).toBe(0);
    await attention().handleLiveEvent(activity(companyId, {
      action: "issue.thread_interaction_created", entityType: "issue", entityId: parent.id, details: { interactionId: card!.id },
    }));
    await expectOneWake(everest.id, "card", "A card waits on you on GRE-1: Approve the plan");
  });

  it("3. wakes once when a task goes blocked naming the person", async () => {
    const { companyId, everest, mason } = await seed();
    const blocked = await task(companyId, { status: "blocked" });
    await ctx.db.insert(issueComments).values({ companyId, issueId: blocked.id, authorAgentId: mason.id, body: "Blocked: John must pick the price." });
    const unrelated = await task(companyId, { status: "blocked" });
    await ctx.db.insert(issueComments).values({ companyId, issueId: unrelated.id, authorAgentId: mason.id, body: "Blocked on Ridge." });
    for (const issue of [unrelated, blocked]) {
      await attention().handleLiveEvent(activity(companyId, {
        action: "issue.updated", entityType: "issue", entityId: issue.id,
        details: { status: "blocked", _previous: { status: "in_progress" } },
      }));
    }
    await expectOneWake(everest.id, "blocked", "is blocked and needs you");
  });

  it("3. wakes once when a run fails or a task is marked stuck, but not for the watching agent's own runs", async () => {
    const { companyId, everest, mason } = await seed();
    const runEvent = (agentId: string, runId: string): LiveEvent => ({
      id: 1, companyId, type: "heartbeat.run.status", createdAt: clock.toISOString(),
      payload: { runId, agentId, status: "failed", error: "adapter exited 1", issueId: null },
    });
    expect(await attention().handleLiveEvent(runEvent(everest.id, randomUUID()))).toBe(0);
    const runId = randomUUID();
    expect(await attention().handleLiveEvent(runEvent(mason.id, runId))).toBe(1);
    expect(await attention().handleLiveEvent(runEvent(mason.id, runId))).toBe(0);
    await expectOneWake(everest.id, "blocked", "Mason's run failed: adapter exited 1");

    wakes.length = 0;
    const stuck = await task(companyId, { identifier: "GRE-2" });
    await attention().handleLiveEvent(activity(companyId, { action: "issue.stall_routed_to_lead", entityType: "issue", entityId: stuck.id }));
    await expectOneWake(everest.id, "blocked", "was marked stuck");
  });

  it("4. wakes once for a new inbound email or lead", async () => {
    const { companyId, everest } = await seed();
    const email = activity(companyId, { action: "email.received", entityType: "tool_connection", entityId: randomUUID(), actorType: "system", actorId: "agentmail", details: { providerMessageId: "<m1@example.com>" } });
    await attention().handleLiveEvent(email);
    await expectOneWake(everest.id, "inbound", "A new email arrived");

    wakes.length = 0;
    await attention().handleLiveEvent(activity(companyId, { action: "website.enquiry.imported", entityType: "pipeline_case", entityId: randomUUID(), actorType: "system" }));
    await expectOneWake(everest.id, "inbound", "A new website lead arrived");
  });

  it("5. wakes once when a release goes live or a release card waits on the person", async () => {
    const { companyId, everest } = await seed();
    await attention().handleLiveEvent(activity(companyId, {
      action: "instance.live_released", entityType: "release", entityId: "8d2bcd8c7b0000000000", actorType: "system", details: { tag: "live-2026-12-18.1" },
    }));
    await expectOneWake(everest.id, "release", "A release went live: live-2026-12-18.1");

    wakes.length = 0;
    const releaseTask = await task(companyId, { identifier: "GRE-3" });
    const [card] = await ctx.db.insert(issueThreadInteractions).values({
      companyId, issueId: releaseTask.id, kind: "request_confirmation", status: "pending", idempotencyKey: "live-release:rc-2026-12-18.1", payload: {} as never,
    }).returning();
    await attention().handleLiveEvent(activity(companyId, {
      action: "issue.thread_interaction_created", entityType: "issue", entityId: releaseTask.id, details: { interactionId: card!.id },
    }));
    await expectOneWake(everest.id, "release", "A release waits on you: rc-2026-12-18.1");
  });

  it("groups events within 5 minutes into one wake and never repeats an event", async () => {
    const { companyId, everest, watch } = await seed();
    const lead = activity(companyId, { action: "website.enquiry.imported", entityType: "pipeline_case", entityId: randomUUID(), actorType: "system" });
    await attention().handleLiveEvent(lead);
    later(3);
    await attention().handleLiveEvent(activity(companyId, { action: "instance.live_released", entityType: "release", entityId: "abc1234def", actorType: "system" }));
    await attention().handleLiveEvent(lead);
    later(1);
    expect(await watches().sweep()).toEqual({});
    later(1);
    expect(await watches().sweep()).toEqual({ fired: 1 });
    expect(wakes).toHaveLength(1);
    expect((wakes[0]!.payload!.attentionEvents as unknown[]).length).toBe(2);

    // The same lead again, after it was sent: no new wake.
    expect(await attention().handleLiveEvent(lead)).toBe(0);
    later(10);
    expect(await watches().sweep()).toEqual({});
    expect(wakes).toHaveLength(1);
    const [row] = await ctx.db.select().from(agentWatches).where(eq(agentWatches.id, watch.id));
    expect(row!.fireCount).toBe(1);
    expect(attentionState(row!.lastSnapshot).pending).toEqual([]);
  });

  it("holds non-urgent events from 21:00 to 07:00 UK time, but sends an urgent one", async () => {
    const { companyId, everest } = await seed();
    clock = new Date("2026-12-18T22:00:00Z");
    await attention().handleLiveEvent(activity(companyId, { action: "website.enquiry.imported", entityType: "pipeline_case", entityId: randomUUID(), actorType: "system" }));
    expect(await settle()).toEqual({ held: 1 });
    later(60);
    expect(await watches().sweep()).toEqual({});
    expect(wakes).toEqual([]);

    clock = new Date("2026-12-19T07:00:00Z");
    expect(await watches().sweep()).toEqual({ fired: 1 });
    expect(wakes).toHaveLength(1);

    // A client email at 23:00 is urgent: it goes out after the 5-minute window.
    wakes.length = 0;
    clock = new Date("2026-12-19T23:00:00Z");
    await attention().handleLiveEvent(activity(companyId, { action: "email.received", entityType: "tool_connection", entityId: randomUUID(), actorType: "system", details: { providerMessageId: "<m2@example.com>" } }));
    expect(await settle()).toEqual({ fired: 1 });
    expect(wakes[0]!.agentId).toBe(everest.id);
    expect((wakes[0]!.payload!.attentionEvents as Array<{ urgent: boolean }>)[0]!.urgent).toBe(true);
  });

  it("keeps one attention watch per person", async () => {
    const { companyId, userId, everest, watch } = await seed();
    const again = await watches().create(companyId, everest.id, createAgentWatchSchema.parse({ label: "John again", kind: "attention", target: {}, userId }));
    expect(again.id).toBe(watch.id);
    expect(watch.expiresAt).toBeNull();
    expect(await ctx.db.select().from(agentWatches)).toHaveLength(1);
  });

  describe("from the activity log", () => {
    let stop: (() => void) | null = null;
    afterEach(() => { stop?.(); stop = null; });

    it("queues an event logged anywhere in the app", async () => {
      const { companyId, watch } = await seed();
      stop = startAttentionWatchListener(ctx.db);
      await logActivity(ctx.db, { companyId, actorType: "system", actorId: "website-enquiry-import", action: "website.enquiry.imported", entityType: "pipeline_case", entityId: randomUUID(), details: {} });
      await vi.waitFor(async () => {
        const [row] = await ctx.db.select().from(agentWatches).where(eq(agentWatches.id, watch.id));
        expect(attentionState(row!.lastSnapshot).pending).toHaveLength(1);
      });
    });
  });
});
