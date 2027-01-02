import type {
  Project,
  ProjectAccess,
  UpdateProjectAccess,
  ProjectTree,
  ProjectRepositoryOptions,
  ProjectGitAuthorization,
  ProjectWorkspace,
  ProjectWorkspaceCheckoutHead,
  WorkspaceOperation,
  WorkspaceRuntimeControlTarget,
} from "@greatstone/shared";
import { api } from "./client";
import { sanitizeWorkspaceRuntimeControlTarget } from "./workspace-runtime-control";

function withCompanyScope(path: string, companyId?: string) {
  if (!companyId) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}companyId=${encodeURIComponent(companyId)}`;
}

function projectPath(id: string, companyId?: string, suffix = "") {
  return withCompanyScope(`/projects/${encodeURIComponent(id)}${suffix}`, companyId);
}

export const projectsApi = {
  /** Who can see the project (restricted projects, 2 Jan 2027). */
  access: (id: string, companyId: string) => api.get<ProjectAccess>(projectPath(id, companyId, "/access")),
  setAccess: (id: string, companyId: string, data: UpdateProjectAccess) =>
    api.put<ProjectAccess>(projectPath(id, companyId, "/access"), data),
  gitAuthorization: (id: string, companyId: string) =>
    api.get<ProjectGitAuthorization>(projectPath(id, companyId, "/git-authorization")),
  setGitAuthorization: (id: string, companyId: string, grantId: string | null) =>
    api.put<ProjectGitAuthorization>(projectPath(id, companyId, "/git-authorization"), { grantId }),
  repositoryOptions: (companyId: string) => api.get<ProjectRepositoryOptions>(`/companies/${companyId}/project-repositories`),
  setRepositories: (id: string, repositoryIds: string[]) => api.put<Project>(projectPath(id, undefined, "/repositories"), { repositoryIds }),
  list: (companyId: string, opts: { includeArchived?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (opts.includeArchived) params.set("includeArchived", "true");
    const query = params.toString();
    return api.get<Project[]>("/companies/" + encodeURIComponent(companyId) + "/projects" + (query ? "?" + query : ""));
  },
  get: (id: string, companyId?: string) => api.get<Project>(projectPath(id, companyId)),
  /** The project tree; `finished` sends finished work too. */
  getTree: (id: string, finished = false) =>
    api.get<ProjectTree>(projectPath(id, undefined, `/tree${finished ? "?finished=1" : ""}`)),
  /** Ask the project lead to place the unsorted tasks. */
  tidy: (id: string) => api.post<{ status: "created"; taskId: string; agentId: string }>(projectPath(id, undefined, "/tidy"), {}),
  create: (companyId: string, data: Record<string, unknown>) =>
    api.post<Project>(`/companies/${companyId}/projects`, data),
  update: (id: string, data: Record<string, unknown>, companyId?: string) =>
    api.patch<Project>(projectPath(id, companyId), data),
  listWorkspaces: (projectId: string, companyId?: string) =>
    api.get<ProjectWorkspace[]>(projectPath(projectId, companyId, "/workspaces")),
  createWorkspace: (projectId: string, data: Record<string, unknown>, companyId?: string) =>
    api.post<ProjectWorkspace>(projectPath(projectId, companyId, "/workspaces"), data),
  updateWorkspace: (projectId: string, workspaceId: string, data: Record<string, unknown>, companyId?: string) =>
    api.patch<ProjectWorkspace>(
      projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}`),
      data,
    ),
  checkoutHead: (projectId: string, workspaceId: string, companyId?: string) =>
    api.get<ProjectWorkspaceCheckoutHead>(
      projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}/checkout-head`),
    ),
  updatePreview: (projectId: string, workspaceId: string, companyId?: string) =>
    api.post<{ workspace: ProjectWorkspace }>(
      projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}/preview-update`),
      {},
    ),
  setPreviewAutoUpdate: (projectId: string, workspaceId: string, enabled: boolean, companyId?: string) =>
    api.patch<{ workspace: ProjectWorkspace }>(
      projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}/preview-auto-update`),
      { enabled },
    ),
  controlWorkspaceRuntimeServices: (
    projectId: string,
    workspaceId: string,
    action: "start" | "stop" | "restart",
    companyId?: string,
    target: WorkspaceRuntimeControlTarget = {},
  ) =>
    api.post<{ workspace: ProjectWorkspace; operation: WorkspaceOperation }>(
      projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}/runtime-services/${action}`),
      sanitizeWorkspaceRuntimeControlTarget(target),
    ),
  controlWorkspaceCommands: (
    projectId: string,
    workspaceId: string,
    action: "start" | "stop" | "restart" | "run",
    companyId?: string,
    target: WorkspaceRuntimeControlTarget = {},
  ) =>
    api.post<{ workspace: ProjectWorkspace; operation: WorkspaceOperation }>(
      projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}/runtime-commands/${action}`),
      sanitizeWorkspaceRuntimeControlTarget(target),
    ),
  removeWorkspace: (projectId: string, workspaceId: string, companyId?: string) =>
    api.delete<ProjectWorkspace>(projectPath(projectId, companyId, `/workspaces/${encodeURIComponent(workspaceId)}`)),
  remove: (id: string, companyId?: string) => api.delete<Project>(projectPath(id, companyId)),
};
