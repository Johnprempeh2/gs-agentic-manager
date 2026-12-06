import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { MemoryRecallHit, MemoryRecallResult, RecallMemory } from "@greatstone/shared";
import {
  callMemoryTool,
  MEMORY_RECALL_CHAR_BUDGET,
  MEMORY_RECALL_CONTENT_CHARS,
  memoryToolDefinitions,
} from "../services/memory-tools.js";
import type { MemoryCaller, MemoryGatewayService } from "../services/memory-gateway/service.js";
import type { MemoryCardService } from "../services/memory-gateway/card-writes.js";
import type { MemoryReviewService } from "../services/memory-gateway/review.js";

// GRE-7585: a broad recall returned 90,971 characters and the agent's tool
// protocol refused it. The tool answer now stays under the budget.

function hit(contentChars: number, rank: number): MemoryRecallHit {
  const content = `entry ${rank} `.padEnd(contentChars, "x");
  return {
    record: {
      id: randomUUID(),
      companyId: "company",
      scopeId: "scope",
      scopeKind: "organization",
      kind: "observation",
      status: "unreviewed",
      entryType: "note",
      decisionClass: "routine",
      sensitivity: "internal",
      title: `Entry ${rank}`,
      content,
      entities: [],
      topics: [],
      contributorAgentId: null,
      contributorUserId: null,
      runId: null,
      sourceKind: null,
      sourceId: null,
      effectiveFrom: null,
      effectiveTo: null,
      supersedesId: null,
      supersededById: null,
      supersededAt: null,
      reviewedAt: null,
      version: 1,
      retainMode: "retain",
      syncState: "synced",
      createdAt: "2026-12-06T00:00:00.000Z",
      updatedAt: "2026-12-06T00:00:00.000Z",
      deletedAt: null,
    } as MemoryRecallHit["record"],
    excerpt: content.slice(0, 1_500),
    score: 1 - rank / 100,
    conflicts: [],
  };
}

function answer(hits: MemoryRecallHit[]): MemoryRecallResult {
  return { available: true, note: "evidence", conflictNote: "conflicts", results: hits };
}

async function recall(args: Record<string, unknown>, result: (input: RecallMemory) => MemoryRecallResult) {
  const seen: RecallMemory[] = [];
  const gateway = {
    async recall(_caller: MemoryCaller, input: RecallMemory) {
      seen.push(input);
      return result(input);
    },
  } as unknown as MemoryGatewayService;
  const answered = await callMemoryTool({
    name: "memory_recall",
    arguments: args,
    caller: { companyId: "company", actorType: "agent", actorId: "agent", agentId: "agent" } as MemoryCaller,
    gateway,
    reviews: {} as MemoryReviewService,
    cards: {} as MemoryCardService,
  });
  return { answered: answered as MemoryRecallResult & { capNote?: string }, seen };
}

describe("memory_recall answer cap", () => {
  it("cuts an over-budget answer to a valid smaller one and says what was left out", async () => {
    // Ten 9,000-character entries: about 100,000 characters uncapped, like the failing call.
    const hits = Array.from({ length: 10 }, (_, rank) => hit(9_000, rank));
    expect(JSON.stringify(answer(hits)).length).toBeGreaterThan(90_000);

    const { answered } = await recall({ query: "Flint preview check" }, () => answer(hits));

    const text = JSON.stringify(answered);
    expect(text.length).toBeLessThanOrEqual(MEMORY_RECALL_CHAR_BUDGET);
    expect(JSON.parse(text).available).toBe(true);
    expect(answered.results.length).toBeGreaterThan(0);
    expect(answered.results.length).toBeLessThan(10);
    // Ranking order holds: the kept results are the top ones.
    expect(answered.results.map((kept) => kept.record.id)).toEqual(
      hits.slice(0, answered.results.length).map((original) => original.record.id),
    );
    const left = 10 - answered.results.length;
    expect(answered.capNote).toContain(`left out ${left} of 10 results`);
    expect(answered.capNote).toMatch(/`scopes`[\s\S]*`limit`[\s\S]*`memory_get`/);
  });

  it("shortens a long single record and points to memory_get", async () => {
    const long = hit(60_000, 0);
    const { answered } = await recall({ query: "one big entry" }, () => answer([long]));

    expect(JSON.stringify(answered).length).toBeLessThanOrEqual(MEMORY_RECALL_CHAR_BUDGET);
    expect(answered.results).toHaveLength(1);
    const content = answered.results[0]!.record.content!;
    expect(content.length).toBeLessThan(MEMORY_RECALL_CONTENT_CHARS + 200);
    expect(content).toContain("shortened from 60,000 characters; read it whole with memory_get");
    expect(answered.capNote).toContain("Long entries were shortened");
    expect(answered.capNote).not.toContain("left out");
  });

  it("leaves a small answer unchanged", async () => {
    const small = answer([hit(500, 0), hit(500, 1)]);
    const { answered } = await recall({ query: "small" }, () => small);

    expect(answered).toEqual(small);
    expect(answered.capNote).toBeUndefined();
  });

  it("keeps the budget when the caller asks for the largest limit", async () => {
    const { answered, seen } = await recall({ query: "everything", limit: 50 }, (input) =>
      answer(Array.from({ length: input.limit }, (_, rank) => hit(6_000, rank))),
    );

    expect(seen[0]!.limit).toBe(50);
    expect(JSON.stringify(answered).length).toBeLessThanOrEqual(MEMORY_RECALL_CHAR_BUDGET);
    expect(answered.capNote).toContain(`of 50 results`);
  });

  it("passes an unavailable answer through", async () => {
    const down: MemoryRecallResult = { available: false, message: "Memory unavailable.", results: [] };
    const { answered } = await recall({ query: "anything" }, () => down);
    expect(answered).toEqual(down);
  });

  it("names the cap in the tool description", () => {
    const tool = memoryToolDefinitions().find((definition) => definition.name === "memory_recall")!;
    expect(tool.description).toContain("capped at 40,000 characters");
  });
});
