import { describe, expect, it } from "vitest";
import { hubForPath } from "./HubTabs";

describe("hubForPath", () => {
  it("joins overlapping list pages into one hub", () => {
    expect(hubForPath("/links")?.hub.label).toBe("Work produced");
    expect(hubForPath("/artifacts")?.tab.label).toBe("Files");
    expect(hubForPath("/agents/paused")?.tab.value).toBe("agents");
    expect(hubForPath("/weekly-report/")?.hub.label).toBe("Team");
    expect(hubForPath("/pipelines")?.hub.needs).toBe("pipelines");
  });

  it("leaves detail pages and other pages alone", () => {
    expect(hubForPath("/agents/ceo")).toBeNull();
    expect(hubForPath("/deliverables/abc")).toBeNull();
    expect(hubForPath("/today")).toBeNull();
  });
});
