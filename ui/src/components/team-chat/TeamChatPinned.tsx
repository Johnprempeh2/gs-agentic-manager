import { useState } from "react";
import { ChevronDown, Pin, X } from "lucide-react";
import type { TeamChatOpenItems } from "@greatstone/shared";
import { cn } from "@/lib/utils";

type Pinned = NonNullable<TeamChatOpenItems["pinned"]>;

/** The newest pin as one line at the top of a group; tap the count to see every pin. */
export function TeamChatPinned({ pinned, onUnpin }: { pinned: Pinned; onUnpin: (commentId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [first] = pinned;
  if (!first) return null;
  const more = pinned.length - 1;
  return (
    <div className="rounded-md border border-border bg-muted/40 px-2 py-1 text-xs" data-testid="team-chat-pinned">
      <div className="flex min-w-0 items-center gap-1.5">
        <Pin aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        <a href={`#comment-${first.commentId}`} className="min-w-0 flex-1 truncate text-foreground hover:underline" title={`${first.author}: ${first.text}`}>
          {first.text}
        </a>
        {more > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="flex shrink-0 items-center gap-0.5 rounded-full px-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {`${more} more`}
            <ChevronDown aria-hidden="true" className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </button>
        ) : (
          <UnpinButton onClick={() => onUnpin(first.commentId)} />
        )}
      </div>
      {open ? (
        <ul className="mt-1.5 flex flex-col gap-1">
          {pinned.map((pin) => (
            <li key={pin.commentId} className="flex min-w-0 items-center gap-2">
              <a href={`#comment-${pin.commentId}`} className="min-w-0 flex-1 truncate text-foreground hover:underline">{pin.text}</a>
              <span className="shrink-0 text-muted-foreground">{pin.author}</span>
              <UnpinButton onClick={() => onUnpin(pin.commentId)} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function UnpinButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Unpin"
      title="Unpin"
      onClick={onClick}
      className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X aria-hidden="true" className="size-3" />
    </button>
  );
}
