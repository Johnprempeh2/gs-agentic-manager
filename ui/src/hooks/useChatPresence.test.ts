import { describe, expect, it } from "vitest";
import type { IssueReadReceipt } from "@greatstone/shared";
import { chatSeenLabel } from "./useChatPresence";

const me = "user-me";
const msg = (id: string, authorUserId: string | null, authorAgentId: string | null = null) => ({ id, authorUserId, authorAgentId });
const receipt = (name: string, lastReadCommentId: string | null): IssueReadReceipt => ({
  actorType: "user", userId: name, agentId: null, name, lastReadAt: "2026-12-16T10:00:00Z", lastReadCommentId,
});

describe("chatSeenLabel", () => {
  const thread = [msg("c1", "ben"), msg("c2", me)];

  it("says Seen in a one-to-one chat once the other side has read my last message", () => {
    expect(chatSeenLabel(thread, [receipt("Everest", "c2")], me)).toBe("Seen");
    expect(chatSeenLabel(thread, [receipt("Everest", "c1")], me)).toBeNull();
  });

  it("names who has seen it in a group", () => {
    expect(chatSeenLabel(thread, [receipt("Ben", "c2"), receipt("Carol", "c1"), receipt("Atlas", "c2")], me)).toBe("Seen by Ben, Atlas");
  });

  it("shows nothing when the last message is not mine or the read point is unknown", () => {
    expect(chatSeenLabel([msg("c1", me), msg("c2", "ben")], [receipt("Ben", "c2")], me)).toBeNull();
    expect(chatSeenLabel([msg("c1", null, "agent-1")], [receipt("Ben", "c1")], me)).toBeNull();
    expect(chatSeenLabel(thread, [receipt("Ben", "not-loaded")], me)).toBeNull();
    expect(chatSeenLabel(thread, [receipt("Ben", "c2")], null)).toBeNull();
    expect(chatSeenLabel([], [], me)).toBeNull();
  });
});
