import { useId, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  AGENT_GEM_CUTS,
  AGENT_GEM_CUT_LABELS,
  AGENT_GEM_STYLES,
  AGENT_GEM_STYLE_LABELS,
  AGENT_PALETTE_GROUPS,
  agentAppearanceEquals,
  agentPaletteLabel,
  gemAppearance,
  isGreatstoneAgentPalette,
  toGemAppearance,
  withAgentPalette,
  type AgentAppearance,
  type AgentAvatarSize,
  type AgentPaletteId,
  type GemAgentAppearance,
} from "@greatstone/shared";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "./AgentAvatar";

const GROUP_LAYOUT: Record<(typeof AGENT_PALETTE_GROUPS)[number]["id"], { columns: string; size: AgentAvatarSize }> = {
  greatstone: { columns: "grid-cols-4", size: 48 },
  classic: { columns: "grid-cols-6", size: 32 },
};

export function agentPaletteDescription(paletteId: string) {
  return `${agentPaletteLabel(paletteId)}, ${isGreatstoneAgentPalette(paletteId) ? "Greatstone" : "Classic"}`;
}

interface AgentPaletteGridProps {
  value: AgentPaletteId;
  onChange: (paletteId: AgentPaletteId) => void;
  disabled?: boolean;
  /** Preview each colour in this gem's style and cut. Defaults to a refined brilliant. */
  look?: AgentAppearance;
}

/**
 * Every agent palette as one native radio group, Greatstone first. Native
 * radios give Tab-into-group and arrow-key selection for free; each tile shows
 * the real gem in that palette plus a check mark (not colour alone) on
 * the chosen one.
 */
