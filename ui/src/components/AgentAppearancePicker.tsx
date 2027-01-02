import { useId, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  AGENT_GEM_CUTS,
  AGENT_GEM_CUT_LABELS,
  AGENT_GEM_FACES,
  AGENT_GEM_SHAPES,
  AGENT_GEM_STYLES,
  AGENT_GEM_STYLE_LABELS,
  AGENT_GEM_WEAR,
  AGENT_GEM_WEAR_LABELS,
  AGENT_PALETTE_GROUPS,
  AGENT_ICON_NAMES,
  agentAppearanceEquals,
  agentGemMark,
  agentGemMarkLabel,
  agentGemWear,
  agentPhoto,
  agentPaletteLabel,
  gemAppearance,
  gemLook,
  isGreatstoneAgentPalette,
  toGemAppearance,
  withAgentPalette,
  withAgentPhoto,
  type AgentAppearance,
  type AgentAvatarSize,
  type AgentGemMark,
  type AgentGemShape,
  type AgentGemStyle,
  type AgentGemWear,
  type AgentIconName,
  type AgentPaletteId,
  type GemAgentAppearance,
} from "@greatstone/shared";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { AGENT_ICONS } from "@/lib/agent-icons";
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
  value: string;
  label: (option: T) => string;
  preview: (option: T) => ReactNode;
  onChange: (option: T) => void;
  columns: string;
  disabled?: boolean;
  showLabels?: boolean;
}

