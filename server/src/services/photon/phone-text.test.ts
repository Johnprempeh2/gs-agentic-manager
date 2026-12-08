import { describe, expect, it } from "vitest";
import { markdownToPhoneText, toUnicodeBold } from "./phone-text.js";

const base = { publicBaseUrl: "https://app.example.com" };

describe("markdownToPhoneText", () => {
  it("turns ** and __ bold into Unicode bold letters", () => {
    expect(markdownToPhoneText("Status: **Done 3** and __ok__")).toBe(
      `Status: ${toUnicodeBold("Done 3")} and ${toUnicodeBold("ok")}`,
    );
    expect(toUnicodeBold("Ab9!")).toBe("𝗔𝗯𝟵!");
  });

  it("turns headings into bold lines without the # marks", () => {
    expect(markdownToPhoneText("## Morning update\nBody")).toBe(
      `${toUnicodeBold("Morning update")}\nBody`,
    );
    expect(markdownToPhoneText("# **Already bold**")).toBe(toUnicodeBold("Already bold"));
  });

  it("writes absolute links as label: url", () => {
    expect(markdownToPhoneText("See [the PR](https://github.com/a/b/pull/1).", base)).toBe(
      "See the PR: https://github.com/a/b/pull/1.",
    );
    expect(markdownToPhoneText("[https://x.test/a](https://x.test/a)")).toBe("https://x.test/a");
    expect(markdownToPhoneText("<https://x.test/a_b_c>")).toBe("https://x.test/a_b_c");
  });

  it("makes relative app links absolute from the public URL", () => {
    expect(markdownToPhoneText("Open [GRE-12](/GRE/issues/GRE-12)", base)).toBe(
      "Open GRE-12: https://app.example.com/GRE/issues/GRE-12",
    );
  });

  it("keeps only the label for a relative link when there is no public URL", () => {
    expect(markdownToPhoneText("Open [GRE-12](/GRE/issues/GRE-12) now")).toBe("Open GRE-12 now");
    expect(markdownToPhoneText("Open [GRE-12](/GRE/issues/GRE-12)", { publicBaseUrl: " " })).toBe(
      "Open GRE-12",
    );
  });

  it("never bolds a URL inside bold text or a heading", () => {
    expect(markdownToPhoneText("**See [x](/GRE/issues/GRE-1)**", base)).toBe(
      `${toUnicodeBold("See x: ")}https://app.example.com/GRE/issues/GRE-1`,
    );
    expect(markdownToPhoneText("### [Plan](https://a.test/plan)")).toBe(
      `${toUnicodeBold("Plan: ")}https://a.test/plan`,
    );
  });

  it("keeps list bullets and numbers", () => {
    expect(markdownToPhoneText("- one\n* two\n  + nested\n1. first\n2) second")).toBe(
      "• one\n• two\n  • nested\n1. first\n2) second",
    );
  });

  it("drops inline code and fence marks but keeps the code text", () => {
    expect(markdownToPhoneText("Run `pnpm **test**` now")).toBe("Run pnpm **test** now");
    expect(markdownToPhoneText("Before\n```ts\nconst a = **b**;\n```\nAfter")).toBe(
      "Before\nconst a = **b**;\nAfter",
    );
  });

  it("removes italic and strike marks and honours escapes", () => {
    expect(markdownToPhoneText("an *important* ~~old~~ note \\*literal\\*")).toBe(
      "an important old note *literal*",
    );
  });

  it("passes text with no Markdown through unchanged", () => {
    const plain = [
      "Hi John, 3 tasks done today.",
      "",
      "snake_case_name, 2 * 3 = 6, a_b and file_name.ts stay.",
      "Price: £40 * 2 seats",
      "Emoji 😀 and https://example.com/a_b?c=d",
      "---",
    ].join("\n");
    expect(markdownToPhoneText(plain, base)).toBe(plain);
  });
});
