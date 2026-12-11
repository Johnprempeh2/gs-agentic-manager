import { z } from "zod";
import { APPROVAL_TYPES } from "../constants.js";
import { multilineTextSchema } from "./text.js";

export const createApprovalSchema = z.object({
  // Only the server opens a permission_grant item, from a real refusal (GRE-601). A mission_plan
  // comes only from POST /agents/me/missions, which checks the plan.
  type: z.enum(APPROVAL_TYPES).exclude(["permission_grant", "mission_plan"]),
  requestedByAgentId: z.string().guid().optional().nullable(),
  payload: z.record(z.string(), z.unknown()),
  issueIds: z.array(z.string().guid()).optional(),
});

export type CreateApproval = z.infer<typeof createApprovalSchema>;

export const resolveApprovalSchema = z.object({
  decisionNote: multilineTextSchema.optional().nullable(),
});

export type ResolveApproval = z.infer<typeof resolveApprovalSchema>;

export const requestApprovalRevisionSchema = z.object({
  decisionNote: multilineTextSchema.optional().nullable(),
});

export type RequestApprovalRevision = z.infer<typeof requestApprovalRevisionSchema>;

export const resubmitApprovalSchema = z.object({
  payload: z.record(z.string(), z.unknown()).optional(),
});

export type ResubmitApproval = z.infer<typeof resubmitApprovalSchema>;

export const addApprovalCommentSchema = z.object({
  body: multilineTextSchema.pipe(z.string().min(1)),
});

export type AddApprovalComment = z.infer<typeof addApprovalCommentSchema>;

/** "Escalate to owner" on an approval, a review or a task: a short, required note. */
export const escalateToOwnerSchema = z.object({
  note: z.string().trim().min(3, "Say in a few words why").max(1000),
});

export type EscalateToOwner = z.infer<typeof escalateToOwnerSchema>;
