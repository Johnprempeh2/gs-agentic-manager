import { api } from "./client";
import type { Build, BuildsQuery, BuildsResponse } from "@greatstone/shared";

export type { Build } from "@greatstone/shared";

/** Builds (30 Nov): a project or client holds builds, and a build holds tasks (its subtasks). */
export const buildsApi = {
  list: (companyId: string, params: BuildsQuery = {}) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) search.set(key, String(value));
    const qs = search.toString();
    return api.get<BuildsResponse>(`/companies/${companyId}/builds${qs ? `?${qs}` : ""}`);
  },
  set: (companyId: string, issueId: string, build: boolean) =>
    api.put<{ build: boolean; changed: boolean }>(`/companies/${companyId}/builds/${issueId}`, { build }),
};

