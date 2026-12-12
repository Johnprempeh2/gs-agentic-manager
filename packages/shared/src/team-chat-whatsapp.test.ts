import { describe, expect, it } from "vitest";
import { parseTeamChatGuest, teamChatGuestBody, teamChatReplyBody, teamChatWhatsAppText } from "./team-chat.js";

describe("WhatsApp group messages", () => {
  it("wraps a guest's words with their name and reads them back", () => {
    const body = teamChatGuestBody("Kofi *Mensah*\n", "  Can we move it to Monday?  ");
    expect(body).toBe("**Kofi Mensah** · WhatsApp\n\nCan we move it to Monday?");
    expect(parseTeamChatGuest(body)).toEqual({ name: "Kofi Mensah", text: "Can we move it to Monday?" });
    expect(parseTeamChatGuest("**Kofi** said hi")).toBeNull();
  });

  it("turns chat markdown into WhatsApp text", () => {
    const reply = teamChatReplyBody(
      { commentId: "11111111-1111-4111-8111-111111111111", name: "Ben", body: "Can we do Friday?" },
      "## Plan\n**Yes**, see [the deck](https://example.test/deck), [@Alice](user://abc) and https://example.test",
    );
    expect(teamChatWhatsAppText(reply)).toBe(
      "↩ Ben: Can we do Friday?\n*Plan*\n*Yes*, see the deck (https://example.test/deck), @Alice and https://example.test",
    );
  });
});
