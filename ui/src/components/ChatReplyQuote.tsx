import { Reply, X } from "lucide-react";
import { issueCommentReplyExcerpt } from "@greatstone/shared";
import { Button } from "@/components/ui/button";
import { cn } from "../lib/utils";

/** The message a chat reply answers: who wrote it and a short quote. */
export interface ChatReplyTarget {
  commentId: string;
  name: string;
  excerpt: string;
}

export function chatReplyTarget(comment: { id: string; body: string }, name: string): ChatReplyTarget {
  return { commentId: comment.id, name, excerpt: issueCommentReplyExcerpt(comment.body) };
}

/** Small quote above a reply's text. It jumps to the quoted message. */
export function ChatReplyQuote({ target, own = false }: { target: ChatReplyTarget; own?: boolean }) {
  return (
    <a
      href={`#comment-${target.commentId}`}
      data-testid="chat-reply-quote"
      className={cn(
        "mb-1 block rounded-lg border-l-2 px-2 py-1 text-xs no-underline",
        own
          ? "border-current/60 bg-black/10 text-current"
          : "border-primary bg-background/60 text-muted-foreground hover:text-foreground",
      )}
    >
      <span className="font-medium">{target.name}</span>
      {target.excerpt ? <span className="line-clamp-2">{target.excerpt}</span> : null}
    </a>
  );
}

/** Above the composer while a reply is being written. */
export function ChatReplyingTo({
  target,
  onCancel,
  className,
}: {
  target: ChatReplyTarget;
  onCancel: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mb-1.5 flex items-center gap-2 rounded-lg border-l-2 border-primary bg-muted px-2.5 py-1.5 text-xs",
        className,
      )}
      data-testid="chat-replying-to"
    >
      <div className="min-w-0 flex-1">
        <div className="font-medium">Replying to {target.name}</div>
        {target.excerpt ? <div className="truncate text-muted-foreground">{target.excerpt}</div> : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6 shrink-0 rounded-full"
        aria-label="Cancel reply"
        onClick={onCancel}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}

/** Reply action on one chat message. Hover shows it on desktop; phones always show it. */
export function ChatReplyButton({ onReply, className }: { onReply: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label="Reply"
      title="Reply"
      onClick={onReply}
      className={cn(
        "rounded-full p-1 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/reply:opacity-100",
        className,
      )}
    >
      <Reply className="size-3.5" />
    </button>
  );
}
