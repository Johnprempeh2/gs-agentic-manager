import { useQuery } from "@tanstack/react-query";
import type { VoiceCallSettings, VoiceCallSpeechProvider } from "@greatstone/shared";
import { accessApi } from "@/api/access";
import { voiceCallsApi } from "@/api/voiceCalls";
import { useOptionalCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

const SPEECH_OPTIONS: ReadonlyArray<{ value: VoiceCallSpeechProvider; label: string; note: string }> = [
  {
    value: "local",
    label: "Local voice service",
    note: "Free. Speech runs on this server (graphics card, or processor on a plain server). Needs the voice service installed.",
  },
  {
    value: "openai",
    label: "Hosted speech (OpenAI)",
    note: "Nothing to install. Billed per use, roughly 1 to 3 pence a minute of talking. Needs the key in Integrations.",
  },
  { value: "off", label: "Off", note: "No Call button anywhere." },
];

const BRAIN_OPTIONS: ReadonlyArray<{ value: string; label: string; note: string }> = [
  { value: "haiku", label: "Quickest replies", note: "Claude Haiku. Best for a natural back and forth." },
  { value: "sonnet", label: "Deeper answers", note: "Claude Sonnet. A second or two slower to start talking." },
];

const VOICES: Record<"local" | "openai", ReadonlyArray<{ value: string; label: string }>> = {
  local: [
    { value: "bf_emma", label: "Emma (British)" },
    { value: "bf_isabella", label: "Isabella (British)" },
    { value: "bm_george", label: "George (British)" },
    { value: "bm_lewis", label: "Lewis (British)" },
  ],
  openai: [
    { value: "marin", label: "Marin" },
    { value: "cedar", label: "Cedar" },
    { value: "sage", label: "Sage" },
    { value: "ash", label: "Ash" },
  ],
};

const MINUTE_OPTIONS = [15, 30, 60] as const;

function Choice({ active, disabled, onClick, label, note }: { active: boolean; disabled: boolean; onClick: () => void; label: string; note?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      className={cn(
        "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        active ? "border-foreground bg-accent text-foreground" : "border-border bg-background hover:bg-accent/50",
      )}
      onClick={() => {
        if (!active) onClick();
      }}
    >
      <div className="text-sm font-medium">{label}</div>
      {note ? <div className="text-xs text-muted-foreground">{note}</div> : null}
    </button>
  );
}

/**
 * Voice calls with agents: how this install hears and speaks, and how quick
 * the agent's brain is. The brain always runs on the agent's own AI account.
 * Instance admins only; the server refuses the change for anyone else.
 */
export function VoiceCallSettingsSection({
  settings,
  disabled,
  onChange,
}: {
  settings: VoiceCallSettings | undefined;
  disabled: boolean;
  onChange: (next: VoiceCallSettings) => void;
}) {
  const selectedCompanyId = useOptionalCompany()?.selectedCompanyId ?? null;
  const boardAccess = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    retry: false,
  });
  const status = useQuery({
    queryKey: ["voice-calls", "status", selectedCompanyId, settings],
    queryFn: () => voiceCallsApi.status(selectedCompanyId!),
    enabled: !!selectedCompanyId,
    retry: false,
  });
  if (!boardAccess.data?.isInstanceAdmin) return null;

  const current: VoiceCallSettings = settings ?? {};
  const speech = current.speech ?? "local";
  const brainModel = current.brainModel ?? "haiku";
  const maxMinutes = current.maxMinutes ?? 30;
  const voices = speech === "off" ? [] : VOICES[speech];
  const voice = current.voice ?? voices[0]?.value;
  const update = (patch: Partial<VoiceCallSettings>) => onChange({ ...current, ...patch });

  return (
    <section data-testid="voice-call-settings-section">
      <div className="space-y-5">
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold">Voice calls</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Members can call an agent from its chat and talk hands-free. The agent looks things up in GSAM as you
            talk and hands bigger jobs to its written chat. It thinks on the agent's own AI account, the same one
            it uses for its work.
          </p>
          {status.data ? (
            <p className={cn("text-xs", status.data.enabled ? "text-muted-foreground" : "text-destructive")} data-testid="voice-call-settings-status">
              {status.data.enabled ? "Ready: the Call button shows in agent chats." : `Not available: ${status.data.detail ?? "unknown reason"}.`}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Speech</h3>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Voice call speech">
            {SPEECH_OPTIONS.map((option) => (
              <Choice
                key={option.value}
                active={speech === option.value}
                disabled={disabled}
                label={option.label}
                note={option.note}
                onClick={() => update({ speech: option.value, voice: undefined })}
              />
            ))}
          </div>
        </div>

        {speech !== "off" ? (
          <>
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Voice</h3>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Voice">
                {voices.map((option) => (
                  <Choice key={option.value} active={voice === option.value} disabled={disabled} label={option.label} onClick={() => update({ voice: option.value })} />
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Brain</h3>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Voice call brain">
                {BRAIN_OPTIONS.map((option) => (
                  <Choice
                    key={option.value}
                    active={brainModel === option.value}
                    disabled={disabled}
                    label={option.label}
                    note={option.note}
                    onClick={() => update({ brainModel: option.value })}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Longest call</h3>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Longest call">
                {MINUTE_OPTIONS.map((minutes) => (
                  <Choice key={minutes} active={maxMinutes === minutes} disabled={disabled} label={`${minutes} min`} onClick={() => update({ maxMinutes: minutes })} />
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
