// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { IssueWorkProduct } from "@greatstone/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactsPanel } from "./ArtifactsPanel";

const mockIssuesApi = vi.hoisted(() => ({
  listWorkProducts: vi.fn(),
  getDocument: vi.fn(),
}));

vi.mock("../api/issues", () => ({
  issuesApi: mockIssuesApi,
}));

vi.mock("./MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: string }) => <div>{children}</div>,
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

async function flushReact() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

const HIRE_PROPOSAL: IssueWorkProduct = {
  id: "wp-1",
  title: "Hire proposal",
  type: "document",
  status: "ready_for_review",
  reviewState: "needs_board_review",
  url: null,
  summary: null,
} as unknown as IssueWorkProduct;

describe("ArtifactsPanel review footer", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null;
  let queryClient: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = null;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockIssuesApi.listWorkProducts.mockResolvedValue([HIRE_PROPOSAL]);
    mockIssuesApi.getDocument.mockResolvedValue({ body: "# Hire proposal\n\nTwo engineers." });
  });

  afterEach(async () => {
    const currentRoot = root;
    if (currentRoot) {
      await act(async () => {
        currentRoot.unmount();
      });
    }
    queryClient.clear();
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  async function renderReview(onApprove = vi.fn(), onReject = vi.fn(), onBack = vi.fn()) {
    root ??= createRoot(container);
    await act(() => {
      root!.render(
        <QueryClientProvider client={queryClient}>
          <ArtifactsPanel
            taskId="issue-1"
            openDocKey="plan"
            openDocTitle="Hire proposal"
            onClearOpenDoc={onBack}
            onApprove={onApprove}
            onReject={onReject}
          />
        </QueryClientProvider>,
      );
    });
    await flushReact();
    await flushReact();
    return { onApprove, onReject, onBack };
  }

  function buttonNamed(name: string): HTMLButtonElement {
    const match = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === name,
    );
    if (!match) throw new Error(`No button named ${name}`);
    return match;
  }

  it("uses the shared decision pattern: filled primary Approve, outline destructive-text Reject", async () => {
    await renderReview();

    expect(container.textContent).toContain("This document needs your review.");

    const approve = buttonNamed("Approve");
    expect(approve.dataset.variant).toBe("default");
    expect(approve.dataset.size).toBe("lg");
    expect(approve.className).toContain("flex-1");

    const reject = buttonNamed("Reject");
    expect(reject.dataset.variant).toBe("outline");
    expect(reject.dataset.size).toBe("lg");
    expect(reject.className).toContain("flex-1");
    expect(reject.className).toContain("text-destructive");

    // No hard-coded palette colours on either decision button.
    for (const button of [approve, reject]) {
      expect(button.className).not.toMatch(/bg-(green|red)-/);
    }
  });

  it("still calls the same handlers", async () => {
    const { onApprove, onReject, onBack } = await renderReview();

    await act(() => {
      buttonNamed("Approve").click();
    });
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onReject).not.toHaveBeenCalled();

    await act(() => {
      buttonNamed("Reject").click();
    });
    expect(onReject).toHaveBeenCalledTimes(1);
    // Reject closes the viewer, as before.
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
