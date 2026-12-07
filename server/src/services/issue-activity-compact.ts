/**
 * Trims bulky audit lists out of a task's activity before it is sent to the
 * task or chat page. Those lists are kept in the database for audit, but no
 * screen shows them, and on a busy chat they made the activity response many
 * megabytes (each entry repeated every task the description links to, and
 * each tool discovery repeated every visible tool name). A phone loading that
 * on every refresh froze and then crashed.
 *
 * Counts stay, so nothing a screen shows changes.
 */
const DROPPED_LIST_KEYS: Record<string, string> = {
  currentReferencedIssues: "currentReferencedIssueCount",
  visibleTools: "visibleToolCount",
};

export function compactIssueActivityDetails(
  details: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null | undefined {
  if (!details || typeof details !== "object") return details;
  let compacted: Record<string, unknown> | null = null;
  for (const [key, countKey] of Object.entries(DROPPED_LIST_KEYS)) {
    const value = details[key];
    if (!Array.isArray(value)) continue;
    compacted ??= { ...details };
    delete compacted[key];
    if (typeof compacted[countKey] !== "number") compacted[countKey] = value.length;
  }
  return compacted ?? details;
}

export function compactIssueActivity<T extends { details?: Record<string, unknown> | null }>(events: T[]): T[] {
  return events.map((event) => {
    const details = compactIssueActivityDetails(event.details);
    return details === event.details ? event : { ...event, details };
  });
}
