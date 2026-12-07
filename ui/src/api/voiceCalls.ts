import { api } from "./client";

export interface VoiceCallStatus {
  enabled: boolean;
  model: string | null;
  maxMinutes: number | null;
}

export interface VoiceCallTicket {
  clientSecret: string;
  expiresAt: number | null;
  model: string;
  maxMinutes: number;
  callsUrl: string;
  agentName: string;
}

export const voiceCallsApi = {
  status: (companyId: string) => api.get<VoiceCallStatus>(`/companies/${companyId}/voice-calls/status`),
  start: (companyId: string, agentId: string) =>
    api.post<VoiceCallTicket>(`/companies/${companyId}/voice-calls`, { agentId }),
};
