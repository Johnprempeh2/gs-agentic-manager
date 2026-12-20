import { createContext, useContext, type ReactNode } from "react";

/**
 * How a bare task reference ("GRE-1234") in markdown reads (GRE-9168).
 * `id` keeps the number as the link text (task pages, documents, where the
 * number is the working label). `title` is for Messages: the task's heading
 * on one line with the number small beside it, and a chat named by its agent.
 */
export type TaskReferenceStyle = "id" | "title";

const TaskReferenceStyleContext = createContext<TaskReferenceStyle>("id");

export function TaskReferenceStyleProvider({ style, children }: { style: TaskReferenceStyle; children: ReactNode }) {
  return <TaskReferenceStyleContext.Provider value={style}>{children}</TaskReferenceStyleContext.Provider>;
}

export function useTaskReferenceStyle(): TaskReferenceStyle {
  return useContext(TaskReferenceStyleContext);
}
