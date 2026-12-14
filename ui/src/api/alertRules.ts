import { api } from "./client";
import type { AlertRuleSummary, CreateAlertRule, UpdateAlertRule } from "@greatstone/shared";

const base = (companyId: string) => `/companies/${companyId}/alert-rules`;

export const alertRulesApi = {
  list: (companyId: string) => api.get<AlertRuleSummary[]>(base(companyId)),
  create: (companyId: string, input: CreateAlertRule) => api.post<AlertRuleSummary>(base(companyId), input),
  update: (companyId: string, id: string, input: UpdateAlertRule) =>
    api.patch<AlertRuleSummary>(`${base(companyId)}/${id}`, input),
  remove: (companyId: string, id: string) => api.delete<{ ok: true }>(`${base(companyId)}/${id}`),
};
