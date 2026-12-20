// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../context/ThemeContext";
import { queryKeys } from "../lib/queryKeys";
import { MarkdownBody } from "./MarkdownBody";
import { TaskReferenceStyleProvider, type TaskReferenceStyle } from "./task-reference-style";

vi.mock("@/lib/router", () => ({
  Link: ({
    children,
    to,
    ...props
  }: { children: React.ReactNode; to: string } & React.ComponentProps<"a">) => (
    <a href={to} {...props}>{children}</a>
  ),
  useCaseHref: () => (identifier: string) => `/cases/${identifier}`,
}));

vi.mock("../api/issues", () => ({
  issuesApi: {
    get: vi.fn(() => new Promise(() => {})),
  },
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) flushSync(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function render(markdown: string, style: TaskReferenceStyle, issues: Record<string, object>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  for (const [id, issue] of Object.entries(issues)) queryClient.setQueryData(queryKeys.issues.detail(id), issue);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  flushSync(() => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <TaskReferenceStyleProvider style={style}>
            <MarkdownBody linkIssueReferences>{markdown}</MarkdownBody>
          </TaskReferenceStyleProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  return container.querySelector<HTMLAnchorElement>("a[data-mention-kind='issue']")!;
}

const TASK = { id: "t2", identifier: "GRE-4101", title: "Pick the new board header and build it in the design system", status: "in_progress" };
const CHAT = { id: "c1", identifier: "GRE-296", title: "John's chat with Everest", status: "in_progress", conversationAgentId: "ag1" };

describe("task references in Messages read as headings (GRE-9168)", () => {
  it("shows the heading with the number small beside it", () => {
    const link = render("Logged as GRE-4101.", "title", { "GRE-4101": TASK });
    expect(link.getAttribute("data-task-reference")).toBe("task");
    expect(link.getAttribute("href")).toBe("/issues/GRE-4101");
    expect(link.textContent?.endsWith("Pick the new board header and build it in the design system")).toBe(true);
    expect(link.textContent).not.toContain("GRE-4101");
    const number = link.nextElementSibling as HTMLElement;
    expect(number.hasAttribute("data-task-reference-id")).toBe(true);
    expect(number.textContent).toBe("GRE-4101");
  });

  it("names a chat by its agent, not by the chat's task title or number", () => {
    const link = render("See GRE-296.", "title", { "GRE-296": CHAT });
    expect(link.getAttribute("data-task-reference")).toBe("chat");
    expect(link.textContent).toBe("Everest");
    expect(link.nextElementSibling?.textContent).toBe("Chat");
    expect(link.parentElement?.textContent).not.toContain("GRE-296");
  });

  it("keeps words someone wrote for the link", () => {
    const link = render("See [the header task](/issues/GRE-4101).", "title", { "GRE-4101": TASK });
    expect(link.hasAttribute("data-task-reference")).toBe(false);
    // The status glyph's hidden label comes first; the link text is unchanged.
    expect(link.textContent?.endsWith("the header task")).toBe(true);
    expect(link.textContent).not.toContain("Pick the new board header");
  });

  it("keeps the number as the link text until the task is known", () => {
    const link = render("Logged as GRE-4101.", "title", {});
    expect(link.hasAttribute("data-task-reference")).toBe(false);
    expect(link.textContent).toBe("GRE-4101");
  });

  it("keeps the number outside Messages", () => {
    const link = render("Logged as GRE-4101.", "id", { "GRE-4101": TASK });
    expect(link.hasAttribute("data-task-reference")).toBe(false);
    expect(link.textContent?.endsWith("GRE-4101")).toBe(true);
    expect(link.textContent).not.toContain("Pick the new board header");
  });
});
