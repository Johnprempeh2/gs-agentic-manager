import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "@/lib/router";
import { activateOnEnterOrSpace } from "@/lib/keyboard-activation";

interface MetricCardProps {
  icon: LucideIcon;
  value: string | number;
  label: string;
  description?: ReactNode;
  to?: string;
  onClick?: () => void;
}

export function MetricCard({ icon: Icon, value, label, description, to, onClick }: MetricCardProps) {
  const isClickable = !!(to || onClick);

  const inner = (
    <div className={`gs-glass-card h-full rounded-xl border px-4 py-4 sm:px-5 sm:py-5${isClickable ? " gs-glass-card-interactive cursor-pointer" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="gs-key-data text-2xl sm:text-3xl font-bold tracking-tight tabular-nums">
            {value}
          </p>
          <p className="text-xs sm:text-sm font-medium text-muted-foreground mt-1">
            {label}
          </p>
          {description && (
            <div className="text-xs text-subtle-foreground mt-1.5 hidden sm:block">{description}</div>
          )}
        </div>
        <Icon className="h-4 w-4 text-subtle-foreground shrink-0 mt-1.5" />
      </div>
    </div>
  );

  if (to) {
    return (
      <Link to={to} className="no-underline text-inherit h-full" onClick={onClick}>
        {inner}
      </Link>
    );
  }

  // No link: the card body holds block content (<p>), which a <button> could
  // not contain, so the wrapper div takes the button role, a tab stop and
  // Enter/Space activation. The shared focus-visible ring in index.css
  // covers [role="button"]; the glass-card hover styles are unchanged.
  if (onClick) {
    return (
      <div
        className="h-full rounded-xl"
        onClick={onClick}
        role="button"
        tabIndex={0}
        onKeyDown={activateOnEnterOrSpace(onClick)}
      >
        {inner}
      </div>
    );
  }

  return inner;
}
