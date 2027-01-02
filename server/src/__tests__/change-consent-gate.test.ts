import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  agents,
  companies,
  createDb,
  documentRevisions,
  documents,
  heartbeatRuns,
  issueDocuments,
  issueThreadInteractions,
  issues,
} from "@greatstone/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import {
  changeConsentGateService,
  skillChangeTargetKey,
} from "../services/change-consent-gate.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("changeConsentGateService", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-reflection-coach-gate-");
    db = createDb(tempDb.connectionString);
  });

  afterEach(async () => {
    await db.delete(issueThreadInteractions);
    await db.delete(issueDocuments);
    await db.delete(documentRevisions);
    await db.delete(documents);
    await db.delete(issues);
    await db.delete(heartbeatRuns);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedGateFixture() {
    const companyId = randomUUID();
    const coachId = randomUUID();
    const sourceRunId = randomUUID();
    const proposalIssueId = randomUUID();
    const skillId = randomUUID();
    const targetKey = skillChangeTargetKey(skillId);

    await db.insert(companies).values({
      id: companyId,
      name: "GS Agentic Manager",
      issuePrefix: "PAP",
      defaultResponsibleUserId: "board-user",
    });
    await db.insert(agents).values({
      id: coachId,
      companyId,
      name: "Reflection Coach",
      role: "general",
      adapterType: "codex_local",
      adapterConfig: {},
      runtimeConfig: {},
      permissions: { canCreateSkills: true },
    });
    await db.insert(heartbeatRuns).values({
      id: sourceRunId,
      companyId,
      agentId: coachId,
      status: "succeeded",
    });
    await db.insert(issues).values({
      id: proposalIssueId,
      companyId,
      title: "Review Reflection Coach proposal",
      status: "in_review",
      priority: "medium",
      identifier: "PAP-1",
      issueNumber: 1,
      createdByAgentId: coachId,
    });

    return { companyId, coachId, sourceRunId, proposalIssueId, skillId, targetKey };
  }

  it("rejects Reflection Coach skill mutation without an accepted bound interaction", async () => {
    const { companyId, coachId, targetKey } = await seedGateFixture();

    await expect(changeConsentGateService(db).assertConsented({
      companyId,
      actorAgentId: coachId,
      actorRunId: randomUUID(),
      targetKeys: [targetKey],
    })).rejects.toMatchObject({
      status: 403,
      details: { code: "reflection_coach_mutation_gate_required" },
    });
  });

  it("rejects accepted interactions from the same run as the apply mutation", async () => {
    const { companyId, coachId, sourceRunId, proposalIssueId, targetKey } = await seedGateFixture();
    await db.insert(issueThreadInteractions).values({
      id: randomUUID(),
      companyId,
      issueId: proposalIssueId,
      kind: "request_confirmation",
      status: "accepted",
      continuationPolicy: "wake_assignee_on_accept",
      sourceRunId,
      createdByAgentId: coachId,
      payload: {
        version: 1,
        prompt: "Apply this Reflection Coach skill diff?",
        detailsMarkdown: "```diff\n+Tighten the workflow.\n```",
        target: { type: "custom", key: targetKey, revisionId: "proposal-v1" },
      },
      result: { version: 1, outcome: "accepted" },
      resolvedByUserId: "board-user",
      resolvedAt: new Date(),
    });

    await expect(changeConsentGateService(db).assertConsented({
      companyId,
      actorAgentId: coachId,
      actorRunId: sourceRunId,
      targetKeys: [targetKey],
    })).rejects.toMatchObject({
      status: 403,
      details: { code: "reflection_coach_mutation_gate_required" },
    });
  });

  it("allows a previous-run accepted interaction with a displayed diff for the bound target", async () => {
    const { companyId, coachId, sourceRunId, proposalIssueId, targetKey } = await seedGateFixture();
    const interactionId = randomUUID();
    await db.insert(issueThreadInteractions).values({
      id: interactionId,
      companyId,
      issueId: proposalIssueId,
      kind: "request_confirmation",
      status: "accepted",
      continuationPolicy: "wake_assignee_on_accept",
      sourceRunId,
      createdByAgentId: coachId,
      payload: {
        version: 1,
        prompt: "Apply this Reflection Coach skill diff?",
        detailsMarkdown: "```diff\n+Tighten the workflow.\n```",
        target: { type: "custom", key: targetKey, revisionId: "proposal-v1" },
      },
      result: { version: 1, outcome: "accepted" },
      resolvedByUserId: "board-user",
      resolvedAt: new Date(),
    });
    const actorRunId = randomUUID();

    await expect(changeConsentGateService(db).assertConsented({
      companyId,
      actorAgentId: coachId,
      actorRunId,
      targetKeys: [targetKey],
    })).resolves.toBe(true);

    const [stored] = await db
      .select({ result: issueThreadInteractions.result })
      .from(issueThreadInteractions)
      .where(eq(issueThreadInteractions.id, interactionId));

    expect(stored?.result).toMatchObject({
      consumedByRunId: actorRunId,
      outcome: "accepted",
      version: 1,
    });
    expect((stored?.result as { consumedAt?: unknown } | undefined)?.consumedAt).toEqual(expect.any(String));
  });

  it("rejects reusing an accepted interaction after it is consumed by a mutation", async () => {
    const { companyId, coachId, sourceRunId, proposalIssueId, targetKey } = await seedGateFixture();
    await db.insert(issueThreadInteractions).values({
      id: randomUUID(),
      companyId,
      issueId: proposalIssueId,
      kind: "request_confirmation",
      status: "accepted",
      continuationPolicy: "wake_assignee_on_accept",
      sourceRunId,
      createdByAgentId: coachId,
      payload: {
        version: 1,
        prompt: "Apply this Reflection Coach skill diff?",
        detailsMarkdown: "```diff\n+Tighten the workflow.\n```",
        target: { type: "custom", key: targetKey, revisionId: "proposal-v1" },
      },
      result: { version: 1, outcome: "accepted" },
      resolvedByUserId: "board-user",
      resolvedAt: new Date(),
    });

    await expect(changeConsentGateService(db).assertConsented({
      companyId,
      actorAgentId: coachId,
      actorRunId: randomUUID(),
      targetKeys: [targetKey],
    })).resolves.toBe(true);

    await expect(changeConsentGateService(db).assertConsented({
      companyId,
      actorAgentId: coachId,
      actorRunId: randomUUID(),
      targetKeys: [targetKey],
    })).rejects.toMatchObject({
      status: 403,
      details: { code: "reflection_coach_mutation_gate_required" },
    });
  });

  it("allows legacy Reflection Coach target keys for durable accepted interactions", async () => {
    const { companyId, coachId, sourceRunId, proposalIssueId, skillId, targetKey } = await seedGateFixture();
    await db.insert(issueThreadInteractions).values({
      id: randomUUID(),
      companyId,
      issueId: proposalIssueId,
      kind: "request_confirmation",
      status: "accepted",
      continuationPolicy: "wake_assignee_on_accept",
      sourceRunId,
      createdByAgentId: coachId,
      payload: {
        version: 1,
        prompt: "Apply this Reflection Coach skill diff?",
        detailsMarkdown: "```diff\n+Tighten the workflow.\n```",
        target: { type: "custom", key: `reflection-coach:company-skill:${skillId}`, revisionId: "proposal-v1" },
      },
      result: { version: 1, outcome: "accepted" },
      resolvedByUserId: "board-user",
      resolvedAt: new Date(),
    });

    await expect(changeConsentGateService(db).assertConsented({
      companyId,
      actorAgentId: coachId,
      actorRunId: randomUUID(),
      targetKeys: [targetKey],
    })).resolves.toBe(true);
  });

  const PLAIN_DETAILS = "What changes:\n\n- Mason checks the page on a phone first.";
  const DIFF_BODY = "# Exact change\n\n```diff\n--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -1 +1,2 @@\n Check the page.\n+Check it on a phone first.\n```";

  async function seedIssue(companyId: string, issueNumber: number) {
    const id = randomUUID();
    await db.insert(issues).values({
      id,
      companyId,
      title: "Another task",
      status: "in_progress",
      priority: "medium",
      identifier: `PAP-${issueNumber}`,
      issueNumber,
    });
    return id;
  }

  async function seedProof(input: { companyId: string; issueId: string; body?: string; key?: string }) {
    const documentId = randomUUID();
    const revisionId = randomUUID();
    const key = input.key ?? "exact-change";
    const body = input.body ?? DIFF_BODY;
    await db.insert(documents).values({
      id: documentId,
      companyId: input.companyId,
      format: "markdown",
      latestBody: body,
      latestRevisionId: revisionId,
      latestRevisionNumber: 1,
    });
    await db.insert(issueDocuments).values({
      companyId: input.companyId,
      issueId: input.issueId,
      documentId,
      key,
    });
    await db.insert(documentRevisions).values({
      id: revisionId,
      companyId: input.companyId,
      documentId,
      revisionNumber: 1,
      format: "markdown",
      body,
    });
    return { documentId, revisionId, key };
  }

  async function seedAcceptedCard(
    fixture: Awaited<ReturnType<typeof seedGateFixture>>,
    payload: Record<string, unknown>,
    resolver: { resolvedByUserId?: string | null; resolvedByAgentId?: string | null } = { resolvedByUserId: "board-user" },
  ) {
    await db.insert(issueThreadInteractions).values({
      companyId: fixture.companyId,
      issueId: fixture.proposalIssueId,
      kind: "request_confirmation",
      status: "accepted",
      continuationPolicy: "wake_assignee_on_accept",
      sourceRunId: fixture.sourceRunId,
      createdByAgentId: fixture.coachId,
      payload: {
        version: 1,
        prompt: "Should Mason check pages on a phone first?",
        target: { type: "custom", key: fixture.targetKey },
        ...payload,
      } as never,
      result: { version: 1, outcome: "accepted" },
      ...resolver,
      resolvedAt: new Date(),
    });
  }

  function apply(fixture: Awaited<ReturnType<typeof seedGateFixture>>) {
    return changeConsentGateService(db).assertConsented({
      companyId: fixture.companyId,
      actorAgentId: fixture.coachId,
      actorRunId: randomUUID(),
      targetKeys: [fixture.targetKey],
    });
  }

  const refused = { status: 403, details: { code: "reflection_coach_mutation_gate_required" } };

  describe("proof document", () => {
    it("allows a plain-words card whose proof revision holds the diff, once", async () => {
      const fixture = await seedGateFixture();
      const proof = await seedProof({ companyId: fixture.companyId, issueId: fixture.proposalIssueId });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: "Mason checks the page on a phone first.",
        proofDocument: { key: proof.key, revisionId: proof.revisionId },
      });

      await expect(apply(fixture)).resolves.toBe(true);
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it("refuses when the document is missing", async () => {
      const fixture = await seedGateFixture();
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: "exact-change", revisionId: randomUUID() },
      });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it("refuses when the revision belongs to a different document than the named key", async () => {
      const fixture = await seedGateFixture();
      const proof = await seedProof({ companyId: fixture.companyId, issueId: fixture.proposalIssueId });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: "plan", revisionId: proof.revisionId },
      });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it("refuses when the document is on another issue", async () => {
      const fixture = await seedGateFixture();
      const otherIssueId = await seedIssue(fixture.companyId, 2);
      const proof = await seedProof({ companyId: fixture.companyId, issueId: otherIssueId });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: proof.key, revisionId: proof.revisionId },
      });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it("refuses when the document belongs to another company", async () => {
      const fixture = await seedGateFixture();
      const otherCompanyId = randomUUID();
      await db.insert(companies).values({ id: otherCompanyId, name: "Other", issuePrefix: "OTH" });
      // Linked to the card's own issue, so only the company check can refuse it.
      const proof = await seedProof({ companyId: otherCompanyId, issueId: fixture.proposalIssueId });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: proof.key, revisionId: proof.revisionId },
      });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it.each([
      ["only prose and bullets", "# Change\n\n- Check the page on a phone.\n+ More words."],
      ["an empty diff block", "```diff\n--- a/AGENTS.md\n+++ b/AGENTS.md\n```\n\n- A bullet after it."],
      ["a diff block with only unchanged bullets", "```diff\n@@ -1 +1 @@\n - Check the page.\n```"],
    ])("refuses when the revision holds %s", async (_name, body) => {
      const fixture = await seedGateFixture();
      const proof = await seedProof({ companyId: fixture.companyId, issueId: fixture.proposalIssueId, body });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: proof.key, revisionId: proof.revisionId },
      });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it("refuses when the card names a document but no revision", async () => {
      const fixture = await seedGateFixture();
      const proof = await seedProof({ companyId: fixture.companyId, issueId: fixture.proposalIssueId });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: proof.key },
      });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it("refuses a plain-words card with bullets and no proof document", async () => {
      const fixture = await seedGateFixture();
      await seedAcceptedCard(fixture, { detailsMarkdown: PLAIN_DETAILS });
      await expect(apply(fixture)).rejects.toMatchObject(refused);
    });

    it.each([
      ["adds a diff later", "No diff yet.", DIFF_BODY, false],
      ["removes the diff later", DIFF_BODY, "No diff now.", true],
    ])("judges the named revision, not an edit that %s", async (_name, first, second, allowed) => {
      const fixture = await seedGateFixture();
      const proof = await seedProof({ companyId: fixture.companyId, issueId: fixture.proposalIssueId, body: first });
      await seedAcceptedCard(fixture, {
        detailsMarkdown: PLAIN_DETAILS,
        proofDocument: { key: proof.key, revisionId: proof.revisionId },
      });
      const laterRevisionId = randomUUID();
      await db.insert(documentRevisions).values({
        id: laterRevisionId,
        companyId: fixture.companyId,
        documentId: proof.documentId,
        revisionNumber: 2,
        format: "markdown",
        body: second,
      });
      await db.update(documents)
        .set({ latestBody: second, latestRevisionId: laterRevisionId, latestRevisionNumber: 2 })
        .where(eq(documents.id, proof.documentId));

      if (allowed) await expect(apply(fixture)).resolves.toBe(true);
      else await expect(apply(fixture)).rejects.toMatchObject(refused);
    });
  });

  it.each([
    ["an agent", true],
    ["nobody on record", false],
  ])("refuses a card accepted by %s instead of a person", async (_name, byAgent) => {
    const fixture = await seedGateFixture();
    await seedAcceptedCard(
      fixture,
      { detailsMarkdown: "```diff\n+Tighten the workflow.\n```" },
      { resolvedByAgentId: byAgent ? fixture.coachId : null },
    );
    await expect(apply(fixture)).rejects.toMatchObject(refused);
  });

  it.each([
    "-Old rule.\n+New rule.",
    "@@ -1 +1 @@\n- Old rule.\n+ New rule.",
  ])("still allows an unfenced diff on the card itself", async (detailsMarkdown) => {
    const fixture = await seedGateFixture();
    await seedAcceptedCard(fixture, { detailsMarkdown });
    await expect(apply(fixture)).resolves.toBe(true);
  });
});
