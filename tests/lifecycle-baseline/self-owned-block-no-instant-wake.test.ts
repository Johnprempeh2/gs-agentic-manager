import { describe, expect, it, vi } from "vitest";
import {
  deliverAgentUnblockNotification,
  ROUTABLE_BLOCKED_ROLLOUT_AT,
} from "../../server/src/services/routable-blocked.js";

// GRE-9811 (register row 892): an agent that set its own task to `blocked` and
// named itself as unblock owner was woken at once with issue_unblock_requested.
// The run found nothing new and stopped; 17 to 22 Dec, 13 such runs, 11 ended
// still blocked (GRE-9364 got 5). The later wake (card, expectedBy, monitor)
// is the path that moves the task, so the instant wake is skipped.
const flint = "00000000-0000-4000-8000-0000000000f1";
const keystone = "00000000-0000-4000-8000-0000000000a2";
const now = new Date("2026-12-24T14:00:00.000Z");

function blockedOn(owner: string) {
  return {
    id: "00000000-0000-4000-8000-000000009364",
    status: "blocked",
    assigneeAgentId: flint,
    unblockDescriptor: {
      owner: { agentId: owner },
      action: "Release once John answers the card.",
      interactionId: "00000000-0000-4000-8000-00000000c0de",
    },
    blockedTransitionAt: new Date(ROUTABLE_BLOCKED_ROLLOUT_AT.getTime() + 1),
    blockedOwnerNotifiedAt: null,
  };
}

async function deliver(owner: string, actorAgentId: string | null) {
  const wakeup = vi.fn(async () => undefined);
  const markNotified = vi.fn(async () => undefined);
  await deliverAgentUnblockNotification({
    issue: blockedOn(owner),
    wakeup,
    markNotified,
    actorAgentId,
    now: () => now,
  });
  return { wakeup, markNotified };
}

describe("GRE-9811: no instant wake for an agent's own self-owned block", () => {
  it("makes 0 wakes when the assignee blocks itself with a card, and still records delivery", async () => {
    const { wakeup, markNotified } = await deliver(flint, flint);
    expect(wakeup).not.toHaveBeenCalled();
    expect(markNotified).toHaveBeenCalledWith(now);
  });

  it("makes 1 wake when another agent is the unblock owner", async () => {
    const { wakeup, markNotified } = await deliver(keystone, flint);
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(keystone, expect.objectContaining({ reason: "issue_unblock_requested" }));
    expect(markNotified).toHaveBeenCalledWith(now);
  });

  it("still wakes the assignee when someone else set the self-owned block", async () => {
    for (const actor of [null, keystone]) {
      const { wakeup } = await deliver(flint, actor);
      expect(wakeup).toHaveBeenCalledTimes(1);
      expect(wakeup).toHaveBeenCalledWith(flint, expect.anything());
    }
  });
});
