import request from "supertest";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { agents, approvals } from "@greatstone/db";
import { approvalRoutes } from "../routes/approvals.js";
import {
  describeEmbeddedPostgres,
  routeApp,
  seedCompanyWithBoardAccess,
  useEmbeddedPostgres,
} from "./helpers/route-test-harness.js";

// Upstream #27038: a board user in company A must not reach company B's agents
// through a hire card.
describeEmbeddedPostgres("cross-tenant approval payload and requester isolation", () => {
  const ctx = useEmbeddedPostgres("cross-tenant-approvals");

  async function seed() {
    const a = await seedCompanyWithBoardAccess(ctx.db, "Tenant A");
    const b = await seedCompanyWithBoardAccess(ctx.db, "Tenant B");
    const [pendingB] = await ctx.db.insert(agents).values({
      companyId: b.companyId,
      name: "Pending victim",
      role: "engineer",
      status: "pending_approval",
      adapterType: "process",
    }).returning();
    const [activeB] = await ctx.db.insert(agents).values({
      companyId: b.companyId,
      name: "Active victim",
      role: "engineer",
      status: "idle",
      adapterType: "process",
    }).returning();
    return { a, pendingB: pendingB!, activeB: activeB!, app: routeApp(ctx.db, a.actor, approvalRoutes) };
  }

  it("rejects a hire card that names another company's agent", async () => {
    const { a, pendingB, app } = await seed();
    const res = await request(app)
      .post(`/api/companies/${a.companyId}/approvals`)
      .send({ type: "hire_agent", payload: { agentId: pendingB.id, name: "Hijacked", role: "ceo" } });
    expect(res.status).toBe(422);

    const malformed = await request(app)
      .post(`/api/companies/${a.companyId}/approvals`)
      .send({ type: "hire_agent", payload: { agentId: "not-a-uuid", name: "Bad" } });
    expect(malformed.status).toBe(422);
  });

  it("rejects a requesting agent from another company", async () => {
    const { a, activeB, app } = await seed();
    const res = await request(app)
      .post(`/api/companies/${a.companyId}/approvals`)
      .send({ type: "approve_ceo_strategy", requestedByAgentId: activeB.id, payload: { summary: "spoofed" } });
    expect(res.status).toBe(422);
  });

  it("never activates or terminates another company's agent when a card is decided", async () => {
    const { a, pendingB, activeB, app } = await seed();
    const [toApprove] = await ctx.db.insert(approvals).values({
      companyId: a.companyId,
      type: "hire_agent",
      status: "pending",
      payload: { agentId: pendingB.id, name: "Hijacked" },
    }).returning();
    await request(app).post(`/api/approvals/${toApprove!.id}/approve`).send({ decisionNote: "approve" });
    const [afterApprove] = await ctx.db.select().from(agents).where(eq(agents.id, pendingB.id));
    expect(afterApprove?.status).toBe("pending_approval");

    const [toReject] = await ctx.db.insert(approvals).values({
      companyId: a.companyId,
      type: "hire_agent",
      status: "pending",
      payload: { agentId: activeB.id, name: "Hijacked" },
    }).returning();
    await request(app).post(`/api/approvals/${toReject!.id}/reject`).send({ decisionNote: "reject" });
    const [afterReject] = await ctx.db.select().from(agents).where(eq(agents.id, activeB.id));
    expect(afterReject?.status).toBe("idle");
  });
});
