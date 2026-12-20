import { describe, expect, it } from "vitest";
import { isIdleUserOwnedBlocker, USER_BLOCKER_IDLE_MS } from "./user-blocker-idle.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-18T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("isIdleUserOwnedBlocker (GRE-9173)", () => {
  it("is idle at 14 days with no activity", () => {
    expect(USER_BLOCKER_IDLE_MS).toBe(14 * DAY_MS);
    expect(isIdleUserOwnedBlocker({ assigneeUserId: "ben", lastActivityAt: ago(14 * DAY_MS) }, now)).toBe(true);
    expect(isIdleUserOwnedBlocker({ assigneeUserId: "ben", lastActivityAt: ago(60 * DAY_MS) }, now)).toBe(true);
  });

  it("is not idle under 14 days, including a comment on day 13", () => {
    expect(isIdleUserOwnedBlocker({ assigneeUserId: "ben", lastActivityAt: ago(14 * DAY_MS - 1) }, now)).toBe(false);
    expect(isIdleUserOwnedBlocker({ assigneeUserId: "ben", lastActivityAt: ago(13 * DAY_MS) }, now)).toBe(false);
  });

  it("only applies to person-owned blockers with a known last activity", () => {
    expect(isIdleUserOwnedBlocker({ assigneeUserId: null, lastActivityAt: ago(60 * DAY_MS) }, now)).toBe(false);
    expect(isIdleUserOwnedBlocker({ assigneeUserId: "ben", lastActivityAt: null }, now)).toBe(false);
    expect(isIdleUserOwnedBlocker({ assigneeUserId: "ben", lastActivityAt: "not a date" }, now)).toBe(false);
  });
});
