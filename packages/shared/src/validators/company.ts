import { z } from "zod";
import {
  COMPANY_STATUSES,
  ISSUE_THREAD_INTERACTION_KINDS,
  ISSUE_THREAD_INTERACTION_RESOLVER_POLICIES,
  type IssueThreadInteractionKind,
} from "../constants.js";
import { objectWithoutDefaults } from "./partial.js";

const logoAssetIdSchema = z.string().guid().nullable().optional();
const feedbackDataSharingTermsVersionSchema = z.string().min(1).nullable().optional();

const interactionResolverKindGovernanceSchema = z.object({
  defaultPolicy: z.enum(ISSUE_THREAD_INTERACTION_RESOLVER_POLICIES).optional(),
  cap: z.enum(ISSUE_THREAD_INTERACTION_RESOLVER_POLICIES).optional(),
}).strict();

// One optional entry per interaction kind, built from the constant so a new
// kind is accepted here as soon as it is added (GRE-2255).
export const interactionResolverGovernanceSchema = z.object(
  Object.fromEntries(
    ISSUE_THREAD_INTERACTION_KINDS.map((kind) => [kind, interactionResolverKindGovernanceSchema.optional()]),
  ) as Record<IssueThreadInteractionKind, z.ZodOptional<typeof interactionResolverKindGovernanceSchema>>,
).strict().default({});

export const createCompanySchema = z.object({
  name: z.string().min(1),
  description: z.string().optional().nullable(),
  budgetMonthlyCents: z.number().int().nonnegative().optional().default(0),
  defaultResponsibleUserId: z.string().min(1).nullable().optional(),
});

export type CreateCompany = z.infer<typeof createCompanySchema>;

export const updateCompanySchema = objectWithoutDefaults(
  createCompanySchema
    .partial()
    .extend({
      status: z.enum(COMPANY_STATUSES).optional(),
      spentMonthlyCents: z.number().int().nonnegative().optional(),
      requireBoardApprovalForNewAgents: z.boolean().optional(),
      interactionResolverGovernance: interactionResolverGovernanceSchema.optional(),
      feedbackDataSharingEnabled: z.boolean().optional(),
      feedbackDataSharingConsentAt: z.coerce.date().nullable().optional(),
      feedbackDataSharingConsentByUserId: z.string().min(1).nullable().optional(),
      feedbackDataSharingTermsVersion: feedbackDataSharingTermsVersionSchema,
      logoAssetId: logoAssetIdSchema,
      /** The agent a new chat opens with; null goes back to the lead agent. */
      defaultChatAgentId: z.string().guid().nullable().optional(),
      /** Owners and admins may read, not write, other people's agent chats. */
      agentChatOversight: z.boolean().optional(),
      /** Hourly wage in cents used to value agent hours; null clears it. */
      minimumWageHourlyCents: z.number().int().nonnegative().max(100_000_000).nullable().optional(),
    }),
);

export type UpdateCompany = z.infer<typeof updateCompanySchema>;

export const updateCompanyBrandingSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    logoAssetId: logoAssetIdSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined
      || value.description !== undefined
      || value.logoAssetId !== undefined,
    "At least one branding field must be provided",
  );

export type UpdateCompanyBranding = z.infer<typeof updateCompanyBrandingSchema>;

/** GRE-1364: pause a company. The reason is recorded on the activity log. */
export const pauseCompanySchema = z
  .object({
    reason: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .strict();

export type PauseCompany = z.infer<typeof pauseCompanySchema>;

/** GRE-1364: resume is a deliberate act; it names the operator and gives a reason. */
export const resumeCompanySchema = z
  .object({
    operator: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();

export type ResumeCompany = z.infer<typeof resumeCompanySchema>;
