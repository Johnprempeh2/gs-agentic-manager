// @vitest-environment jsdom

import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup as renderMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { IssueRelatedWorkItem } from "@greatstone/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IssueRelatedWorkPanel } from "./IssueRelatedWorkPanel";

const mockListRelatedWork = vi.hoisted(() => vi.fn());

vi.mock("@/lib/router", () => ({
  Link: ({ children, to, ...props }: ComponentProps<"a"> & { to: string }) => <a href={to} {...props}>{children}</a>,
}));

vi.mock("../api/issues", () => ({
  issuesApi: { listRelatedWork: mockListRelatedWork },
}));

function renderToStaticMarkup(node: ReactNode) {
  return renderMarkup(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
}

function relatedItem(index: number): IssueRelatedWorkItem {
  return {
    issue: {
      id: `issue-${index}`,
      identifier: `PAP-${index}`,
      title: `Related ${index}`,
      status: "todo",
      priority: "medium",
      assigneeAgentId: null,
      assigneeUserId: null,
    },
    mentionCount: 1,
    sources: [{ kind: "comment", sourceRecordId: null, label: "comment", matchedText: `PAP-${index}` }],
  };
}

async function flush() {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("IssueRelatedWorkPanel", () => {
  it("renders outbound and inbound related work with source labels", () => {
    const html = renderToStaticMarkup(
      <IssueRelatedWorkPanel
        relatedWork={{
          outbound: [
            {
              issue: {
                id: "issue-2",
                identifier: "PAP-22",
                title: "Downstream task",
                status: "todo",
                priority: "medium",
                assigneeAgentId: null,
                assigneeUserId: null,
              },
              mentionCount: 2,
              sources: [
                { kind: "title", sourceRecordId: null, label: "title", matchedText: "PAP-22" },
                { kind: "document", sourceRecordId: "doc-1", label: "plan", matchedText: "/issues/PAP-22" },
              ],
            },
          ],
          inbound: [
            {
              issue: {
                id: "issue-3",
                identifier: "PAP-33",
                title: "Upstream task",
                status: "in_progress",
                priority: "high",
                assigneeAgentId: null,
                assigneeUserId: null,
              },
              mentionCount: 1,
              sources: [
                { kind: "comment", sourceRecordId: "comment-1", label: "comment", matchedText: "PAP-1" },
              ],
            },
          ],
        }}
      />,
    );

    expect(html).toContain("References");
    expect(html).toContain("Referenced by");
    expect(html).toContain("PAP-22");
    expect(html).toContain("PAP-33");
    expect(html).toContain('aria-label="Task PAP-22: Downstream task"');
    expect(html).toContain('aria-label="Task PAP-33: Upstream task"');
    expect(html).toContain("plan");
    expect(html).toContain("comment");
  });

  it("collapses duplicate source labels into a single chip with a count", () => {
    const html = renderToStaticMarkup(
      <IssueRelatedWorkPanel
        relatedWork={{
          outbound: [],
          inbound: [
            {
              issue: {
                id: "issue-4",
                identifier: "PAP-44",
                title: "Chatty inbound",
                status: "in_progress",
                priority: "medium",
                assigneeAgentId: null,
                assigneeUserId: null,
              },
              mentionCount: 3,
              sources: [
                { kind: "comment", sourceRecordId: "c1", label: "comment", matchedText: "PAP-44 first" },
                { kind: "comment", sourceRecordId: "c2", label: "comment", matchedText: "PAP-44 second" },
                { kind: "comment", sourceRecordId: "c3", label: "comment", matchedText: "PAP-44 third" },
              ],
            },
          ],
        }}
      />,
    );

    const commentMatches = html.match(/>comment</g) ?? [];
    expect(commentMatches).toHaveLength(1);
    expect(html).toContain("×3");
  });

  describe("paging past the inline preview (GRE-9593)", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      mockListRelatedWork.mockReset();
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => root.unmount());
      container.remove();
    });

    function buttonByText(text: string) {
      return [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(text));
    }

    it("shows the totals and loads the rest page by page when asked", async () => {
      const preview = Array.from({ length: 20 }, (_, index) => relatedItem(index));
      mockListRelatedWork.mockImplementation(async (_id: string, query: { offset: number }) => {
        const items = Array.from(
          { length: query.offset === 20 ? 50 : 5 },
          (_, index) => relatedItem(query.offset + index),
        );
        const end = query.offset + items.length;
        return { direction: "outbound", items, total: 75, offset: query.offset, limit: 50, nextOffset: end < 75 ? end : null };
      });

      await act(async () => {
        root.render(
          <QueryClientProvider client={new QueryClient()}>
            <IssueRelatedWorkPanel
              issueId="issue-root"
              externalObjectsEnabled={false}
              relatedWork={{ outbound: preview, inbound: [], outboundTotal: 75, inboundTotal: 0 }}
            />
          </QueryClientProvider>,
        );
      });

      expect(container.textContent).toContain("References75");
      expect(container.textContent).toContain("Showing 20 of 75");
      expect(container.querySelectorAll("li")).toHaveLength(20);
      // Opening the panel costs nothing: the preview came with the issue.
      expect(mockListRelatedWork).not.toHaveBeenCalled();

      await act(async () => buttonByText("Show more (55 left)")!.click());
      await flush();
      expect(mockListRelatedWork).toHaveBeenCalledWith("issue-root", { direction: "outbound", offset: 20, limit: 50 });
      expect(container.textContent).toContain("Showing 70 of 75");

      await act(async () => buttonByText("Show more (5 left)")!.click());
      await flush();
      expect(mockListRelatedWork).toHaveBeenLastCalledWith("issue-root", { direction: "outbound", offset: 70, limit: 50 });
      expect(container.querySelectorAll("li")).toHaveLength(75);
      expect(container.textContent).not.toContain("Show more");
    });

    it("loads the next page when the end of the list scrolls into view", async () => {
      const observers: Array<{ callback: IntersectionObserverCallback }> = [];
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(public callback: IntersectionObserverCallback) {
            observers.push(this);
          }
          observe() {}
          disconnect() {}
        },
      );
      const preview = Array.from({ length: 20 }, (_, index) => relatedItem(index));
      mockListRelatedWork.mockImplementation(async (_id: string, query: { offset: number }) => {
        const items = Array.from({ length: 10 }, (_, index) => relatedItem(query.offset + index));
        const end = query.offset + items.length;
        return { direction: "inbound", items, total: 40, offset: query.offset, limit: 50, nextOffset: end < 40 ? end : null };
      });

      await act(async () => {
        root.render(
          <QueryClientProvider client={new QueryClient()}>
            <IssueRelatedWorkPanel
              issueId="issue-root"
              externalObjectsEnabled={false}
              relatedWork={{ outbound: [], inbound: preview, outboundTotal: 0, inboundTotal: 40 }}
            />
          </QueryClientProvider>,
        );
      });

      await act(async () => buttonByText("Show more (20 left)")!.click());
      await flush();
      expect(container.textContent).toContain("Showing 30 of 40");

      const latest = observers.at(-1)!;
      await act(async () => {
        latest.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
      });
      await flush();
      expect(mockListRelatedWork).toHaveBeenLastCalledWith("issue-root", { direction: "inbound", offset: 30, limit: 50 });
      expect(container.querySelectorAll("li")).toHaveLength(40);
      vi.unstubAllGlobals();
    });
  });
});
