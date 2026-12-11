import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { myCalendarApi } from "../api/myCalendar";
import { queryKeys } from "../lib/queryKeys";
import { relativeTime } from "../lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Meeting briefs: a person links their calendar's private iCal link, and the
 * lead agent texts a short brief before each meeting and offers the follow-up
 * after it. Linked here, the secret link never passes through a chat.
 */
export function MeetingBriefsCard({ companyId }: { companyId: string }) {
  const queryClient = useQueryClient();
  const key = queryKeys.myCalendar(companyId);
  const [url, setUrl] = useState("");
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: () => myCalendarApi.get(companyId) });
  const link = useMutation({
    mutationFn: () => myCalendarApi.link(companyId, { url: url.trim() }),
    onSuccess: () => {
      setUrl("");
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const unlink = useMutation({
    mutationFn: () => myCalendarApi.unlink(companyId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const calendar = data?.calendar ?? null;

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="meeting-briefs-heading">
      <div className="space-y-0.5">
        <h2 id="meeting-briefs-heading" className="text-base font-semibold">Meeting briefs</h2>
        <p className="text-sm text-muted-foreground">
          Link your calendar and Everest sends you a four-line brief before each meeting (who, last touch, what they want, your ask), then offers to draft the follow-up.
        </p>
      </div>
      {error ? (
        <p className="text-sm text-status-danger">Could not load your calendar link.</p>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : calendar ? (
        <div className="flex items-start justify-between gap-3" data-testid="meeting-briefs-linked">
          <div className="min-w-0">
            <p className="text-sm">Linked to {calendar.source}</p>
            <p className="text-xs text-muted-foreground">
              {calendar.status === "failing"
                ? `Can't read it: ${calendar.lastError ?? "unknown error"}. Link it again with a fresh address.`
                : `${calendar.upcoming} meeting${calendar.upcoming === 1 ? "" : "s"} coming up${calendar.lastFetchedAt ? ` · read ${relativeTime(calendar.lastFetchedAt)}` : ""} · briefs ${calendar.leadMinutes} min before`}
            </p>
          </div>
          <Button variant="ghost" size="sm" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
            Unlink
          </Button>
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim()) link.mutate();
          }}
        >
          <label htmlFor="meeting-briefs-url" className="text-sm font-medium">Your calendar's private iCal link</label>
          <div className="flex gap-2">
            <Input
              id="meeting-briefs-url"
              type="url"
              autoComplete="off"
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
            <Button type="submit" disabled={!url.trim() || link.isPending}>
              {link.isPending ? "Checking…" : "Link"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Google Calendar: Settings, pick your calendar, then "Secret address in iCal format". Outlook: Settings, Calendar, Shared calendars, Publish, then the ICS link. Read only: nothing is ever written to your calendar.
          </p>
          {link.error ? (
            <p className="text-xs text-status-danger">{link.error instanceof Error ? link.error.message : "Could not link that calendar."}</p>
          ) : null}
        </form>
      )}
    </section>
  );
}
