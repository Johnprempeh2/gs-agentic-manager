import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DefaultChatAgentSection } from "@/components/DefaultChatAgentSection";
import { queryKeys } from "@/lib/queryKeys";
import { storybookAgents } from "../fixtures/paperclipData";

/**
 * Company settings, "Agents and work": the agent a new chat opens with
 * (GRE-8806). Empty means the team lead; paused agents cannot be chosen.
 */

const COMPANY_ID = "company-storybook";

const agents = [
  ...storybookAgents.map((agent) =>
    agent.id === "agent-cto" ? { ...agent, name: "Everest", role: "general", urlKey: "everest" } : agent),
  { ...storybookAgents[0]!, id: "agent-hermes", name: "Hermes Mac", role: "general", status: "idle", reportsTo: null, urlKey: "hermes-mac" },
  { ...storybookAgents[0]!, id: "agent-memory", name: "Codex memory link", role: "general", status: "paused", reportsTo: null, urlKey: "codex-memory-link" },
];

function withAgents(defaultChatAgentId: string | null) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.agents.list(COMPANY_ID), agents);
  return (
    <QueryClientProvider client={client}>
      <div className="p-6">
        <DefaultChatAgentSection company={{ id: COMPANY_ID, defaultChatAgentId }} />
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: "Settings/Default chat agent",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const TeamLead: Story = { render: () => withAgents(null) };
export const ChosenAgent: Story = { render: () => withAgents("agent-hermes") };
export const PausedChoice: Story = { render: () => withAgents("agent-memory") };
