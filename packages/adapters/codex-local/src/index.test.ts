import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  codexCliVersionAtLeast,
  codexLocalReasoningEffortsForModel,
  DEFAULT_CODEX_LOCAL_MODEL,
  isCodexLocalFastModeSupported,
  minimumCodexCliVersionForModel,
  models,
  normalizeCodexModel,
  parseCodexCliVersionOutput,
} from "./index.js";

describe("codex local adapter metadata", () => {
  it("advertises current Codex-capable OpenAI models without changing the default", () => {
    const modelIds = models.map((model) => model.id);

    // Default to the concrete gpt-5.6-sol slug — Codex ships no metadata for the bare gpt-5.6
    // alias, so it must not be advertised or used as the default (it triggers a fallback warning).
    expect(DEFAULT_CODEX_LOCAL_MODEL).toBe("gpt-5.6-sol");
    expect(modelIds.slice(0, 11)).toEqual([
      "gpt-5.6-sol",
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6-astra",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
    ]);
    expect(modelIds).not.toContain("gpt-5.6");
    expect(isCodexLocalFastModeSupported(DEFAULT_CODEX_LOCAL_MODEL)).toBe(true);
    expect(isCodexLocalFastModeSupported("gpt-6-astra")).toBe(true);
    expect(isCodexLocalFastModeSupported("gpt-6-sol")).toBe(true);
    expect(isCodexLocalFastModeSupported("gpt-6.3-astra")).toBe(true);
    expect(isCodexLocalFastModeSupported("gpt-6.1-terra")).toBe(true);
    expect(modelIds).not.toContain("gpt-5.3-codex");
    expect(modelIds).not.toContain("gpt-5.3-codex-spark");
  });

  it.each(["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-astra", "gpt-6-sol", " gpt-6-sol ", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6"])("uses the reasoning efforts advertised for %s", (model) => {
    expect(codexLocalReasoningEffortsForModel(model)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultra",
    ]);
  });

  it.each(["gpt-5.5", "custom-model"])("preserves legacy efforts for %s", (model) => {
    expect(codexLocalReasoningEffortsForModel(model)).toEqual([
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
  });

  it.each(["gpt-6-luna", "gpt-5.6-luna"])("caps %s at max and supports Fast mode", (model) => {
    expect(codexLocalReasoningEffortsForModel(model)).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(isCodexLocalFastModeSupported(model)).toBe(true);
  });

  it("normalizes the legacy bare gpt-5.6 alias to the concrete gpt-5.6-sol slug", () => {
    expect(normalizeCodexModel("gpt-5.6")).toBe("gpt-5.6-sol");
    expect(normalizeCodexModel("  gpt-5.6  ")).toBe("gpt-5.6-sol");
    // Concrete slugs and unknown/manual model IDs pass through untouched.
    expect(normalizeCodexModel("gpt-5.6-sol")).toBe("gpt-5.6-sol");
    expect(normalizeCodexModel("gpt-5.5")).toBe("gpt-5.5");
    expect(normalizeCodexModel("future-model")).toBe("future-model");
    expect(normalizeCodexModel("")).toBe("");
    expect(normalizeCodexModel(null)).toBe("");
  });
});

describe("codex CLI version floors", () => {
  it("records the first release that runs each GPT-6 model", () => {
    expect(minimumCodexCliVersionForModel("gpt-6.2-sol")).toBe("0.169.1");
    expect(minimumCodexCliVersionForModel(" gpt-6.2-sol ")).toBe("0.169.1");
    expect(minimumCodexCliVersionForModel("gpt-6.1-terra")).toBe("0.165.0");
    expect(minimumCodexCliVersionForModel("gpt-5.6-sol")).toBeNull();
    expect(minimumCodexCliVersionForModel(undefined)).toBeNull();
  });

  it("pins a Codex runtime that can run every listed model", () => {
    const rootPackage = JSON.parse(
      readFileSync(new URL("../../../../package.json", import.meta.url), "utf8"),
    ) as { pnpm: { overrides: Record<string, string> } };
    const pin = Object.entries(rootPackage.pnpm.overrides)
      .find(([name]) => name.endsWith(">@openai/codex"))?.[1];
    expect(pin).toBeDefined();
    for (const { id } of models) {
      const minimum = minimumCodexCliVersionForModel(id);
      if (minimum) expect(codexCliVersionAtLeast(pin!, minimum), `${id} needs ${minimum}`).toBe(true);
    }
  });

  it("compares versions by number and ranks a prerelease below its release", () => {
    expect(codexCliVersionAtLeast("0.169.1", "0.169.1")).toBe(true);
    expect(codexCliVersionAtLeast("0.177.4", "0.169.1")).toBe(true);
    expect(codexCliVersionAtLeast("0.169.0", "0.169.1")).toBe(false);
    expect(codexCliVersionAtLeast("0.99.9", "0.169.1")).toBe(false);
    expect(codexCliVersionAtLeast("0.169.1-alpha.2", "0.169.1")).toBe(false);
    expect(codexCliVersionAtLeast("unknown", "0.169.1")).toBe(false);
  });

  it("reads the version only from one codex-cli line", () => {
    expect(parseCodexCliVersionOutput("WARNING: noise\ncodex-cli 0.177.4\n")).toBe("0.177.4");
    expect(parseCodexCliVersionOutput("codex 0.177.4")).toBeNull();
    expect(parseCodexCliVersionOutput("codex-cli 0.177.4\ncodex-cli 0.156.0")).toBeNull();
    expect(parseCodexCliVersionOutput("")).toBeNull();
  });
});
