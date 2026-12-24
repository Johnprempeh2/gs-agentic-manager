import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { VOICE_CALL_TERM_MAX, VOICE_CALL_VOCABULARY_MAX, type VoiceCallSettings, type VoiceCallSpeechProvider } from "@greatstone/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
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
  // Phonon voices first: livelier, and they need no graphics card. Tilly is
  // Everest's voice (John, 24 Dec 2026). The bf_/bm_ voices are Kokoro's.
  local: [
    { value: "Tilly", label: "Tilly (British)" },
    { value: "Imogen", label: "Imogen (British)" },
    { value: "Maeve", label: "Maeve (British)" },
    { value: "Hugh", label: "Hugh (British)" },
    { value: "Alfie", label: "Alfie (British)" },
    { value: "bf_emma", label: "Emma (British, older voice)" },
    { value: "bf_isabella", label: "Isabella (British, older voice)" },
    { value: "bm_george", label: "George (British, older voice)" },
    { value: "bm_lewis", label: "Lewis (British, older voice)" },
  ],
  openai: [
    { value: "marin", label: "Marin" },
    { value: "cedar", label: "Cedar" },
    { value: "sage", label: "Sage" },
    { value: "ash", label: "Ash" },
  ],
};

const MINUTE_OPTIONS = [15, 30, 60] as const;

/** One term per line (commas also split), cleaned, unique, within the limits. */
export function parseVocabulary(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n,]/)) {
    const term = raw.replace(/\s+/g, " ").trim().slice(0, VOICE_CALL_TERM_MAX);
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
  }
  return out.slice(0, VOICE_CALL_VOCABULARY_MAX);
}

function VocabularyEditor({ terms, disabled, onSave }: { terms: string[]; disabled: boolean; onSave: (terms: string[]) => void }) {
  const saved = terms.join("\n");
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  const next = parseVocabulary(draft);
  const changed = next.join("\n") !== saved;
  return (
    <div className="space-y-2">
      <Textarea
        aria-label="Words to listen for"
        data-testid="voice-call-vocabulary"
        rows={4}
        disabled={disabled}
        placeholder={"One per line, for example:\nStrata Freight\nDagon"}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {changed ? (
        <Button size="sm" disabled={disabled} onClick={() => onSave(next)}>
          Save words
        </Button>
      ) : null}
    </div>
  );
}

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
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">After the call</h3>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="After the call">
                <Choice
                  active={current.followUp !== false}
                  disabled={disabled}
                  label="Send a follow-up"
                  note="After you hang up, the agent sends a short message in its chat: what it is doing next and anything it needs from you."
                  onClick={() => update({ followUp: undefined })}
                />
                <Choice
                  active={current.followUp === false}
                  disabled={disabled}
                  label="Just save the transcript"
                  note="The transcript is saved in the chat's documents and nothing else is sent."
                  onClick={() => update({ followUp: false })}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Words to listen for</h3>
              <p className="max-w-2xl text-xs text-muted-foreground">
                Calls already know your agents, projects and CRM names. Add any other names, products or jargon it
                should hear right. When you correct a mis-heard word on a call, the agent learns it and it shows below.
              </p>
              <VocabularyEditor terms={current.vocabulary ?? []} disabled={disabled} onSave={(vocabulary) => update({ vocabulary })} />
              {(current.corrections ?? []).length > 0 ? (
                <ul className="space-y-1" data-testid="voice-call-corrections" aria-label="Learned from calls">
                  {(current.corrections ?? []).map((item) => (
                    <li key={item.heard} className="flex items-center gap-2 text-sm">
                      <span className="text-muted-foreground line-through">{item.heard}</span>
                      <span className="text-muted-foreground">means</span>
                      <span className="font-medium">{item.meant}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={`Forget ${item.heard}`}
                        onClick={() => update({ corrections: (current.corrections ?? []).filter((other) => other.heard !== item.heard) })}
                      >
                        Forget
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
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
