// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IssueWorkProduct } from "@greatstone/shared";
import { MemoryRouter } from "@/lib/router";
import { RichWorkProductCard, isDraftPullRequest } from "./RichWorkProductCard";

function pullRequest(overrides: Partial<IssueWorkProduct> = {}): IssueWorkProduct {
  return {
    id: "work-product-1",
    companyId: "company-1",
    projectId: null,
    issueId: "issue-1",
    executionWorkspaceId: null,
    runtimeServiceId: null,
    type: "pull_request",
    provider: "github",
    externalId: "1253",
    title: "Hold: billing fees (PR 1253)",
    url: "https://github.com/Johnprempeh2/gs-agentic-manager/pull/1253",
    status: "active",
    reviewState: "none",
    isPrimary: true,
    healthStatus: "healthy",
    summary: null,
    metadata: null,
    createdByRunId: null,
    createdAt: new Date("2026-12-04T00:00:00.000Z"),
    updatedAt: new Date("2026-12-04T00:00:00.000Z"),
    ...overrides,
  };
}

const DRAFT_BADGE = '[data-testid="work-product-draft-badge"]';

describe("RichWorkProductCard draft badge (GRE-7353)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    container.remove();
  });

  function render(workProduct: IssueWorkProduct, variant: "card" | "compact" = "card") {
    flushSync(() =>
      root.render(
        <MemoryRouter>
          <RichWorkProductCard workProduct={workProduct} href={workProduct.url} variant={variant} />
        </MemoryRouter>,
      ),
    );
  }

  it("shows one Draft badge on a draft pull request, also while it waits for review", () => {
    render(pullRequest({ metadata: { repo: "Johnprempeh2/gs-agentic-manager", number: 1253, state: "draft", draft: true } }));
    expect(container.querySelector(DRAFT_BADGE)?.textContent).toBe("Draft");
    expect(container.textContent?.match(/Draft/g)).toHaveLength(1);

    render(
      pullRequest({
        status: "ready_for_review",
        reviewState: "needs_board_review",
        metadata: { state: "draft", draft: true },
      }),
      "compact",
    );
    expect(container.querySelector(DRAFT_BADGE)?.textContent).toBe("Draft");
    expect(container.textContent).toContain("Review");
  });

  it("shows no Draft badge on a ready or merged pull request", () => {
    render(pullRequest({ metadata: { state: "open", draft: false } }));
    expect(container.querySelector(DRAFT_BADGE)).toBeNull();
    expect(container.textContent).toContain("Open");

    render(pullRequest({ status: "merged", metadata: { state: "merged", draft: false } }));
    expect(container.querySelector(DRAFT_BADGE)).toBeNull();
    expect(container.textContent).toContain("Merged");
    expect(container.textContent).not.toContain("Draft");
  });

  it("never treats a merged or closed PR as a draft, even with a stale draft flag", () => {
    expect(isDraftPullRequest(pullRequest({ metadata: { state: "merged", draft: true } }))).toBe(false);
    expect(isDraftPullRequest(pullRequest({ status: "closed", metadata: { draft: true } }))).toBe(false);
    expect(isDraftPullRequest(pullRequest({ metadata: { draft: true } }))).toBe(true);
    expect(isDraftPullRequest(pullRequest({ type: "branch", metadata: { draft: true } }))).toBe(false);
  });
});
