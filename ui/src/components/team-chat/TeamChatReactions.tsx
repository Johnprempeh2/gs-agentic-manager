import { useState } from "react";
import { MessageCircleQuestion, Pin, PinOff, Reply, SmilePlus } from "lucide-react";
import { TEAM_CHAT_REACTIONS, type TeamChatReactionSummary } from "@greatstone/shared";
import { cn } from "@/lib/utils";

/** Reactions under a message, and a small picker to add one. */
export function TeamChatReactions({
  reactions = [],
  own = false,
  alwaysShowPicker = false,
  onToggle,
  onReply,
  askPrivately,
  pin,
}: {
  reactions?: TeamChatReactionSummary["reactions"];
  own?: boolean;
  /** Phones have no hover, so the add button stays visible there. */
  alwaysShowPicker?: boolean;
  onToggle: (emoji: string) => void;
  /** Reply to this message (quotes it in the message box). */
  onReply?: () => void;
  /** Ask the helper agent about this message in your own chat with it. */
  askPrivately?: { agentName: string; onAsk: () => void };
  /** Pin this message to the top of the chat, or take the pin off. */
  pin?: { pinned: boolean; onToggle: () => void };
}) {
  const [picking, setPicking] = useState(false);
  return (
    <div className={cn("flex flex-wrap items-center gap-1", own ? "justify-end" : "justify-start")} data-testid="team-chat-reactions">
      {reactions.map((reaction) => (
        <button
          key={reaction.emoji}
          type="button"
          aria-pressed={reaction.mine}
          title={reaction.by.map((who) => who.name).join(", ")}
          onClick={() => onToggle(reaction.emoji)}
          className={cn(
            "flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            reaction.mine ? "border-primary bg-primary/10" : "border-border bg-background hover:bg-accent",
          )}
        >
          <span aria-hidden="true">{reaction.emoji}</span>
          <span className="tabular-nums text-muted-foreground">{reaction.by.length}</span>
          <span className="sr-only">{`${reaction.emoji} from ${reaction.by.map((who) => who.name).join(", ")}`}</span>
        </button>
      ))}
      {picking ? (
        <span role="group" aria-label="Choose a reaction" className="flex items-center gap-0.5 rounded-full border border-border bg-background px-1 py-0.5 shadow-sm">
          {TEAM_CHAT_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React ${emoji}`}
              className="rounded-full px-1 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setPicking(false);
                onToggle(emoji);
              }}
            >
              {emoji}
            </button>
          ))}
        </span>
      ) : (
        <button
          type="button"
          aria-label="Add a reaction"
          title="Add a reaction"
          onClick={() => setPicking(true)}
          className={cn(
            "rounded-full p-0.5 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !alwaysShowPicker && !reactions.length && "opacity-0 group-hover/row:opacity-100",
          )}
        >
          <SmilePlus aria-hidden="true" className="size-3.5" />
        </button>
      )}
      {onReply ? (
        <button
          type="button"
          aria-label="Reply"
          title="Reply"
          onClick={onReply}
          className={cn(
            "rounded-full p-0.5 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !alwaysShowPicker && "opacity-0 group-hover/row:opacity-100",
          )}
        >
          <Reply aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
      {askPrivately ? (
        <button
          type="button"
          aria-label={`Ask ${askPrivately.agentName} about this, just you`}
          title={`Ask ${askPrivately.agentName} about this, just you`}
          onClick={askPrivately.onAsk}
          className={cn(
            "rounded-full p-0.5 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !alwaysShowPicker && "opacity-0 group-hover/row:opacity-100",
          )}
        >
          <MessageCircleQuestion aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
      {pin ? (
        <button
          type="button"
          aria-label={pin.pinned ? "Unpin" : "Pin to the top of the chat"}
          title={pin.pinned ? "Unpin" : "Pin to the top of the chat"}
          aria-pressed={pin.pinned}
          onClick={pin.onToggle}
          className={cn(
            "rounded-full p-0.5 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            pin.pinned ? "text-primary" : !alwaysShowPicker && "opacity-0 group-hover/row:opacity-100",
          )}
        >
          {pin.pinned ? <PinOff aria-hidden="true" className="size-3.5" /> : <Pin aria-hidden="true" className="size-3.5" />}
        </button>
      ) : null}
    </div>
  );
}
