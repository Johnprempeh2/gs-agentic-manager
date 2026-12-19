import type { ChatPins } from "@greatstone/shared";
import { api } from "./client";

export const chatPinsApi = {
  mine: (companyId: string) => api.get<ChatPins>(`/companies/${companyId}/chat-pins/me`),
  set: (companyId: string, key: string, pinned: boolean) =>
    api.put<ChatPins>(`/companies/${companyId}/chat-pins/me`, { key, pinned }),
};
