import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDealTotals, type ForecastBucket, type OwnerScorecardRow } from "@/lib/client-case";
import { cn } from "@/lib/utils";

/**
 * Pipedrive's forecast for a DevTools board: open deal value by the month
 * each deal is expected to close, with the weighted value under it.
 */
export function DealForecast({ buckets }: { buckets: ForecastBucket[] }) {
  const [open, setOpen] = useState(true);
  if (!buckets.some((bucket) => bucket.count > 0)) return null;
  return (
    <section aria-label="Forecast by close month" className="space-y-2">
      <button
        type="button"
        className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        Forecast by close month
      </button>
      {open ? (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {buckets.map((bucket) => (
            <li
              key={bucket.key}
              data-testid={`forecast-${bucket.key}`}
              className={cn(
                "space-y-0.5 rounded-lg border border-border bg-card p-3",
                bucket.key === "overdue" && bucket.count > 0 && "border-status-danger",
              )}
            >
              <p className={cn("text-xs font-medium text-muted-foreground", bucket.key === "overdue" && bucket.count > 0 && "text-status-danger")}>
                {bucket.label}
              </p>
              <p className="text-base font-semibold tabular-nums">{formatDealTotals(bucket.totals) || "0"}</p>
              <p className="text-xs text-muted-foreground">
                {bucket.count} {bucket.count === 1 ? "deal" : "deals"}
                {bucket.weighted.length > 0 ? ` · ${formatDealTotals(bucket.weighted)} weighted` : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Why DevTools deals were lost in the last 90 days, most common reason first. */
export function LostReasons({ rows }: { rows: Array<{ reason: string; count: number; totals: Array<{ currency: string; total: number }> }> }) {
  if (rows.length === 0) return null;
  const lost = rows.reduce((sum, row) => sum + row.count, 0);
  return (
    <details className="rounded-lg border border-border bg-card p-3 text-sm">
      <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
        Why we lost {lost} {lost === 1 ? "deal" : "deals"} in the last 90 days
      </summary>
      <ul className="mt-2 divide-y divide-border" aria-label="Lost reasons">
        {rows.map((row) => (
          <li key={row.reason} className="flex items-center justify-between gap-3 py-1.5" data-testid="lost-reason">
            <span className="min-w-0 flex-1 truncate">{row.reason}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {row.count} {row.count === 1 ? "deal" : "deals"}
              {row.totals.length > 0 ? ` · ${formatDealTotals(row.totals)}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Deals by owner on a DevTools board; shown only when more than one owner has deals. */
export function OwnerScorecard({ rows }: { rows: OwnerScorecardRow[] }) {
  if (rows.length < 2) return null;
  return (
    <details className="rounded-lg border border-border bg-card p-3 text-sm">
      <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
        Deals by owner ({rows.length} owners)
      </summary>
      <Table containerClassName="mt-2 rounded-md border border-border" className="min-w-(--sz-32rem)" aria-label="Deals by owner">
        <TableHeader>
          <TableRow>
            <TableHead>Owner</TableHead>
            <TableHead className="text-right">Open</TableHead>
            <TableHead className="text-right">Value</TableHead>
            <TableHead className="text-right">Weighted</TableHead>
            <TableHead className="text-right">Next step late</TableHead>
            <TableHead className="text-right">Win rate (90 days)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.owner} data-testid="owner-scorecard-row">
              <TableCell>{row.owner}</TableCell>
              <TableCell className="text-right tabular-nums">{row.open}</TableCell>
              <TableCell className="text-right tabular-nums">{formatDealTotals(row.openTotals)}</TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">{formatDealTotals(row.weighted)}</TableCell>
              <TableCell className={cn("text-right tabular-nums", row.overdueNextSteps > 0 && "text-status-danger-foreground")}>
                {row.overdueNextSteps}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {row.winRate == null ? "" : `${row.winRate}% (${row.won} of ${row.won + row.lost})`}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  );
}
