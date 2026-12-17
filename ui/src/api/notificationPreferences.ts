import type { DailyBrief, MorningSummary, NotificationPreferences, UpdateNotificationPreferences } from "@greatstone/shared";
import { api } from "./client";

/** The signed-in person's notification choices for one company. */
export const notificationPreferencesApi = {
  get: (companyId: string) => api.get<NotificationPreferences>(`/companies/${companyId}/notification-preferences`),
  update: (companyId: string, patch: UpdateNotificationPreferences) =>
    api.patch<NotificationPreferences>(`/companies/${companyId}/notification-preferences`, patch),
};

/** The signed-in person's morning summary: what needs them, what got done, what is stuck. */
export const morningSummaryApi = {
  get: (companyId: string, window: "24h" | "day" = "24h") =>
    api.get<MorningSummary>(`/companies/${companyId}/morning-summary${window === "day" ? "?window=day" : ""}`),
};

/** The daily brief on the phone: opening records "last opened"; dismissing hides it until tomorrow. */
export const dailyBriefApi = {
  open: (companyId: string) => api.post<DailyBrief>(`/companies/${companyId}/daily-brief/open`, {}),
  dismiss: (companyId: string) => api.post<{ dismissedOn: string }>(`/companies/${companyId}/daily-brief/dismiss`, {}),
};
