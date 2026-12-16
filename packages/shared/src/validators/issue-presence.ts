import { z } from "zod";

export const setIssueTypingSchema = z.object({ typing: z.boolean() }).strict();

export type SetIssueTyping = z.infer<typeof setIssueTypingSchema>;
