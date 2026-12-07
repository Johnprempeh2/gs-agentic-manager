import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { AudioLines, Loader2, Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import type { Agent } from "@greatstone/shared";
import { voiceCallsApi } from "@/api/voiceCalls";
import { isVoiceCallLive, voiceCallSessionFor, type VoiceCallPhase } from "@/lib/voice-call-session";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/**
 * "Call" in an agent chat: a hands-free voice call with the agent, run on
 * this GSAM machine (local voice, the agent's brain on the subscription). It
 * stays hidden unless the machine's voice service is running.
 */

const PHASE_LABEL: Record<VoiceCallPhase, string> = {
  idle: "",
  connecting: "Connecting",
  listening: "Listening",
  hearing: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  ended: "Call ended",
  error: "Call dropped",
};

/** Phones scroll the page, so pin the bar just under the sticky page header. */
const stickyUnderHeader = "gs-under-page-bar z-raised";

function useElapsed(startedAt: number | null, running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!startedAt) return "0:00";
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function useVoiceCall(companyId: string, agentId: string) {
  const status = useQuery({
    queryKey: ["voice-calls", "status", companyId],
    queryFn: () => voiceCallsApi.status(companyId),
    staleTime: 60_000,
    retry: false,
  });
  const session = voiceCallSessionFor(companyId, agentId);
  const snapshot = useSyncExternalStore(
    (listener) => {
      const unsubscribe = session.subscribe(listener);
      return () => {
        unsubscribe();
      };
    },
    () => session.state,
  );
  return { status, session, snapshot, live: isVoiceCallLive(snapshot.phase) };
}

/**
 * The call control in an agent chat's header, like a messaging app: a tinted
 * phone button to start a call, and a red pill with the call's clock to end it.
 * It lives in the header on every screen size: on a phone the thread scrolls
 * the whole page, so anything above the thread sits off screen in a long chat.
 */
export function VoiceCallHeaderButton({ companyId, agent, isMobile }: { companyId: string; agent: Pick<Agent, "id" | "name">; isMobile: boolean }) {
  const { status, session, snapshot, live } = useVoiceCall(companyId, agent.id);
  const elapsed = useElapsed(snapshot.startedAt, live);
  if (!status.data?.enabled && !live) return null;
  if (live) {
    // On a phone the pinned call card carries End; one red button is enough.
    if (isMobile) return null;
    return (
      <Button
        type="button"
        variant="destructive"
        className="h-8 shrink-0 gap-1.5 rounded-full px-3"
        aria-label={`End call with ${agent.name}`}
        onClick={() => void session.hangUp()}
        data-testid="voice-call-header-end"
      >
        <PhoneOff className="size-4" aria-hidden />
        <span className="text-xs font-semibold tabular-nums">{elapsed}</span>
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn(
        "shrink-0 rounded-full bg-primary/10 text-primary hover:bg-primary/20 hover:text-primary",
        isMobile ? "mr-1 size-10 p-0" : "mr-1 h-8 gap-1.5 px-3",
      )}
      aria-label={`Call ${agent.name}`}
      title={`Call ${agent.name}`}
      onClick={() => void session.start()}
      data-testid="voice-call-header-start"
    >
      <Phone className={isMobile ? "size-5" : "size-4"} aria-hidden />
      {isMobile ? null : <span className="text-xs font-semibold">Call</span>}
    </Button>
  );
}

const PHASE_RING: Record<VoiceCallPhase, string> = {
  idle: "bg-muted text-muted-foreground",
  connecting: "bg-muted text-muted-foreground",
  listening: "bg-primary/15 text-primary",
  hearing: "bg-destructive/15 text-destructive",
  thinking: "bg-muted text-muted-foreground",
  speaking: "bg-primary text-primary-foreground",
  ended: "bg-muted text-muted-foreground",
  error: "bg-destructive/15 text-destructive",
};

/**
 * The call in progress (or how the last one ended), as a card above the
 * thread; on a phone it is pinned under the page header so it stays in view.
 * Calls start from the header button.
 */
export function VoiceCallBar({ companyId, agent, isMobile = false }: { companyId: string; agent: Pick<Agent, "id" | "name">; isMobile?: boolean }) {
  const { session, snapshot, live } = useVoiceCall(companyId, agent.id);
  useEffect(() => () => session.dispose(), [session]);
  const elapsed = useElapsed(snapshot.startedAt, live);

  if (snapshot.phase === "idle") return null;

  const wrap = cn("px-3 py-2 md:px-4", isMobile && stickyUnderHeader);
  if (!live) {
    return (
      <div className={wrap} data-testid="voice-call-bar">
        <div className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2 shadow-sm">
          <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", PHASE_RING[snapshot.phase])}>
            <PhoneOff className="size-4" />
          </span>
          <p className={cn("min-w-0 flex-1 text-xs", snapshot.phase === "error" ? "text-destructive" : "text-muted-foreground")}>
            {snapshot.phase === "error" && snapshot.error ? snapshot.error : "Call ended. The transcript is saved in this chat's documents."}
          </p>
          <Button type="button" size="sm" variant="ghost" className="shrink-0 rounded-full" onClick={() => void session.start()} data-testid="voice-call-start">
            <Phone className="size-4" aria-hidden />
            Call again
          </Button>
        </div>
      </div>
    );
  }

  const label = snapshot.muted ? "Muted" : snapshot.activity ?? PHASE_LABEL[snapshot.phase];
  const pulsing = snapshot.phase === "speaking" || snapshot.phase === "hearing" || snapshot.phase === "connecting" || snapshot.phase === "thinking";
  return (
    <div className={wrap} data-testid="voice-call-live" aria-live="polite">
      <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card px-3 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <span aria-hidden className="relative flex size-10 shrink-0 items-center justify-center">
            {pulsing ? <span className={cn("absolute inset-0 animate-ping rounded-full opacity-40", PHASE_RING[snapshot.phase])} /> : null}
            <span className={cn("relative flex size-10 items-center justify-center rounded-full transition-colors", PHASE_RING[snapshot.phase])}>
              {snapshot.muted ? <MicOff className="size-5" /> : snapshot.phase === "thinking" || snapshot.phase === "connecting" ? <Loader2 className="size-5 animate-spin" /> : <AudioLines className="size-5" />}
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">{agent.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {label} · <span className="tabular-nums">{elapsed}</span>
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            className={cn("size-10 shrink-0 rounded-full p-0", snapshot.muted ? "bg-foreground text-background hover:bg-foreground/90 hover:text-background" : "bg-muted")}
            aria-pressed={snapshot.muted}
            aria-label={snapshot.muted ? "Unmute" : "Mute"}
            onClick={() => session.toggleMute()}
          >
            {snapshot.muted ? <MicOff className="size-4" aria-hidden /> : <Mic className="size-4" aria-hidden />}
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="size-10 shrink-0 rounded-full p-0"
            aria-label="End call"
            onClick={() => void session.hangUp()}
            data-testid="voice-call-hang-up"
          >
            <PhoneOff className="size-4" aria-hidden />
          </Button>
        </div>
        {snapshot.heard ? <p className="truncate text-xs text-muted-foreground">You: {snapshot.heard}</p> : null}
        {snapshot.reply ? <p className="line-clamp-3 text-sm text-foreground">{snapshot.reply}</p> : null}
        {snapshot.error ? <p className="text-xs text-destructive">{snapshot.error}</p> : null}
      </div>
    </div>
  );
}
