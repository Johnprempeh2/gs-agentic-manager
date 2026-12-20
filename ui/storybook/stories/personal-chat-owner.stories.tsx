import { useEffect } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChatOwnerBanner } from "@/components/ChatOwnerBanner";
import { CommandPalette } from "@/components/CommandPalette";
import { openCommandPalette } from "@/lib/global-search";
import { storybookIssues } from "../fixtures/paperclipData";

/**
 * A chat with an agent belongs to one person (GRE-8949). Its title names the
 * owner, only the owner can write in it, and company owners and admins may
 * read it (John, GRE-296). Other members cannot see it.
 */

const COMPANY_ID = "company-storybook";

const bensChat = {
  id: "issue-bens-chat",
  title: "Ben's chat with Everest",
  conversationAgentId: "agent-everest",
  conversationUserId: "user-ben",
};

const chatTasks = [
  { ...storybookIssues[0]!, id: "issue-johns-chat", identifier: "GRE-296", title: "John's chat with Everest", status: "in_review" },
  { ...storybookIssues[1]!, id: "issue-bens-chat", identifier: "GRE-478", title: "Ben's chat with Everest", status: "in_review" },
];

function installChatSearchFetch() {
  const marker = window as typeof window & { __chatOwnerStoryFetch?: boolean };
  if (marker.__chatOwnerStoryFetch) return;
  marker.__chatOwnerStoryFetch = true;
  const inner = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.origin);
    if ((init?.method ?? "GET").toUpperCase() === "GET") {
      if (/\/api\/companies\/[^/]+\/issues$/.test(url.pathname)) return Response.json(chatTasks);
      if (/\/api\/companies\/[^/]+\/search$/.test(url.pathname)) return Response.json({ query: "chat", results: [] });
    }
    return inner(input, init);
  };
}

function SearchChats() {
  installChatSearchFetch();
  useEffect(() => {
    const timer = window.setTimeout(() => openCommandPalette("chat with everest"), 50);
    return () => window.clearTimeout(timer);
  }, []);
  return <CommandPalette />;
}

function ReaderView() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <div className="text-sm font-medium">Ben's chat with Everest</div>
      <ChatOwnerBanner
        issue={bensChat}
        currentUserId="user-john"
        userLabelMap={new Map([["user-ben", "Ben Example"]])}
      />
      <p className="text-sm text-muted-foreground">
        The messages show here as usual. There is no message box: only Ben can write in this chat.
      </p>
    </div>
  );
}

const meta = {
  title: "Product/Personal chat owner",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** John, an admin, reads Ben's chat: a banner, and no message box. */
export const ReadingSomeoneElsesChat: Story = { render: () => <ReaderView /> };

/** Search names whose chat each result is. */
export const SearchShowsWhoseChat: Story = { render: () => <SearchChats /> };
