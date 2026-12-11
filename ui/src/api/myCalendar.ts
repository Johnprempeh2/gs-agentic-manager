import type { PersonCalendar } from "@greatstone/shared";
import { api } from "./client";

/** The signed-in person's linked calendar, for meeting briefs from the lead agent. */
export const myCalendarApi = {
  get: (companyId: string) => api.get<{ calendar: PersonCalendar | null }>(`/companies/${encodeURIComponent(companyId)}/my-calendar`),
  link: (companyId: string, body: { url: string; leadMinutes?: number }) =>
    api.put<{ calendar: PersonCalendar }>(`/companies/${encodeURIComponent(companyId)}/my-calendar`, body),
  unlink: (companyId: string) => api.delete<{ ok: boolean }>(`/companies/${encodeURIComponent(companyId)}/my-calendar`),
};
