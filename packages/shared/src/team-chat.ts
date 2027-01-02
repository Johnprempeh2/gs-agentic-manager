import { z } from "zod";

/**
 * Team chats (enableTeamChat): direct messages between people and group chats
 * of people and agents. A team chat is an issue with this origin kind, no
 * assignee and no conversation columns, so no message wakes anyone on its own.
 * Agents wake only when @mentioned, and only when they are members.
 */
export const TEAM_CHAT_ORIGIN_KIND = "team_chat" as const;

/** Agent-to-agent mention hops allowed in a row before a person must speak. */
export const TEAM_CHAT_AGENT_HOP_LIMIT = 3;

/** Messages a woken agent receives as context (enough to catch someone up after a busy evening). */
export const TEAM_CHAT_CONTEXT_MESSAGES = 60;

/** A group with at least this many unread messages offers "Catch me up". */
export const TEAM_CHAT_CATCH_UP_MIN_UNREAD = 3;

/** The message a person sends to have an agent catch them up. */
export function teamChatCatchUpMessage(agent: { id: string; name: string }, missed: number): string {
  return `[@${agent.name}](agent://${agent.id}) catch me up on the ${missed} message${missed === 1 ? "" : "s"} I missed`;
}

/** A direct message stores its two people, sorted, as the issue origin id. */
export function directMessageOriginId(userA: string, userB: string): string {
  return `dm:${[userA, userB].sort().join(":")}`;
}

export type TeamChatKind = "direct" | "group";

export interface TeamChatMember {
  type: "user" | "agent";
  id: string;
  name: string;
  /**
   * Agents only: the agent listens to the whole chat and joins in when it can
   * clearly help, without being @mentioned (the team's lead agent by default).
   */
  listening?: boolean;
}

export interface TeamChatSummary {
  id: string;
  identifier: string | null;
  kind: TeamChatKind;
  title: string;
  members: TeamChatMember[];
  lastMessageAt: string | null;
  /** The newest message as one line of plain text (teamChatSnippet). */
  lastMessagePreview?: string | null;
  /** The reader wrote the newest message (the list shows "You: "). */
  lastMessageFromMe?: boolean;
  unreadCount: number;
  /** Unread messages that @mention the reader or reply to one of theirs. */
  unreadForMe?: number;
  /** The reader muted this chat: no alerts except when @mentioned. */
  muted: boolean;
}

/** One agent chat in the Messages list: the reader's conversation with one agent. */
export interface AgentChatSummary {
  agentId: string;
  /** The chat record (GRE-8959); its page is `/chats/:chatId`. */
  chatId: string;
  issueId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastMessageFromMe: boolean;
  unreadCount: number;
}

const memberIds = {
  userIds: z.array(z.string().trim().min(1)).max(50).default([]),
  agentIds: z.array(z.string().uuid()).max(20).default([]),
};

export const createTeamChatSchema = z.object({
  title: z.string().trim().min(1).max(120),
  ...memberIds,
});
export type CreateTeamChat = z.infer<typeof createTeamChatSchema>;

export const createDirectMessageSchema = z.object({ userId: z.string().trim().min(1) });
export type CreateDirectMessage = z.infer<typeof createDirectMessageSchema>;

export const addTeamChatMembersSchema = z.object(memberIds);
export type AddTeamChatMembers = z.infer<typeof addTeamChatMembersSchema>;

export const setTeamChatMuteSchema = z.object({ muted: z.boolean() });
export type SetTeamChatMute = z.infer<typeof setTeamChatMuteSchema>;

export const setTeamChatListeningSchema = z.object({ listening: z.boolean() });
export type SetTeamChatListening = z.infer<typeof setTeamChatListeningSchema>;

/**
 * How long a listening agent waits after the last message from a person before
 * it reads the chat and decides whether to join in. Long enough that people
 * finish their back and forth first; a new message restarts the wait.
 */
export const TEAM_CHAT_LISTEN_DELAY_MS = 45_000;

/** At most one unprompted look at a chat by a listening agent in this window. */
export const TEAM_CHAT_LISTEN_COOLDOWN_MS = 3 * 60_000;

const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;

