import { useId } from "react";
import { AudioLines, Square } from "lucide-react";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { Button } from "@/components/ui/button";
import { useReadRepliesAloud } from "@/lib/read-aloud-prefs";
import { replySpeech, useReplySpeech } from "@/lib/reply-speech";
import { cn } from "@/lib/utils";

/**
 * "Read replies aloud" (GRE-8807): a small switch above the chat composer.
 * While on, each new agent reply is read once in the voice-note voice. The
 * row also shows when a reply is being read, with a Stop button.
 */
export function ReadAloudSwitch({ className }: { className?: string }) {
  const [enabled, setEnabled] = useReadRepliesAloud();
  const speech = useReplySpeech();
  const labelId = useId();
  if (!replySpeech.supported) return null;
  const reading = speech.status === "playing" || speech.status === "loading";

  return (
    <div
      className={cn("flex min-h-7 flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground", className)}
      data-testid="read-aloud-switch"
    >
      <ToggleSwitch
        checked={enabled}
        aria-labelledby={labelId}
        onCheckedChange={(next) => {
          // Flipping the switch is a tap: it wakes audio so replies that
          // arrive later may play on iPhone.
          replySpeech.unlock();
          setEnabled(next);
          if (!next) replySpeech.stop();
        }}
      />
      <span id={labelId} className="select-none">
        Read replies aloud
      </span>
      {reading ? (
        <span className="flex items-center gap-1.5" aria-live="polite">
          <AudioLines aria-hidden className="size-3.5 animate-pulse text-primary" />
          <span>{speech.status === "loading" ? "Getting the voice…" : speech.deviceVoice ? "Reading (device voice)" : "Reading"}</span>
          <Button size="icon-xs" variant="ghost" onClick={() => replySpeech.stop()} aria-label="Stop reading">
            <Square className="size-3.5" aria-hidden />
          </Button>
        </span>
      ) : speech.status === "error" && speech.error ? (
        <span className="text-destructive" role="status">
          {speech.error}
        </span>
      ) : null}
    </div>
  );
}
