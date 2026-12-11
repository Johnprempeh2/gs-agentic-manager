import { useState } from "react";
import { Check, Loader2, Vote } from "lucide-react";
import type { TeamChatPoll } from "@greatstone/shared";
import { cn } from "@/lib/utils";

export interface TeamChatPollCardProps {
  poll: TeamChatPoll;
  /** The bubble is the reader's own (accent background). */
  own?: boolean;
  onVote?: (optionIds: string[]) => Promise<void>;
}

/** A poll in a group chat: tap an option to vote, tap it again to take the vote back. */
export function TeamChatPollCard({ poll, own = false, onVote }: TeamChatPollCardProps) {
  const [pending, setPending] = useState<string | null>(null);
  const total = poll.options.reduce((sum, option) => sum + option.voters.length, 0);
  const choose = async (optionId: string) => {
    if (!onVote || pending) return;
    const picked = poll.mine.includes(optionId);
    const next = poll.multiple
      ? picked ? poll.mine.filter((id) => id !== optionId) : [...poll.mine, optionId]
      : picked ? [] : [optionId];
    setPending(optionId);
    try {
      await onVote(next);
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="flex min-w-56 flex-col gap-2" data-testid="team-chat-poll">
      <p className="flex items-start gap-1.5 font-medium">
        <Vote aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{poll.question}</span>
      </p>
      <ul className="flex flex-col gap-1.5" aria-label="Options">
        {poll.options.map((option) => {
          const count = option.voters.length;
          const share = total ? Math.round((count / total) * 100) : 0;
          const picked = poll.mine.includes(option.id);
          const who = option.voters.map((voter) => voter.name).join(", ");
          return (
            <li key={option.id}>
              <button
                type="button"
                aria-pressed={picked}
                disabled={!onVote || pending !== null}
                title={who || "No votes yet"}
                onClick={() => void choose(option.id)}
                className={cn(
                  "relative flex w-full items-center gap-2 overflow-hidden rounded-lg border px-2.5 py-1.5 text-left text-sm transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
                  own ? "border-current/30 hover:bg-white/10" : "border-border bg-background hover:bg-accent",
                  picked && (own ? "border-current" : "border-primary"),
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("absolute inset-y-0 left-0", own ? "bg-white/15" : "bg-primary/10")}
                  style={{ width: `${share}%` }}
                />
                <span className="relative flex size-4 shrink-0 items-center justify-center">
                  {pending === option.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    : picked ? <Check className="size-3.5" aria-hidden="true" /> : null}
                </span>
                <span className="relative min-w-0 flex-1 truncate">{option.label}</span>
                <span className="relative shrink-0 tabular-nums text-xs opacity-80">{count}</span>
              </button>
              {who ? <p className={cn("mt-0.5 truncate px-1 text-xs", own ? "opacity-80" : "text-muted-foreground")}>{who}</p> : null}
            </li>
          );
        })}
      </ul>
      <p className={cn("text-xs", own ? "opacity-80" : "text-muted-foreground")}>
        {poll.completedAt
          ? "Everyone has voted"
          : `${poll.voted} of ${poll.people} ${poll.people === 1 ? "person" : "people"} voted${poll.multiple ? ". Choose any" : ""}`}
      </p>
    </div>
  );
}