/**
 * Member agents a person named in plain words, the way people write in a
 * group chat or a text ("Everest, can you...", "thanks everest"). Mention
 * links, code and quotes are skipped so a pasted link or quoted message does
 * not wake anyone. Whole words, any case.
 */
export function findNamedAgents(markdown: string, members: ReadonlyArray<{ id: string; name: string }>): string[] {
  if (!markdown || !members.length) return [];
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/^>.*$/gm, " ");
  const found: string[] = [];
  for (const member of members) {
    const name = member.name.trim();
    if (name.length < 2) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}_])@?${name.replace(ESCAPE_RE, "\\$&")}(?=$|[^\\p{L}\\p{N}_])`, "iu");
    if (re.test(text)) found.push(member.id);
  }
  return found;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

/** The editor saves some characters as HTML entities (a trailing space is "&#x20;"); a preview shows the character. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] !== "#") return NAMED_ENTITIES[code.toLowerCase()] ?? match;
    const point = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

const UUID = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
/** A commit number or a short id: letters and digits both, so a phone number or a word never matches. */
const SHORT_ID = "(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\\b";

/** What only a machine needs, in the order it goes. The iPhone app's `CatchUp.gist` follows the same rules. */
const MACHINE_TEXT: readonly (readonly [RegExp, string])[] = [
  [/:\s*```[\s\S]*?(?:```|$)/g, ". "], // code, also when the text was cut inside it
  [/```[\s\S]*?(?:```|$)/g, " "],
  [/\[([^[\]\n]*)]\([^)\n]*\)/g, "$1"],
  [/https?:\/\/(?:www\.)?([^/\s)>\]]+)[^\s)>\]]*/g, "$1"], // an address: its site
  [/(^|[^\w/.:\\])(?:~|[A-Za-z]:)?(?:[/\\][\w.@%+-]+){2,}[/\\]([\w.@%+-]*\w)/g, "$1$2"], // a path: its last part
  [/(^|[^\w/.@-])(?:[\w.@-]+\/){2,}([\w.@+-]+\.\w{1,8})\b/g, "$1$2"],
  [new RegExp(`\\s?\\([^()\\n]*${UUID}[^()\\n]*\\)`, "g"), ""], // "(interaction 0366…, accepted …)"
  [new RegExp(`\`?[\\w:./#-]{0,60}${UUID}[\\w:/#-]*\`?`, "g"), ""],
  [new RegExp(`\\s?\\((?:[\\w -]{0,24} )?\`?\\b${SHORT_ID}\`?\\)`, "g"), ""],
  [new RegExp(`\\s(?:(?:as|at|in|on|from|commit)\\s){0,2}\`?\\b${SHORT_ID}\`?`, "g"), ""],
];

function withoutMachineText(text: string): string {
  return MACHINE_TEXT.reduce((line, [pattern, to]) => line.replace(pattern, to), text).replace(/\s+([,.;:!?])(?=\s|$)/g, "$1");
}

