import { describe, expect, it, vi } from "vitest";
import { rewriteForSpeech, SPOKEN_REWRITE_SYSTEM_PROMPT, tidyForSpeech } from "./spoken-rewrite.js";

const BRIEF = [
  "## Status",
  "- GRE-8671: security sync merged (PR #1506) ✅",
  "- **GRE-8665** upstream check → done",
  "- Waiting on Ben for the Acme contract, see https://example.com/acme",
  "",
  "Shall I chase Ben (GRE-296)?",
].join("\n");

describe("tidyForSpeech", () => {
  it("drops task codes, pull request numbers, links, bullets, headings and emojis", () => {
    const spoken = tidyForSpeech(BRIEF);
    expect(spoken).not.toMatch(/GRE-\d+|#\d+|https?:|[-*•#✅]/);
    expect(spoken).not.toContain("Status");
  });

  it("keeps the meaning, one sentence per list item", () => {
    expect(tidyForSpeech(BRIEF)).toBe(
      "security sync merged. upstream check to done. Waiting on Ben for the Acme contract. Shall I chase Ben?",
    );
  });

  it("says 'the task' for a code in the middle of a sentence", () => {
    expect(tidyForSpeech("Mason is on GRE-8692 now.")).toBe("Mason is on the task now.");
    expect(tidyForSpeech("It shipped in PR #1506.")).toBe("It shipped in the pull request.");
  });

  it("keeps link text and numbered steps as sentences", () => {
    expect(tidyForSpeech("1. Read [the deck](https://example.com/deck)\n2) Send it to Ben")).toBe(
      "Read the deck. Send it to Ben.",
    );
  });

  it("leaves plain speech alone", () => {
    expect(tidyForSpeech("Acme signed this morning, so we're good for Friday.")).toBe(
      "Acme signed this morning, so we're good for Friday.",
    );
  });
});

describe("rewriteForSpeech", () => {
  it("speaks the model's version, tidied of anything it let through", async () => {
    const run = vi.fn(async () => "\"Quick one: the security sync's merged and GRE-8665 is done too. Still waiting on Ben for Acme, want me to chase him?\"");
    const result = await rewriteForSpeech(BRIEF, { run });
    expect(result.rewritten).toBe(true);
    expect(result.text).toBe("Quick one: the security sync's merged and the task is done too. Still waiting on Ben for Acme, want me to chase him?");
    const [system, prompt] = run.mock.calls[0] as unknown as [string, string];
    expect(system).toBe(SPOKEN_REWRITE_SYSTEM_PROMPT);
    expect(system).toContain("calm, confident chief of staff");
    expect(prompt).toContain("<reply>\n## Status");
  });

  it("falls back to the tidied reply when the model fails", async () => {
    const onError = vi.fn();
    const result = await rewriteForSpeech(BRIEF, { run: async () => { throw new Error("not signed in"); }, onError });
    expect(result).toEqual({ text: tidyForSpeech(BRIEF), rewritten: false });
    expect(onError).toHaveBeenCalledOnce();
  });

  it("falls back when the model answers empty or far too long", async () => {
    expect((await rewriteForSpeech("All done.", { run: async () => "   " })).rewritten).toBe(false);
    expect((await rewriteForSpeech("All done.", { run: async () => "word ".repeat(400) })).text).toBe("All done.");
  });

  it("tidies by rule when no model is set up", async () => {
    expect(await rewriteForSpeech("- GRE-1: done", { run: null })).toEqual({ text: "done.", rewritten: false });
  });
});
