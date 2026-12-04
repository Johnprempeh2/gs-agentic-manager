import type { CompanyAiAccessOverview, CreateMemberTeam, MemberTeam, UpdateMemberTeam } from "@greatstone/shared";
import { api } from "./client";

export const memberTeamsApi = {
  list: (companyId: string) => api.get<MemberTeam[]>(`/companies/${companyId}/member-teams`),
  create: (companyId: string, data: CreateMemberTeam) =>
    api.post<MemberTeam>(`/companies/${companyId}/member-teams`, data),
  update: (companyId: string, teamId: string, data: UpdateMemberTeam) =>
    api.patch<MemberTeam>(`/companies/${companyId}/member-teams/${teamId}`, data),
  remove: (companyId: string, teamId: string) =>
    api.delete<void>(`/companies/${companyId}/member-teams/${teamId}`),
  aiAccess: (companyId: string) => api.get<CompanyAiAccessOverview>(`/companies/${companyId}/ai-access`),
};

export const memberTeamQueryKeys = {
  aiAccess: (companyId: string) => ["member-teams", "ai-access", companyId] as const,
};
