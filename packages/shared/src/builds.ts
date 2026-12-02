import { z } from "zod";

// Builds (John, 30 Nov): a project or client holds builds, and a build holds
// tasks. A build is a task marked as one (a prototype, a demo or a portal),
// or a task that owns a prototype deliverable. Its tasks are its subtasks,
// so "Add task" on a build creates a subtask of the build's task.

export type BuildSource = "marked" | "prototype";

export interface Build {
  /** The build's own task. */
  issue: { id: string; identifier: string | null; title: string; status: string };
  project: { id: string; name: string } | null;
  /** A preview image: the newest site screenshot of a deliverable on the build's task, else the newest image saved on it. */
  previewImagePath: string | null;
  /** Latest live address: a prototype or preview link, else the latest pull request. Null when none is saved. */
  url: string | null;
  urlLabel: string | null;
  /** Marked as a build, or counted because it owns a prototype deliverable. */
  source: BuildSource;
  owner: { type: "agent" | "user"; id: string; name: string } | null;
  /** Subtasks of the build's task. */
  tasks: { total: number; open: number };
  /** Files, links and deliverables saved on the build's own task. */
  workProductCount: number;
  updatedAt: string;
}

export interface BuildsResponse {
  builds: Build[];
}

export const buildsQuerySchema = z.object({
  projectId: z.string().guid().optional(),
  organisationId: z.string().guid().optional(),
});
export type BuildsQuery = z.infer<typeof buildsQuerySchema>;

/** PUT /api/companies/:companyId/builds/:issueId */
export const setIssueBuildSchema = z.object({ build: z.boolean() }).strict();
export type SetIssueBuild = z.infer<typeof setIssueBuildSchema>;
