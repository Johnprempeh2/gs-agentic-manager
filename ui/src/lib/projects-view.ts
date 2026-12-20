import { formatNumber } from "./utils";

/**
 * Projects page layout (GRE-9253). "tiles" is the default; the choice is
 * remembered per browser in localStorage, always inside try/catch so a
 * blocked storage (private mode, quota) never breaks the page.
 */
export type ProjectsView = "tiles" | "list";

export const PROJECTS_VIEW_STORAGE_KEY = "gsam.projects.view";

export function readProjectsView(): ProjectsView {
  try {
    const stored = window.localStorage.getItem(PROJECTS_VIEW_STORAGE_KEY);
    return stored === "list" ? "list" : "tiles";
  } catch {
    return "tiles";
  }
}

export function writeProjectsView(view: ProjectsView) {
  try {
    window.localStorage.setItem(PROJECTS_VIEW_STORAGE_KEY, view);
  } catch {
    // Storage blocked: the choice lives for this page view only.
  }
}

/**
 * "4 open" when the list says how many tasks are finished, "12 tasks" when it
 * only gives the total, and "No tasks yet" for an empty project.
 */
export function projectOpenTasksLabel(project: { taskCount?: number; doneTaskCount?: number }): string {
  const total = Math.max(0, project.taskCount ?? 0);
  if (total === 0) return "No tasks yet";
  if (project.doneTaskCount === undefined) return `${formatNumber(total)} ${total === 1 ? "task" : "tasks"}`;
  const open = Math.max(0, total - Math.min(total, Math.max(0, project.doneTaskCount)));
  if (open === 0) return "All done";
  return `${formatNumber(open)} open`;
}
