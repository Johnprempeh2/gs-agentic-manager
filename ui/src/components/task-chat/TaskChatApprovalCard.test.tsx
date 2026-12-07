// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval } from "@greatstone/shared";
import { approvalsApi } from "@/api/approvals";
import { TaskChatApprovalCard } from "./TaskChatApprovalCard";

vi.mock("@/api/approvals", () => ({ approvalsApi: { get: vi.fn(), approve: vi.fn(), reject: vi.fn() } }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("@/lib/router", () => ({ Link: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) => <a href={to} className={className}>{children}</a> }));

const pending: Approval = {
  id: "approval-1", companyId: "company-1", type: "hire_agent" as Approval["type"], requestedByAgentId: null, requestedByUserId: null,
  status: "pending", payload: { name: "Sales assistant" }, decisionNote: null, decidedByUserId: null, decidedAt: null,
  createdAt: new Date("2026-12-07T08:00:00Z"), updatedAt: new Date("2026-12-07T08:00:00Z"),
};

let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
const buttons = () => [...container.querySelectorAll("button")].map((node) => node.textContent?.trim());

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><TaskChatApprovalCard approvalId="approval-1" /></QueryClientProvider>);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe("TaskChatApprovalCard", () => {
  it("lets the person approve from the chat and then shows it as approved", async () => {
    vi.mocked(approvalsApi.get).mockResolvedValue(pending);
    vi.mocked(approvalsApi.approve).mockResolvedValue({ ...pending, status: "approved" });
    await render();
    expect(buttons()).toEqual(expect.arrayContaining(["Approve", "Reject"]));
    const approve = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === "Approve")!;
    await act(async () => { approve.click(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(approvalsApi.approve).toHaveBeenCalledWith("approval-1");
    expect(buttons()).not.toContain("Approve");
    expect(container.querySelector("[data-testid='task-chat-approval']")?.textContent).toContain("Approved");
  });

  it("shows a decided approval without buttons", async () => {
    vi.mocked(approvalsApi.get).mockResolvedValue({ ...pending, status: "rejected" });
    await render();
    expect(buttons()).not.toContain("Approve");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/approvals/approval-1");
  });
});
