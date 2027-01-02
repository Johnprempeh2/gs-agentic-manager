import { describe, expect, it } from "vitest";
import {
  estimateRunCostUsd,
  resolveCacheAdjustedCostUsd,
  resolveLedgerCostStatus,
  resolveRunCost,
} from "../services/heartbeat.js";

describe("heartbeat cost accounting", () => {
  it("marks token-bearing CLI usage without a reported cost as unpriced", () => {
    expect(resolveLedgerCostStatus({
      costUsd: null,
      inputTokens: 2_732_577,
      cachedInputTokens: 2_632_998,
      outputTokens: 32_644,
    })).toBe("unpriced");
  });

  it("estimates Codex usage from the price table and marks it estimated", () => {
    const usage = { inputTokens: 793, cachedInputTokens: 43_776, outputTokens: 78 };
    const estimate = estimateRunCostUsd("openai", "gpt-6-sol", usage, new Date("2026-10-22T12:00:00Z"));
    expect(estimate).toBeCloseTo((793 * 2 + 43_776 * 0.2 + 78 * 10) / 1_000_000, 12);
    expect(resolveLedgerCostStatus({ costUsd: null, estimatedCostUsd: estimate, ...usage })).toBe("estimated");
  });

  it("leaves an unpublished model unpriced instead of guessing", () => {
    const usage = { inputTokens: 10, cachedInputTokens: 0, outputTokens: 10 };
    const estimate = estimateRunCostUsd("openai", "gpt-9-mystery", usage);
    expect(estimate).toBeNull();
    expect(resolveLedgerCostStatus({ costUsd: null, estimatedCostUsd: estimate, ...usage })).toBe("unpriced");
  });

  it("marks reported CLI cost as priced", () => {
    expect(resolveLedgerCostStatus({
      costUsd: 1.25,
      inputTokens: 2_090,
      cachedInputTokens: 300_000,
      outputTokens: 77_000,
    })).toBe("reported");
  });

  it("uses an explicit cache-adjusted provider cost when available", () => {
    expect(resolveCacheAdjustedCostUsd({
      costUsd: 1.25,
      cacheAdjustedCostUsd: 0.92,
    })).toBe(0.92);
  });

  it("attributes provider-reported billed cost as cache-adjusted by default", () => {
    expect(resolveCacheAdjustedCostUsd({
      costUsd: 1.25,
      cacheAdjustedCostUsd: null,
    })).toBe(1.25);
  });

  it("does not attribute invalid or unavailable costs", () => {
    expect(resolveCacheAdjustedCostUsd({
      costUsd: null,
      cacheAdjustedCostUsd: Number.NaN,
    })).toBeNull();
  });

  it("prices a run that only reports a cache-adjusted cost", () => {
    const billedCostUsd = resolveCacheAdjustedCostUsd({
      costUsd: null,
      cacheAdjustedCostUsd: 0.42,
    });
    expect(billedCostUsd).toBe(0.42);
    expect(resolveLedgerCostStatus({
      costUsd: billedCostUsd,
      inputTokens: 1_000,
      cachedInputTokens: 900_000,
      outputTokens: 5_000,
    })).toBe("reported");
  });

  it("bills the discounted amount when both nominal and cache-adjusted costs are reported", () => {
    expect(resolveCacheAdjustedCostUsd({
      costUsd: 3.1,
      cacheAdjustedCostUsd: 1.5,
    })).toBe(1.5);
  });

  const claudeUsage = {
    inputTokens: 200_000,
    cacheWriteInputTokens: 100_000,
    cachedInputTokens: 1_000_000,
    outputTokens: 50_000,
  };

  it("records half of what Claude Code reports for Sonnet 5.6", () => {
    // 100k input at $2, 100k cache write at $2.50, 1M cache read at $0.10, 50k output at $10
    const expected = 0.2 + 0.25 + 0.1 + 0.5;
    const cost = resolveRunCost(
      { provider: "anthropic", model: "claude-sonnet-5-6", costUsd: expected * 2 },
      claudeUsage,
    );
    expect(cost.billedCostUsd).toBeCloseTo(expected, 10);
    expect(cost.costUsd).toBe(cost.billedCostUsd);
    expect(cost.reportedCostUsd).toBeCloseTo(expected * 2, 10);
    expect(cost.costStatus).toBe("estimated");
  });

  it("uses the table figure for Opus 5.6", () => {
    const cost = resolveRunCost(
      { provider: "anthropic", model: "claude-opus-5-6", costUsd: 1.9 },
      claudeUsage,
    );
    // 100k at $4, 100k at $5, 1M at $0.20, 50k at $20
    expect(cost.billedCostUsd).toBeCloseTo(0.4 + 0.5 + 0.2 + 1, 10);
    expect(cost).toMatchObject({ reportedCostUsd: 1.9, costStatus: "estimated" });
  });

  it("keeps Claude Code's figure for a model with no table row, or a run with no tokens", () => {
    const reported = { costUsd: 1.9, billedCostUsd: 1.9, reportedCostUsd: null, costStatus: "reported" };
    expect(resolveRunCost({ provider: "anthropic", model: "claude-mystery-9", costUsd: 1.9 }, claudeUsage))
      .toMatchObject(reported);
    expect(resolveRunCost({ provider: "anthropic", model: "claude-opus-5-6", costUsd: 1.9 }, null))
      .toMatchObject(reported);
  });

  it("does not turn a Codex estimate into a billed cost", () => {
    const cost = resolveRunCost(
      { provider: "openai", model: "gpt-6-sol", costUsd: null },
      { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 },
    );
    expect(cost).toMatchObject({ costUsd: 2, billedCostUsd: null, costStatus: "estimated" });
  });
});
