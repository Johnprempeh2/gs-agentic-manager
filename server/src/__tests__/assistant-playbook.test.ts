import { describe, expect, it } from "vitest";
import { agents } from "@greatstone/db";
import { ASSISTANT_PLAYBOOK_LINES, assistantPlaybookNoteFor } from "../services/assistant-playbook.js";
import { describeEmbeddedPostgres, resetCompanyIssueFixtures, seedCompanyWithBoardAccess, useEmbeddedPostgres } from "./helpers/route-test-harness.js";

describe("assistant playbook", () => {
  it("names the tools for each play", () => {
    const text = ASSISTANT_PLAYBOOK_LINES.join("\n");
    expect(text).toContain("watch_create");
    expect(text).toContain("/api/agents/me/money-radar");
    expect(text).toContain("Landed");
    expect(text).toContain("case against");
  });
});

describeEmbeddedPostgres("assistant playbook audience", () => {
  const ctx = useEmbeddedPostgres("gsam-assistant-playbook-", {
    resetEach: async (db) => {
      await db.delete(agents);
      await resetCompanyIssueFixtures(db);
    },
  });

  it("goes to the lead and its executives, not to agents who report up", async () => {
    const { companyId } = await seedCompanyWithBoardAccess(ctx.db, "Playbook");
    const add = async (name: string, role: string, reportsTo: string | null) => (await ctx.db.insert(agents).values({ companyId, name, role, reportsTo, status: "idle", adapterType: "process", adapterConfig: {}, runtimeConfig: {}, permissions: {} }).returning())[0]!;
    const everest = await add("Everest", "ceo", null);
    const cmo = await add("Marketing", "cmo", everest.id);
    const writer = await add("Writer", "general", cmo.id);
    expect(await assistantPlaybookNoteFor(ctx.db, companyId, everest.id)).toContain("chief of staff");
    expect(await assistantPlaybookNoteFor(ctx.db, companyId, cmo.id)).toContain("chief of staff");
    expect(await assistantPlaybookNoteFor(ctx.db, companyId, writer.id)).toBeNull();
  });
});
