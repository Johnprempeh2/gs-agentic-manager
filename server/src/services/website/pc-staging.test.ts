import { describe, expect, it } from "vitest";
import { pcStagingUrl } from "./pc-staging.js";

describe("pcStagingUrl", () => {
  it("is off unless a plain https address is set", () => {
    expect(pcStagingUrl({})).toBeNull();
    expect(pcStagingUrl({ GSAM_WEBSITE_STAGING_URL: "  " })).toBeNull();
    expect(pcStagingUrl({ GSAM_WEBSITE_STAGING_URL: "http://gsam.tail83d26c.ts.net:5180" })).toBeNull();
    expect(pcStagingUrl({ GSAM_WEBSITE_STAGING_URL: "https://user:pw@gsam.tail83d26c.ts.net:5180" })).toBeNull();
    expect(pcStagingUrl({ GSAM_WEBSITE_STAGING_URL: "not a url" })).toBeNull();
  });

  it("gives the origin of the PC copy", () => {
    expect(pcStagingUrl({ GSAM_WEBSITE_STAGING_URL: "https://gsam.tail83d26c.ts.net:5180/" })).toBe("https://gsam.tail83d26c.ts.net:5180");
  });
});
