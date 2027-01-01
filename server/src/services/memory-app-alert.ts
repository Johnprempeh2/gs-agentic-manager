import { and, asc, eq, ne } from "drizzle-orm";
import type { Db } from "@greatstone/db";
import { agents } from "@greatstone/db";
import { MEMORY_CONNECTION_APP_LABEL, type MemoryConnectionApp } from "@greatstone/shared";
import { logger } from "../middleware/logger.js";
import { agentMessageService } from "./agent-messages.js";

/**
 * When an app signs in to memory through the public address, the person who
 * pressed Allow hears about it from the company's chief executive agent, with
 * where to cut it off (John, 1 Jan 2027). Best effort: a failed message never
 * fails the sign-in, and it is logged.
 */
export function newMemoryAppMessage(input: { app: MemoryConnectionApp; clientName: string | null; expiresAt: Date }) {
  const label = MEMORY_CONNECTION_APP_LABEL[input.app] ?? "An app";
  const named = input.clientName && input.clientName !== label ? ` (${input.clientName})` : "";
  const until = input.expiresAt.toISOString().slice(0, 10);
  return [
    `${label}${named} just signed in to company memory. It can read and propose memory as you until ${until}, and nothing else.`,
    "If that wasn't you, open Memory, then Claude and ChatGPT, and press Disconnect. It stops at once.",
  ].join("\n");
}

export async function sendNewMemoryAppAlert(
  db: Db,
  input: { companyId: string; userId: string; app: MemoryConnectionApp; clientName: string | null; expiresAt: Date; keyId: string },
) {
  try {
    const [executive] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.companyId, input.companyId), eq(agents.role, "ceo"), ne(agents.status, "terminated")))
      .orderBy(asc(agents.createdAt))
      .limit(1);
    if (!executive) {
      logger.warn({ companyId: input.companyId, keyId: input.keyId }, "no chief executive agent to tell the person a memory app signed in");
      return false;
    }
    await agentMessageService(db).send(input.companyId, executive.id, {
      userId: input.userId,
      body: newMemoryAppMessage(input),
      priority: "urgent",
      subjectKey: `memory-app-sign-in:${input.keyId}`,
    });
    return true;
  } catch (err) {
    logger.warn({ err, companyId: input.companyId, keyId: input.keyId }, "could not tell the person a memory app signed in");
    return false;
  }
}
