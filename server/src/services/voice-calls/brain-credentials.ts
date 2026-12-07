import type { Db } from "@greatstone/db";
import { aiConnectionBindingSchema, type AiConnectionBinding } from "@greatstone/shared";
import { unprocessable } from "../../errors.js";
import { agentAiAccessRoute, resolveAiAccessRouteBinding } from "../ai-access-route.js";
import { prepareManagedAiRuntime } from "../ai-connection-runtime.js";

/**
 * Which AI account a voice call's brain runs on: the same one the agent uses
 * for its normal work, picked for the person on the call (their own default,
 * else the company's shared account). That makes a client's install work on
 * whatever they already set up: a Claude subscription or a Claude API key.
 * An agent with no managed account uses this machine's own Claude sign-in.
 */

export interface BrainCredentials {
  /** Env for the Claude Code child, or null to use this machine's sign-in. */
  env: NodeJS.ProcessEnv | null;
  cleanup: (() => Promise<void>) | null;
  accountLabel: string;
}

export async function resolveAgentBinding(
  db: Db,
  agent: { companyId: string; runtimeConfig: Record<string, unknown> | null },
  userId: string,
): Promise<AiConnectionBinding | null> {
  const route = agentAiAccessRoute(agent);
  if (route) return resolveAiAccessRouteBinding(db, { companyId: agent.companyId, responsibleUserId: userId, route });
  const raw = agent.runtimeConfig?.aiConnection;
  return raw ? aiConnectionBindingSchema.parse(raw) : null;
}

export async function brainCredentialsForCall(
  db: Db,
  input: {
    agent: { id: string; name: string; companyId: string; adapterType: string; runtimeConfig: Record<string, unknown> | null };
    userId: string;
    model: string;
  },
): Promise<BrainCredentials> {
  const binding = await resolveAgentBinding(db, input.agent, input.userId);
  if (!binding) return { env: null, cleanup: null, accountLabel: "this machine's Claude sign-in" };
  if (binding.provider !== "anthropic") {
    throw unprocessable(
      `${input.agent.name} runs on a ${binding.provider} account. Voice calls use a Claude account for now: connect one in Apps, or ask for ChatGPT voice support.`,
      { code: "voice_call_provider_unsupported" },
    );
  }
  const managed = await prepareManagedAiRuntime(db, {
    companyId: input.agent.companyId,
    agentId: input.agent.id,
    responsibleUserId: input.userId,
    adapterType: input.agent.adapterType,
    binding,
    config: { env: {}, model: input.model },
  });
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries((managed.config.env ?? {}) as Record<string, unknown>)) {
    if (typeof value === "string") env[key] = value;
  }
  return {
    env,
    cleanup: async () => {
      await managed.cleanup();
    },
    accountLabel: `${managed.accountName} (${managed.attribution.method === "subscription" ? "subscription" : "API key"})`,
  };
}
