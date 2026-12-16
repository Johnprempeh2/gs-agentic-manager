import { useEffect, useRef } from "react";
import { replySpeech } from "@/lib/reply-speech";

export interface ReadableReply {
  id: string;
  text: string;
}

/**
 * Picks the replies that arrived since the last look and have not been read:
 * every id in `seen` is skipped, and every reply passed in is added to it.
 * The first call marks the whole thread as seen without reading anything, so
 * switching the feature on never replays history.
 */
export function newRepliesToRead(replies: readonly ReadableReply[], seen: Set<string>, primed: boolean): ReadableReply[] {
  const fresh: ReadableReply[] = [];
  for (const reply of replies) {
    if (seen.has(reply.id)) continue;
    seen.add(reply.id);
    if (primed && reply.text.trim()) fresh.push(reply);
  }
  return fresh;
}

/**
 * "Read replies aloud" (GRE-8807): while `enabled`, each new agent reply in
 * `replies` is read once, in order, by the shared player. Replies already on
 * screen when the switch goes on are not read. Nothing is marked seen until
 * `ready`, so a page that opens with the switch on waits for the history to
 * load rather than treating the whole thread as new.
 */
export function useAutoReadReplies({
  enabled,
  ready = true,
  companyId,
  replies,
}: {
  enabled: boolean;
  /** False while the thread's history is still loading. */
  ready?: boolean;
  companyId: string | null | undefined;
  replies: readonly ReadableReply[];
}) {
  const seenRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!enabled || !companyId || !ready) {
      seenRef.current = null;
      return;
    }
    const primed = seenRef.current !== null;
    const seen = seenRef.current ?? new Set<string>();
    seenRef.current = seen;
    for (const reply of newRepliesToRead(replies, seen, primed)) {
      replySpeech.enqueue({ companyId, id: reply.id, text: reply.text });
    }
  }, [enabled, ready, companyId, replies]);
}
