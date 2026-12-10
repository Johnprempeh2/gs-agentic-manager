import { describe, expect, it } from "vitest";
import { createGitHubTokenStreamRedactor, redactGitHubTokenValues } from "./github-token-redaction.js";
import { sanitizeRunLogChunk } from "./heartbeat.js";

const masked = "***REDACTED***";
const tokens = ["github_pat_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_"].map(prefix => prefix + "synthetic_0123456789_abcdefgh");

describe("GitHub token output redaction", () => {
  it.each(tokens)("masks an unregistered token in nested output: %s", token => {
    const date = new Date(0);
    expect(redactGitHubTokenValues({ output: [token, { text: `token=${token}; done` }], date, count: 2 }))
      .toEqual({ output: [masked, { text: `token=${masked}; done` }], date, count: 2 });
  });
  it.each(tokens)("masks every possible chunk boundary: %s", token => {
    for (let split = 0; split <= token.length; split++) {
      const r = createGitHubTokenStreamRedactor();
      const output = r.chunk("out", `before ${token.slice(0, split)}`)
        + r.chunk("out", `${token.slice(split)}; after!`) + r.finish("out");
      expect(output).toBe(`before ${masked}; after!`);
    }
  });
  it("keeps streams separate and suppresses token bodies without buffering them", () => {
    const r = createGitHubTokenStreamRedactor();
    expect(r.chunk("out", "github_pat_")).toBe(masked);
    expect(r.chunk("err", "plain diagnostic!")).toBe("plain diagnostic!");
    expect(r.chunk("out", "x".repeat(100000))).toBe("");
    expect(r.finish("out")).toBe("");
    expect(r.chunk("out", "next!")).toBe("next!");
  });
  it("masks interrupted token prefixes and preserves unrelated text", () => {
    const r = createGitHubTokenStreamRedactor();
    expect(r.chunk("out", "before github_pa") + r.finish("out")).toBe(`before ${masked}`);
    expect(redactGitHubTokenValues("github.com ordinary identifiers")).toBe("github.com ordinary identifiers");
    expect(r.chunk("out", "github.com ordinary identifiers!") + r.finish("out")).toBe("github.com ordinary identifiers!");
  });
  it.each(["Done: logging", "fatal: not a git", "see gh", "github"])("writes a tail short of a token stem as plain text: %s", text => {
    const r = createGitHubTokenStreamRedactor();
    expect(r.chunk("out", text) + r.finish("out")).toBe(text);
  });
  it.each(["github_", "github_p", "github_pa", "ghp_"])("still masks a tail that reached a token stem: %s", tail => {
    const r = createGitHubTokenStreamRedactor();
    expect(r.chunk("out", `before ${tail}`) + r.finish("out")).toBe(`before ${masked}`);
  });
  // Upstream hooks the stream redactor into agent-identity-redaction.ts; here
  // it runs inside the run-log chunk sanitizer.
  const sanitize = (redactor: ReturnType<typeof createGitHubTokenStreamRedactor>, chunk: string, runSecretValues: string[] = []) =>
    sanitizeRunLogChunk(chunk, { runId: "github-token-redaction-test", runSecretValues, githubTokens: { redactor, stream: "stdout" } });
  it("preserves registered-secret matching before token-pattern matching", () => {
    const secret = "private-prefix-github_pat_synthetic_abcdefgh";
    const r = createGitHubTokenStreamRedactor();
    expect(sanitize(r, `value=${secret};\n`, [secret]) + r.finish("stdout")).toBe(`value=${masked};\n`);
  });
  it("masks a token split across run-log chunks without registration", () => {
    const r = createGitHubTokenStreamRedactor();
    expect(sanitize(r, "token=github_pa") + sanitize(r, "t_synthetic_abcdefgh;\n") + r.finish("stdout"))
      .toBe(`token=${masked};\n`);
  });
  it("ends an interrupted prefix at the end of a run log as a marker", () => {
    const r = createGitHubTokenStreamRedactor();
    expect(sanitize(r, "before github_pa")).toBe("before ");
    expect(r.finish("stdout")).toBe(masked);
  });
});
