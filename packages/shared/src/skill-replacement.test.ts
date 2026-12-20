import { describe, expect, it } from "vitest";
import { dropReplacedBundledSkills, findReplacedBundledSkills } from "./skill-replacement.js";

describe("findReplacedBundledSkills", () => {
  it("maps a bundled skill to the company skill with the same name", () => {
    expect(findReplacedBundledSkills([
      "paperclipai/paperclip/impeccable",
      "company/c1/impeccable",
    ])).toEqual(new Map([["paperclipai/paperclip/impeccable", "company/c1/impeccable"]]));
  });

  it("keeps a bundled skill with no company match", () => {
    expect(dropReplacedBundledSkills([
      "paperclipai/paperclip/impeccable",
      "paperclipai/paperclip/ponytail",
      "company/c1/impeccable",
    ])).toEqual(["paperclipai/paperclip/ponytail", "company/c1/impeccable"]);
  });

  it("never replaces the operational skill", () => {
    expect(dropReplacedBundledSkills([
      "paperclipai/paperclip/paperclip",
      "company/c1/paperclip",
    ])).toEqual(["paperclipai/paperclip/paperclip", "company/c1/paperclip"]);
  });
});
