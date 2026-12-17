import { Eye } from "lucide-react";
import type { Issue } from "@greatstone/shared";

type ChatIssue = Pick<Issue, "id" | "title" | "conversationAgentId" | "conversationUserId">;

/**
 * True when this viewer is reading someone else's chat with an agent. Only
 * the owner may write there (GRE-8949); the server refuses anyone else.
 */
export function isReadingOthersChat(issue: ChatIssue, currentUserId: string | null | undefined): boolean {
  if (!issue.conversationAgentId || !issue.conversationUserId || !currentUserId) return false;
  // An unsent draft chat is always the viewer's own.
  if (issue.id.startsWith("chat:")) return false;
  return issue.conversationUserId !== currentUserId;
}

/** The owner's first name, from the member list or else the chat's title. */
export function chatOwnerFirstName(issue: ChatIssue, userLabelMap: ReadonlyMap<string, string> | null): string | null {
  const label = issue.conversationUserId ? userLabelMap?.get(issue.conversationUserId)?.trim() : "";
  if (label) return label.split(/\s+/)[0]!;
  return /^(.+)'s chat with /i.exec(issue.title)?.[1] ?? null;
}

/** "You are viewing Ben's chat. Only Ben can write here." */
export function ChatOwnerBanner({ issue, currentUserId, userLabelMap }: {
  issue: ChatIssue;
  currentUserId: string | null;
  userLabelMap: ReadonlyMap<string, string> | null;
}) {
  if (!isReadingOthersChat(issue, currentUserId)) return null;
  const owner = chatOwnerFirstName(issue, userLabelMap);
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm"
    >
      <Eye className="size-4 shrink-0 text-muted-foreground" />
      <span>
        <span className="font-medium">{owner ? `You are viewing ${owner}'s chat.` : "You are viewing someone else's chat."}</span>{" "}
        <span className="text-muted-foreground">{owner ? `Only ${owner} can write here.` : "Only its owner can write here."}</span>
      </span>
    </div>
  );
}
