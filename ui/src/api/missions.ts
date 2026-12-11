import type { MissionSummary, StandingOrderSummary } from "@greatstone/shared";
import { api } from "./client";

/** Missions (John, 11 Dec 2026): goals an agent runs for the signed-in person. */
export const missionsApi = {
  list: (companyId: string, opts: { all?: boolean } = {}) =>
    api.get<MissionSummary[]>(`/companies/${companyId}/missions${opts.all ? "?all=true" : ""}`),
  /** Things an agent does for the signed-in person on a schedule. */
  standingOrders: (companyId: string) =>
    api.get<StandingOrderSummary[]>(`/companies/${companyId}/standing-orders`),
};
