import { createContext, useContext } from "react";
import type { TaskChatMessageItem } from "./task-chat-model";

/** Set by the live thread: picks a message to reply to. Absent in previews and fixtures. */
export const TaskChatReplyContext = createContext<((item: TaskChatMessageItem) => void) | null>(null);

export function useTaskChatReply() {
  return useContext(TaskChatReplyContext);
}
