/**
 * How Messages names a task it refers to (GRE-9168). People do not read task
 * numbers, so a reference shows the task's heading on one line, with the
 * number as small secondary text; a reference to someone's chat with an agent
 * names the agent, because a chat is not a task to the person reading it.
 */

/** The stored title of a personal agent chat: "Ben's chat with Everest" or "Chat with Everest". */
const CHAT_TITLE_RE = /^(?:.+'s )?chat with (.+)$/i;

/** The most characters a one-line task heading keeps before it is cut. */
export const TASK_REFERENCE_MAX_CHARS = 60;

export interface TaskReferenceSource {
  title: string;
  identifier?: string | null;
  /** Set on a personal chat with an agent; its title is never shown as a task. */
  conversationAgentId?: string | null;
}

export interface TaskReferenceLabel {
  kind: "chat" | "task";
  /** The main label: the agent's name for a chat, the heading for a task. */
  primary: string;
  /** Small text beside it: "Chat" for a chat, the task number for a task. */
  secondary: string | null;
}

/** The agent a chat title names, or null when the title is not a chat's. */
export function chatAgentName(title: string): string | null {
  return CHAT_TITLE_RE.exec(title.trim())?.[1]?.trim() || null;
}

/**
 * A heading on one line: line breaks and runs of spaces become one space,
 * and anything past `max` characters is cut at a word with an ellipsis.
 */
export function oneLineTitle(title: string, max: number = TASK_REFERENCE_MAX_CHARS): string {
  const flat = title.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const room = Math.max(1, max - 1);
  const cut = flat.slice(0, room);
  const lastSpace = cut.lastIndexOf(" ");
  // A cut that lands on a word boundary keeps every word; otherwise drop the
  // part word, unless the first word alone is longer than the room.
  const atBoundary = /[\s,;:.!?]/.test(flat.charAt(room));
  const kept = atBoundary || lastSpace < Math.floor(room / 2) ? cut : cut.slice(0, lastSpace);
  return `${kept.replace(/[\s,;:.!?-]+$/, "")}…`;
}

/** What a reference to this task reads as in Messages. */
export function taskReferenceLabel(source: TaskReferenceSource, max: number = TASK_REFERENCE_MAX_CHARS): TaskReferenceLabel {
  const agent = chatAgentName(source.title);
  if (source.conversationAgentId || agent) {
    return { kind: "chat", primary: agent ?? oneLineTitle(source.title, max), secondary: "Chat" };
  }
  return { kind: "task", primary: oneLineTitle(source.title, max), secondary: source.identifier?.trim() || null };
}
