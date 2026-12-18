import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { IssueReadReceipt } from "@greatstone/shared";
import { issuesApi } from "@/api/issues";
import { queryKeys } from "@/lib/queryKeys";

// Chat presence (GRE-8763): who else is typing, and who has seen my latest
// message. Live events (issue.typing, issue.read) refresh these at once; the
// polls are a floor for missed events and lapsed typing.

const TYPING_POLL_MS = 3_000;
const RECEIPTS_POLL_MS = 10_000;
/** Re-send "typing" this often while the person keeps typing (the server forgets after 6 s). */
const TYPING_PING_MS = 4_000;
/** Stop showing dots this long after the last keystroke. */
const TYPING_IDLE_MS = 5_000;

type ThreadMessage = { id: string; authorUserId: string | null; authorAgentId: string | null };

/**
 * "Seen" (one other reader) or "Seen by Ben, Everest" under my latest message,
 * when it is the last message in the thread and someone has read up to it.
 */
export function chatSeenLabel(
  messages: readonly ThreadMessage[],
  receipts: readonly IssueReadReceipt[],
  currentUserId: string | null,
): string | null {
  const last = messages.at(-1);
  if (!last || !currentUserId || last.authorAgentId || last.authorUserId !== currentUserId) return null;
  const position = new Map(messages.map((message, index) => [message.id, index]));
  const lastIndex = messages.length - 1;
  const seenBy = receipts.filter((receipt) => {
    const index = receipt.lastReadCommentId ? position.get(receipt.lastReadCommentId) : undefined;
    return index !== undefined && index >= lastIndex;
  });
  if (!seenBy.length) return null;
  if (receipts.length === 1) return "Seen";
  return `Seen by ${seenBy.map((receipt) => receipt.name).join(", ")}`;
}

/** Names of the people (not agents) typing in this chat right now, other than me. */
export function useTypingPeople(issueId: string | null | undefined) {
  const { data } = useQuery({
    queryKey: queryKeys.issues.typing(issueId ?? ""),
    queryFn: () => issuesApi.listTyping(issueId!),
    enabled: Boolean(issueId),
    refetchInterval: TYPING_POLL_MS,
  });
  return useMemo(
    () => (data?.typing ?? []).filter((entry) => entry.actorType === "user").map((entry) => entry.name),
    [data],
  );
}

export function useChatSeenLabel(
  issueId: string | null | undefined,
  messages: readonly ThreadMessage[],
  currentUserId: string | null,
) {
  const { data } = useQuery({
    queryKey: queryKeys.issues.readReceipts(issueId ?? ""),
    queryFn: () => issuesApi.listReadReceipts(issueId!),
    enabled: Boolean(issueId) && messages.length > 0,
    refetchInterval: RECEIPTS_POLL_MS,
  });
  return useMemo(() => chatSeenLabel(messages, data?.receipts ?? [], currentUserId), [messages, data, currentUserId]);
}

/**
 * Tells the chat I am typing. Call `onChange` with the composer text on each
 * edit and `stop` when the message is sent. Failures are ignored: typing dots
 * are a courtesy and must never get in the way of sending.
 */
export function useTypingSignal(issueId: string | null | undefined) {
  const lastPingRef = useRef(0);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const issueRef = useRef(issueId);

  const stop = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
    const id = issueRef.current;
    if (!lastPingRef.current || !id) return;
    lastPingRef.current = 0;
    void issuesApi.setTyping(id, false).catch(() => undefined);
  }, []);

  const onChange = useCallback((value: string) => {
    const id = issueRef.current;
    if (!id) return;
    if (!value.trim()) {
      stop();
      return;
    }
    const now = Date.now();
    if (now - lastPingRef.current >= TYPING_PING_MS) {
      lastPingRef.current = now;
      void issuesApi.setTyping(id, true).catch(() => undefined);
    }
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(stop, TYPING_IDLE_MS);
  }, [stop]);

  // Leaving the chat (or switching to another) ends typing in the old one.
  useEffect(() => {
    issueRef.current = issueId;
    return () => {
      stop();
    };
  }, [issueId, stop]);

  return { onChange, stop };
}
