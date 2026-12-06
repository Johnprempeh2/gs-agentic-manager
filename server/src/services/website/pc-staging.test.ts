import { describe, expect, it } from "vitest";
import { pcDevPreviewUrl, pcStagingUrl } from "./pc-staging.js";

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

describe("pcDevPreviewUrl", () => {
  const env = { GSAM_WEBSITE_STAGING_URL: "https://gsam.tail83d26c.ts.net:5180" };
  it("points the public site's In development preview at the PC copy, unless the site names its own", () => {
    expect(pcDevPreviewUrl({ netlifySiteId: "pub", devPreviewUrl: null }, "pub", env)).toBe("https://gsam.tail83d26c.ts.net:5180/");
    expect(pcDevPreviewUrl({ netlifySiteId: "pub", devPreviewUrl: "https://dev.example.com/" }, "pub", env)).toBe("https://dev.example.com/");
    expect(pcDevPreviewUrl({ netlifySiteId: "other", devPreviewUrl: null }, "pub", env)).toBeNull();
    expect(pcDevPreviewUrl({ netlifySiteId: "pub", devPreviewUrl: null }, "pub", {})).toBeNull();
  });
});
