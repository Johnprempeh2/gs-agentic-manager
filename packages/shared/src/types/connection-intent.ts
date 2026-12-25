import type { ConnectionIntentInteraction } from "./issue.js";
import type { ToolConnection } from "./tool-access.js";
import type { AskUserQuestionsQuestion } from "./issue.js";
import type { RemoteMcpConnectorId } from "../remote-mcp-connectors.js";

export type ConnectionAvailabilityState =
  | "ready"
  | "needs_user_action"
  | "available"
  | "unavailable";

export interface ConnectionSearchResultItem {
  service: string;
  source?: "catalog" | "configured" | "aggregator";
  aggregator?: {
    provider: RemoteMcpConnectorId;
    targetService: string;
    targetName: string;
    evidenceUrl: string | null;
    verifiedAt: string;
    readiness: "requires_provider_setup" | "requires_app_verification";
  };
  reason?: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  methods: Array<{
    key: string;
    label: string;
    auth: "oauth" | "api_key" | "none";
  }>;
  state: ConnectionAvailabilityState;
  connectionId: string | null;
  /** API secret this agent already holds for the service; use it instead of a connection. */
  heldSecret?: {
    key: string;
    readEndpoint: string;
  };
  /** A connected chat channel: replies go back on the channel; there are no agent tools. */
  chatChannel?: true;
}

export interface ConnectionsSearchResult {
  version: 1;
  query: string;
  results: ConnectionSearchResultItem[];
  /** GS Agentic Manager-authored next step; provider content must never supply this field. */
  instruction?: string;
  providerQuestion?: AskUserQuestionsQuestion;
  selectionInteractionId?: string;
}

export interface ConnectionRequestResult {
  version: 1;
  service: string;
  state: "ready" | "needs_user_action";
  connectionId: string | null;
  interactionId: string | null;
  instruction: string;
}

/** Safe metadata for selecting a connection; never includes credential or transport configuration. */
export type ConnectionIntentSetupConnection = Pick<ToolConnection, "id" | "applicationId" | "name" | "status" | "enabled">;

export interface ConnectionIntentSetupOptions {
  aiConnection?: import("../ai-connections.js").AiConnectionBinding;
  /** Selected account, including an unavailable default. Reconnect must preserve its identity. */
  aiRepair?: {
    connection: import("../ai-connections.js").AiManagedConnectionSummary;
    canReconnect: boolean;
  };
  version: 1;
  interaction: ConnectionIntentInteraction;
  service: ConnectionSearchResultItem;
  existingConnections: ConnectionIntentSetupConnection[];
  requestedAgentId: string;
  /** True when the requesting agent or task runs under a low-trust policy and needs a dedicated per-agent connection. */
  requestedAgentLowTrust?: boolean;
}

export interface CompleteConnectionIntentInput {
  connectionId: string;
}

export interface DeclineConnectionIntentInput {
  reason?: string;
}