/** A native radio group of tiles, the same pattern as the colour grid. */
function ChoiceGrid<T extends string>({ legend, options, value, label, preview, onChange, columns, disabled, showLabels }: ChoiceGridProps<T>) {
  const name = useId();
  return (
    <fieldset className="min-w-0 space-y-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{legend}</legend>
      <div className={cn("grid gap-1", columns)}>
        {options.map((option) => (
          <label key={option} title={label(option)} data-option={option} className="relative flex cursor-pointer justify-center">
            <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} aria-label={label(option)} className="peer sr-only" />
            <span className="flex w-full flex-col items-center gap-0.5 rounded-md border-2 border-transparent p-0.5 transition-colors hover:bg-accent/60 peer-checked:border-primary peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background peer-disabled:cursor-not-allowed">
              {preview(option)}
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
  if (agentPhoto(gem)) return "Your own picture";
  const mark = agentGemMark(gem), front = mark === "face" ? "" : `, ${agentGemMarkLabel(mark).toLowerCase()}`;
  const wears = agentGemWear(gem), worn = wears ? `, ${AGENT_GEM_WEAR_LABELS[wears].toLowerCase()}` : "";
  return `${AGENT_GEM_STYLE_LABELS[gem.gemStyle]} ${AGENT_GEM_CUT_LABELS[gem.gemCut].toLowerCase()} gem${front}${worn}, ${agentPaletteDescription(gem.paletteId)}`;
}

function SymbolTile({ name }: { name: AgentIconName }) {
  const Icon = AGENT_ICONS[name];
  return <span className="flex size-8 items-center justify-center"><Icon aria-hidden="true" className="size-4" /></span>;
}

interface AgentAppearancePickerProps {
  /** The agent's stored appearance. */
  value: AgentAppearance;
  agentName: string;
  /** Persist the choice. The popover closes when this resolves and stays open with the message if it rejects. */
  onSave: (appearance: AgentAppearance) => Promise<unknown> | unknown;
  /** Keep a picture in the company's files and give back its id. Without it, the picker offers gems only. */
  onUpload?: (file: File) => Promise<string>;
  /** The trigger, rendered with `asChild`: pass a button. */
  children: ReactNode;
  align?: "start" | "center" | "end";
}

/**
 * Change an agent's look: a popover with a live preview, the gem's style,
 * shape and front (a face or a symbol), and every colour grouped Greatstone
 * first. Explicit Save / Cancel so browsing never writes.
 */
export function AgentAppearancePicker({ value, agentName, onSave, onUpload, children, align = "start" }: AgentAppearancePickerProps) {
  const [open, setOpen] = useState(false);
  const current = toGemAppearance(value);
  const [draft, setDraft] = useState<GemAgentAppearance>(current);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const changed = !agentAppearanceEquals(draft, current);
  // Choosing anything about the gem puts the gem back in place of a photo.
  const gem = withAgentPhoto(draft);
  const mark = agentGemMark(draft), flat = draft.gemStyle === "flat";
  const wears = agentGemWear(draft) ?? "nothing";
  const look = (part: { style?: AgentGemStyle; shape?: AgentGemShape; mark?: AgentGemMark; wears?: AgentGemWear | "nothing" }) => {
    const worn = part.wears ?? wears;
    return gemLook(draft.paletteId, part.style ?? draft.gemStyle, part.shape ?? draft.gemCut, part.mark ?? mark, worn === "nothing" ? undefined : worn);
  };
  const marks = { value: mark, label: agentGemMarkLabel, onChange: (next: AgentGemMark) => setDraft(look({ mark: next })), columns: "grid-cols-7", disabled: saving };

  function handleOpenChange(next: boolean) {
    if (saving || uploading) return;
    if (next) {
      setDraft(current);
      setError(null);
    }
    setOpen(next);
  }

  async function upload(file: File | undefined) {
    if (!file || !onUpload) return;
    setUploading(true);
    setError(null);
    try {
      const photo = await onUpload(file);
      setDraft((last) => withAgentPhoto(last, photo));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Could not use this picture. Try another one.");
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!changed || saving || uploading) return;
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
        className="w-80 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) flex flex-col overflow-hidden p-0"
      >
        {/* The gem and Save stay in view; the choices scroll between them. */}
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <AgentAvatar appearance={draft} size={64} label={`${agentName}: ${agentAppearanceDescription(draft)}`} name={agentName} />
          <div className="min-w-0 space-y-0.5">
            <h2 id={titleId} className="text-sm font-semibold">Agent look</h2>
            <p className="truncate text-sm">{agentName}</p>
            <p className="text-xs text-muted-foreground" aria-live="polite">{agentAppearanceDescription(draft)}</p>
            {onUpload ? (
              <div className="flex flex-wrap gap-1 pt-1">
                <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label="Picture file" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
                <Button type="button" variant="outline" size="xs" aria-label={agentPhoto(draft) ? "Change picture" : undefined} disabled={saving || uploading} onClick={() => fileRef.current?.click()}>{uploading ? "Uploading..." : agentPhoto(draft) ? "Change" : "Use your own picture"}</Button>
                {agentPhoto(draft) ? <Button type="button" variant="ghost" size="xs" disabled={saving || uploading} onClick={() => setDraft(gem)}>Use the gem</Button> : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <ChoiceGrid
            legend="Style"
            options={AGENT_GEM_STYLES}
            value={draft.gemStyle}
            label={(style) => AGENT_GEM_STYLE_LABELS[style]}
            preview={(style) => <AgentAvatar appearance={look({ style })} size={48} />}
            onChange={(style) => setDraft(look({ style }))}
            columns="grid-cols-3"
            disabled={saving}
            showLabels
          />
          <ChoiceGrid
            legend="Shape"
            options={flat ? AGENT_GEM_CUTS : AGENT_GEM_SHAPES}
            value={draft.gemCut}
            label={(cut) => AGENT_GEM_CUT_LABELS[cut]}
            preview={(shape) => <AgentAvatar appearance={look({ shape })} size={32} />}
            onChange={(shape) => setDraft(look({ shape }))}
            columns="grid-cols-7"
            disabled={saving}
          />
          {flat ? null : (
            <ChoiceGrid<AgentGemMark> legend="Face" options={[...AGENT_GEM_FACES, "none"]} {...marks} preview={(face) => <AgentAvatar appearance={look({ mark: face })} size={32} />} />
          )}
          {flat ? null : (
            <ChoiceGrid<AgentGemWear | "nothing"> legend="Wearing" options={["nothing", ...AGENT_GEM_WEAR]} value={wears} label={(item) => item === "nothing" ? "Nothing" : AGENT_GEM_WEAR_LABELS[item]}
              preview={(item) => <AgentAvatar appearance={look({ wears: item })} size={48} />} onChange={(item) => setDraft(look({ wears: item }))} columns="grid-cols-3" disabled={saving} showLabels />
          )}
          <AgentPaletteGrid value={draft.paletteId} onChange={(paletteId) => setDraft(withAgentPalette(gem, paletteId))} disabled={saving} look={gem} />
          {flat ? null : (
            <ChoiceGrid<AgentGemMark> legend="A symbol instead of a face" options={AGENT_ICON_NAMES} {...marks} preview={(name) => <SymbolTile name={name as AgentIconName} />} />
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3">
          {error ? <p role="alert" className="w-full text-xs text-destructive">{error}</p> : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => handleOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button type="button" size="sm" onClick={save} disabled={!changed || saving || uploading}>{saving ? "Saving..." : "Save look"}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
