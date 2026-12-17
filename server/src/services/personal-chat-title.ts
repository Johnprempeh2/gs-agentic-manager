import { eq } from "drizzle-orm";
import { authUsers, type Db } from "@greatstone/db";
import { personalChatTitle } from "@greatstone/shared";

type Reader = Pick<Db, "select">;

/** The title a new chat with an agent opens with: "Ben's chat with Everest" (GRE-8949). */
export async function personalChatTitleFor(db: Reader, userId: string, agentName: string): Promise<string> {
  const [owner] = await db
    .select({ id: authUsers.id, name: authUsers.name })
    .from(authUsers)
    .where(eq(authUsers.id, userId));
  return personalChatTitle(owner ?? null, agentName);
}
