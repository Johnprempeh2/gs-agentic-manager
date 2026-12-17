/**
 * A chat with an agent belongs to one person, and its title names them, so
 * nobody mistakes someone else's chat for their own (GRE-8949): "Ben's chat
 * with Everest" for everyone else, "Your chat with Everest" for Ben.
 */

/** The single-operator board of a local install: one person, so no name. */
const LOCAL_BOARD_USER_ID = "local-board";

/** The stored title of a person's chat with an agent. */
export function personalChatTitle(
  owner: { id: string; name?: string | null } | null | undefined,
  agentName: string,
): string {
  const first = owner && owner.id !== LOCAL_BOARD_USER_ID ? owner.name?.trim().split(/\s+/)[0] : "";
  return first ? `${first}'s chat with ${agentName}` : `Chat with ${agentName}`;
}

const STORED_TITLE = /^(?:.+'s )?chat with (.+)$/i;

/**
 * The title as this viewer should read it: the owner sees "Your chat with
 * Everest". Other titles, and chats the owner renamed, show as stored.
 */
export function personalChatTitleForViewer(
  issue: { title: string; conversationAgentId?: string | null; conversationUserId?: string | null },
  viewerUserId: string | null | undefined,
): string {
  if (!issue.conversationAgentId || !viewerUserId || issue.conversationUserId !== viewerUserId) return issue.title;
  const match = STORED_TITLE.exec(issue.title);
  return match ? `Your chat with ${match[1]}` : issue.title;
}
