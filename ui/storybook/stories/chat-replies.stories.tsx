import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { TaskChatBubble } from "@/components/task-chat/TaskChatBubble";
import { TaskChatBubbleActions } from "@/components/task-chat/TaskChatBubbleActions";
import { TaskChatReplyContext } from "@/components/task-chat/task-chat-reply";
import type { TaskChatMessageItem } from "@/components/task-chat/task-chat-model";
import { ChatReplyingTo, chatReplyTarget, type ChatReplyTarget } from "@/components/ChatReplyQuote";

const plan: TaskChatMessageItem = {
  id: "plan",
  kind: "message",
  author: "agent",
  authorName: "Everest",
  text: [
    "Here is the plan for this week:",
    "",
    "1. Ship the rover pilot launch plan on Tuesday.",
    "2. Book the lidar calibration for unit 3.",
    "3. Draft the safety checklist with the floor leads.",
  ].join("\n"),
  timestamp: "11:50 AM",
};

const ask: TaskChatMessageItem = {
  id: "ask",
  kind: "message",
  author: "human",
  text: "Can we move the lidar calibration to Thursday?",
  timestamp: "11:55 AM",
  sourceChannel: "imessage-photon",
  replyTo: {
    commentId: "plan",
    name: "Everest",
    excerpt: "Here is the plan for this week: 1. Ship the rover pilot launch plan on Tuesday. 2. Book the lidar calibration for unit 3. 3. Draft the safety checklist with the floor leads.",
  },
};

const answer: TaskChatMessageItem = {
  id: "answer",
  kind: "message",
  author: "agent",
  authorName: "Everest",
  text: "Yes. I moved it to Thursday at 10:00 and told Grace.",
  timestamp: "11:56 AM",
  replyTo: { commentId: "ask", name: "You", excerpt: "Can we move the lidar calibration to Thursday?" },
};

/** The agent chat thread with Reply on each message and the composer's "Replying to" line. */
function ReplyThread({ initialReply }: { initialReply?: ChatReplyTarget }) {
  const [replyTarget, setReplyTarget] = useState<ChatReplyTarget | null>(initialReply ?? null);
  const pick = (item: TaskChatMessageItem) =>
    setReplyTarget(chatReplyTarget({ id: item.id, body: item.text }, item.author === "human" ? "You" : item.authorName ?? "Agent"));
  return (
    <TaskChatReplyContext.Provider value={pick}>
      <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
        {[plan, ask, answer].map((item) => (
          <TaskChatBubble
            key={item.id}
            item={item}
            actions={item.author === "agent" ? <TaskChatBubbleActions copyText={item.text} onReply={() => pick(item)} /> : undefined}
          />
        ))}
        <div className="mt-6">
          {replyTarget ? <ChatReplyingTo target={replyTarget} onCancel={() => setReplyTarget(null)} /> : null}
          <div className="rounded-2xl border border-border bg-card p-3 text-sm text-muted-foreground">Message Everest…</div>
        </div>
      </div>
    </TaskChatReplyContext.Provider>
  );
}

const meta = {
  title: "Chat/Replies",
  component: ReplyThread,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ReplyThread>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Thread: Story = {};
export const ReplyingTo: Story = { args: { initialReply: chatReplyTarget({ id: "plan", body: plan.text }, "Everest") } };
export const Phone: Story = { ...ReplyingTo, globals: { viewport: { value: "mobile1", isRotated: false } } };