function plainLine(text: string): string {
  return text
    .replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
    .replace(/[*_`>#~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * One line of a message, for an alert or a chat list: mention links read as their label, and
 * markdown punctuation and what only a machine needs (code, long ids, folder names) are dropped.
 */
export function teamChatSnippet(markdown: string, limit = 140): string {
  // A reply previews as the reply, not the quote it starts with.
  // The start is plenty for one line, and keeps the patterns fast on a huge message.
  const body = decodeEntities((parseTeamChatReply(markdown)?.text || markdown).slice(0, 4_000));
  // Nothing but code: better the code than an empty line.
  const text = plainLine(withoutMachineText(body)) || plainLine(body);
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export type TeamChatAlertReason = "message" | "mention";

/**
 * Whether one new message alerts one person in the chat. Every message alerts
 * every person in it except its author; muting stops that, but an @mention
 * still gets through. Agents are not covered here: they wake only when
 * mentioned (see agentsToWake).
 */
export function teamChatAlertReason(input: {
  recipientUserId: string;
  author: { type: "user" | "agent" | "system"; id: string | null };
  muted: boolean;
  mentionedUserIds: readonly string[];
}): TeamChatAlertReason | null {
  if (input.author.type === "system") return null;
  if (input.author.type === "user" && input.author.id === input.recipientUserId) return null;
  if (input.mentionedUserIds.includes(input.recipientUserId)) return "mention";
  return input.muted ? null : "message";
}

/**
 * Loop guard. Counts agent-authored messages that mention agents since the
 * last message from a person, newest last (include the message being posted).
 * Messages from the system, and agent messages without an agent mention, do
 * not count and do not reset.
 */
export function teamChatAgentHops(
  messages: ReadonlyArray<{ authorType: "user" | "agent" | "system" | null; mentionsAgent: boolean }>,
): number {
  let hops = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.authorType === "user") break;
    if (message.authorType === "agent" && message.mentionsAgent) hops += 1;
  }
  return hops;
}

/** A poll in a group chat: people (and agents, for the people) vote; everyone sees the tally. */
export const createTeamChatPollSchema = z.object({
  question: z.string().trim().min(1).max(200),
  options: z.array(z.string().trim().min(1).max(80)).min(2).max(10)
    .refine((options) => new Set(options.map((o) => o.toLowerCase())).size === options.length, "Options must differ"),
  multiple: z.boolean().default(false),
});
export type CreateTeamChatPoll = z.infer<typeof createTeamChatPollSchema>;

export const voteTeamChatPollSchema = z.object({ optionIds: z.array(z.string().min(1).max(20)).max(10) });
export type VoteTeamChatPoll = z.infer<typeof voteTeamChatPollSchema>;

export interface TeamChatPollVoter {
  type: "user" | "agent";
  id: string;
  name: string;
}

export interface TeamChatPoll {
  commentId: string;
  question: string;
  multiple: boolean;
  options: Array<{ id: string; label: string; voters: TeamChatPollVoter[] }>;
  /** Option ids the reader chose. */
  mine: string[];
  /** People in the chat who have voted, and how many people are in it. */
  voted: number;
  people: number;
  completedAt: string | null;
}

/**
 * "/poll Lunch on Friday? | Pizza | Sushi" from the composer. Returns null for
 * anything that is not a usable poll (fewer than two options).
 */
export function parseTeamChatPollCommand(text: string): CreateTeamChatPoll | null {
  // The message editor saves markdown, which may escape the bars and the slash.
  const plain = text.trim().replace(/\\([|/])/g, "$1").replace(/&#x20;|&nbsp;/g, " ");
  const match = /^\/poll\s+([\s\S]+)$/i.exec(plain);
  if (!match) return null;
  const parts = match[1]!.split("|").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  const [question, ...options] = parts;
  const parsed = createTeamChatPollSchema.safeParse({ question, options, multiple: false });
  return parsed.success ? parsed.data : null;
}

/** The poll as plain message text, for previews, phones and agents. */
export function teamChatPollBody(poll: { question: string; options: ReadonlyArray<{ label: string }> }): string {
  return `**Poll:** ${poll.question}\n\n${poll.options.map((option) => `- ${option.label}`).join("\n")}`;
}

/** What is still open in a group: tasks it agreed on, polls waiting, cards waiting. */
export interface TeamChatOpenItems {
  tasks: Array<{
    id: string;
    identifier: string | null;
    title: string;
    status: string;
    assigneeName: string | null;
    dueDate: string | null;
  }>;
  /** Tasks agreed here that are done (shown as a count). */
  doneTasks: number;
  openPolls: Array<{ commentId: string; question: string; voted: number; people: number }>;
  pendingCards: number;
  /** Decisions the chat made (messages that start "Decided:"), newest first. */
  decisions: Array<{ commentId: string; text: string; at: string; by: string }>;
  /** Messages pinned to the top of the chat, newest pin first. */
  pinned?: Array<{ commentId: string; text: string; author: string; pinnedBy: string; pinnedAt: string }>;
}

/** A message that records a decision starts with this word, so the chat can list them. */
export const TEAM_CHAT_DECISION_PREFIX_RE = /^\s*(?:\*\*)?decided:?(?:\*\*)?:?\s*/i;

/** The decision itself, or null when the message is not one. */
export function teamChatDecisionText(body: string): string | null {
  if (!TEAM_CHAT_DECISION_PREFIX_RE.test(body)) return null;
  const text = teamChatSnippet(body.replace(TEAM_CHAT_DECISION_PREFIX_RE, ""), 200);
  return text || null;
}

/** The quick reactions a group offers (people and agents). */
export const TEAM_CHAT_REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "✅"] as const;
export type TeamChatReactionEmoji = (typeof TEAM_CHAT_REACTIONS)[number];

export const toggleTeamChatReactionSchema = z.object({
  emoji: z.enum(TEAM_CHAT_REACTIONS),
  /** Add (true) or take away (false); leave out to flip. */
  on: z.boolean().optional(),
});
export type ToggleTeamChatReaction = z.infer<typeof toggleTeamChatReactionSchema>;

/** Pin a message to the top of the chat (people and member agents), or take the pin off. */
export const setTeamChatPinSchema = z.object({ pinned: z.boolean() });
export type SetTeamChatPin = z.infer<typeof setTeamChatPinSchema>;

/** A chat shows at most this many pins; pinning one more takes the oldest pin off. */
export const TEAM_CHAT_MAX_PINS = 5;

/** Reactions on one message: each emoji with who reacted, in the order first used. */
export interface TeamChatReactionSummary {
  commentId: string;
  reactions: Array<{ emoji: string; by: Array<{ type: "user" | "agent"; id: string; name: string }>; mine: boolean }>;
}

/**
 * A reply to one message carries a one-line quote first:
 * `> ↩ [Ben](#comment-<id>): what Ben said` then a blank line and the reply.
 * Plain markdown, so it reads well anywhere (agents, phones, exports).
 */
const TEAM_CHAT_REPLY_RE = /^>\s*↩\s*\[([^\]\n]+)]\(#comment-([0-9a-f-]{36})\):?[ \t]*([^\n]*)(?:\n\s*\n?)?([\s\S]*)$/i;

export function teamChatReplyBody(to: { commentId: string; name: string; body: string }, reply: string): string {
  const name = to.name.replace(/[[\]\n]/g, " ").trim() || "message";
  const snippet = teamChatSnippet(to.body, 100);
  return `> ↩ [${name}](#comment-${to.commentId})${snippet ? `: ${snippet}` : ""}\n\n${reply.trim()}`;
}

export interface TeamChatReply {
  commentId: string;
  name: string;
  snippet: string;
  /** The reply itself, without the quote. */
  text: string;
}

/** The message a reply answers, or null when the message is not a reply. */
export function parseTeamChatReply(body: string): TeamChatReply | null {
  const match = TEAM_CHAT_REPLY_RE.exec(body ?? "");
  if (!match) return null;
  return { name: match[1]!.trim(), commentId: match[2]!.toLowerCase(), snippet: match[3]!.trim(), text: match[4]!.trim() };
}

/**
 * A message from someone outside GSAM, in a WhatsApp group linked to this chat.
 * It is saved as a system message that starts with the guest's name:
 * `**Kofi** · WhatsApp` then a blank line and their words.
 */
const TEAM_CHAT_GUEST_RE = /^\*\*([^*\n]{1,80})\*\* · WhatsApp\n\n([\s\S]*)$/;

export function teamChatGuestBody(name: string, text: string): string {
  const clean = name.replace(/[*\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Someone";
  return `**${clean}** · WhatsApp\n\n${text.trim()}`;
}

export function parseTeamChatGuest(body: string): { name: string; text: string } | null {
  const match = TEAM_CHAT_GUEST_RE.exec(body ?? "");
  return match ? { name: match[1]!.trim(), text: match[2]!.trim() } : null;
}

/**
 * A chat message as WhatsApp shows it: *bold*, links as "text (url)", a reply
 * as a "↩ Name: snippet" line, and @mentions as plain names.
 */
export function teamChatWhatsAppText(body: string): string {
  const reply = parseTeamChatReply(body);
  const main = reply ? reply.text : body;
  const text = main
    .replace(/\[@([^\]\n]+)]\((?:user|agent):\/\/[^)\s]+\)/g, "@$1")
    .replace(/\[([^\]\n]+)]\((https?:\/\/[^)\s]+)\)/g, (_all, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\[([^\]\n]+)]\(#comment-[0-9a-f-]{36}\)/gi, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .trim();
  return reply ? `↩ ${reply.name}${reply.snippet ? `: ${reply.snippet}` : ""}\n${text}` : text;
}
