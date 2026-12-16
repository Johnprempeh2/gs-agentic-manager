// Chat presence (GRE-8763): who is typing in a chat and how far each reader
// has read. Agent chats, team chats and task comments are all issues, so both
// are keyed by issue id.

export type IssuePresenceActorType = "user" | "agent";

export interface IssueTypingEntry {
  actorType: IssuePresenceActorType;
  userId: string | null;
  agentId: string | null;
  name: string;
  /** When a person's typing lapses; null for an agent, which types until its run ends. */
  expiresAt: string | null;
}

export interface IssueTypingResponse {
  typing: IssueTypingEntry[];
}

export interface IssueReadReceipt {
  actorType: IssuePresenceActorType;
  userId: string | null;
  agentId: string | null;
  name: string;
  lastReadAt: string;
  /** The newest message posted at or before lastReadAt; null when there is none. */
  lastReadCommentId: string | null;
}

export interface IssueReadReceiptsResponse {
  receipts: IssueReadReceipt[];
}

/** Payload of the `issue.typing` live event. */
export interface IssueTypingLiveEventPayload extends IssueTypingEntry {
  issueId: string;
  typing: boolean;
}

/** Payload of the `issue.read` live event. */
export interface IssueReadLiveEventPayload {
  issueId: string;
  actorType: IssuePresenceActorType;
  userId: string | null;
  agentId: string | null;
  lastReadAt: string;
}
