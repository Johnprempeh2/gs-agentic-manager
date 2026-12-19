import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { BellOff, MoreHorizontal, Pin, PinOff, Search, Users } from "lucide-react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { deriveInitials } from "@/components/Identity";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { formatConversationTime, matchesConversation, type Conversation } from "@/lib/conversations";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { LabelledMark } from "@/components/ui/labelled-mark";

/** Three bouncing dots: someone is replying. Still under reduced motion. */
export function TypingDots({ className }: { className?: string }) {
  return (
    <span className={cn("gs-typing", className)} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

/** A conversation's face: the agent's avatar, a person's initials, or a group mark. */
const AVATAR = { 24: { box: "size-6 text-(length:--text-nano)", inner: 20 }, 32: { box: "size-8 text-xs", inner: 24 }, 40: { box: "size-10 text-xs", inner: 32 } } as const;

export function ConversationAvatar({ row, size = 40 }: { row: Pick<Conversation, "kind" | "name" | "agent">; size?: 24 | 32 | 40 }) {
  const { box, inner } = AVATAR[size];
  return (
    <span className={cn("gs-convo-avatar flex shrink-0 items-center justify-center rounded-full font-semibold text-foreground", box)}>
      {row.kind === "agent" ? (
        <AgentAvatar agent={row.agent} name={row.name} size={inner} />
      ) : row.kind === "group" ? (
        <Users aria-hidden="true" className="size-1/2" />
      ) : (
        deriveInitials(row.name)
      )}
    </span>
  );
}

function preview(row: Conversation): string {
  if (row.lastMessagePreview) return `${row.lastMessageFromMe ? "You: " : ""}${row.lastMessagePreview}`;
  return row.kind === "agent" ? `Say hello to ${row.name}` : "No messages yet";
}

export interface ConversationListProps {
  rows: readonly Conversation[];
  activeKey?: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  isPinned?: (row: Conversation) => boolean;
  /** Pin or unpin a row from the list: long-press on a phone, right-click or the row's menu on a computer. */
  onTogglePin?: (row: Conversation) => void;
  /** The "New chat" control, floated at the bottom of the list. */
  newMessage?: ReactNode;
  /** Shown above the rows (a load error with a retry). */
  notice?: ReactNode;
  onOpen?: (row: Conversation) => void;
  className?: string;
}

/**
 * The left pane of Messages, like every messenger: search on top, then one
 * row per conversation (avatar, name, time, a one-line preview, unread count),
 * and a floating New chat button. Pinned rows sit under "Pinned" at the top.
 * Ordering is the caller's (lib/conversations orderConversations); search
 * filters names and previews.
 */
export function ConversationList({
  rows,
  activeKey,
  query,
  onQueryChange,
  isPinned,
  onTogglePin,
  newMessage,
  notice,
  onOpen,
  className,
}: ConversationListProps) {
  const shown = rows.filter((row) => matchesConversation(row, query));
  const pinnedRows = isPinned ? shown.filter(isPinned) : [];
  const otherRows = isPinned ? shown.filter((row) => !isPinned(row)) : shown;
  const sections = pinnedRows.length
    ? [
      { id: "pinned", label: "Pinned", rows: pinnedRows },
      ...(otherRows.length ? [{ id: "all", label: "All chats", rows: otherRows }] : []),
    ]
    : [{ id: "all", label: null, rows: otherRows }];
  return (
    <div className={cn("relative flex min-h-0 flex-1 flex-col", className)} data-testid="conversation-list">
      <div className="px-3 pb-2 pt-1">
        <label className="relative block">
          <span className="sr-only">Search messages</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search names and messages"
            className="h-10 rounded-full pl-9"
          />
        </label>
      </div>
      {notice}
      <ul aria-label="Conversations" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-24">
        {shown.length === 0 ? (
          <li className="px-3 py-8 text-center text-sm text-muted-foreground">
            {query.trim() ? "No conversations match." : "No conversations yet. Start one below."}
          </li>
        ) : null}
        {sections.map((section) => (
          <li key={section.id} className="flex flex-col gap-0.5">
            {section.label ? (
              <h3 className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground" data-testid={`conversation-section-${section.id}`}>
                {section.label}
              </h3>
            ) : null}
            <ul aria-label={section.label ?? undefined} className="flex flex-col gap-0.5">
              {section.rows.map((row) => (
                <ConversationRow
                  key={row.key}
                  row={row}
                  active={row.key === activeKey}
                  pinned={isPinned?.(row) ?? false}
                  onOpen={onOpen}
                  onTogglePin={onTogglePin}
                />
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {newMessage ? <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-end p-4 max-md:fixed max-md:bottom-(--mobile-nav-content-inset) [&>*]:pointer-events-auto">{newMessage}</div> : null}
    </div>
  );
}

const LONG_PRESS_MS = 500;

/**
 * One conversation. Long-press (phone) or right-click opens its menu, as in
 * every messenger; on a computer the ⋯ button shows on hover and focus.
 */
function ConversationRow({ row, active, pinned, onOpen, onTogglePin }: {
  row: Conversation;
  active: boolean;
  pinned: boolean;
  onOpen?: (row: Conversation) => void;
  onTogglePin?: (row: Conversation) => void;
}) {
  const [menu, setMenu] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const unread = row.unreadCount > 0 && !active;
  const time = row.lastMessageAt ? formatConversationTime(row.lastMessageAt) : null;
  const cancelPress = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const menuHandlers = onTogglePin
    ? {
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        setMenu(true);
      },
      onTouchStart: () => {
        pressed.current = false;
        cancelPress();
        timer.current = setTimeout(() => {
          pressed.current = true;
          setMenu(true);
        }, LONG_PRESS_MS);
      },
      onTouchMove: cancelPress,
      onTouchEnd: cancelPress,
      onTouchCancel: cancelPress,
    }
    : {};
  return (
    <li className="group relative">
      <Link
        to={row.href}
        onClick={(event) => {
          // A long-press opened the menu: the lifted finger must not open the chat too.
          if (pressed.current) {
            event.preventDefault();
            pressed.current = false;
            return;
          }
          onOpen?.(row);
        }}
        {...menuHandlers}
        aria-current={active ? "page" : undefined}
        data-conversation={row.key}
        data-selected={active ? "true" : undefined}
        className={cn(
          "gs-row relative flex min-h-16 select-none items-center gap-3 rounded-xl px-3 py-2 outline-none transition-colors [-webkit-touch-callout:none] hover:bg-accent focus-visible:ring-(length:--rad-3) focus-visible:ring-ring",
          onTogglePin && "pointer-fine:group-hover:pr-11 pointer-fine:group-focus-within:pr-11",
          active && "bg-accent",
        )}
      >
          <span className="relative shrink-0">
            <ConversationAvatar row={row} />
            {row.typing || row.workingOn > 0 ? (
              <span
                aria-hidden="true"
                data-testid="conversation-live-dot"
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-background",
                  row.typing ? "animate-pulse bg-status-running" : "bg-status-success",
                )}
              />
            ) : null}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-baseline gap-2">
              <span className={cn("min-w-0 flex-1 truncate text-sm text-foreground", unread ? "font-bold" : "font-semibold")}>{row.name}</span>
              {time ? (
                <time dateTime={row.lastMessageAt!} className={cn("shrink-0 text-xs", unread ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {time}
                </time>
              ) : null}
            </span>
            <span className="flex items-center gap-2">
              {row.typing ? (
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium text-foreground">
                  <TypingDots />
                  <span className="truncate">Typing</span>
                </span>
              ) : (
                <span className={cn("min-w-0 flex-1 truncate text-sm", unread ? "font-medium text-foreground" : "text-muted-foreground")}>
                  {preview(row)}
                </span>
              )}
              {row.muted ? <BellOff aria-label="Muted" className="size-3.5 shrink-0 text-muted-foreground" /> : null}
              {pinned ? <Pin aria-label="Pinned" className="size-3.5 shrink-0 text-muted-foreground" /> : null}
              {unread && (row.unreadForMe ?? 0) > 0 ? (
                <LabelledMark
                  className="grid size-5 shrink-0 place-items-center rounded-full border border-primary text-xs font-bold text-primary"
                  label={`${row.unreadForMe} for you`}
                  live
                  title="Mentions you or replies to you"
                  data-testid="conversation-for-you"
                >
                  @
                </LabelledMark>
              ) : null}
              {unread ? (
                <LabelledMark
                  className="min-w-5 shrink-0 rounded-full bg-primary px-1.5 text-center text-xs font-bold leading-5 text-primary-foreground"
                  label={`${row.unreadCount} unread`}
                  live
                >
                  {row.unreadCount > 99 ? "99+" : row.unreadCount}
                </LabelledMark>
              ) : null}
            </span>
          </span>
      </Link>
      {onTogglePin ? (
        <DropdownMenu open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`More for ${row.name}`}
              className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-muted-foreground opacity-0 outline-none hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:ring-(length:--rad-3) focus-visible:ring-ring group-hover:opacity-100 data-[state=open]:opacity-100 pointer-coarse:pointer-events-none"
            >
              <MoreHorizontal aria-hidden="true" className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onTogglePin(row)} data-testid="conversation-toggle-pin">
              {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
              {pinned ? "Unpin" : "Pin to top"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}
