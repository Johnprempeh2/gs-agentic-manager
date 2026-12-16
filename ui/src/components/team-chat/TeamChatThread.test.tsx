// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueComment, IssueThreadInteraction } from "@greatstone/shared";
import { buildTeamChatRows, formatTeamChatDay } from "@/lib/team-chat-messages";
import { TeamChatThread, type TeamChatThreadProps } from "./TeamChatThread";

vi.mock("@/context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: false }) }));
const presence = vi.hoisted(() => ({
  typingPeople: [] as string[],
  seenLabel: null as string | null,
  onChange: (_body: string) => {},
  stop: () => {},
}));
vi.mock("@/hooks/useChatPresence", () => ({
  useTypingPeople: () => presence.typingPeople,
  useChatSeenLabel: () => presence.seenLabel,
  useTypingSignal: () => ({ onChange: presence.onChange, stop: presence.stop }),
}));
vi.mock("@/lib/router", async () => ({ Link: (await import("react-router-dom")).Link }));
vi.mock("@/plugins/slots",() => ({ PluginSlotOutlet: () => null }));
vi.mock("@/components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: string }) => <div>{children}</div>,
}));
vi.mock("@/components/MarkdownEditor", () => ({
  MarkdownEditor: ({ value, onChange, onSubmit, placeholder }: { value: string; onChange: (v: string) => void; onSubmit: () => void; placeholder: string }) => (
    <textarea
      aria-label={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) onSubmit();
      }}
    />
  ),
}));

const ME = "u-me";
let seq = 0;
function message(author: { user?: string; agent?: string; system?: boolean }, at: string, body = "hi"): IssueComment {
  seq += 1;
  return {
    id: `c${seq}`,
    companyId: "co",
    issueId: "chat",
    authorType: author.agent ? "agent" : author.system ? "system" : "user",
    authorAgentId: author.agent ?? null,
    authorUserId: author.user ?? null,
    body,
    presentation: null,
    metadata: null,
    createdAt: new Date(at),
    updatedAt: new Date(at),
  } as IssueComment;
}

describe("buildTeamChatRows", () => {
  it("puts agent cards between the messages, in time order, and breaks the run of messages", () => {
    const card = (id: string, at: string) => ({ id, createdAt: new Date(at) }) as unknown as IssueThreadInteraction;
    const rows = buildTeamChatRows(
      [
        message({ user: "u-ama" }, "2026-10-15T09:00:00"),
        message({ user: "u-ama" }, "2026-10-15T09:02:00"),
        message({ user: ME }, "2026-10-16T08:00:00"),
      ],
      ME,
      [card("late", "2026-10-16T09:00:00"), card("mid", "2026-10-15T09:01:00")],
    );
    expect(rows.map((row) => (row.kind === "group" ? `${row.sender.kind}x${row.messages.length}` : row.kind === "card" ? `card:${row.interaction.id}` : row.kind))).toEqual([
      "date",
      "userx1",
      "card:mid",
      "userx1",
      "date",
      "selfx1",
      "card:late",
    ]);
  });

  it("groups consecutive messages from one sender within five minutes", () => {
    const rows = buildTeamChatRows(
      [
        message({ user: ME }, "2026-10-15T09:00:00"),
        message({ user: ME }, "2026-10-15T09:03:00"),
        message({ user: "u-ama" }, "2026-10-15T09:04:00"),
        message({ user: "u-ama" }, "2026-10-15T09:20:00"),
        message({ agent: "a-atlas" }, "2026-10-15T09:21:00"),
      ],
      ME,
    );
    expect(rows.map((row) => (row.kind === "group" ? `${row.sender.kind}x${row.messages.length}` : row.kind))).toEqual([
      "date",
      "selfx2",
      "userx1",
      "userx1",
      "agentx1",
    ]);
  });

  it("shows a WhatsApp guest as a person, one run per guest, and notices as notices", () => {
    const rows = buildTeamChatRows(
      [
        message({ system: true }, "2026-10-15T09:00:00", "**Kofi** · WhatsApp\n\nMorning all"),
        message({ system: true }, "2026-10-15T09:01:00", "**Kofi** · WhatsApp\n\nAny news?"),
        message({ system: true }, "2026-10-15T09:02:00", "**Ama** · WhatsApp\n\nNot yet"),
        message({ system: true }, "2026-10-15T09:03:00", "Ben joined"),
      ],
      ME,
    );
    expect(rows.map((row) => (row.kind === "group" ? `${row.sender.key}x${row.messages.length}` : row.kind))).toEqual([
      "date",
      "guest:Kofix2",
      "guest:Amax1",
      "systemx1",
    ]);
  });

  it("starts a new day with a date separator and breaks the group there", () => {
    const rows = buildTeamChatRows(
      [message({ user: ME }, "2026-10-14T23:58:00"), message({ user: ME }, "2026-10-15T00:01:00")],
      ME,
    );
    expect(rows.map((row) => row.kind)).toEqual(["date", "group", "date", "group"]);
  });

  it("labels today and yesterday", () => {
    const now = new Date("2026-10-15T12:00:00");
    expect(formatTeamChatDay(new Date("2026-10-15T08:00:00"), now)).toBe("Today");
    expect(formatTeamChatDay(new Date("2026-10-14T08:00:00"), now)).toBe("Yesterday");
  });
});

