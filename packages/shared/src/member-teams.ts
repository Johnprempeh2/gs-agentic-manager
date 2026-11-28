import { z } from "zod";
import type { AiProvider } from "./ai-connections.js";

/** A named group of people in a company, used to share company AI accounts. */
export interface MemberTeam {
  id: string;
  companyId: string;
  name: string;
  memberUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

export const createMemberTeamSchema = z.object({
  name: z.string().trim().min(1).max(80),
  memberUserIds: z.array(z.string().trim().min(1).max(500)).max(1000).default([]),
}).strict();
export type CreateMemberTeam = z.infer<typeof createMemberTeamSchema>;

export const updateMemberTeamSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  memberUserIds: z.array(z.string().trim().min(1).max(500)).max(1000).optional(),
}).strict();
export type UpdateMemberTeam = z.infer<typeof updateMemberTeamSchema>;

/**
 * Where one member's agent runs get their AI account for a provider. Order of
 * precedence: their own default, then a company account shared with them by
 * name, then one shared with a team they are in, then one shared with everyone.
 */
export type MemberAiAccessSource = "personal" | "named" | "team" | "everyone" | "none";
export interface MemberAiAccessEntry {
  provider: AiProvider;
  source: MemberAiAccessSource;
  connectionId: string | null;
  accountName: string | null;
  /** The team that gives access, when the source is "team". */
  teamName: string | null;
  /** True when the account is permitted for some agents only, not all. */
  selectedAgentsOnly: boolean;
}
export interface MemberAiAccessRow {
  userId: string;
  name: string | null;
  email: string | null;
  teams: { id: string; name: string }[];
  access: MemberAiAccessEntry[];
}
export interface CompanyAiAccessOverview {
  members: MemberAiAccessRow[];
  teams: MemberTeam[];
}
