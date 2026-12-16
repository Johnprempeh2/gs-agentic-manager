import { Loader2, Play, Square, Volume2 } from "lucide-react";
import { useOptionalCompany } from "@/context/CompanyContext";
import { replySpeech, useReplySpeech } from "@/lib/reply-speech";
import { cn } from "@/lib/utils";

/**
 * Listen: the speaker button on an agent reply (GRE-8807). Plays the reply in
 * the same voice as the phone voice notes; pressing it while playing stops,
 * and a paused reply resumes. Sized and coloured like the copy button beside
 * it so the footer row stays one quiet cluster.
 */
export function ListenToReplyButton({
  id,
  text,
  companyId: companyIdProp,
  className,
}: {
  /** The message's id: the shared player keeps one clip per reply. */
  id: string;
  text: string;
  /** Defaults to the selected company. */
  companyId?: string | null;
  className?: string;
}) {
  const company = useOptionalCompany();
  const companyId = companyIdProp ?? company?.selectedCompanyId ?? null;
  const speech = useReplySpeech();
  const mine = speech.id === id;
  const status = mine ? speech.status : "idle";

  if (!companyId || !text.trim() || !replySpeech.supported) return null;

  const label =
    status === "loading"
      ? "Getting the voice…"
      : status === "playing"
        ? "Stop reading"
        : status === "paused"
          ? "Carry on reading"
          : status === "error"
            ? speech.error ?? "Could not read this aloud"
            : "Listen";
  const note = mine && speech.truncated ? " (first part only)" : mine && speech.deviceVoice ? " (device voice)" : "";

  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
        (status === "playing" || status === "paused") && "text-primary",
        className,
      )}
      title={label + note}
      aria-label={label + note}
      aria-pressed={status === "playing"}
      data-testid="listen-to-reply"
      data-state={status}
      onClick={() => {
        if (status === "playing") replySpeech.stop();
        else replySpeech.toggle({ companyId, id, text });
      }}
    >
      {status === "loading" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : status === "playing" ? (
        <Square className="h-3.5 w-3.5" aria-hidden />
      ) : status === "paused" ? (
        <Play className="h-3.5 w-3.5" aria-hidden />
      ) : (
        <Volume2 className={cn("h-3.5 w-3.5", status === "error" && "text-destructive")} aria-hidden />
      )}
    </button>
  );
}
