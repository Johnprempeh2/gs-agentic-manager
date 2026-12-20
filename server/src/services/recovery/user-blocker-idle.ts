/**
 * GRE-9173 (register row 324): a blocker owned by a person is a live path
 * only while someone works on it. GRE-1275, GRE-1474 and GRE-1789 waited on
 * Ben's tasks untouched since October and still showed as covered. After 14
 * days with no comment, status change or document update, the blocker no
 * longer covers the task waiting on it, which then shows as stalled like a
 * task blocked by an idle agent's work. Nothing wakes or cancels anything.
 */
export const USER_BLOCKER_IDLE_MS = 14 * 24 * 60 * 60 * 1000;

function toMs(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * True when the blocker is owned by a person and its last activity is 14 or
 * more days old. An unknown last activity keeps the old rule (still live).
 */
export function isIdleUserOwnedBlocker(
  blocker: { assigneeUserId?: string | null; lastActivityAt?: Date | string | null },
  now: Date | string | number,
) {
  if (!blocker.assigneeUserId) return false;
  const lastActivityMs = toMs(blocker.lastActivityAt);
  const nowMs = toMs(now);
  if (lastActivityMs === null || nowMs === null) return false;
  return nowMs - lastActivityMs >= USER_BLOCKER_IDLE_MS;
}
