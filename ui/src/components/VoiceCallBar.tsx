import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import type { Agent } from "@greatstone/shared";
import { voiceCallsApi } from "@/api/voiceCalls";
import { VoiceCallSession, type VoiceCallPhase } from "@/lib/voice-call-session";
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

export function VoiceCallBar({ companyId, agent }: { companyId: string; agent: Pick<Agent, "id" | "name"> }) {
  const status = useQuery({
    queryKey: ["voice-calls", "status", companyId],
    queryFn: () => voiceCallsApi.status(companyId),
    staleTime: 60_000,
    retry: false,
  });
  const sessionRef = useRef<VoiceCallSession | null>(null);
  if (!sessionRef.current) sessionRef.current = new VoiceCallSession(companyId, agent.id);
  const session = sessionRef.current;
  const snapshot = useSyncExternalStore(
    (listener) => {
      const unsubscribe = session.subscribe(listener);
      return () => {
        unsubscribe();
      };
    },
    () => session.state,
  );
  useEffect(() => () => session.dispose(), [session]);

  const live = !["idle", "ended", "error"].includes(snapshot.phase);
  const elapsed = useElapsed(snapshot.startedAt, live);

  if (!status.data?.enabled && !live) return null;

  if (!live) {
    return (
      <div className="flex items-center justify-end gap-2 border-b border-border px-4 py-1.5" data-testid="voice-call-bar">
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
    <div className="flex flex-col gap-2 border-b border-border bg-muted/40 px-4 py-3" data-testid="voice-call-live" aria-live="polite">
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
