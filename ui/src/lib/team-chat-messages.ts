import { parseTeamChatGuest, type IssueComment, type IssueThreadInteraction } from "@greatstone/shared";
import { formatClockTime, formatDate, formatWeekdayShortDate } from "./utils";

/** Consecutive messages from one sender join a group when they are this close together. */
export const TEAM_CHAT_GROUP_GAP_MS = 5 * 60 * 1000;

export type TeamChatSenderKind = "self" | "user" | "agent" | "system";

export interface TeamChatSender {
  /** Stable key: two messages with the same key come from the same sender. */
  key: string;
  kind: TeamChatSenderKind;
  agentId: string | null;
}

export type TeamChatRow =
  | { kind: "date"; key: string; date: Date }
  | { kind: "group"; key: string; sender: TeamChatSender; messages: IssueComment[] }
  /** A card an agent put in the chat (suggested tasks, a question), in time order with the messages. */
  | { kind: "card"; key: string; interaction: IssueThreadInteraction };

export function teamChatSender(comment: IssueComment, currentUserId: string | null | undefined): TeamChatSender {
  if (comment.authorAgentId) return { key: `agent:${comment.authorAgentId}`, kind: "agent", agentId: comment.authorAgentId };
  if (comment.authorType === "system" && !comment.authorUserId) {
    // A guest in a linked WhatsApp group reads like any other person in the chat.
    const guest = parseTeamChatGuest(comment.body);
    return guest ? { key: `guest:${guest.name}`, kind: "user", agentId: null } : { key: "system", kind: "system", agentId: null };
  }
  if (currentUserId && comment.authorUserId === currentUserId) return { key: "self", kind: "self", agentId: null };
  return { key: `user:${comment.authorUserId ?? "unknown"}`, kind: "user", agentId: null };
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * Turns a chat's comments (oldest first) into messenger rows: a date separator
 * at each new day, and runs of messages from one sender within
 * TEAM_CHAT_GROUP_GAP_MS of each other folded into one group.
 */
export function buildTeamChatRows(
  comments: IssueComment[],
  currentUserId: string | null | undefined,
  interactions: readonly IssueThreadInteraction[] = [],
): TeamChatRow[] {
  const rows: TeamChatRow[] = [];
  let lastDay: string | null = null;
  let lastAt = 0;
  let group: Extract<TeamChatRow, { kind: "group" }> | null = null;
  const cards = [...interactions].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  let nextCard = 0;
  const startDay = (at: Date) => {
    const day = dayKey(at);
    if (day !== lastDay) {
      rows.push({ kind: "date", key: `date:${day}`, date: at });
      lastDay = day;
      group = null;
    }
  };
  const cardsUpTo = (time: number) => {
    while (nextCard < cards.length && new Date(cards[nextCard]!.createdAt).getTime() <= time) {
      const card = cards[nextCard++]!;
      startDay(new Date(card.createdAt));
      rows.push({ kind: "card", key: `card:${card.id}`, interaction: card });
      group = null;
    }
  };
  for (const comment of comments) {
    const at = new Date(comment.createdAt);
    cardsUpTo(at.getTime() - 1);
    startDay(at);
    const sender = teamChatSender(comment, currentUserId);
    if (group && group.sender.key === sender.key && sender.kind !== "system" && at.getTime() - lastAt <= TEAM_CHAT_GROUP_GAP_MS) {
      group.messages.push(comment);
    } else {
      group = { kind: "group", key: `group:${comment.id}`, sender, messages: [comment] };
      rows.push(group);
    }
    lastAt = at.getTime();
  }
  cardsUpTo(Number.POSITIVE_INFINITY);
  return rows;
}

/** "Today", "Yesterday", "Mon 13 Oct", or "13 Oct 2025" for another year. */
export function formatTeamChatDay(date: Date, now: Date = new Date()): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (date.getFullYear() === now.getFullYear()) {
    return formatWeekdayShortDate(date);
  }
  return formatDate(date);
}

export function formatTeamChatTime(date: Date): string {
  return formatClockTime(date);
}