describe("TeamChatThread", () => {
  let root: Root;
  let container: HTMLDivElement;

  async function render(overrides: Partial<TeamChatThreadProps> = {}) {
    const props: TeamChatThreadProps = {
      comments: [],
      currentUserId: ME,
      senderName: (comment) => (comment.authorUserId === ME ? "You" : comment.authorAgentId ? "Atlas" : "Ama"),
      onSend: vi.fn(async () => {}),
      ...overrides,
    };
    await act(async () => {
      root.render(
        <MemoryRouter>
          <TeamChatThread {...props} />
        </MemoryRouter>,
      );
    });
    return props;
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    presence.typingPeople = [];
    presence.seenLabel = null;
    presence.onChange = vi.fn();
    presence.stop = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const groups = () => [...container.querySelectorAll<HTMLElement>("[data-testid=team-chat-group]")];

  it("puts my messages on the right and others on the left with their name", async () => {
    await render({
      comments: [
        message({ user: ME }, "2026-10-15T09:00:00", "mine"),
        message({ user: "u-ama" }, "2026-10-15T09:01:00", "hers"),
        message({ agent: "a-atlas" }, "2026-10-15T09:02:00", "bot"),
      ],
    });
    const [own, person, agent] = groups();
    expect(own.dataset.sender).toBe("self");
    expect(own.className).toContain("justify-end");
    expect(own.textContent).not.toContain("You");
    expect(own.querySelector("[data-testid=team-chat-message]")?.className).toContain("gs-human-bubble");

    expect(person.dataset.sender).toBe("user");
    expect(person.className).toContain("justify-start");
    expect(person.textContent).toContain("Ama");
    expect(person.textContent).not.toContain("Agent");

    expect(agent.dataset.sender).toBe("agent");
    expect(agent.textContent).toContain("Atlas");
    expect(agent.textContent).toContain("Agent");
  });

  it("shows Seen under my last message and who else is typing, and reports my own typing", async () => {
    presence.seenLabel = "Seen by Ama, Atlas";
    presence.typingPeople = ["Ama"];
    const props = await render({ comments: [message({ user: ME }, "2026-10-15T09:00:00", "mine")], typing: "Atlas" });
    expect(container.querySelector("[data-testid=team-chat-seen]")?.textContent).toBe("Seen by Ama, Atlas");
    expect(container.querySelector("[data-testid=team-chat-typing]")?.textContent).toContain("Ama, Atlas are typing");

    const box = container.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "hello");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(presence.onChange).toHaveBeenCalledWith("hello");
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(props.onSend).toHaveBeenCalledWith("hello");
    expect(presence.stop).toHaveBeenCalled();
  });

  it("shows one name for a run of messages from the same sender", async () => {
    await render({
      comments: [
        message({ user: "u-ama" }, "2026-10-15T09:00:00", "one"),
        message({ user: "u-ama" }, "2026-10-15T09:01:00", "two"),
        message({ user: "u-ama" }, "2026-10-15T09:02:00", "three"),
      ],
    });
    expect(groups()).toHaveLength(1);
    expect(groups()[0].querySelectorAll("[data-testid=team-chat-message]")).toHaveLength(3);
    expect(groups()[0].textContent?.match(/Ama/g)).toHaveLength(1);
    expect(container.querySelectorAll("[role=separator]")).toHaveLength(1);
  });

  it("sends on Enter and clears the composer", async () => {
    const props = await render();
    const box = container.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "hello @Atlas");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(props.onSend).toHaveBeenCalledWith("hello @Atlas");
    expect(box.value).toBe("");
  });

  it("shows a reply with the quoted message, and the message being replied to above the box", async () => {
    const quoted = "0b371154-1111-4222-8333-444455556666";
    const onCancelReply = vi.fn();
    await render({
      comments: [message({ user: "u-ama" }, "2026-10-15T09:00:00", `> ↩ [Atlas](#comment-${quoted}): Venue options are in the doc\n\nBook the second one`)],
      replyTo: { name: "Ama", snippet: "Book the second one" },
      onCancelReply,
    });
    const quote = container.querySelector<HTMLAnchorElement>("[data-testid=team-chat-reply-quote]")!;
    expect(quote.getAttribute("href")).toBe(`/#comment-${quoted}`);
    expect(quote.textContent).toBe("AtlasVenue options are in the doc");
    expect(container.querySelector("[data-testid=team-chat-message]")?.textContent).toContain("Book the second one");
    const replying = container.querySelector<HTMLElement>("[data-testid=team-chat-replying]")!;
    expect(replying.textContent).toContain("Replying to Ama");
    await act(async () => replying.querySelector<HTMLButtonElement>("button[aria-label='Cancel reply']")!.click());
    expect(onCancelReply).toHaveBeenCalled();
  });

  it("offers quick asks above an empty box: some send at once, others start the message", async () => {
    const props = await render({
      quickAsks: [
        { label: "Sum it up", text: "Everest, sum up this chat so far.", send: true },
        { label: "Remind us", text: "Everest, remind us ", send: false },
      ],
    });
    const asks = () => container.querySelector<HTMLElement>("[data-testid=team-chat-quick-asks]");
    const tap = async (label: string) => act(async () => [...asks()!.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
    await tap("Sum it up");
    expect(props.onSend).toHaveBeenCalledWith("Everest, sum up this chat so far.");
    await tap("Remind us");
    expect(container.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Everest, remind us ");
    expect(props.onSend).toHaveBeenCalledTimes(1);
    // Hidden while there is text in the box.
    expect(asks()).toBeNull();
  });

  it("opens on desktop with the thread in its own scrolling pane, at the newest message", async () => {
    await render({ comments: [message({ user: "u-ama" }, "2026-10-15T09:00:00")] });
    const scroller = container.querySelector<HTMLElement>("[data-team-chat-scroller]");
    expect(scroller?.querySelector('ol[aria-label="Messages"]')).not.toBeNull();
    // The composer sits below the scrolling messages, not inside them.
    expect(scroller?.querySelector('[data-testid="team-chat-composer-dock"]')).toBeNull();
    expect(scroller?.scrollTop).toBe(scroller?.scrollHeight);
  });

  it("lands on and highlights the message an alert links to, even with the chat already open", async () => {
    const alerted = message({ user: "u-ama" }, "2026-10-15T09:00:00", "the alert");
    const comments = [alerted, message({ user: "u-ama" }, "2026-10-15T09:10:00", "newer")];
    let navigate: NavigateFunction = () => {};
    const Capture = () => {
      navigate = useNavigate();
      return null;
    };
    const props: TeamChatThreadProps = { comments, currentUserId: ME, senderName: () => "Ama", onSend: vi.fn(async () => {}) };
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/messages/chat"]}>
          <Capture />
          <TeamChatThread {...props} />
        </MemoryRouter>,
      );
    });
    const target = container.querySelector<HTMLElement>(`#comment-${alerted.id}`)!;
    target.scrollIntoView = vi.fn();
    expect(target.className).not.toContain("ring-2");

    await act(async () => navigate(`/messages/chat#comment-${alerted.id}`));
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    expect(target.className).toContain("ring-2");
  });

  describe("following new replies", () => {
    // Desktop: the thread scrolls in its own pane, not in <main>.
    const metrics = { scrollHeight: 2000, clientHeight: 500 };
    const originals = {
      scrollHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight")
        ?? Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight"),
      clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight")
        ?? Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight"),
    };
    beforeEach(() => {
      for (const key of ["scrollHeight", "clientHeight"] as const) {
        Object.defineProperty(HTMLElement.prototype, key, {
          configurable: true,
          get(this: HTMLElement) {
            return this.hasAttribute("data-team-chat-scroller") ? metrics[key] : (originals[key]?.get?.call(this) ?? 0);
          },
        });
      }
    });
    afterEach(() => {
      for (const key of ["scrollHeight", "clientHeight"] as const) {
        if (originals[key]) Object.defineProperty(HTMLElement.prototype, key, originals[key]!);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
      }
    });
    const scroller = () => container.querySelector<HTMLElement>("[data-team-chat-scroller]")!;

    const first = [message({ user: "u-ama" }, "2026-10-15T09:00:00", "one")];
    const readHistory = async () => {
      await act(async () => {
        scroller().scrollTop = 100;
        scroller().dispatchEvent(new Event("scroll"));
      });
    };
    const jumpButton = () =>
      [...container.querySelectorAll("button")].find((button) => /New messages|Jump to latest/.test(button.textContent ?? ""));

    it("keeps a reader's place in older messages and offers a jump to the newest", async () => {
      await render({ comments: first });
      expect(scroller().scrollTop).toBe(2000);
      await readHistory();
      expect(jumpButton()?.textContent).toContain("Jump to latest");

      await render({ comments: [...first, message({ agent: "a-atlas" }, "2026-10-15T09:05:00", "reply")] });
      expect(scroller().scrollTop).toBe(100);
      expect(jumpButton()?.textContent).toContain("New messages");

      await act(async () => jumpButton()!.click());
      expect(scroller().scrollTop).toBe(2000);
    });

    it("follows a reply when the reader is already at the newest message", async () => {
      await render({ comments: first });
      metrics.scrollHeight = 2400;
      await render({ comments: [...first, message({ agent: "a-atlas" }, "2026-10-15T09:05:00", "reply")] });
      expect(scroller().scrollTop).toBe(2400);
      expect(jumpButton()).toBeUndefined();
      metrics.scrollHeight = 2000;
    });

    it("always goes to the newest message after I send one", async () => {
      await render({ comments: first });
      await readHistory();
      await render({ comments: [...first, message({ user: ME }, "2026-10-15T09:05:00", "mine")] });
      expect(scroller().scrollTop).toBe(2000);
    });
  });

  it("shows the reason instead of the composer when sending is off", async () => {
    await render({ composerDisabledReason: "Team Chat is off." });
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).toContain("Team Chat is off.");
  });
});
