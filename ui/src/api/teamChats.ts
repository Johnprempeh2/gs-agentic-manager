import type { AddTeamChatMembers, CreateTeamChat, CreateTeamChatPoll, IssueComment, TeamChatOpenItems, TeamChatPoll, TeamChatReactionSummary, TeamChatSummary } from "@greatstone/shared";
import { api } from "./client";

export const teamChatsApi = {
  list: (companyId: string) => api.get<TeamChatSummary[]>(`/companies/${companyId}/team-chats`),
  get: (chatId: string) => api.get<TeamChatSummary>(`/team-chats/${chatId}`),
  createGroup: (companyId: string, data: Pick<CreateTeamChat, "title"> & Partial<AddTeamChatMembers>) =>
    api.post<TeamChatSummary>(`/companies/${companyId}/team-chats`, data),
  openDirect: (companyId: string, userId: string) =>
    api.post<TeamChatSummary>(`/companies/${companyId}/team-chats/direct`, { userId }),
  addMembers: (chatId: string, data: Partial<AddTeamChatMembers>) =>
    api.post<TeamChatSummary>(`/team-chats/${chatId}/members`, data),
  setMuted: (chatId: string, muted: boolean) => api.put<TeamChatSummary>(`/team-chats/${chatId}/mute`, { muted }),
  setListening: (chatId: string, agentId: string, listening: boolean) =>
    api.put<TeamChatSummary>(`/team-chats/${chatId}/agents/${agentId}/listening`, { listening }),
  reactions: (chatId: string) => api.get<TeamChatReactionSummary[]>(`/team-chats/${chatId}/reactions`),
  react: (chatId: string, commentId: string, emoji: string) =>
    api.put<TeamChatReactionSummary[]>(`/team-chats/${chatId}/messages/${commentId}/reactions`, { emoji }),
  openItems: (chatId: string) => api.get<TeamChatOpenItems>(`/team-chats/${chatId}/open-items`),
  pin: (chatId: string, commentId: string, pinned: boolean) =>
    api.put<TeamChatOpenItems>(`/team-chats/${chatId}/messages/${commentId}/pin`, { pinned }),
  polls: (chatId: string) => api.get<TeamChatPoll[]>(`/team-chats/${chatId}/polls`),
  createPoll: (chatId: string, poll: CreateTeamChatPoll) => api.post<IssueComment>(`/team-chats/${chatId}/polls`, poll),
  vote: (chatId: string, commentId: string, optionIds: string[]) =>
    api.put<TeamChatPoll[]>(`/team-chats/${chatId}/polls/${commentId}/vote`, { optionIds }),
  removeMember: (chatId: string, type: "user" | "agent", principalId: string) =>
    api.delete<TeamChatSummary>(`/team-chats/${chatId}/members/${type}/${encodeURIComponent(principalId)}`),
};
