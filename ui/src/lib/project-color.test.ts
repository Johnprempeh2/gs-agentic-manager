// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { PROJECT_NONE_TOKEN, projectNoneHex, resetProjectNoneHexForTests } from "./project-color";

afterEach(() => {
  document.documentElement.style.removeProperty("--project-none");
  resetProjectNoneHexForTests();
});

describe("projectNoneHex", () => {
  it("names the --project-none token as the one fallback", () => {
    expect(PROJECT_NONE_TOKEN).toBe("var(--project-none)");
  });

  it("returns an empty string before the token is set and does not cache it", () => {
    expect(projectNoneHex()).toBe("");
    document.documentElement.style.setProperty("--project-none", "#64748b");
    expect(projectNoneHex()).toBe("#64748b");
  });

  it("reads the token once and keeps the value", () => {
    document.documentElement.style.setProperty("--project-none", "#64748b");
    expect(projectNoneHex()).toBe("#64748b");
    document.documentElement.style.setProperty("--project-none", "#123456");
    expect(projectNoneHex()).toBe("#64748b");
    resetProjectNoneHexForTests();
    expect(projectNoneHex()).toBe("#123456");
  });
});
