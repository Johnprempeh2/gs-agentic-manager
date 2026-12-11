import { describe, expect, it } from "vitest";
import { findNamedAgents, parseTeamChatPollCommand, teamChatDecisionText, teamChatAlertReason, teamChatCatchUpMessage, teamChatReplyBody, parseTeamChatReply, teamChatSnippet } from "./team-chat.js";

describe("teamChatAlertReason", () => {
  const john = { type: "user" as const, id: "john" };
  const reason = (recipientUserId: string, opts: { muted?: boolean; mentioned?: string[]; author?: Parameters<typeof teamChatAlertReason>[0]["author"] } = {}) =>
    teamChatAlertReason({ recipientUserId, author: opts.author ?? john, muted: opts.muted ?? false, mentionedUserIds: opts.mentioned ?? [] });

  it("alerts every other person in the chat", () => {
    expect(reason("ben")).toBe("message");
  });

  it("never alerts the author about their own message", () => {
    expect(reason("john")).toBeNull();
    expect(reason("john", { mentioned: ["john"] })).toBeNull();
  });

  it("stays quiet for a muted chat unless the person is @mentioned", () => {
    expect(reason("ben", { muted: true })).toBeNull();
    expect(reason("ben", { muted: true, mentioned: ["ben"] })).toBe("mention");
  });

  it("marks an @mention as a mention", () => {
    expect(reason("ben", { mentioned: ["ben"] })).toBe("mention");
    expect(reason("ann", { mentioned: ["ben"] })).toBe("message");
  });

  it("alerts people about agent messages but not system notices", () => {
    expect(reason("ben", { author: { type: "agent", id: "agent-1" } })).toBe("message");
    expect(reason("ben", { author: { type: "system", id: null } })).toBeNull();
  });
});

describe("teamChatSnippet entities", () => {
  it("shows characters the editor saved as HTML entities, not the codes", async () => {
    const { teamChatSnippet } = await import("./team-chat.js");
    expect(teamChatSnippet("Oh nice&#x20;")).toBe("Oh nice");
    expect(teamChatSnippet("Fish &amp; chips &#8212; &#163;5")).toBe("Fish & chips — £5");
    expect(teamChatSnippet("a &bogus; b")).toBe("a &bogus; b");
  });
});

describe("findNamedAgents", () => {
  const members = [
    { id: "everest", name: "Everest" },
    { id: "mica", name: "Mica" },
    { id: "ops", name: "Ops Lead" },
  ];

  it("finds an agent named in plain words, any case", () => {
    expect(findNamedAgents("Everest, can you check the Atlas deck?", members)).toEqual(["everest"]);
    expect(findNamedAgents("thanks everest", members)).toEqual(["everest"]);
    expect(findNamedAgents("@mica what do you think", members)).toEqual(["mica"]);
    expect(findNamedAgents("ask ops lead and Mica", members)).toEqual(["mica", "ops"]);
  });

  it("needs a whole word", () => {
    expect(findNamedAgents("Mount Everesting is not a name", members)).toEqual([]);
    expect(findNamedAgents("Micaela joined", members)).toEqual([]);
  });

  it("skips links, code and quotes", () => {
    expect(findNamedAgents("see [Everest](agent://everest)", members)).toEqual([]);
    expect(findNamedAgents("run `everest --help`", members)).toEqual([]);
    expect(findNamedAgents("> Everest said this\nok", members)).toEqual([]);
  });
});

describe("teamChatCatchUpMessage", () => {
  it("mentions the agent and says how much was missed", () => {
    expect(teamChatCatchUpMessage({ id: "a1", name: "Everest" }, 14)).toBe("[@Everest](agent://a1) catch me up on the 14 messages I missed");
    expect(teamChatCatchUpMessage({ id: "a1", name: "Everest" }, 1)).toBe("[@Everest](agent://a1) catch me up on the 1 message I missed");
  });
});

describe("parseTeamChatPollCommand", () => {
  it("reads a question and options split by bars", () => {
    expect(parseTeamChatPollCommand("/poll Lunch on Friday? | Pizza | Sushi ")).toEqual({ question: "Lunch on Friday?", options: ["Pizza", "Sushi"], multiple: false });
  });
  it("reads the escaped markdown the editor saves", () => {
    expect(parseTeamChatPollCommand("\\/poll Where? \\| Soho \\| Shoreditch")?.options).toEqual(["Soho", "Shoreditch"]);
  });
  it("needs two different options", () => {
    expect(parseTeamChatPollCommand("/poll Lunch? | Pizza")).toBeNull();
    expect(parseTeamChatPollCommand("/poll Lunch? | Pizza | pizza")).toBeNull();
    expect(parseTeamChatPollCommand("poll Lunch? | a | b")).toBeNull();
  });
});

describe("teamChatDecisionText", () => {
  it("reads a decision message, plain or bold", () => {
    expect(teamChatDecisionText("Decided: we present in person in Leeds on Friday.")).toBe("we present in person in Leeds on Friday.");
    expect(teamChatDecisionText("**Decided:** Naa owns pricing")).toBe("Naa owns pricing");
  });
  it("ignores other messages", () => {
    expect(teamChatDecisionText("We decided nothing yet")).toBeNull();
    expect(teamChatDecisionText("Decided:")).toBeNull();
  });
});

describe("team chat replies", () => {
  const id = "0b371154-1111-4222-8333-444455556666";
  it("quotes the message in one line and parses it back", () => {
    const body = teamChatReplyBody({ commentId: id, name: "Ben", body: "Can we **ship** Friday?\nOr Monday?" }, "  Friday works ");
    expect(body).toBe(`> ↩ [Ben](#comment-${id}): Can we ship Friday? Or Monday?\n\nFriday works`);
    expect(parseTeamChatReply(body)).toEqual({ commentId: id, name: "Ben", snippet: "Can we ship Friday? Or Monday?", text: "Friday works" });
  });
  it("ignores ordinary quotes", () => {
    expect(parseTeamChatReply("> just a quote\n\nhello")).toBeNull();
    expect(parseTeamChatReply("hello")).toBeNull();
  });
});

describe("teamChatSnippet with a reply", () => {
  it("previews the reply, not the quote", () => {
    const id = "0b371154-1111-4222-8333-444455556666";
    expect(teamChatSnippet(teamChatReplyBody({ commentId: id, name: "Ben", body: "Friday?" }, "Yes, Friday"))).toBe("Yes, Friday");
  });
});
