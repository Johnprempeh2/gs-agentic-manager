import { useEffect } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChatOwnerBanner } from "@/components/ChatOwnerBanner";
import { CommandPalette } from "@/components/CommandPalette";
import { DefaultChatAgentSection } from "@/components/DefaultChatAgentSection";
import { openCommandPalette } from "@/lib/global-search";
import { queryKeys } from "@/lib/queryKeys";
import { storybookAgents, storybookIssues } from "../fixtures/paperclipData";

/**
 * A chat with an agent belongs to one person (GRE-8949). Its title names the
 * owner, only the owner can write in it, and other people see it only when
 * the company turns on "Owners and admins can read other people's chats".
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

function ReaderView({ oversight }: { oversight: boolean }) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.agents.list(COMPANY_ID), [
    ...storybookAgents.map((agent) => (agent.id === "agent-cto" ? { ...agent, name: "Everest", urlKey: "everest" } : agent)),
  ]);
  return (
    <QueryClientProvider client={client}>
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
        <DefaultChatAgentSection company={{ id: COMPANY_ID, defaultChatAgentId: null, agentChatOversight: oversight }} />
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: "Product/Personal chat owner",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** John reads Ben's chat with oversight on: a banner, and no message box. */
export const ReadingSomeoneElsesChat: Story = { render: () => <ReaderView oversight /> };

/** The company switch, off by default: each chat is private to its owner. */
export const PrivateByDefault: Story = { render: () => <ReaderView oversight={false} /> };

/** Search names whose chat each result is. */
export const SearchShowsWhoseChat: Story = { render: () => <SearchChats /> };
