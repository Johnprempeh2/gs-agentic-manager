import type { ChatDetail, Issue } from "@greatstone/shared";
import { api } from "./client";

/** A chat by its own id (GRE-8959). Its messages still go through the issue APIs. */
export const chatsApi = {
  get: (chatId: string) => api.get<ChatDetail<Issue>>(`/chats/${encodeURIComponent(chatId)}`),
  /** Archive hides the chat from your list until a new message arrives; its cards stay open. */
  setArchived: (chatId: string, archived: boolean) =>
    api.patch<ChatDetail<Issue>>(`/chats/${encodeURIComponent(chatId)}`, { archived }),
};
