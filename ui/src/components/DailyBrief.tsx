import { useEffect, useState } from "react";
import type { DailyBrief as DailyBriefData, MorningSummaryTask } from "@greatstone/shared";
import { AlertTriangle, CircleCheck, Sparkles, UserCheck, X, type LucideIcon } from "lucide-react";
import { dailyBriefApi } from "../api/notificationPreferences";
import { useCompany } from "../context/CompanyContext";
import { openAskEverestDraft } from "../lib/ask-everest-events";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "today at 08:15", "yesterday at 18:00" or "Tue 15 Dec at 18:00", on the person's own clock. */
export function sinceLabel(since: string, now = new Date()): string {
  const at = new Date(since);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (sameDay(at, now)) return `today at ${time}`;
  if (sameDay(at, new Date(now.getTime() - 24 * 60 * 60 * 1000))) return `yesterday at ${time}`;
  return `${at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} at ${time}`;
}

/** What "Catch me up" puts in Everest's box. */
export function catchUpPrompt(since: string, now = new Date()): string {
  return `Catch me up since ${sinceLabel(since, now)}`;
}

function BriefSection({
  icon: Icon,
  title,
  count,
  items,
  empty,
  more,
  tone,
}: {
  icon: LucideIcon;
  title: string;
  count: number;
  items: MorningSummaryTask[];
  empty: string;
  more: string;
  tone: "attention" | "success" | "danger";
}) {
  return (
    <section className="space-y-1" aria-label={title}>
      <div className="flex items-center gap-2">
        <Icon
          className={cn(
            "size-4 shrink-0 text-muted-foreground",
            count > 0 && tone === "attention" && "text-primary",
            count > 0 && tone === "success" && "text-status-success",
            count > 0 && tone === "danger" && "text-status-danger",
          )}
          aria-hidden
        />
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="ml-auto text-sm font-semibold tabular-nums">{count}</span>
      </div>
      {count === 0 ? (
        <p className="pl-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="pl-6">
          {items.map((item) => (
            <li key={item.id}>
              <Link to={item.href ?? `/issues/${item.identifier ?? item.id}`} className="flex min-h-9 items-center text-sm hover:underline">
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
              </Link>
            </li>
          ))}
          {count > items.length ? (
            <li>
              <Link to={more} className="inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline">
                See all {count}
              </Link>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

/** The brief itself: needs you, finished since the last open, stuck, and "Catch me up". */
export function DailyBriefView({
  brief,
  onDismiss,
  onCatchUp,
  now,
}: {
  brief: DailyBriefData;
  onDismiss: () => void;
  onCatchUp: () => void;
  now?: Date;
}) {
  if (!brief.brief) return null;
  const { needsYou, finished, stuck } = brief.brief;
  const quiet = needsYou.count === 0 && finished.count === 0 && stuck.count === 0;
  return (
    <section className="mb-4 space-y-3 rounded-lg border border-border bg-card p-4" aria-label="Daily brief" data-testid="daily-brief">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Your daily brief</h2>
          <p className="text-xs text-muted-foreground">Since you last looked, {sinceLabel(brief.since, now)}</p>
        </div>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-2 size-11 shrink-0" onClick={onDismiss} aria-label="Dismiss the brief until tomorrow">
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {quiet ? (
        <p className="text-sm text-muted-foreground" data-testid="daily-brief-quiet">
          All quiet. Nothing needs you, nothing finished and nothing is stuck.
        </p>
      ) : (
        <>
          <BriefSection icon={UserCheck} title="Needs you" count={needsYou.count} items={needsYou.items} empty="Nothing needs you." more="/decisions" tone="attention" />
          <BriefSection icon={CircleCheck} title="Finished" count={finished.count} items={finished.items} empty="Nothing finished since then." more="/issues" tone="success" />
          <BriefSection icon={AlertTriangle} title="Stuck" count={stuck.count} items={stuck.items} empty="Nothing is stuck." more="/inbox/blocked" tone="danger" />
        </>
      )}
      <div className="flex items-center gap-2">
        <Button variant="outline" className="min-h-11 flex-1" onClick={onCatchUp}>
          <Sparkles className="size-4" aria-hidden />
          Catch me up
        </Button>
        <Button variant="ghost" className="min-h-11" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </section>
  );
}

/**
 * The daily brief at the top of the phone app (GRE-9022). Each open of the
 * app (load, or coming back to it) tells the server, which keeps the
 * person's last-open time. Dismiss hides it until their next day.
 */
export function DailyBrief() {
  const { selectedCompanyId } = useCompany();
  const [brief, setBrief] = useState<DailyBriefData | null>(null);

  useEffect(() => {
    setBrief(null);
    if (!selectedCompanyId) return;
    let cancelled = false;
    const open = () => {
      dailyBriefApi
        .open(selectedCompanyId)
        .then((next) => {
          if (!cancelled) setBrief(next);
        })
        .catch((error) => console.warn("Could not load the daily brief; it will try again when the app is next opened.", error));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") open();
    };
    open();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [selectedCompanyId]);

  if (!brief?.brief || !selectedCompanyId) return null;
  const dismiss = () => {
    setBrief({ ...brief, brief: null });
    dailyBriefApi
      .dismiss(selectedCompanyId)
      .catch((error) => console.warn("Could not save dismissing the daily brief; it may show again on the next open.", error));
  };
  return <DailyBriefView brief={brief} onDismiss={dismiss} onCatchUp={() => openAskEverestDraft(catchUpPrompt(brief.since))} />;
}
