import { AlertTriangle, Clock, Pause, User, Wrench } from "lucide-react";
import type { ComponentType } from "react";
import type { IssueBlockedInboxSeverity } from "@greatstone/shared";
import { cn } from "../lib/utils";
import {
  blockedReasonVariant,
  blockedVariantLabel,
  type BlockedReasonVariant,
} from "../lib/blockedInbox";
import type { IssueBlockedInboxReason } from "@greatstone/shared";
import { LabelledMark } from "@/components/ui/labelled-mark";

interface BlockedReasonChipProps {
  reason: IssueBlockedInboxReason;
  severity: IssueBlockedInboxSeverity;
  compact?: boolean;
  className?: string;
}

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

// Soft fill + foreground text per status tone (GRE-310, design guide §5). The
// tokens carry both themes, so no `dark:` pair is needed. `stalled` keeps a
// stronger edge than `needs_attention` so the two amber states stay distinct.
const VARIANT_STYLES: Record<BlockedReasonVariant, string> = {
  needs_decision: "border-status-review/40 bg-status-review-soft text-status-review-foreground",
  recovery_required: "border-status-info/40 bg-status-info-soft text-status-info-foreground",
  stalled: "border-status-warning/70 bg-status-warning-soft text-status-warning-foreground",
  needs_attention: "border-status-warning/40 bg-status-warning-soft/70 text-status-warning-foreground",
  external_wait: "border-status-neutral/40 bg-status-neutral-soft text-status-neutral-foreground",
  owner_paused: "border-status-danger/40 bg-status-danger-soft text-status-danger-foreground",
};

const VARIANT_ICONS: Record<BlockedReasonVariant, IconComponent> = {
  needs_decision: Clock,
  recovery_required: Wrench,
  stalled: AlertTriangle,
  needs_attention: AlertTriangle,
  external_wait: User,
  owner_paused: Pause,
};

const SEVERITY_DOT: Partial<Record<IssueBlockedInboxSeverity, string>> = {
  critical: "bg-status-danger",
  high: "bg-status-alert",
};

export function BlockedReasonChip({
  reason,
  severity,
  compact = false,
  className,
}: BlockedReasonChipProps) {
  const variant = blockedReasonVariant(reason);
  const label = blockedVariantLabel(variant);
  const Icon = VARIANT_ICONS[variant];
  const dotClass = SEVERITY_DOT[severity];
  return (
    <LabelledMark
      data-testid="blocked-reason-chip"
      data-variant={variant}
      data-severity={severity}
      label={`Reason: ${label}, severity ${severity}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-(length:--text-nano) font-medium leading-tight sm:text-(length:--text-micro)",
        VARIANT_STYLES[variant],
        className,
      )}
    >
      {dotClass ? (
        <span
          aria-hidden="true"
          className={cn("inline-block h-1.5 w-1.5 shrink-0 rounded-full", dotClass)}
        />
      ) : null}
      {compact ? null : <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
      <span className="truncate">{label}</span>
    </LabelledMark>
  );
}
