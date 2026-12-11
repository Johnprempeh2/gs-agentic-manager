import { describe, expect, it } from "vitest";
import { loadedIssuesPage, preloadColdIssuesPage } from "./issues-page";

describe("preloadColdIssuesPage", () => {
  it("starts the Tasks page only on the list or board URL", () => {
    expect(preloadColdIssuesPage({ pathname: "/GRE/issues" })).toBe(true);
    expect(preloadColdIssuesPage({ pathname: "/GRE/issues/" })).toBe(true);
    expect(preloadColdIssuesPage({ pathname: "/issues" })).toBe(true);
    expect(preloadColdIssuesPage({ pathname: "/GRE/issues/GRE-12" })).toBe(false);
    expect(preloadColdIssuesPage({ pathname: "/GRE/inbox" })).toBe(false);
    expect(preloadColdIssuesPage({ pathname: "/GRE/issues/new" })).toBe(false);
  });

  it("hands the route nothing until a load has finished", () => {
    // Tests never fetch the page, so the route must keep its own loader path.
    expect(loadedIssuesPage()).toBeUndefined();
  });
});
