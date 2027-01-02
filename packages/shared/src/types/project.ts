import type { BudgetWindowKind, PauseReason, ProjectStatus } from "../constants.js";
import type {
  ProjectExecutionWorkspacePolicy,
  ProjectWorkspaceRuntimeConfig,
  WorkspaceRuntimeService,
} from "./workspace-runtime.js";
import type { AgentEnvConfig } from "./secrets.js";

export type ProjectWorkspaceSourceType = "local_path" | "git_repo" | "remote_managed" | "non_git_path";
export type ProjectWorkspaceVisibility = "default" | "advanced";

export interface ProjectGoalRef {
  id: string;
  title: string;
}

/**
 * Lightweight per-project budget summary surfaced on the projects list payload
 * (IA Phase 4 — PAP-60). Reflects the active `billed_cents` budget policy scoped
 * to the project, when one is set.
 */
export interface ProjectBudgetSummary {
  /** Budget limit in cents. */
  amountCents: number;
  windowKind: BudgetWindowKind;
}

export interface ProjectWorkspace {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  sourceType: ProjectWorkspaceSourceType;
  cwd: string | null;
  repoUrl: string | null;
  repoRef: string | null;
  defaultRef: string | null;
  visibility: ProjectWorkspaceVisibility;
  setupCommand: string | null;
  cleanupCommand: string | null;
  remoteProvider: string | null;
  remoteWorkspaceRef: string | null;
  sharedWorkspaceKey: string | null;
  metadata: Record<string, unknown> | null;
  runtimeConfig: ProjectWorkspaceRuntimeConfig | null;
  isPrimary: boolean;
  runtimeServices?: WorkspaceRuntimeService[];
  createdAt: Date;
  updatedAt: Date;
}

export type ProjectCodebaseOrigin = "local_folder" | "managed_checkout";

export interface ProjectCodebase {
  workspaceId: string | null;
  repoUrl: string | null;
  repoRef: string | null;
  defaultRef: string | null;
  repoName: string | null;
  localFolder: string | null;
  managedFolder: string;
  effectiveLocalFolder: string;
  origin: ProjectCodebaseOrigin;
}

/** What a project workspace checkout is on right now, for the Live preview card. */
export interface ProjectWorkspaceCheckoutHead {
  workspaceId: string;
  /** Null when the workspace has no local path or managed checkout yet. */
  branch: string | null;
  /** Short commit hash. */
  commit: string | null;
  commitSubject: string | null;
  committedAt: string | null;
}

export type ProjectWorkspacePreviewUpdateStatus = "updating" | "updated" | "up_to_date" | "skipped" | "failed";
export type ProjectWorkspacePreviewUpdateTrigger = "manual" | "auto";

/** Live preview "Update now" and auto-update state, kept in project workspace metadata. */
export interface ProjectWorkspacePreviewUpdateState {
  /** Pull new commits on the default branch and restart the preview by itself. Default on. */
  autoUpdate: boolean;
  /** Result of the last update attempt; null when none has run. */
  status: ProjectWorkspacePreviewUpdateStatus | null;
  trigger: ProjectWorkspacePreviewUpdateTrigger | null;
  /** Why an update was skipped or failed, in words a person can act on. */
  message: string | null;
  /** Short commit the checkout moved to on the last successful update. */
  commit: string | null;
  /** When the last successful update finished. */
  updatedAt: string | null;
  /** When an update was last tried or checked. */
  checkedAt: string | null;
}

export interface ProjectManagedByPlugin {
  id: string;
  pluginId: string;
  pluginKey: string;
  pluginDisplayName: string;
  resourceKind: "project";
  resourceKey: string;
  defaultsJson: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface Project {
  id: string;
  companyId: string;
  urlKey: string;
  /** @deprecated Use goalIds / goals instead */
  goalId: string | null;
  goalIds: string[];
  goals: ProjectGoalRef[];
  name: string;
  description: string | null;
  status: ProjectStatus;
  /** "restricted" projects are seen only by their access list plus owners and admins. */
  accessMode?: import("../project-access.js").ProjectAccessMode;
  leadAgentId: string | null;
  targetDate: string | null;
  color: string | null;
  icon: string | null;
  env: AgentEnvConfig | null;
  pauseReason: PauseReason | null;
  pausedAt: Date | null;
  executionWorkspacePolicy: ProjectExecutionWorkspacePolicy | null;
  codebase: ProjectCodebase;
  workspaces: ProjectWorkspace[];
  primaryWorkspace: ProjectWorkspace | null;
  managedByPlugin?: ProjectManagedByPlugin | null;
  /**
   * Number of tasks (issues) in the project. Populated by the projects list
   * endpoint (IA Phase 4 — PAP-60); omitted on single-project payloads.
   */
  taskCount?: number;
  /** Finished tasks in the project, alongside `taskCount` on the projects list. */
  doneTaskCount?: number;
  /**
   * Active budget for the project, when set. Populated by the projects list
   * endpoint (IA Phase 4 — PAP-60); omitted on single-project payloads.
   */
  budget?: ProjectBudgetSummary | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** GitHub identity is the provider's stable repository ID, never a credential. */
export interface ProjectRepository {
  id: string;
  fullName: string;
  url: string;
  private?: boolean;
  connections: string[];
}

export interface ProjectRepositoryOptions {
  repositories: ProjectRepository[];
  connectionCount: number;
  failedConnectionCount: number;
}

export interface ProjectGitAuthorization {
  grantId: string | null;
  authorizedByUserId: string | null;
  options: Array<{ grantId: string; connectionName: string; login: string }>;
}
