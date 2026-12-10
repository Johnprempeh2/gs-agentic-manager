import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Db } from "@greatstone/db";
import { approvalService } from "../services/approvals.js";

vi.mock("../services/agents.js", () => ({ agentService: vi.fn(() => ({})) }));
vi.mock("../services/budgets.js", () => ({ budgetService: vi.fn(() => ({})) }));
vi.mock("../services/hire-hook.js", () => ({ notifyHireApproved: vi.fn() }));
vi.mock("../services/instance-settings.js", () => ({ instanceSettingsService: () => ({}) }));

// Model a competing writer after the initial status read. Compile the real
// Drizzle predicate so an unconditional UPDATE reproduces the lost decision.
function database(initialStatus: string, competingStatus?: string) {
  let row = { id: "approval-1", companyId: "company-1", status: initialStatus,
    payload: { summary: "Original proposal" }, decidedByUserId: null as string | null };
  const select = () => ({ from: () => ({ where: async () => [{ ...row }] }) });
  const update = () => ({ set: (patch: Partial<typeof row>) => ({ where: (condition: Parameters<PgDialect["sqlToQuery"]>[0]) => ({
    returning: async () => {
      if (competingStatus) row = { ...row, status: competingStatus, decidedByUserId: "other-reviewer" };
      const query = new PgDialect().sqlToQuery(condition);
      const expectedStatus = query.sql.includes('"approvals"."status" =') ? query.params.at(-1) : undefined;
      if (expectedStatus !== undefined && row.status !== expectedStatus) return [];
      row = { ...row, ...patch };
      return [{ ...row }];
    },
  }) }) });
  const db = { select, update };
  return { db: db as unknown as Db, current: () => row };
}

describe("approval revision state races", () => {
  it.each(["approved", "rejected", "cancelled", "revision_requested"])(
    "does not replace a concurrent %s result with a revision request", async status => {
      const f = database("pending", status);
      await expect(approvalService(f.db).requestRevision("approval-1", "reviewer", "Revise"))
        .rejects.toThrow("Approval changed while requesting revision");
      expect(f.current()).toMatchObject({ status, decidedByUserId: "other-reviewer" });
    },
  );

  it.each(["approved", "rejected", "cancelled", "pending"])(
    "does not reopen a concurrent %s result on resubmit", async status => {
      const f = database("revision_requested", status);
      await expect(approvalService(f.db).resubmit("approval-1", { summary: "Changed proposal" }))
        .rejects.toThrow("Approval changed while resubmitting");
      expect(f.current()).toMatchObject({ status, decidedByUserId: "other-reviewer",
        payload: { summary: "Original proposal" } });
    },
  );

  it("still requests a revision from a pending approval", async () => {
    const f = database("pending");
    expect(await approvalService(f.db).requestRevision("approval-1", "reviewer", "Revise"))
      .toMatchObject({ status: "revision_requested", decidedByUserId: "reviewer", decisionNote: "Revise" });
  });

  it("still permits a revised payload before a new board decision", async () => {
    const f = database("revision_requested");
    expect(await approvalService(f.db).resubmit("approval-1", { summary: "Changed proposal" }))
      .toMatchObject({ status: "pending", payload: { summary: "Changed proposal" }, decidedByUserId: null });
  });

  it.each(["approved", "rejected", "cancelled"])("rejects an already %s approval before writing", async status => {
    const f = database(status);
    await expect(approvalService(f.db).requestRevision("approval-1", "reviewer"))
      .rejects.toThrow("Only pending approvals can request revision");
    await expect(approvalService(f.db).resubmit("approval-1"))
      .rejects.toThrow("Only revision requested approvals can be resubmitted");
    expect(f.current().status).toBe(status);
  });
});
