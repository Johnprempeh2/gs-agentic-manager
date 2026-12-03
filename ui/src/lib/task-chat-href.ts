/** Add to a task link to open the full task page instead of its tree. */
export const TASK_PAGE_QUERY = "?view=task";

/**
 * A link from something that asks a person to act (a decision card, a Needs
 * you line) opens the task's conversation, not its tree: the reply box is
 * where they answer. Links that already carry a query or hash are left alone.
 */
export function taskChatHref(href: string): string;
export function taskChatHref(href: string | null | undefined): string | null;
export function taskChatHref(href: string | null | undefined): string | null {
  if (!href) return null;
  return /\/issues\/[^/?#]+$/.test(href) ? `${href}${TASK_PAGE_QUERY}` : href;
}
