// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectAccessSettings } from "./ProjectAccessSettings";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const projectsApi = vi.hoisted(() => ({ access: vi.fn(), setAccess: vi.fn() }));
const accessApi = vi.hoisted(() => ({ listMembers: vi.fn() }));
const memberTeamsApi = vi.hoisted(() => ({ list: vi.fn() }));
const agentsApi = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/api/agents", () => ({ agentsApi }));
vi.mock("@/api/projects", () => ({ projectsApi }));
vi.mock("@/api/access", () => ({ accessApi }));
vi.mock("@/api/memberTeams", () => ({ memberTeamsApi }));

describe("ProjectAccessSettings", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    accessApi.listMembers.mockResolvedValue({
      members: [
        { principalId: "owner-1", status: "active", membershipRole: "owner", user: { name: "John" } },
        { principalId: "ben-1", status: "active", membershipRole: "operator", user: { name: "Ben" } },
      ],
      access: {},
    });
    memberTeamsApi.list.mockResolvedValue([{ id: "team-1", name: "Deal team", memberUserIds: ["ben-1"] }]);
    agentsApi.list.mockResolvedValue([{ id: "agent-1", name: "Everest", status: "idle" }]);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    vi.clearAllMocks();
  });

  async function render() {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <ProjectAccessSettings companyId="company-1" projectId="project-1" />
    </QueryClientProvider>));
    for (let i = 0; i < 3; i += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }
  }

  it("shows a read-only note to people who cannot manage access", async () => {
    projectsApi.access.mockResolvedValue({ projectId: "project-1", mode: "restricted", entries: [], canManage: false });
    await render();
    expect(container.textContent).toContain("This project is restricted");
    expect(container.querySelector("input[type=radio]")).toBeNull();
    expect(accessApi.listMembers).not.toHaveBeenCalled();
  });

  it("lets leadership restrict a project to a team, a person and an agent, leaving owners and admins out of the list", async () => {
    projectsApi.access.mockResolvedValue({ projectId: "project-1", mode: "everyone", entries: [], canManage: true });
    projectsApi.setAccess.mockImplementation(async (_id, _company, data) => ({ projectId: "project-1", mode: data.mode, entries: [], canManage: true }));
    await render();
    const restricted = [...container.querySelectorAll<HTMLInputElement>("input[type=radio]")][1]!;
    await act(async () => restricted.click());
    for (let i = 0; i < 3; i += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }
    expect(container.textContent).toContain("Deal team");
    expect(container.textContent).toContain("Ben");
    expect(container.textContent).not.toContain("John");
    const boxes = [...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
    await act(async () => boxes.forEach((box) => box.click()));
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Save who can see this"))!;
    await act(async () => save.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(projectsApi.setAccess).toHaveBeenCalledWith("project-1", "company-1", { mode: "restricted", userIds: ["ben-1"], teamIds: ["team-1"], agentIds: ["agent-1"] });
  });
});
