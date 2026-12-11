import { describe, expect, it } from "vitest";
import { summariseOutreach, type OutreachMessage } from "../services/outreach-insights.js";

const at = (iso: string) => new Date(iso);
function msg(i: number, extra: Partial<OutreachMessage>): OutreachMessage {
  return { id: `m${i}`, issueId: "chat", personId: "john", sentAt: at("2026-12-01T08:30:00Z"), length: 120, priority: "normal", approvalId: null, repliedAt: null, approvalStatus: null, ...extra };
}

describe("what lands", () => {
  it("finds the time of day and length a person answers, and says so plainly", () => {
    const messages: OutreachMessage[] = [];
    for (let i = 0; i < 4; i += 1) messages.push(msg(i, { sentAt: at(`2026-12-0${i + 1}T08:30:00Z`), repliedAt: at(`2026-12-0${i + 1}T08:40:00Z`) }));
    for (let i = 4; i < 8; i += 1) messages.push(msg(i, { sentAt: at(`2026-12-0${i - 3}T19:30:00Z`), length: 900 }));
    const [john] = summariseOutreach(messages, new Map([["john", "John"]]));
    expect(john).toMatchObject({ userId: "john", name: "John", sent: 8, replyRate: 0.5, medianReplyMinutes: 10 });
    expect(john!.byTimeOfDay.morning).toEqual({ sent: 4, replied: 4 });
    expect(john!.advice).toEqual([
      "Message in the morning (100% answered) rather than the evening (0%).",
      "Keep it short: 100% of short messages get an answer, 0% of long ones.",
    ]);
  });

  it("flags approvals that sit undecided", () => {
    const messages = [0, 1, 2, 3].map((i) => msg(i, { approvalId: `a${i}`, approvalStatus: i === 0 ? "approved" : "pending", repliedAt: at("2026-12-01T09:00:00Z") }));
    const [john] = summariseOutreach(messages, new Map());
    expect(john!.approvals).toEqual({ sent: 4, decided: 1, approved: 1 });
    expect(john!.advice[0]).toContain("Only 1 of 4 approvals");
  });
});

import { agents, issueComments, issues } from "@greatstone/db";
import { outreachInsightsService } from "../services/outreach-insights.js";
import { describeEmbeddedPostgres, resetCompanyIssueFixtures, seedCompanyWithBoardAccess, useEmbeddedPostgres } from "./helpers/route-test-harness.js";

describeEmbeddedPostgres("what lands, from the chat", () => {
  const ctx = useEmbeddedPostgres("gsam-outreach-insights-", {
    resetEach: async (db) => {
      await db.delete(issueComments);
      await db.delete(issues);
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  it("counts a message as answered when the person writes back in that chat within 12 hours", async () => {
    const { companyId, userId } = await seedCompanyWithBoardAccess(ctx.db, "Lands");
    const [everest] = await ctx.db.insert(agents).values({ companyId, name: "Everest", role: "ceo", status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning();
    const [chat] = await ctx.db.insert(issues).values({ companyId, title: "Chat with Everest", status: "todo", conversationAgentId: everest!.id, conversationUserId: userId, assigneeAgentId: everest!.id, conversationState: "active" }).returning();
    const t = (h: number) => new Date(Date.now() - (48 - h) * 3_600_000);
    const outreach = { version: 1, sections: [], outreach: { priority: "normal", subjectKey: null } } as any;
    await ctx.db.insert(issueComments).values([
      { companyId, issueId: chat!.id, authorAgentId: everest!.id, body: "Morning: two drafts ready.", metadata: outreach, createdAt: t(0) },
      { companyId, issueId: chat!.id, authorUserId: userId, body: "Send both", createdAt: t(1) },
      { companyId, issueId: chat!.id, authorAgentId: everest!.id, body: "Plain reply, not outreach", createdAt: t(2) },
      { companyId, issueId: chat!.id, authorAgentId: everest!.id, body: "Evening update.", metadata: outreach, createdAt: t(20) },
    ]);
    const result = await outreachInsightsService(ctx.db).forAgent(companyId, everest!.id);
    expect(result.people).toHaveLength(1);
    expect(result.people[0]).toMatchObject({ userId, sent: 2, replyRate: 0.5, medianReplyMinutes: 60 });
  });
});
