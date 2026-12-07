import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import type { Agent } from "@greatstone/shared";
import { voiceCallsApi } from "@/api/voiceCalls";
import { isVoiceCallLive, voiceCallSessionFor, type VoiceCallPhase } from "@/lib/voice-call-session";
import { useOptionalSidebar } from "@/context/SidebarContext";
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
const stickyUnderHeader = "gs-under-page-bar z-raised bg-background/95 backdrop-blur";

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
 * Phones: a call icon in the chat header, like a phone's messaging app. The
 * thread scrolls the whole page on a phone, so a button above the thread
 * would sit off screen at the top of a long chat.
 */
export function VoiceCallHeaderButton({ companyId, agent }: { companyId: string; agent: Pick<Agent, "id" | "name"> }) {
  const isMobile = useOptionalSidebar()?.isMobile ?? false;
  const { status, session, live } = useVoiceCall(companyId, agent.id);
  if (!isMobile || (!status.data?.enabled && !live)) return null;
  return live ? (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11 shrink-0 text-destructive"
      aria-label={`End call with ${agent.name}`}
      onClick={() => void session.hangUp()}
      data-testid="voice-call-header-end"
    >
      <PhoneOff className="size-5" aria-hidden />
    </Button>
  ) : (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11 shrink-0"
      aria-label={`Call ${agent.name}`}
      onClick={() => void session.start()}
      data-testid="voice-call-header-start"
    >
      <Phone className="size-5" aria-hidden />
    </Button>
  );
}

export function VoiceCallBar({ companyId, agent }: { companyId: string; agent: Pick<Agent, "id" | "name"> }) {
  const isMobile = useOptionalSidebar()?.isMobile ?? false;
  const { status, session, snapshot, live } = useVoiceCall(companyId, agent.id);
  useEffect(() => () => session.dispose(), [session]);
  const elapsed = useElapsed(snapshot.startedAt, live);

  // Phones start calls from the header; the bar only shows a call in progress
  // or how the last one ended, pinned under the header so it stays in view.
  if (isMobile && snapshot.phase === "idle") return null;
  if (!status.data?.enabled && !live) return null;

  if (!live) {
    return (
      <div className={cn("flex items-center justify-end gap-2 border-b border-border px-4 py-1.5", isMobile && stickyUnderHeader)} data-testid="voice-call-bar">
        {snapshot.phase === "error" && snapshot.error ? (
          <span className="mr-auto truncate text-xs text-destructive">{snapshot.error}</span>
        ) : snapshot.phase === "ended" ? (
          <span className="mr-auto text-xs text-muted-foreground">Call ended. The transcript is saved in this chat's documents.</span>
        ) : null}
        <Button type="button" size="sm" variant="outline" onClick={() => void session.start()} data-testid="voice-call-start">
          <Phone className="h-4 w-4" aria-hidden />
          Call {agent.name}
        </Button>
      </div>
    );
  }

  const label = snapshot.activity ?? PHASE_LABEL[snapshot.phase];
  return (
    <div className={cn("flex flex-col gap-2 border-b border-border bg-muted/40 px-4 py-3", isMobile && stickyUnderHeader)} data-testid="voice-call-live" aria-live="polite">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "h-2.5 w-2.5 shrink-0 rounded-full",
            snapshot.phase === "speaking" ? "animate-pulse bg-primary" : snapshot.phase === "hearing" ? "animate-pulse bg-destructive" : snapshot.phase === "thinking" || snapshot.phase === "connecting" ? "animate-pulse bg-muted-foreground" : "bg-primary/60",
          )}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            {agent.name} <span className="font-normal text-muted-foreground">· {snapshot.muted ? "Muted" : label} · {elapsed}</span>
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={snapshot.muted}
          aria-label={snapshot.muted ? "Unmute" : "Mute"}
          onClick={() => session.toggleMute()}
        >
          {snapshot.muted ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
        </Button>
        <Button type="button" size="sm" variant="destructive" onClick={() => void session.hangUp()} data-testid="voice-call-hang-up">
          <PhoneOff className="h-4 w-4" aria-hidden />
          End
        </Button>
      </div>
      {snapshot.heard ? <p className="truncate text-xs text-muted-foreground">You: {snapshot.heard}</p> : null}
      {snapshot.reply ? <p className="line-clamp-3 text-sm text-foreground">{snapshot.reply}</p> : null}
      {snapshot.error ? <p className="text-xs text-destructive">{snapshot.error}</p> : null}
    </div>
  );
}
