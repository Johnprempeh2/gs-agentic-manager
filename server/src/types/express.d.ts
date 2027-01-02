export {};

import type { AgentApiKeyScope } from "@greatstone/shared";

declare global {
  namespace Express {
    interface Request {
      actor: {
        type: "board" | "agent" | "none";
        userId?: string;
        userName?: string | null;
        userEmail?: string | null;
        agentId?: string;
        companyId?: string;
        companyIds?: string[];
        sessionId?: string | null;
        memberships?: Array<{
          companyId: string;
          membershipRole?: string | null;
          status?: string;
        }>;
        onBehalfOfMemberships?: Array<{
          companyId: string;
          membershipRole?: string | null;
          status?: string;
        }>;
        isInstanceAdmin?: boolean;
        /** Session actors only: whether this person has two-step sign-in on. */
        twoFactorEnabled?: boolean;
        keyId?: string;
        /**
         * Set when this user is an agent's browser QA log-in (GRE-2387). Such
         * an actor can never approve cards, publish, or move money.
         */
        qaLogin?: { loginId: string; companyId: string; agentId: string; expiresAt: string };
        keyScope?: AgentApiKeyScope;
        runId?: string;
        onBehalfOfUserId?: string | null;
        identityContextId?: string | null;
        source?: "local_implicit" | "session" | "board_key" | "agent_key" | "agent_jwt" | "cloud_tenant" | "cloud_control" | "none";
      };
      /**
       * Whether a person may see a restricted project (set by the
       * project-access middleware). Absent in unit tests that build a bare
       * request, where no project wall applies.
       */
      canSeeProject?: (companyId: string, projectId: string) => Promise<boolean>;
      /** Who this request sees restricted projects as; null means no wall. */
      projectViewer?: (companyId: string) => Promise<import("../services/project-access.js").ProjectViewer | null>;
    }
  }
}
