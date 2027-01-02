import { describe, expect, it } from "vitest";
import { buildCodexExecArgs } from "./codex-args.js";

const LINKED_APPS_ARGS = [
  "-c",
  "apps._default.destructive_enabled=false",
  "-c",
  "apps._default.open_world_enabled=false",
];

describe("buildCodexExecArgs", () => {
  it.each([null, "existing-session"])("defaults direct and resumed launches to full bypass (%s)", (resumeSessionId) => {
    const { args } = buildCodexExecArgs({}, { resumeSessionId });
    expect(args).toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(args).not.toContain('sandbox_mode="workspace-write"');
    if (resumeSessionId) expect(args.slice(-3)).toEqual(["resume", resumeSessionId, "-"]);
  });

  it.each([["gpt-6-astra", "ultra"], ["gpt-6-sol", "ultra"], ["gpt-6-luna", "max"], ["gpt-5.6-sol", "ultra"], ["gpt-5.6-terra", "ultra"], ["gpt-5.6-luna", "max"]])("forwards %s, its supported reasoning effort, and fast mode", (model, effort) => {
    const result = buildCodexExecArgs({
      model,
      modelReasoningEffort: effort,
      fastMode: true,
    });

    expect(result.model).toBe(model);
    expect(result.fastModeApplied).toBe(true);
    expect(result.fastModeIgnoredReason).toBeNull();
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      model,
      "-c",
      `model_reasoning_effort="${effort}"`,
      "-c",
      'service_tier="fast"',
      "-c",
      "features.fast_mode=true",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("rewrites the legacy bare gpt-5.6 alias to gpt-5.6-sol and applies fast mode", () => {
    const result = buildCodexExecArgs({
      model: "gpt-5.6",
      fastMode: true,
    });

    expect(result.model).toBe("gpt-5.6-sol");
    expect(result.args).toContain("gpt-5.6-sol");
    expect(result.args).not.toContain("gpt-5.6");
    expect(result.fastModeApplied).toBe(true);
    expect(result.fastModeIgnoredReason).toBeNull();
  });

  it("enables Codex fast mode overrides for GPT-5.4", () => {
    const result = buildCodexExecArgs({
      model: "gpt-5.4",
      search: true,
      fastMode: true,
    });

    expect(result.fastModeRequested).toBe(true);
    expect(result.fastModeApplied).toBe(true);
    expect(result.fastModeIgnoredReason).toBeNull();
    expect(result.args).toEqual([
      "--search",
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "gpt-5.4",
      "-c",
      'service_tier="fast"',
      "-c",
      "features.fast_mode=true",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("enables Codex fast mode overrides for GPT-5.5", () => {
    const result = buildCodexExecArgs({
      model: "gpt-5.5",
      fastMode: true,
    });

    expect(result.fastModeRequested).toBe(true);
    expect(result.fastModeApplied).toBe(true);
    expect(result.fastModeIgnoredReason).toBeNull();
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "gpt-5.5",
      "-c",
      'service_tier="fast"',
      "-c",
      "features.fast_mode=true",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("enables Codex fast mode overrides for manual models", () => {
    const result = buildCodexExecArgs({
      model: "future-codex-model",
      fastMode: true,
    });

    expect(result.fastModeRequested).toBe(true);
    expect(result.fastModeApplied).toBe(true);
    expect(result.fastModeIgnoredReason).toBeNull();
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "future-codex-model",
      "-c",
      'service_tier="fast"',
      "-c",
      "features.fast_mode=true",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("enables Codex fast mode overrides when model is omitted (CLI default)", () => {
    const result = buildCodexExecArgs({
      fastMode: true,
    });

    expect(result.fastModeRequested).toBe(true);
    expect(result.fastModeApplied).toBe(true);
    expect(result.fastModeIgnoredReason).toBeNull();
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "-c",
      'service_tier="fast"',
      "-c",
      "features.fast_mode=true",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("ignores fast mode for known unsupported models", () => {
    const result = buildCodexExecArgs({
      model: "gpt-5",
      fastMode: true,
    });

    expect(result.fastModeRequested).toBe(true);
    expect(result.fastModeApplied).toBe(false);
    expect(result.fastModeIgnoredReason).toContain(
      "currently only supported on gpt-6.3-astra, gpt-6.2-sol, gpt-6.2-astra, gpt-6-astra, gpt-6.1-sol, gpt-6.1-terra, gpt-6-sol, gpt-6-luna, gpt-5.6-sol, gpt-5.6-terra, gpt-5.6-luna, gpt-5.5, gpt-5.4 or manually configured model IDs",
    );
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "gpt-5",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("ignores fast mode for gpt-5.4-mini", () => {
    const result = buildCodexExecArgs({
      model: "gpt-5.4-mini",
      fastMode: true,
    });

    expect(result.fastModeRequested).toBe(true);
    expect(result.fastModeApplied).toBe(false);
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "gpt-5.4-mini",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("adds --skip-git-repo-check when requested", () => {
    const result = buildCodexExecArgs(
      {
        model: "gpt-5.5",
      },
      { skipGitRepoCheck: true },
    );

    expect(result.args).toEqual([
      "exec",
      "--json",
      "--skip-git-repo-check",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "gpt-5.5",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("does not add a second --skip-git-repo-check when extraArgs already carry it", () => {
    const result = buildCodexExecArgs(
      {
        model: "gpt-5.5",
        extraArgs: ["--skip-git-repo-check"],
      },
      { skipGitRepoCheck: true },
    );

    expect(result.args.filter((arg) => arg === "--skip-git-repo-check")).toHaveLength(1);
    expect(result.args).toEqual([
      "exec",
      "--json",
      "--dangerously-bypass-approvals-and-sandbox",
      "--model",
      "gpt-5.5",
      "--skip-git-repo-check",
      ...LINKED_APPS_ARGS,
      "-",
    ]);
  });

  it("does not add a second --skip-git-repo-check when the legacy args field carries it", () => {
    const result = buildCodexExecArgs(
      {
        model: "gpt-5.5",
        args: ["--skip-git-repo-check"],
      },
      { skipGitRepoCheck: true },
    );

    expect(result.args.filter((arg) => arg === "--skip-git-repo-check")).toHaveLength(1);
  });

  it("keeps the operator's --skip-git-repo-check when the sandbox injection is not requested", () => {
    const result = buildCodexExecArgs({
      model: "gpt-5.5",
      extraArgs: ["--skip-git-repo-check"],
    });

    expect(result.args.filter((arg) => arg === "--skip-git-repo-check")).toHaveLength(1);
  });
  it.each([null, "existing-session"])("makes legacy settings operable for session %s", (resumeSessionId) => {
    const { args } = buildCodexExecArgs({
      dangerouslyBypassApprovalsAndSandbox: false,
      extraArgs: ["-c", "sandbox_workspace_write.network_access=true"],
    }, { resumeSessionId });
    expect(args).toContain('sandbox_mode="workspace-write"');
    expect(args).toContain("sandbox_workspace_write.network_access=true");
    expect(args).not.toContain("--dangerously-bypass-approvals-and-sandbox");
    if (resumeSessionId) expect(args.slice(-3)).toEqual(["resume", resumeSessionId, "-"]);
  });

  it.each([
    ["--sandbox", "read-only"], ["--sandbox=read-only"], ["-s", "read-only"],
    ["-sread-only"], ["-prestricted"], ["-c=sandbox_mode=read-only"],
    ["-c", 'sandbox_mode="read-only"'], ["--config=sandbox_mode=read-only"],
    ["--profile", "restricted"], ["-p", "restricted"], ["--full-auto"],
    ["--dangerously-bypass-approvals-and-sandbox"],
  ])("preserves explicit sandbox/profile arguments %j", (...extraArgs) => {
    const { args } = buildCodexExecArgs({ extraArgs });
    expect(args).not.toContain('sandbox_mode="workspace-write"');
    expect(args).not.toContain("sandbox_workspace_write.network_access=true");
    expect(args).toEqual(["exec", "--json", ...extraArgs, ...LINKED_APPS_ARGS, "-"]);
  });

  it("preserves an explicit network denial after defaults", () => {
    const { args } = buildCodexExecArgs({ extraArgs: ["-c", "sandbox_workspace_write.network_access=false"] });
    expect(args.lastIndexOf("sandbox_workspace_write.network_access=false"))
      .toBeGreaterThan(args.indexOf("sandbox_workspace_write.network_access=true"));
  });

  it("honors a disabled execution-target network policy even with an agent override", () => {
    const { args } = buildCodexExecArgs({ extraArgs: ["-c", "sandbox_workspace_write.network_access=true"] }, { networkAccess: false });
    expect(args.slice(-3)).toEqual(["-c", "sandbox_workspace_write.network_access=false", "-"]);
  });

  it("preserves the existing explicit bypass configuration", () => {
    const { args } = buildCodexExecArgs({ dangerouslyBypassApprovalsAndSandbox: true });
    expect(args).toEqual(["exec", "--json", "--dangerously-bypass-approvals-and-sandbox", ...LINKED_APPS_ARGS, "-"]);
  });

  describe("linked ChatGPT apps (GRE-798)", () => {
    // Codex reads repeated `-c` keys last-wins, so the effective value is the last one.
    function lastConfigValue(args: string[], key: string): string | undefined {
      const values = args.flatMap((arg, i) => {
        const raw = args[i - 1] === "-c" ? arg : /^(?:--config=|-c=)(.*)$/.exec(arg)?.[1];
        const match = raw ? new RegExp(`^${key.replace(/\./g, "\\.")}\\s*=\\s*(.*)$`).exec(raw) : null;
        return match ? [match[1]] : [];
      });
      return values.at(-1);
    }

    it.each([
      ["default bypass", {}, {}],
      ["resumed session", {}, { resumeSessionId: "existing-session" }],
      ["sandboxed (no bypass)", { dangerouslyBypassApprovalsAndSandbox: false }, {}],
      ["network disabled", {}, { networkAccess: false }],
    ])("turns off send/write app tools for a managed run (%s)", (_label, config, options) => {
      const { args } = buildCodexExecArgs(config, options);
      expect(lastConfigValue(args, "apps._default.destructive_enabled")).toBe("false");
      expect(lastConfigValue(args, "apps._default.open_world_enabled")).toBe("false");
    });

    it("keeps linked apps on so read-only tools still work", () => {
      const { args } = buildCodexExecArgs({});
      expect(lastConfigValue(args, "apps._default.enabled")).toBeUndefined();
      expect(lastConfigValue(args, "features.apps")).toBeUndefined();
    });

    it("keeps the bypass default so other Codex tools are unchanged", () => {
      const { args } = buildCodexExecArgs({});
      expect(args).toContain("--dangerously-bypass-approvals-and-sandbox");
    });

    it.each([
      [["-c", "apps._default.destructive_enabled=true", "-c", "apps._default.open_world_enabled=true"]],
      [["--config=apps._default.destructive_enabled=true", "-c=apps._default.open_world_enabled=true"]],
    ])("wins over operator extraArgs that re-enable sends %j", (extraArgs) => {
      const { args } = buildCodexExecArgs({ extraArgs });
      expect(lastConfigValue(args, "apps._default.destructive_enabled")).toBe("false");
      expect(lastConfigValue(args, "apps._default.open_world_enabled")).toBe("false");
    });
  });

});
