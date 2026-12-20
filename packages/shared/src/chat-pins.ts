import { z } from "zod";

/**
 * A Messages row a person can pin (GRE-9170): `agent:<agentId>` for their chat
 * with an agent, `chat:<issueId>` for a direct message or a group.
 */
export const chatPinKeySchema = z.string().regex(/^(agent|chat):[0-9a-f-]{36}$/i);

export const setChatPinSchema = z.object({ key: chatPinKeySchema, pinned: z.boolean() });

export type SetChatPin = z.infer<typeof setChatPinSchema>;

/**
 * The reader's pins in one company, in the order Messages shows them. The
 * company's default chat agent is pinned until the reader unpins it.
 */
export interface ChatPins {
  pinnedKeys: string[];
  /** The default chat agent's key, pinned for everyone by default. */
  defaultKey: string | null;
}
