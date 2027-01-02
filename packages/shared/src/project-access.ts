import { z } from "zod";

/**
 * Who can see a project. "everyone" is every member of the company (the
 * default). "restricted" is only the people and member teams on its access
 * list, plus company owners and admins, who always see every project.
 */
export const PROJECT_ACCESS_MODES = ["everyone", "restricted"] as const;
export type ProjectAccessMode = (typeof PROJECT_ACCESS_MODES)[number];

export interface ProjectAccessEntry {
  principalType: "user" | "team";
  principalId: string;
  name: string | null;
  /** For a team, how many people it has; null for a person. */
  memberCount: number | null;
}

export interface ProjectAccess {
  projectId: string;
  mode: ProjectAccessMode;
  entries: ProjectAccessEntry[];
  /** Company owners and admins may change who can see a project. */
  canManage: boolean;
}

export const updateProjectAccessSchema = z.object({
  mode: z.enum(PROJECT_ACCESS_MODES),
  userIds: z.array(z.string().trim().min(1).max(500)).max(1000).default([]),
  teamIds: z.array(z.string().uuid()).max(200).default([]),
}).strict();
export type UpdateProjectAccess = z.infer<typeof updateProjectAccessSchema>;
