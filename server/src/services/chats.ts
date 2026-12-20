import { eq } from "drizzle-orm";
import { chats, type Db } from "@greatstone/db";
import { personalChatTitleForViewer, type Chat, type ChatAccess } from "@greatstone/shared";

export type ChatRow = typeof chats.$inferSelect;

/**
 * A chat as its own record (GRE-8959, step 1 of the chat redesign on GRE-296).
 * Rows are added by migration 0445 and its `issues_sync_chat` trigger; the
 * chat's messages, cards and files still live on its issue.
 */
export function chatService(db: Db) {
  return {
    async getById(id: string): Promise<ChatRow | null> {
      const [row] = await db.select().from(chats).where(eq(chats.id, id));
      return row ?? null;
    },

    async getByIssueId(issueId: string): Promise<ChatRow | null> {
      const [row] = await db.select().from(chats).where(eq(chats.issueId, issueId));
      return row ?? null;
    },

    /** Archive hides the chat from its owner's list; its issue and cards are untouched. */
    async setArchived(id: string, archived: boolean): Promise<ChatRow> {
      const [row] = await db
        .update(chats)
        .set({ archivedAt: archived ? new Date() : null })
        .where(eq(chats.id, id))
        .returning();
      return row!;
    },
  };
}

/** The chat as this viewer sees it: "Your chat with Everest" for the owner. */
export function toChat(
  row: ChatRow,
  issue: { title: string },
  viewerUserId: string | null,
  access: ChatAccess,
): Chat {
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind,
    ownerUserId: row.ownerUserId,
    agentId: row.agentId,
    issueId: row.issueId,
    title: personalChatTitleForViewer(
      { title: issue.title, conversationAgentId: row.agentId, conversationUserId: row.ownerUserId },
      viewerUserId,
    ),
    access,
    createdAt: row.createdAt.toISOString(),
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}