export function AgentPaletteGrid({ value, onChange, disabled, look }: AgentPaletteGridProps) {
  const name = useId();
  return (
    <div className="space-y-3">
      {AGENT_PALETTE_GROUPS.map((group) => {
        const layout = GROUP_LAYOUT[group.id];
        return (
          <fieldset key={group.id} className="min-w-0 space-y-1.5" disabled={disabled}>
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</legend>
            <div className={cn("grid gap-1", layout.columns)}>
              {group.paletteIds.map((paletteId) => {
                const label = agentPaletteLabel(paletteId);
                return (
                  <label key={paletteId} title={label} data-palette-id={paletteId} className="relative flex cursor-pointer justify-center">
                    <input
                      type="radio"
                      name={name}
                      value={paletteId}
                      checked={value === paletteId}
                      onChange={() => onChange(paletteId)}
                      aria-label={label}
                      className="peer sr-only"
                    />
                    <span className="flex w-full justify-center rounded-md border-2 border-transparent p-0.5 transition-colors hover:bg-accent/60 peer-checked:border-primary peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background peer-disabled:cursor-not-allowed">
                      <AgentAvatar appearance={look ? withAgentPalette(toGemAppearance(look), paletteId) : gemAppearance(paletteId)} size={layout.size} />
                    </span>
                    <span aria-hidden="true" className="absolute right-0 top-0 hidden size-4 items-center justify-center rounded-full bg-primary text-primary-foreground peer-checked:flex">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

interface ChoiceGridProps<T extends string> {
  legend: string;
  options: readonly T[];
  value: T;
  label: (option: T) => string;
  preview: (option: T) => AgentAppearance;
  onChange: (option: T) => void;
  columns: string;
  size: AgentAvatarSize;
  disabled?: boolean;
  showLabels?: boolean;
}

/** A native radio group of avatar tiles, the same pattern as the colour grid. */
function AvatarChoiceGrid<T extends string>({ legend, options, value, label, preview, onChange, columns, size, disabled, showLabels }: ChoiceGridProps<T>) {
  const name = useId();
  return (
    <fieldset className="min-w-0 space-y-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{legend}</legend>
      <div className={cn("grid gap-1", columns)}>
        {options.map((option) => (
          <label key={option} title={label(option)} data-option={option} className="relative flex cursor-pointer justify-center">
            <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} aria-label={label(option)} className="peer sr-only" />
            <span className="flex w-full flex-col items-center gap-0.5 rounded-md border-2 border-transparent p-0.5 transition-colors hover:bg-accent/60 peer-checked:border-primary peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background peer-disabled:cursor-not-allowed">
              <AgentAvatar appearance={preview(option)} size={size} />
              {showLabels ? <span className="text-xs leading-tight text-muted-foreground">{label(option)}</span> : null}
            </span>
            <span aria-hidden="true" className="absolute right-0 top-0 hidden size-4 items-center justify-center rounded-full bg-primary text-primary-foreground peer-checked:flex">
              <Check className="size-3" strokeWidth={3} />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Plain-words name of a look, for the preview caption. */
export function agentAppearanceDescription(appearance: AgentAppearance) {
  const gem = toGemAppearance(appearance);
  return `${AGENT_GEM_STYLE_LABELS[gem.gemStyle]} ${AGENT_GEM_CUT_LABELS[gem.gemCut].toLowerCase()} gem, ${agentPaletteDescription(gem.paletteId)}`;
}

interface AgentAppearancePickerProps {
  /** The agent's stored appearance. */
  value: AgentAppearance;
  agentName: string;
  /** Persist the choice. The popover closes when this resolves and stays open with the message if it rejects. */
  onSave: (appearance: AgentAppearance) => Promise<unknown> | unknown;
  /** The trigger, rendered with `asChild`: pass a button. */
  children: ReactNode;
  align?: "start" | "center" | "end";
}

/**
 * Change an agent's look: a popover with a live preview, the gem's style and
 * cut, and every colour grouped Greatstone first. Explicit Save / Cancel so browsing
 * never writes.
 */
export function AgentAppearancePicker({ value, agentName, onSave, children, align = "start" }: AgentAppearancePickerProps) {
  const [open, setOpen] = useState(false);
  const current = toGemAppearance(value);
  const [draft, setDraft] = useState<GemAgentAppearance>(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const changed = !agentAppearanceEquals(draft, current);

  function handleOpenChange(next: boolean) {
    if (saving) return;
    if (next) {
      setDraft(current);
      setError(null);
    }
    setOpen(next);
  }

  async function save() {
    if (!changed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Could not save the look. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align={align}
        ref={contentRef}
        role="dialog"
        aria-labelledby={titleId}
        onOpenAutoFocus={(event) => {
          // Land on the current colour, as Tab into a radio group would.
          const checked = contentRef.current?.querySelector<HTMLInputElement>('[data-palette-id] input[type="radio"]:checked');
          if (!checked) return;
          event.preventDefault();
          checked.focus();
        }}
        className="w-80 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) overflow-y-auto p-4"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <AgentAvatar appearance={draft} size={64} label={`${agentName}: ${agentAppearanceDescription(draft)}`} name={agentName} />
            <div className="min-w-0 space-y-0.5">
              <h2 id={titleId} className="text-sm font-semibold">Agent look</h2>
              <p className="truncate text-sm">{agentName}</p>
              <p className="text-xs text-muted-foreground" aria-live="polite">{agentAppearanceDescription(draft)}</p>
            </div>
          </div>
          <AvatarChoiceGrid
            legend="Style"
            options={AGENT_GEM_STYLES}
            value={draft.gemStyle}
            label={(style) => AGENT_GEM_STYLE_LABELS[style]}
            preview={(gemStyle) => ({ ...draft, gemStyle })}
            onChange={(gemStyle) => setDraft({ ...draft, gemStyle })}
            columns="grid-cols-3"
            size={48}
            disabled={saving}
            showLabels
          />
          <AvatarChoiceGrid
            legend="Cut"
            options={AGENT_GEM_CUTS}
            value={draft.gemCut}
            label={(cut) => AGENT_GEM_CUT_LABELS[cut]}
            preview={(gemCut) => ({ ...draft, gemCut })}
            onChange={(gemCut) => setDraft({ ...draft, gemCut })}
            columns="grid-cols-7"
            size={32}
            disabled={saving}
          />
          <AgentPaletteGrid value={draft.paletteId} onChange={(paletteId) => setDraft(withAgentPalette(draft, paletteId))} disabled={saving} look={draft} />
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => handleOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="button" size="sm" onClick={save} disabled={!changed || saving}>{saving ? "Saving..." : "Save look"}</Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
