import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { TaskChatComposer, type CommentReassignment } from "@/components/task-chat/TaskChatComposer";

const OPTIONS = [
  { id: "user:john", label: "Ada Example" },
  { id: "agent:everest", label: "Everest" },
  { id: "agent:lintel", label: "Lintel" },
];

function describeSend(reassignment?: CommentReassignment) {
  if (!reassignment) return "Plain message to Everest. The task stays in review with you.";
  return `Task goes back to Everest (status ${reassignment.status ?? "unchanged"}). Everest wakes with your note.`;
}

function ReviewReplyExample({ viaReviewStage }: { viaReviewStage: boolean }) {
  const [sent, setSent] = useState<Array<{ body: string; result: string }>>([]);
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <div className="rounded-lg border border-border bg-card p-4 text-sm">
        <p className="text-xs font-medium text-muted-foreground">Everest · sent for your review</p>
        <p className="mt-1 text-foreground">
          The Acme survey pack is ready. Every feature from your 10 screenshots is now in the catalogue.
        </p>
      </div>
      {sent.map((item, index) => (
        <div key={index} className="ml-auto max-w-md rounded-lg bg-accent p-3 text-sm">
          <p className="text-foreground">{item.body}</p>
          <p className="mt-1 text-xs text-muted-foreground">{item.result}</p>
        </div>
      ))}
      <TaskChatComposer
        workMode="standard"
        issueStatus="in_review"
        enableReassign
        reassignOptions={OPTIONS}
        currentAssigneeValue="user:john"
        reviewReply={{ agentId: "everest", recipientValue: "agent:everest", viaReviewStage }}
        onAdd={async (body, _reopen, reassignment) => {
          setSent((current) => [...current, { body, result: describeSend(reassignment) }]);
        }}
      />
    </div>
  );
}

const meta = {
  title: "Chat/Reviewer reply",
  component: ReviewReplyExample,
  parameters: {
    docs: {
      description: {
        component:
          "A task in review with the viewer as reviewer (GRE-6542). The composer addresses the agent that sent it, not the viewer. With a review stage the message wakes the agent, which answers or takes the task back for changes; a plain handoff goes back to the agent in To do.",
      },
    },
  },
  args: { viaReviewStage: true },
} satisfies Meta<typeof ReviewReplyExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ReviewStage: Story = {};
/** The agent handed the task to the viewer without a review stage: the task goes back to To do. */
export const PlainHandoff: Story = { args: { viaReviewStage: false } };
