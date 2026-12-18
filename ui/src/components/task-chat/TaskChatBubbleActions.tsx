import type {
  FeedbackDataSharingPreference,
  FeedbackVoteValue,
} from "@greatstone/shared";
import { useCopyAction } from "@/lib/use-copy-action";
import { IssueChatFeedbackButtons } from "@/components/AgentBubbleActionRow";
import { ListenToReplyButton } from "@/components/ListenToReplyButton";
import { Check, Copy, Reply, X } from "lucide-react";

/** Feedback-vote wiring for an agent bubble, resolved per comment by the host. */
export interface TaskChatBubbleFeedback {
  activeVote: FeedbackVoteValue | null;
  sharingPreference: FeedbackDataSharingPreference;
  termsUrl: string | null;
  onVote: (
    vote: FeedbackVoteValue,
    options?: { allowSharing?: boolean; reason?: string },
  ) => Promise<void>;
}

/**
 * Compact copy · 👍 · 👎 cluster prepended to an agent bubble's footer line
 * (PAP-413), leading the "✓ Worked · …" turn summary (or the bare timestamp
 * when the reply had no run activity). It reuses the shared
 * {@link IssueChatFeedbackButtons} so the redesigned task thread speaks the
 * same feedback language as the conference room's {@link AgentBubbleActionRow};
 * the timestamp stays owned by the summary/bubble, so it is not duplicated here.
 */
export function TaskChatBubbleActions({
  copyText,
  feedback,
  onReply,
  listen,
}: {
  copyText: string;
  feedback?: TaskChatBubbleFeedback | null;
  /** Reply to this message: the composer quotes it. */
  onReply?: () => void;
  /** Listen (GRE-8807): read this reply aloud; the id keeps one clip per reply. */
  listen?: { id: string; text: string } | null;
}) {
  const { copied, failed, copy } = useCopyAction(2000);
  const label = failed ? "Couldn’t copy message" : "Copy message";

  return (
    <div className="flex items-center gap-0.5" data-testid="task-chat-bubble-actions">
      <button
        type="button"
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        title={label}
        aria-label={label}
        onClick={() => {
          void copy(copyText);
        }}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5" />
        ) : failed ? (
          <X className="h-3.5 w-3.5 text-destructive" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
      {listen ? <ListenToReplyButton id={listen.id} text={listen.text} /> : null}
      {onReply ? (
        <button
          type="button"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          title="Reply"
          aria-label="Reply"
          onClick={onReply}
        >
          <Reply className="h-3.5 w-3.5" />
        </button>
      ) : null}
      {feedback ? (
        <IssueChatFeedbackButtons
          activeVote={feedback.activeVote}
          sharingPreference={feedback.sharingPreference}
          termsUrl={feedback.termsUrl}
          onVote={feedback.onVote}
        />
      ) : null}
    </div>
  );
}
